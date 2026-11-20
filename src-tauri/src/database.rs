use crate::{calculations::*, models::*};
use anyhow::{ensure, Context, Result};
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use chrono::{NaiveDate, Utc};
use rand::rngs::OsRng;
use rusqlite::{params, Connection, OptionalExtension};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

pub struct Database {
    pub(crate) conn: Connection,
    pub(crate) root: PathBuf,
    session: Option<String>,
}

pub(crate) fn id() -> String {
    Uuid::new_v4().to_string()
}
pub(crate) fn now() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
pub(crate) fn text(value: &str, label: &str, max: usize) -> Result<String> {
    let value = value.trim();
    ensure!(
        !value.is_empty() && value.chars().count() <= max,
        "{label} is required and must be at most {max} characters."
    );
    ensure!(
        !value.chars().any(char::is_control),
        "{label} contains unsupported characters."
    );
    Ok(value.to_string())
}
fn date(value: &str) -> Result<()> {
    ensure!(value.len() == 10, "Choose a valid date.");
    NaiveDate::parse_from_str(value, "%Y-%m-%d").context("Choose a valid date.")?;
    Ok(())
}
fn payment_mode(value: &str) -> Result<()> {
    ensure!(
        ["cash", "bank", "upi", "card", "other"].contains(&value),
        "Choose a payment mode."
    );
    Ok(())
}
pub(crate) fn audit(conn: &Connection, action: &str, entity: &str, detail: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO audit VALUES (?1,?2,?3,?4,?5)",
        params![id(), action, entity, detail, now()],
    )?;
    Ok(())
}

impl Database {
    pub fn open(root: &Path) -> Result<Self> {
        fs::create_dir_all(root)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(root, fs::Permissions::from_mode(0o700))?;
        }
        let path = root.join("karivo.sqlite3");
        let conn = Connection::open(&path)?;
        conn.busy_timeout(Duration::from_secs(5))?;
        conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;")?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        ensure!(
            version <= 5,
            "This database requires a newer version of Karivo."
        );
        if version == 0 {
            conn.execute_batch(&format!(
                "BEGIN IMMEDIATE; {} COMMIT;",
                include_str!("schema.sql")
            ))?;
        }
        let current: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if current == 1 {
            let initialized: bool =
                conn.query_row("SELECT EXISTS(SELECT 1 FROM shop)", [], |r| r.get(0))?;
            if initialized {
                let mut safety =
                    Connection::open(root.join(format!("before-v2-{}.sqlite3", id())))?;
                rusqlite::backup::Backup::new(&conn, &mut safety)?.run_to_completion(
                    100,
                    Duration::from_millis(5),
                    None,
                )?;
            }
            migrate_v2(&conn)?;
        }
        let current: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if current == 2 {
            let initialized: bool =
                conn.query_row("SELECT EXISTS(SELECT 1 FROM shop)", [], |r| r.get(0))?;
            if initialized {
                let mut safety =
                    Connection::open(root.join(format!("before-v3-{}.sqlite3", id())))?;
                rusqlite::backup::Backup::new(&conn, &mut safety)?.run_to_completion(
                    100,
                    Duration::from_millis(5),
                    None,
                )?;
            }
            migrate_v3(&conn)?;
        }
        let current: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if current == 3 {
            let initialized: bool =
                conn.query_row("SELECT EXISTS(SELECT 1 FROM shop)", [], |r| r.get(0))?;
            if initialized {
                let mut safety =
                    Connection::open(root.join(format!("before-v4-{}.sqlite3", id())))?;
                rusqlite::backup::Backup::new(&conn, &mut safety)?.run_to_completion(
                    100,
                    Duration::from_millis(5),
                    None,
                )?;
            }
            migrate_v4(&conn)?;
        }
        let current: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if current == 4 {
            let initialized: bool =
                conn.query_row("SELECT EXISTS(SELECT 1 FROM shop)", [], |r| r.get(0))?;
            if initialized {
                let mut safety =
                    Connection::open(root.join(format!("before-v5-{}.sqlite3", id())))?;
                rusqlite::backup::Backup::new(&conn, &mut safety)?.run_to_completion(
                    100,
                    Duration::from_millis(5),
                    None,
                )?;
            }
            migrate_v5(&conn)?;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        }
        Ok(Self {
            conn,
            root: root.to_path_buf(),
            session: None,
        })
    }

    pub fn boot(&self) -> Result<Boot> {
        let shop_name = self
            .conn
            .query_row("SELECT name FROM shop WHERE id=1", [], |r| r.get(0))
            .optional()?;
        Ok(Boot {
            initialized: shop_name.is_some(),
            shop_name,
            license: None,
        })
    }

    pub(crate) fn authorize(&self, token: &str) -> Result<()> {
        ensure!(
            self.session.as_deref() == Some(token) && !token.is_empty(),
            "Your session has ended. Please sign in again."
        );
        Ok(())
    }
    pub(crate) fn clear_session(&mut self) {
        self.session = None;
    }

    pub fn shop(&self) -> Result<Shop> {
        Ok(self.conn.query_row(
            "SELECT name,owner,currency,address,phone,gstin,state_code FROM shop WHERE id=1",
            [],
            |r| {
                Ok(Shop {
                    name: r.get(0)?,
                    owner: r.get(1)?,
                    currency: r.get(2)?,
                    address: r.get(3)?,
                    phone: r.get(4)?,
                    gstin: r.get(5)?,
                    state_code: r.get(6)?,
                })
            },
        )?)
    }

    pub fn setup(&mut self, name: &str, owner: &str, password: &str) -> Result<Session> {
        self.setup_with_opening_cash(
            name,
            owner,
            password,
            "0",
            &crate::cashbook::business_date(),
        )
    }

    pub fn setup_with_opening_cash(
        &mut self,
        name: &str,
        owner: &str,
        password: &str,
        opening_cash: &str,
        opening_date: &str,
    ) -> Result<Session> {
        ensure!(
            !self.boot()?.initialized,
            "This shop is already set up. Please sign in."
        );
        let name = text(name, "Shop name", 100)?;
        let owner = text(owner, "Username", 60)?;
        let cash = crate::cashbook::opening_values(&CashOpeningInput {
            amount: opening_cash.into(),
            date: opening_date.into(),
        })?;
        ensure!(
            password.len() >= 8 && password.len() <= 256,
            "Use a password between 8 and 256 characters."
        );
        let hash = Argon2::default()
            .hash_password(password.as_bytes(), &SaltString::generate(&mut OsRng))
            .map_err(|_| anyhow::anyhow!("Could not protect the password."))?
            .to_string();
        let tx = self.conn.transaction()?;
        tx.execute(
            "INSERT INTO shop(id,name,owner) VALUES (1,?1,?2)",
            params![name, owner],
        )?;
        tx.execute("INSERT INTO users VALUES (1,?1,?2)", params![owner, hash])?;
        tx.execute(
            "INSERT INTO cash_opening VALUES (1,?1,?2,?3)",
            params![cash, opening_date, now()],
        )?;
        audit(
            &tx,
            "cash.opening",
            "1",
            &format!("{} on {}", format_units(cash, 2), opening_date),
        )?;
        for (metal, name) in [
            ("gold", "Batiya"),
            ("gold", "Bread"),
            ("silver", "Batiya"),
            ("silver", "Bread"),
        ] {
            tx.execute(
                "INSERT INTO item_types(id,metal,name) VALUES (?1,?2,?3)",
                params![id(), metal, name],
            )?;
        }
        audit(&tx, "shop.created", "1", "Owner account created")?;
        tx.commit()?;
        let token = id();
        self.session = Some(token.clone());
        Ok(Session {
            token,
            shop: self.shop()?,
        })
    }

    pub fn login(&mut self, owner: &str, password: &str) -> Result<Session> {
        ensure!(
            password.len() <= 256 && owner.len() <= 240,
            "Invalid username or password."
        );
        let stored: Option<(String, String)> = self
            .conn
            .query_row(
                "SELECT username,password_hash FROM users WHERE id=1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let (username, hash) = stored.context("Set up your shop first.")?;
        let parsed = PasswordHash::new(&hash)
            .map_err(|_| anyhow::anyhow!("The local account could not be read."))?;
        let verified = Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok();
        ensure!(
            verified && username == owner.trim(),
            "Invalid username or password."
        );
        let token = id();
        self.session = Some(token.clone());
        Ok(Session {
            token,
            shop: self.shop()?,
        })
    }

    pub fn logout(&mut self, token: &str) -> Result<()> {
        self.authorize(token)?;
        self.clear_session();
        Ok(())
    }

    pub fn save_rate(
        &mut self,
        token: &str,
        metal: Metal,
        business_date: &str,
        amount: &str,
    ) -> Result<()> {
        self.authorize(token)?;
        date(business_date)?;
        let amount = rate_units(amount)?;
        let tx = self.conn.transaction()?;
        let rate_id = id();
        tx.execute(
            "INSERT INTO rates VALUES (?1,?2,?3,?4,?5)",
            params![rate_id, metal.as_str(), business_date, amount, now()],
        )?;
        audit(
            &tx,
            "rate.saved",
            &rate_id,
            &format!(
                "{} {business_date}: {} per fine gram",
                metal.as_str(),
                format_units(amount, 2)
            ),
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn add_type(&mut self, token: &str, metal: Metal, name: &str) -> Result<()> {
        self.authorize(token)?;
        let name = text(name, "Item type", 60)?;
        ensure!(
            !self.conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM item_types WHERE metal=?1 AND name=?2 COLLATE NOCASE)",
                params![metal.as_str(), name],
                |r| r.get::<_, bool>(0)
            )?,
            "That item type already exists, including archived types."
        );
        let tx = self.conn.transaction()?;
        let type_id = id();
        tx.execute(
            "INSERT INTO item_types(id,metal,name) VALUES (?1,?2,?3)",
            params![type_id, metal.as_str(), name],
        )?;
        audit(&tx, "type.created", &type_id, &name)?;
        tx.commit()?;
        Ok(())
    }

    pub fn archive_type(&mut self, token: &str, type_id: &str) -> Result<()> {
        self.authorize(token)?;
        let tx = self.conn.transaction()?;
        ensure!(
            tx.execute(
                "UPDATE item_types SET active=1-active WHERE id=?1",
                [type_id]
            )? == 1,
            "Item type not found."
        );
        audit(
            &tx,
            "type.availability_changed",
            type_id,
            "Archived/restored",
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn add_party(&mut self, token: &str, name: &str, phone: &str) -> Result<()> {
        self.authorize(token)?;
        let name = text(name, "Party name", 100)?;
        ensure!(
            phone.len() <= 40 && !phone.chars().any(char::is_control),
            "Phone must be at most 40 characters."
        );
        ensure!(
            !self.conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM parties WHERE name=?1 COLLATE NOCASE)",
                [&name],
                |r| r.get::<_, bool>(0)
            )?,
            "A party with that name already exists."
        );
        let tx = self.conn.transaction()?;
        let party_id = id();
        tx.execute(
            "INSERT INTO parties(id,name,phone) VALUES (?1,?2,?3)",
            params![party_id, name, phone.trim()],
        )?;
        audit(&tx, "party.created", &party_id, &name)?;
        tx.commit()?;
        Ok(())
    }

    pub fn post_bill(&mut self, token: &str, input: BillInput) -> Result<String> {
        self.authorize(token)?;
        Uuid::parse_str(&input.request_id).context("Invalid request identifier.")?;
        if self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM bills WHERE id=?1)",
            [&input.request_id],
            |r| r.get::<_, bool>(0),
        )? {
            return Ok(input.request_id);
        }
        date(&input.date)?;
        payment_mode(&input.payment_mode)?;
        ensure!(
            !input.lines.is_empty() && input.lines.len() <= 40,
            "Add between 1 and 40 bill lines."
        );
        ensure!(
            input.note.len() <= 1000,
            "Notes must be at most 1,000 characters."
        );
        let paid = parse_units(&input.payment, 2)?;
        let party = self.party_profile(&input.party_id)?;
        let shop = self.shop()?;
        let tx = self.conn.transaction()?;
        ensure!(
            tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM parties WHERE id=?1)",
                [&input.party_id],
                |r| r.get::<_, bool>(0)
            )?,
            "Choose a customer or supplier."
        );
        let mut computed = Vec::new();
        let mut total = 0_i64;
        for (line_index, line) in input.lines.iter().enumerate() {
            let item: Option<(String, String, bool)> = tx
                .query_row(
                    "SELECT name,metal,active FROM item_types WHERE id=?1",
                    [&line.item_type_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
            let (name, metal, active) = item.context("Item type not found.")?;
            ensure!(active, "{name} is archived. Choose an active item type.");
            let rate = match &line.rate {
                Some(rate) => rate_units(rate)?,
                None => tx.query_row("SELECT amount FROM rates WHERE metal=?1 AND date=?2 ORDER BY rowid DESC LIMIT 1", params![metal, input.date], |r| r.get::<_,i64>(0)).optional()?.with_context(|| format!("Enter the {metal} rate per fine gram on this bill."))?,
            };
            let mut calculation = calculate(&line.weight, &line.purity, rate)?;
            if input.document_type == DocumentType::Temp {
                let rough = input
                    .rough
                    .as_ref()
                    .context("Temporary receipt details are required.")?;
                if !rough.cash_pricing {
                    ensure!(
                        rough.line_amounts.len() == input.lines.len(),
                        "Enter a cash amount (or zero) for every temporary line."
                    );
                    calculation.value = parse_units(&rough.line_amounts[line_index], 2)?;
                    ensure!(
                        calculation.value <= 1_000_000_000_000_000,
                        "Cash amount is too large."
                    );
                }
            }
            total = total
                .checked_add(calculation.value)
                .context("Bill total is too large.")?;
            computed.push((id(), line.item_type_id.clone(), name, metal, calculation));
        }
        let (details, tax_total) =
            crate::billing::prepare_details(&tx, &input, party, shop, &computed)?;
        total = total
            .checked_add(tax_total)
            .context("Bill total is too large.")?;
        if let Some(cash) = details
            .rough
            .as_ref()
            .and_then(|r| r.cash_settlement.as_ref())
        {
            total = parse_units(&cash.total_cash, 2)?;
        }
        ensure!(paid <= total, "Payment cannot exceed the bill total.");
        let number = crate::billing::document_number(&tx, &input)?;
        tx.execute("INSERT INTO bills(id,number,kind,date,party_id,total,note,created_at,document_type,tax_total,details) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",params![input.request_id,number,input.kind.as_str(),input.date,input.party_id,total,input.note.trim(),now(),input.document_type.as_str(),tax_total,serde_json::to_string(&details)?])?;
        for (line_id, item_type_id, name, metal, calc) in computed {
            tx.execute(
                "INSERT INTO bill_lines VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
                params![
                    line_id,
                    input.request_id,
                    item_type_id,
                    name,
                    metal,
                    calc.weight,
                    calc.purity,
                    calc.fine,
                    calc.rate,
                    calc.value
                ],
            )?;
            if input.kind == BillKind::Purchase {
                tx.execute(
                    "INSERT INTO stock_lots(id,item_type_id,source_line,original_weight,remaining_weight,purity,created_at) VALUES (?1,?2,?3,?4,?4,?5,?6)",
                    params![id(), item_type_id, line_id, calc.weight, calc.purity, now()],
                )?;
            } else {
                let mut statement = tx.prepare("SELECT s.id,s.remaining_weight FROM stock_lots s LEFT JOIN bill_lines l ON l.id=s.source_line LEFT JOIN bills b ON b.id=l.bill_id LEFT JOIN jama_lines j ON j.id=s.source_jama LEFT JOIN bills jb ON jb.id=j.bill_id WHERE s.item_type_id=?1 AND s.purity=?2 AND s.remaining_weight>0 AND COALESCE(b.date,jb.date,'0000-01-01')<=?3 ORDER BY s.rowid")?;
                let lots = statement
                    .query_map(params![item_type_id, calc.purity, input.date], |r| {
                        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                    })?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                let mut needed = calc.weight;
                for (lot_id, available) in lots {
                    let used = needed.min(available);
                    if used == 0 {
                        break;
                    }
                    tx.execute(
                        "UPDATE stock_lots SET remaining_weight=remaining_weight-?1 WHERE id=?2",
                        params![used, lot_id],
                    )?;
                    tx.execute(
                        "INSERT INTO stock_allocations VALUES (?1,?2,?3)",
                        params![line_id, lot_id, used],
                    )?;
                    needed -= used;
                }
                ensure!(needed == 0, "Not enough {metal} {name} stock at {}% tunch on this date. Record a purchase or opening stock first.", format_units(calc.purity, 3));
            }
        }
        crate::billing::post_jama(&tx, &input, &details)?;
        if paid > 0 {
            tx.execute("INSERT INTO payments(id,bill_id,amount,date,mode,reference) VALUES (?1,?2,?3,?4,?5,'At posting')", params![id(), input.request_id, paid, input.date, input.payment_mode])?;
        }
        audit(&tx, "bill.posted", &input.request_id, &number)?;
        tx.commit()?;
        Ok(input.request_id)
    }

    pub fn record_payment(&mut self, token: &str, input: PaymentInput) -> Result<()> {
        self.authorize(token)?;
        Uuid::parse_str(&input.request_id)?;
        if self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM payments WHERE id=?1)",
            [&input.request_id],
            |r| r.get::<_, bool>(0),
        )? {
            return Ok(());
        }
        date(&input.date)?;
        payment_mode(&input.mode)?;
        ensure!(
            input.reference.len() <= 200,
            "Reference must be at most 200 characters."
        );
        let amount = parse_units(&input.amount, 2)?;
        ensure!(amount > 0, "Payment must be greater than zero.");
        let tx = self.conn.transaction()?;
        let (total, status, bill_date): (i64, String, String) = tx
            .query_row(
                "SELECT total,status,date FROM bills WHERE id=?1",
                [&input.bill_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?
            .context("Bill not found.")?;
        ensure!(
            status == "posted",
            "A cancelled bill cannot receive payments."
        );
        ensure!(
            input.date >= bill_date,
            "Payment date cannot precede the bill date."
        );
        let paid: i64 = tx.query_row(
            "SELECT COALESCE(SUM(amount),0) FROM payments WHERE bill_id=?1 AND reversed=0",
            [&input.bill_id],
            |r| r.get(0),
        )?;
        ensure!(
            amount <= total - paid,
            "Payment exceeds this bill's outstanding balance."
        );
        tx.execute("INSERT INTO payments(id,bill_id,amount,date,mode,reference) VALUES (?1,?2,?3,?4,?5,?6)", params![input.request_id, input.bill_id, amount, input.date, input.mode, input.reference.trim()])?;
        audit(&tx, "payment.recorded", &input.request_id, &input.bill_id)?;
        tx.commit()?;
        Ok(())
    }

    pub fn void_bill(&mut self, token: &str, bill_id: &str, reason: &str) -> Result<()> {
        self.authorize(token)?;
        let reason = text(reason, "Cancellation reason", 500)?;
        let tx = self.conn.transaction()?;
        let (kind, status): (String, String) = tx
            .query_row(
                "SELECT kind,status FROM bills WHERE id=?1",
                [bill_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .context("Bill not found.")?;
        let document_type: String = tx.query_row(
            "SELECT document_type FROM bills WHERE id=?1",
            [bill_id],
            |r| r.get(0),
        )?;
        ensure!(document_type!="gst","GST bills are preserved as issued. Use a credit/debit-note workflow for corrections; that workflow is not available in this build.");
        if status == "void" {
            return Ok(());
        }
        let used_jama:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM stock_lots s JOIN jama_lines j ON j.id=s.source_jama WHERE j.bill_id=?1 AND s.remaining_weight<>s.original_weight)",[bill_id],|r|r.get(0))?;
        ensure!(
            !used_jama,
            "Jama metal from this bill was used later. Reverse its dependent trades first."
        );
        let jama_allocations=tx.prepare("SELECT a.lot_id,a.weight FROM jama_allocations a JOIN jama_lines j ON j.id=a.jama_id WHERE j.bill_id=?1")?.query_map([bill_id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        for (lot, w) in jama_allocations {
            tx.execute(
                "UPDATE stock_lots SET remaining_weight=remaining_weight+?1 WHERE id=?2",
                params![w, lot],
            )?;
        }
        tx.execute("UPDATE stock_lots SET remaining_weight=0 WHERE source_jama IN (SELECT id FROM jama_lines WHERE bill_id=?1)",[bill_id])?;
        if kind == "purchase" {
            let consumed: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM stock_lots s JOIN bill_lines l ON l.id=s.source_line WHERE l.bill_id=?1 AND s.remaining_weight<>s.original_weight)", [bill_id], |r| r.get(0))?;
            ensure!(
                !consumed,
                "This purchase has stock used by a sale. Reverse the dependent sales first."
            );
            tx.execute("UPDATE stock_lots SET remaining_weight=0 WHERE source_line IN (SELECT id FROM bill_lines WHERE bill_id=?1)", [bill_id])?;
        } else {
            let mut stmt = tx.prepare("SELECT a.lot_id,a.weight FROM stock_allocations a JOIN bill_lines l ON l.id=a.bill_line_id WHERE l.bill_id=?1")?;
            let allocations = stmt
                .query_map([bill_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for (lot_id, weight) in allocations {
                tx.execute(
                    "UPDATE stock_lots SET remaining_weight=remaining_weight+?1 WHERE id=?2",
                    params![weight, lot_id],
                )?;
            }
        }
        tx.execute("UPDATE bills SET status='void' WHERE id=?1", [bill_id])?;
        tx.execute("UPDATE payments SET reversed=1 WHERE bill_id=?1", [bill_id])?;
        audit(&tx, "bill.cancelled", bill_id, &reason)?;
        tx.commit()?;
        Ok(())
    }

    pub fn add_opening_stock(&mut self, token: &str, input: LineInput, note: &str) -> Result<()> {
        self.authorize(token)?;
        let note = text(note, "Opening stock note", 500)?;
        let (weight, purity) = weight_and_purity(&input.weight, &input.purity)?;
        let tx = self.conn.transaction()?;
        ensure!(
            tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM item_types WHERE id=?1 AND active=1)",
                [&input.item_type_id],
                |r| r.get::<_, bool>(0)
            )?,
            "Choose an active item type."
        );
        let lot_id = id();
        tx.execute(
            "INSERT INTO stock_lots(id,item_type_id,source_line,original_weight,remaining_weight,purity,created_at) VALUES (?1,?2,NULL,?3,?3,?4,?5)",
            params![lot_id, input.item_type_id, weight, purity, now()],
        )?;
        audit(
            &tx,
            "stock.opening",
            &lot_id,
            &format!("{} g at {}%: {note}", input.weight, input.purity),
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn snapshot(&self, token: &str) -> Result<Snapshot> {
        self.authorize(token)?;
        let item_types = self
            .conn
            .prepare("SELECT id,metal,name,active FROM item_types ORDER BY metal,name")?
            .query_map([], |r| {
                Ok(ItemType {
                    id: r.get(0)?,
                    metal: r.get(1)?,
                    name: r.get(2)?,
                    active: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let rates = self
            .conn
            .prepare("SELECT id,metal,date,amount,created_at FROM rates ORDER BY rowid DESC")?
            .query_map([], |r| {
                Ok(Rate {
                    id: r.get(0)?,
                    metal: r.get(1)?,
                    date: r.get(2)?,
                    amount: format_units(r.get(3)?, 2),
                    created_at: r.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let party_ids = self
            .conn
            .prepare("SELECT id FROM parties ORDER BY name")?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let parties = party_ids
            .iter()
            .map(|id| self.party_profile(id))
            .collect::<Result<Vec<_>>>()?;
        let mut bills = self.conn.prepare("SELECT b.id,b.number,b.kind,b.date,b.party_id,p.name,b.total,COALESCE((SELECT SUM(amount) FROM payments WHERE bill_id=b.id AND reversed=0),0),b.status,b.note,b.created_at,b.document_type,b.details FROM bills b JOIN parties p ON p.id=b.party_id ORDER BY b.rowid DESC")?.query_map([], |r| Ok(Bill { id: r.get(0)?, number: r.get(1)?, kind: r.get(2)?, date: r.get(3)?, party_id: r.get(4)?, party_name: r.get(5)?, total: format_units(r.get(6)?, 2), paid: format_units(r.get(7)?, 2), status: r.get(8)?, note: r.get(9)?, created_at: r.get(10)?, document_type:r.get(11)?,details:BillDetails::default(),lines: vec![] }))?.collect::<rusqlite::Result<Vec<_>>>()?;
        for bill in &mut bills {
            let encoded: String =
                self.conn
                    .query_row("SELECT details FROM bills WHERE id=?1", [&bill.id], |r| {
                        r.get(0)
                    })?;
            bill.details = serde_json::from_str(&encoded)?;
            if let Some(party) = &bill.details.party {
                bill.party_name = party.name.clone();
            }
            bill.lines = self.conn.prepare("SELECT id,item_type_id,item_name,metal,weight,purity,fine,rate,value FROM bill_lines WHERE bill_id=?1 ORDER BY rowid")?.query_map([&bill.id], |r| Ok(BillLine { id: r.get(0)?, item_type_id: r.get(1)?, item_name: r.get(2)?, metal: r.get(3)?, weight: format_units(r.get(4)?, 3), purity: format_units(r.get(5)?, 3), fine_weight: format_units(r.get(6)?, 8), rate: format_units(r.get(7)?, 2), value: format_units(r.get(8)?, 2) }))?.collect::<rusqlite::Result<Vec<_>>>()?;
        }
        let payments = self.conn.prepare("SELECT pay.id,pay.bill_id,b.number,p.name,b.kind,pay.amount,pay.date,pay.mode,pay.reference,pay.reversed FROM payments pay JOIN bills b ON b.id=pay.bill_id JOIN parties p ON p.id=b.party_id ORDER BY pay.rowid DESC")?.query_map([], |r| Ok(Payment { id: r.get(0)?, bill_id: r.get(1)?, bill_number: r.get(2)?, party_name: r.get(3)?, kind: r.get(4)?, amount: format_units(r.get(5)?, 2), date: r.get(6)?, mode: r.get(7)?, reference: r.get(8)?, reversed: r.get(9)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut stock = self.conn.prepare("SELECT t.id,t.name,t.metal,s.purity,SUM(s.remaining_weight),SUM(s.remaining_weight*s.purity) FROM stock_lots s JOIN item_types t ON t.id=s.item_type_id WHERE s.remaining_weight>0 GROUP BY t.id,s.purity ORDER BY t.metal,t.name,s.purity DESC")?.query_map([], |r| Ok(Stock { item_type_id: r.get(0)?, item_name: r.get(1)?, metal: r.get(2)?, purity: format_units(r.get(3)?, 3), weight: format_units(r.get(4)?, 3), fine_weight: format_units(r.get(5)?, 8), sources: Vec::new() }))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let bill_map: std::collections::HashMap<_, _> =
            bills.iter().map(|bill| (bill.id.as_str(), bill)).collect();
        let stock_indices: std::collections::HashMap<_, _> = stock
            .iter()
            .enumerate()
            .map(|(index, item)| ((item.item_type_id.clone(), item.purity.clone()), index))
            .collect();
        let mut statement = self.conn.prepare("SELECT s.id,s.item_type_id,s.purity,s.original_weight,s.remaining_weight,s.created_at,COALESCE(bl.bill_id,j.bill_id),s.source_line IS NOT NULL,s.source_jama IS NOT NULL FROM stock_lots s LEFT JOIN bill_lines bl ON bl.id=s.source_line LEFT JOIN jama_lines j ON j.id=s.source_jama WHERE s.remaining_weight>0 ORDER BY s.rowid")?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            let item_id: String = row.get(1)?;
            let purity: i64 = row.get(2)?;
            let remaining: i64 = row.get(4)?;
            let bill_id: Option<String> = row.get(6)?;
            let bill = bill_id.as_deref().and_then(|id| bill_map.get(id));
            let source = StockSource {
                id: row.get(0)?,
                source: if row.get::<_, bool>(7)? {
                    "purchase"
                } else if row.get::<_, bool>(8)? {
                    "jama"
                } else {
                    "opening"
                }
                .into(),
                bill_number: bill.map(|bill| bill.number.clone()),
                supplier_invoice_number: bill
                    .and_then(|bill| bill.details.tax.as_ref())
                    .map(|tax| tax.supplier_invoice_number.clone())
                    .unwrap_or_default(),
                party_name: bill.map(|bill| bill.party_name.clone()).unwrap_or_default(),
                date: bill.map(|bill| bill.date.clone()),
                bill_id,
                created_at: row.get(5)?,
                original_weight: format_units(row.get(3)?, 3),
                remaining_weight: format_units(remaining, 3),
                fine_weight: format_units(remaining * purity, 8),
            };
            if let Some(index) = stock_indices.get(&(item_id, format_units(purity, 3))) {
                stock[*index].sources.push(source);
            }
        }
        let backups = self.conn.prepare("SELECT id,created_at,path,kind,encrypted FROM backups ORDER BY rowid DESC LIMIT 100")?.query_map([], |r| Ok(Backup { id: r.get(0)?, created_at: r.get(1)?, path: r.get(2)?, kind: r.get(3)?, encrypted: r.get(4)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Snapshot {
            shop: self.shop()?,
            cash_opening: self.cash_opening()?,
            expenses: self.expenses()?,
            item_types,
            rates,
            parties,
            bills,
            payments,
            stock,
            backups,
        })
    }

    pub fn local_backup_due(&self) -> Result<bool> {
        self.local_backup_due_at(Utc::now())
    }

    fn local_backup_due_at(&self, current: chrono::DateTime<Utc>) -> Result<bool> {
        if !self.boot()?.initialized {
            return Ok(false);
        }
        let latest: Option<String> = self
            .conn
            .query_row(
                "SELECT created_at FROM backups WHERE kind='local' ORDER BY rowid DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        Ok(match latest {
            Some(value) => chrono::DateTime::parse_from_rfc3339(&value)
                .map(|time| current - time.with_timezone(&Utc) >= chrono::Duration::hours(3))
                .unwrap_or(true),
            None => true,
        })
    }
}

/// Additive schema upgrade shared by app startup and restoration of v1 archives.
pub(crate) fn migrate_v2(conn: &Connection) -> Result<()> {
    conn.execute_batch(&format!(
        "BEGIN IMMEDIATE; {} COMMIT;",
        include_str!("migration_v2.sql")
    ))?;
    Ok(())
}

/// Version 3 adds cash-settled rough bills. The version guard prevents older
/// executables from treating their pricing fine grams as a second metal debt.
pub(crate) fn migrate_v3(conn: &Connection) -> Result<()> {
    conn.execute_batch("BEGIN IMMEDIATE; PRAGMA user_version=3; COMMIT;")?;
    Ok(())
}

pub(crate) fn migrate_v4(conn: &Connection) -> Result<()> {
    conn.execute_batch(&format!(
        "BEGIN IMMEDIATE; {} COMMIT;",
        include_str!("migration_v4.sql")
    ))?;
    Ok(())
}

pub(crate) fn migrate_v5(conn: &Connection) -> Result<()> {
    conn.execute_batch(&format!(
        "BEGIN IMMEDIATE; {} COMMIT;",
        include_str!("migration_v5.sql")
    ))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn automatic_local_backup_is_due_at_three_hours_and_not_one_hour() {
        let root = tempfile::tempdir().unwrap();
        let mut db = Database::open(root.path()).unwrap();
        let current = chrono::DateTime::parse_from_rfc3339("2026-11-08T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert!(!db.local_backup_due_at(current).unwrap());
        db.setup("Backup schedule", "owner", "local-password-123")
            .unwrap();
        assert!(db.local_backup_due_at(current).unwrap());
        db.conn
            .execute(
                "INSERT INTO backups VALUES ('local',?1,'snapshot.sqlite3','local',0)",
                [current.to_rfc3339()],
            )
            .unwrap();
        for seconds in [0, 3600, 10799, 10800, 10801] {
            let created = current - chrono::Duration::seconds(seconds);
            db.conn
                .execute(
                    "UPDATE backups SET created_at=?1 WHERE id='local'",
                    [created.to_rfc3339()],
                )
                .unwrap();
            assert_eq!(
                db.local_backup_due_at(current).unwrap(),
                seconds >= 10800,
                "elapsed seconds: {seconds}"
            );
        }
        // A later USB export does not postpone the local snapshot schedule.
        db.conn
            .execute(
                "INSERT INTO backups VALUES ('export',?1,'usb.karivo','export',1)",
                [current.to_rfc3339()],
            )
            .unwrap();
        assert!(db.local_backup_due_at(current).unwrap());
        db.conn
            .execute(
                "UPDATE backups SET created_at='unknown' WHERE id='local'",
                [],
            )
            .unwrap();
        assert!(db.local_backup_due_at(current).unwrap());
        db.conn
            .execute(
                "UPDATE backups SET created_at=?1 WHERE id='local'",
                [(current + chrono::Duration::minutes(1)).to_rfc3339()],
            )
            .unwrap();
        assert!(!db.local_backup_due_at(current).unwrap());
    }
}
