use crate::{
    calculations::{format_units, parse_units},
    database::{audit, id, now, text, Database},
    models::{Expense, ExpenseInput},
};
use anyhow::{ensure, Context, Result};
use rusqlite::{params, OptionalExtension, TransactionBehavior};

fn optional_text(value: &str, label: &str, max: usize) -> Result<String> {
    if value.trim().is_empty() {
        Ok(String::new())
    } else {
        text(value, label, max)
    }
}

impl Database {
    pub(crate) fn expenses(&self) -> Result<Vec<Expense>> {
        Ok(self.conn.prepare("SELECT id,date,category,amount,mode,payee,note,created_at,cancelled_at,cancellation_reason FROM expenses ORDER BY date DESC,rowid DESC")?
            .query_map([], |r| {
                let cancelled_at: Option<String> = r.get(8)?;
                Ok(Expense { id: r.get(0)?, date: r.get(1)?, category: r.get(2)?, amount: format_units(r.get(3)?,2), mode: r.get(4)?, payee: r.get(5)?, note: r.get(6)?, created_at: r.get(7)?, status: if cancelled_at.is_some() { "void".into() } else { "posted".into() }, cancelled_at, cancellation_reason: r.get(9)? })
            })?.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn add_expense(&mut self, token: &str, input: ExpenseInput) -> Result<String> {
        self.authorize(token)?;
        uuid::Uuid::parse_str(&input.request_id)
            .context("Invalid expense request. Reopen the expense form.")?;
        ensure!(input.date.len() == 10, "Choose a valid expense date.");
        chrono::NaiveDate::parse_from_str(&input.date, "%Y-%m-%d")
            .context("Choose a valid expense date.")?;
        ensure!(
            input.date <= crate::cashbook::business_date(),
            "Record expenses on or before today."
        );
        let category = text(&input.category, "Expense category", 80)?;
        let payee = optional_text(&input.payee, "Paid to", 120)?;
        let note = optional_text(&input.note, "Expense notes", 500)?;
        let amount = parse_units(&input.amount, 2)?;
        ensure!(
            (1..=1_000_000_000_000_000).contains(&amount),
            "Expense amount must be greater than zero and within the allowed limit."
        );
        ensure!(
            ["cash", "bank", "upi", "card", "other"].contains(&input.mode.as_str()),
            "Choose a payment mode."
        );
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let previous: Option<(String,bool)>=tx.query_row("SELECT id,(date=?2 AND category=?3 AND amount=?4 AND mode=?5 AND payee=?6 AND note=?7) FROM expenses WHERE request_id=?1", params![input.request_id,input.date,category,amount,input.mode,payee,note], |r| Ok((r.get(0)?,r.get(1)?))).optional()?;
        if let Some((id, matches)) = previous {
            ensure!(matches,"This expense request was already saved with different details. Start a new expense.");
            return Ok(id);
        }
        let id = id();
        tx.execute("INSERT INTO expenses(id,request_id,date,category,amount,mode,payee,note,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",params![id,input.request_id,input.date,category,amount,input.mode,payee,note,now()])?;
        audit(
            &tx,
            "expense.created",
            &id,
            &format!(
                "{} · {} · {} · {}",
                input.date,
                category,
                format_units(amount, 2),
                input.mode
            ),
        )?;
        tx.commit()?;
        Ok(id)
    }

    pub fn cancel_expense(&mut self, token: &str, expense_id: &str, reason: &str) -> Result<()> {
        self.authorize(token)?;
        let reason = text(reason, "Cancellation reason", 300)?;
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let cancelled: Option<Option<String>> = tx
            .query_row(
                "SELECT cancelled_at FROM expenses WHERE id=?1",
                [expense_id],
                |r| r.get(0),
            )
            .optional()?;
        let cancelled = cancelled.context("Expense not found.")?;
        if cancelled.is_some() {
            return Ok(());
        }
        tx.execute(
            "UPDATE expenses SET cancelled_at=?2,cancellation_reason=?3 WHERE id=?1",
            params![expense_id, now(), reason],
        )?;
        audit(&tx, "expense.cancelled", expense_id, &reason)?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(request_id: &str) -> ExpenseInput {
        ExpenseInput {
            request_id: request_id.into(),
            date: "2026-11-01".into(),
            category: " Rent ".into(),
            amount: "100.5".into(),
            mode: "cash".into(),
            payee: " Landlord ".into(),
            note: " November rent ".into(),
        }
    }

    #[test]
    fn expenses_are_authenticated_idempotent_and_cancellations_preserve_history() {
        let root = tempfile::tempdir().unwrap();
        let mut db = Database::open(root.path()).unwrap();
        let session = db
            .setup_with_opening_cash("Shop", "owner", "local-password-123", "1000", "2026-11-01")
            .unwrap();
        let request = uuid::Uuid::new_v4().to_string();
        assert!(db.add_expense("invalid", input(&request)).is_err());
        let id = db.add_expense(&session.token, input(&request)).unwrap();
        let mut retry = input(&request);
        retry.amount = "100.50".into();
        assert_eq!(db.add_expense(&session.token, retry).unwrap(), id);
        let mut changed = input(&request);
        changed.amount = "200".into();
        assert!(db.add_expense(&session.token, changed).is_err());
        let snapshot = db.snapshot(&session.token).unwrap();
        assert_eq!(snapshot.expenses.len(), 1);
        assert_eq!(snapshot.expenses[0].category, "Rent");
        assert_eq!(snapshot.expenses[0].amount, "100.50");
        assert_eq!(snapshot.expenses[0].payee, "Landlord");
        assert_eq!(snapshot.expenses[0].status, "posted");
        assert!(snapshot.payments.is_empty());
        assert!(snapshot.bills.is_empty());
        assert!(snapshot.stock.is_empty());
        assert!(db.cancel_expense("invalid", &id, "Wrong amount").is_err());
        assert!(db.cancel_expense(&session.token, &id, " ").is_err());
        db.cancel_expense(&session.token, &id, "Wrong amount")
            .unwrap();
        db.cancel_expense(&session.token, &id, "Duplicate retry")
            .unwrap();
        assert_eq!(db.add_expense(&session.token, input(&request)).unwrap(), id);
        let expense = &db.snapshot(&session.token).unwrap().expenses[0];
        assert_eq!(expense.status, "void");
        assert_eq!(expense.cancellation_reason, "Wrong amount");
        assert!(expense.cancelled_at.is_some());
        let audit_count: i64 = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM audit WHERE action LIKE 'expense.%'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(audit_count, 2);
        drop(db);
        let mut db = Database::open(root.path()).unwrap();
        let session = db.login("owner", "local-password-123").unwrap();
        assert_eq!(
            db.snapshot(&session.token).unwrap().expenses[0].status,
            "void"
        );
    }

    #[test]
    fn invalid_expenses_leave_no_partial_records() {
        let root = tempfile::tempdir().unwrap();
        let mut db = Database::open(root.path()).unwrap();
        let session = db.setup("Shop", "owner", "local-password-123").unwrap();
        for (field, value) in [
            ("amount", "0"),
            ("amount", "-1"),
            ("amount", "1.001"),
            ("amount", "NaN"),
            ("amount", "10000000000001"),
            ("date", "2026-02-30"),
            ("date", "9999-12-31"),
            ("category", " "),
            ("category", "Tea\nSnacks"),
            ("mode", "unknown"),
            ("request", "invalid"),
        ] {
            let mut expense = input(&uuid::Uuid::new_v4().to_string());
            match field {
                "amount" => expense.amount = value.into(),
                "date" => expense.date = value.into(),
                "category" => expense.category = value.into(),
                "mode" => expense.mode = value.into(),
                _ => expense.request_id = value.into(),
            }
            assert!(
                db.add_expense(&session.token, expense).is_err(),
                "Accepted {field}: {value}"
            );
        }
        let snapshot = db.snapshot(&session.token).unwrap();
        assert!(snapshot.expenses.is_empty());
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT COUNT(*) FROM audit WHERE action LIKE 'expense.%'",
                    [],
                    |row| row.get::<_, i64>(0)
                )
                .unwrap(),
            0
        );
    }

    #[test]
    fn schema_four_and_encrypted_restore_preserve_opening_cash_and_expense_history() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("shop");
        let mut db = Database::open(&path).unwrap();
        let session = db
            .setup_with_opening_cash(
                "Existing shop",
                "owner",
                "local-password-123",
                "1000",
                "2026-11-01",
            )
            .unwrap();
        db.conn.execute("DROP TABLE expenses", []).unwrap();
        db.conn.pragma_update(None, "user_version", 4).unwrap();
        let old_archive = root.path().join("schema-four.karivo");
        db.export_backup(&session.token, &old_archive, "expense recovery passphrase")
            .unwrap();
        drop(db);
        let mut db = Database::open(&path).unwrap();
        let session = db.login("owner", "local-password-123").unwrap();
        assert!(db.snapshot(&session.token).unwrap().expenses.is_empty());
        assert!(std::fs::read_dir(&path)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .any(|entry| entry
                .file_name()
                .to_string_lossy()
                .starts_with("before-v5-")));
        let active = db
            .add_expense(&session.token, input(&uuid::Uuid::new_v4().to_string()))
            .unwrap();
        let cancelled = db
            .add_expense(&session.token, input(&uuid::Uuid::new_v4().to_string()))
            .unwrap();
        db.cancel_expense(&session.token, &cancelled, "Duplicate rent")
            .unwrap();
        let archive = root.path().join("with-expenses.karivo");
        db.export_backup(&session.token, &archive, "expense recovery passphrase")
            .unwrap();
        let mut restored = Database::open(&root.path().join("restored")).unwrap();
        restored
            .restore_backup(None, &old_archive, "expense recovery passphrase", "RESTORE")
            .unwrap();
        let session = restored.login("owner", "local-password-123").unwrap();
        assert_eq!(
            restored
                .snapshot(&session.token)
                .unwrap()
                .cash_opening
                .unwrap()
                .amount,
            "1000.00"
        );
        assert!(restored
            .snapshot(&session.token)
            .unwrap()
            .expenses
            .is_empty());
        restored
            .restore_backup(
                Some(&session.token),
                &archive,
                "expense recovery passphrase",
                "RESTORE",
            )
            .unwrap();
        let session = restored.login("owner", "local-password-123").unwrap();
        let snapshot = restored.snapshot(&session.token).unwrap();
        assert_eq!(snapshot.expenses.len(), 2);
        assert_eq!(
            snapshot
                .expenses
                .iter()
                .find(|expense| expense.id == active)
                .unwrap()
                .status,
            "posted"
        );
        assert_eq!(
            snapshot
                .expenses
                .iter()
                .find(|expense| expense.id == cancelled)
                .unwrap()
                .status,
            "void"
        );
    }
}
