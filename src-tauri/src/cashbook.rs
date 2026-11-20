use crate::{
    calculations::{format_units, parse_units},
    database::{audit, now, Database},
    models::{CashOpening, CashOpeningInput},
};
use anyhow::{ensure, Result};
use rusqlite::{params, OptionalExtension, TransactionBehavior};

pub(crate) fn business_date() -> String {
    (chrono::Utc::now() + chrono::Duration::minutes(330))
        .date_naive()
        .to_string()
}

pub(crate) fn opening_values(input: &CashOpeningInput) -> Result<i64> {
    let amount = parse_units(&input.amount, 2)?;
    ensure!(
        amount <= 1_000_000_000_000_000,
        "Opening cash is too large."
    );
    ensure!(input.date.len() == 10, "Choose a valid opening cash date.");
    chrono::NaiveDate::parse_from_str(&input.date, "%Y-%m-%d")?;
    ensure!(
        input.date <= business_date(),
        "Opening cash cannot start in the future."
    );
    Ok(amount)
}

impl Database {
    pub(crate) fn cash_opening(&self) -> Result<Option<CashOpening>> {
        Ok(self
            .conn
            .query_row(
                "SELECT amount,date,created_at FROM cash_opening WHERE id=1",
                [],
                |r| {
                    Ok(CashOpening {
                        amount: format_units(r.get(0)?, 2),
                        date: r.get(1)?,
                        created_at: r.get(2)?,
                    })
                },
            )
            .optional()?)
    }

    pub fn set_opening_cash(&mut self, token: &str, input: CashOpeningInput) -> Result<()> {
        self.authorize(token)?;
        let amount = opening_values(&input)?;
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let previous: Option<(i64, String)> = tx
            .query_row("SELECT amount,date FROM cash_opening WHERE id=1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        if let Some((stored, date)) = previous {
            ensure!(stored == amount && date == input.date, "Opening cash is already set. It cannot be changed because that would rewrite the cash book.");
            return Ok(());
        }
        tx.execute(
            "INSERT INTO cash_opening VALUES (1,?1,?2,?3)",
            params![amount, input.date, now()],
        )?;
        audit(
            &tx,
            "cash.opening",
            "1",
            &format!("{} on {}", format_units(amount, 2), input.date),
        )?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn setup_saves_opening_cash_atomically_and_rejects_invalid_values() {
        let root = tempfile::tempdir().unwrap();
        let mut db = Database::open(root.path()).unwrap();
        for amount in ["-1", "1.001", "NaN", "10000000000001"] {
            assert!(db
                .setup_with_opening_cash("Shop", "owner", "test-password-123", amount, "2026-11-01")
                .is_err());
            assert!(!db.boot().unwrap().initialized);
            assert!(db.cash_opening().unwrap().is_none());
        }
        let session = db
            .setup_with_opening_cash(
                "Shop",
                "owner",
                "test-password-123",
                "1000.50",
                "2026-11-01",
            )
            .unwrap();
        let opening = db.snapshot(&session.token).unwrap().cash_opening.unwrap();
        assert_eq!(opening.amount, "1000.50");
        assert_eq!(opening.date, "2026-11-01");
        assert!(db
            .setup_with_opening_cash("Second", "owner", "test-password-123", "2000", "2026-11-01")
            .is_err());
    }
    #[test]
    fn migrated_shop_gets_one_audited_opening_and_it_survives_encrypted_restore() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("current");
        let mut db = Database::open(&path).unwrap();
        db.setup("Existing shop", "owner", "test-password-123")
            .unwrap();
        db.conn.execute("DROP TABLE expenses", []).unwrap();
        db.conn.execute("DROP TABLE cash_opening", []).unwrap();
        db.conn
            .execute("DELETE FROM audit WHERE action='cash.opening'", [])
            .unwrap();
        db.conn.pragma_update(None, "user_version", 3).unwrap();
        drop(db);
        let mut db = Database::open(&path).unwrap();
        let session = db.login("owner", "test-password-123").unwrap();
        assert!(db.snapshot(&session.token).unwrap().cash_opening.is_none());
        assert!(std::fs::read_dir(&path)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .any(|e| e.file_name().to_string_lossy().starts_with("before-v4-")));
        assert!(db
            .set_opening_cash(
                "invalid",
                CashOpeningInput {
                    amount: "500".into(),
                    date: "2026-11-01".into()
                }
            )
            .is_err());
        for _ in 0..2 {
            db.set_opening_cash(
                &session.token,
                CashOpeningInput {
                    amount: "25000.50".into(),
                    date: "2026-11-01".into(),
                },
            )
            .unwrap();
        }
        assert!(db
            .set_opening_cash(
                &session.token,
                CashOpeningInput {
                    amount: "1".into(),
                    date: "2026-11-01".into()
                }
            )
            .is_err());
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT COUNT(*) FROM audit WHERE action='cash.opening'",
                    [],
                    |r| r.get::<_, i64>(0)
                )
                .unwrap(),
            1
        );
        let archive = root.path().join("cashbook.karivo");
        db.export_backup(&session.token, &archive, "cashbook recovery passphrase")
            .unwrap();
        let mut restored = Database::open(&root.path().join("restored")).unwrap();
        restored
            .restore_backup(None, &archive, "cashbook recovery passphrase", "RESTORE")
            .unwrap();
        let session = restored.login("owner", "test-password-123").unwrap();
        assert_eq!(
            restored
                .snapshot(&session.token)
                .unwrap()
                .cash_opening
                .unwrap()
                .amount,
            "25000.50"
        );
    }
}
