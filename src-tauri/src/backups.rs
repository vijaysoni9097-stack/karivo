use crate::database::{audit, id, now, Database};
use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use anyhow::{ensure, Context, Result};
use argon2::Argon2;
use rand::{rngs::OsRng, RngCore};
use rusqlite::{backup::Backup as SqliteBackup, params, Connection, OpenFlags};
use std::{fs, io::Write, path::Path, time::Duration};
use tempfile::NamedTempFile;

const MAGIC: &[u8; 8] = b"KARIVO01";
const MAX_BACKUP: u64 = 256 * 1024 * 1024;

fn validate_database(path: &Path) -> Result<()> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF;")?;
    let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    ensure!(
        (1..=5).contains(&version),
        "This backup uses an unsupported database version."
    );
    let integrity: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    ensure!(integrity == "ok", "The backup database is damaged.");
    let foreign_key_errors = db
        .prepare("PRAGMA foreign_key_check")?
        .query_map([], |_| Ok(()))?
        .count();
    ensure!(
        foreign_key_errors == 0,
        "The backup contains broken record relationships."
    );
    for table in [
        "shop",
        "users",
        "item_types",
        "rates",
        "parties",
        "bills",
        "bill_lines",
        "stock_lots",
        "stock_allocations",
        "payments",
        "audit",
        "backups",
    ] {
        db.prepare(&format!("SELECT * FROM {table} LIMIT 0"))?;
    }
    if version >= 5 {
        let mut statement = db.prepare("SELECT request_id,date,category,amount,mode,payee,note,created_at,cancelled_at,cancellation_reason FROM expenses")?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            uuid::Uuid::parse_str(&row.get::<_, String>(0)?)?;
            let date: String = row.get(1)?;
            ensure!(
                date.len() == 10,
                "The backup contains an invalid expense date."
            );
            chrono::NaiveDate::parse_from_str(&date, "%Y-%m-%d")?;
            crate::database::text(&row.get::<_, String>(2)?, "Expense category", 80)?;
            ensure!(
                (1..=1_000_000_000_000_000_i64).contains(&row.get::<_, i64>(3)?),
                "The backup contains an invalid expense amount."
            );
            ensure!(
                ["cash", "bank", "upi", "card", "other"]
                    .contains(&row.get::<_, String>(4)?.as_str()),
                "The backup contains an invalid expense payment mode."
            );
            for (index, label, max) in [
                (5, "Paid to", 120),
                (6, "Expense notes", 500),
                (9, "Cancellation reason", 300),
            ] {
                let value: String = row.get(index)?;
                if !value.is_empty() {
                    crate::database::text(&value, label, max)?;
                }
            }
            chrono::DateTime::parse_from_rfc3339(&row.get::<_, String>(7)?)?;
            let cancelled: Option<String> = row.get(8)?;
            let reason: String = row.get(9)?;
            ensure!(
                cancelled.is_some() != reason.is_empty(),
                "The backup contains an incomplete expense cancellation."
            );
            if let Some(cancelled) = cancelled {
                chrono::DateTime::parse_from_rfc3339(&cancelled)?;
            }
        }
    }
    if version >= 4 {
        let mut statement = db.prepare("SELECT amount,date,created_at FROM cash_opening")?;
        let opening = statement
            .query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        ensure!(
            opening.len() <= 1,
            "The backup has multiple opening cash records."
        );
        for (amount, date, created) in opening {
            ensure!(
                (0..=1_000_000_000_000_000).contains(&amount) && date.len() == 10,
                "The backup contains invalid opening cash."
            );
            chrono::NaiveDate::parse_from_str(&date, "%Y-%m-%d")?;
            chrono::DateTime::parse_from_rfc3339(&created)?;
        }
    }
    if version >= 2 {
        db.prepare("SELECT * FROM jama_lines LIMIT 0")?;
        db.prepare("SELECT * FROM jama_allocations LIMIT 0")?;
        let documents = db
            .prepare("SELECT details FROM bills")?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for encoded in documents {
            serde_json::from_str::<crate::models::BillDetails>(&encoded)
                .context("The backup contains unreadable invoice details.")?;
        }
    }
    ensure!(
        db.query_row("SELECT COUNT(*) FROM shop WHERE id=1", [], |r| r
            .get::<_, i64>(0))?
            == 1,
        "The backup has no shop identity."
    );
    ensure!(
        db.query_row("SELECT COUNT(*) FROM users WHERE id=1", [], |r| r
            .get::<_, i64>(0))?
            == 1,
        "The backup has no owner account."
    );
    let tax_column = if version >= 2 { "b.tax_total" } else { "0" };
    let detail_column = if version >= 2 { "b.details" } else { "'{}'" };
    let mut bills = db.prepare(&format!("SELECT b.total,{tax_column},(SELECT COALESCE(SUM(value),0) FROM bill_lines WHERE bill_id=b.id),{detail_column} FROM bills b"))?;
    let rows = bills.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, String>(3)?,
        ))
    })?;
    for row in rows {
        let (total, tax, base, encoded) = row?;
        let details: crate::models::BillDetails = serde_json::from_str(&encoded)?;
        let expected = if let Some(cash) = details
            .rough
            .as_ref()
            .and_then(|r| r.cash_settlement.as_ref())
        {
            ensure!(
                version >= 3
                    && tax == 0
                    && crate::calculations::parse_units(&cash.base_cash, 2)? == base
                    && crate::calculations::parse_units(&cash.total_cash, 2)? == total,
                "The backup contains inconsistent cash-settlement details."
            );
            let badla = crate::calculations::parse_units(&cash.badla_cash, 2)?;
            let jama = crate::calculations::parse_units(&cash.jama_cash, 2)?;
            base.checked_add(badla)
                .and_then(|v| v.checked_sub(jama))
                .context("The backup cash value is too large.")?
        } else {
            base.checked_add(tax)
                .context("The backup bill value is too large.")?
        };
        ensure!(
            expected == total,
            "The backup contains inconsistent bill balances."
        );
    }
    let inconsistent: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM bills b WHERE (SELECT COALESCE(SUM(amount),0) FROM payments WHERE bill_id=b.id AND reversed=0)>b.total)", [], |r| r.get(0))?;
    ensure!(
        !inconsistent,
        "The backup contains inconsistent bill balances."
    );
    Ok(())
}

fn encrypt(bytes: &[u8], password: &str) -> Result<Vec<u8>> {
    ensure!(
        password.len() >= 12 && password.len() <= 256,
        "Use a backup passphrase between 12 and 256 characters."
    );
    let mut salt = [0_u8; 16];
    let mut nonce = [0_u8; 12];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce);
    let mut key = [0_u8; 32];
    Argon2::default()
        .hash_password_into(password.as_bytes(), &salt, &mut key)
        .map_err(|_| anyhow::anyhow!("Could not protect the backup."))?;
    let mut header = MAGIC.to_vec();
    header.extend_from_slice(&salt);
    header.extend_from_slice(&nonce);
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| anyhow::anyhow!("Could not protect the backup."))?;
    let encrypted = cipher
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: bytes,
                aad: &header,
            },
        )
        .map_err(|_| anyhow::anyhow!("Could not encrypt the backup."))?;
    header.extend(encrypted);
    Ok(header)
}

fn decrypt(bytes: &[u8], password: &str) -> Result<Vec<u8>> {
    ensure!(
        password.len() <= 256 && bytes.len() >= 52 && &bytes[..8] == MAGIC,
        "Choose a valid Karivo encrypted backup."
    );
    let mut key = [0_u8; 32];
    Argon2::default()
        .hash_password_into(password.as_bytes(), &bytes[8..24], &mut key)
        .map_err(|_| anyhow::anyhow!("Could not read the backup."))?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| anyhow::anyhow!("Could not read the backup."))?;
    cipher
        .decrypt(
            Nonce::from_slice(&bytes[24..36]),
            Payload {
                msg: &bytes[36..],
                aad: &bytes[..36],
            },
        )
        .map_err(|_| {
            anyhow::anyhow!("Incorrect passphrase or damaged backup. No records were changed.")
        })
}

impl Database {
    fn snapshot_file(&self, destination: &Path) -> Result<()> {
        let mut target = Connection::open(destination)?;
        SqliteBackup::new(&self.conn, &mut target)?.run_to_completion(
            100,
            Duration::from_millis(5),
            None,
        )?;
        drop(target);
        validate_database(destination)?;
        Ok(())
    }

    pub fn create_local_backup(&mut self) -> Result<()> {
        ensure!(
            self.boot()?.initialized,
            "Set up the shop before backing up."
        );
        let directory = self.root.join("backups");
        fs::create_dir_all(&directory)?;
        let temp = NamedTempFile::new_in(&directory)?;
        self.snapshot_file(temp.path())?;
        temp.as_file().sync_all()?;
        let backup_id = id();
        let path = directory.join(format!(
            "karivo-{}-{backup_id}.sqlite3",
            chrono::Utc::now().format("%Y%m%d-%H%M%S")
        ));
        temp.persist_noclobber(&path)?;
        self.conn.execute(
            "INSERT INTO backups VALUES (?1,?2,?3,'local',0)",
            params![backup_id, now(), path.to_string_lossy()],
        )?;
        self.prune_local_backups()?;
        Ok(())
    }

    pub fn prune_local_backups(&mut self) -> Result<usize> {
        self.prune_local_backups_at(chrono::Utc::now())
    }

    fn prune_local_backups_at(&mut self, current: chrono::DateTime<chrono::Utc>) -> Result<usize> {
        let cutoff = current - chrono::Duration::hours(48);
        let directory = self.root.join("backups");
        if !fs::symlink_metadata(&directory).is_ok_and(|meta| meta.file_type().is_dir()) {
            return Ok(0);
        }
        let rows = self
            .conn
            .prepare("SELECT id,created_at,path FROM backups WHERE kind='local'")?
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let rows = rows
            .into_iter()
            .filter_map(|(id, created, path)| {
                // Preserve malformed dates rather than guessing whether to delete.
                chrono::DateTime::parse_from_rfc3339(&created)
                    .ok()
                    .map(|created| {
                        (
                            id,
                            created.with_timezone(&chrono::Utc),
                            std::path::PathBuf::from(path),
                        )
                    })
            })
            .collect::<Vec<_>>();
        if !rows.iter().any(|(_, created, _)| *created < cutoff) {
            return Ok(0);
        }
        let owned_file = |id: &str, path: &Path| {
            path.parent() == Some(directory.as_path())
                && uuid::Uuid::parse_str(id).is_ok()
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| {
                        name.starts_with("karivo-") && name.ends_with(&format!("-{id}.sqlite3"))
                    })
                && fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_file())
        };
        // Never remove the only recovery point after an offline period or a
        // failed backup. A verified snapshot inside the window must exist first.
        let fresh_exists = rows.iter().any(|(id, created, path)| {
            *created >= cutoff
                && *created <= current
                && owned_file(id, path)
                && validate_database(path).is_ok()
        });
        if !fresh_exists {
            return Ok(0);
        }
        let mut removed = 0;
        for (id, created, path) in rows {
            if created >= cutoff {
                continue;
            }
            // Restored history can reference another computer or a USB folder.
            // Never follow symlinks or delete those external files.
            if owned_file(&id, &path) {
                fs::remove_file(&path).context("Could not remove an expired local snapshot.")?;
            }
            self.conn
                .execute("DELETE FROM backups WHERE id=?1 AND kind='local'", [&id])?;
            removed += 1;
        }
        Ok(removed)
    }

    pub(crate) fn drive_snapshot(&self, password: &str) -> Result<Vec<u8>> {
        let temp = NamedTempFile::new_in(&self.root)?;
        self.snapshot_file(temp.path())?;
        ensure!(fs::metadata(temp.path())?.len() <= MAX_BACKUP, "This database exceeds the 256 MB backup limit.");
        let original = fs::read(temp.path())?;
        let encrypted = encrypt(&original, password)?;
        ensure!(decrypt(&encrypted, password)? == original, "Backup verification failed.");
        Ok(encrypted)
    }

    pub fn manual_local_backup(&mut self, token: &str) -> Result<()> {
        self.authorize(token)?;
        self.create_local_backup()
    }

    pub fn export_backup(&mut self, token: &str, destination: &Path, password: &str) -> Result<()> {
        self.authorize(token)?;
        let temp = NamedTempFile::new_in(&self.root)?;
        self.snapshot_file(temp.path())?;
        ensure!(
            fs::metadata(temp.path())?.len() <= MAX_BACKUP,
            "This database exceeds the 256 MB backup limit of this build."
        );
        let encrypted = encrypt(&fs::read(temp.path())?, password)?;
        // Read-back verification checks authentication before a file is offered
        // as a successful backup. Destination replacement is never implicit.
        ensure!(
            decrypt(&encrypted, password)? == fs::read(temp.path())?,
            "Backup verification failed."
        );
        let parent = destination
            .parent()
            .context("Choose a backup destination.")?;
        let mut output = NamedTempFile::new_in(parent)?;
        output.write_all(&encrypted)?;
        output.as_file().sync_all()?;
        ensure!(
            fs::read(output.path())? == encrypted,
            "Backup write verification failed."
        );
        output
            .persist_noclobber(destination)
            .context("Could not save backup. Choose a new filename and check free space.")?;
        self.conn.execute(
            "INSERT INTO backups VALUES (?1,?2,?3,'export',1)",
            params![id(), now(), destination.to_string_lossy()],
        )?;
        Ok(())
    }

    pub fn restore_backup(
        &mut self,
        token: Option<&str>,
        source: &Path,
        password: &str,
        confirmation: &str,
    ) -> Result<()> {
        ensure!(
            confirmation == "RESTORE",
            "Type RESTORE to confirm replacing current records."
        );
        if self.boot()?.initialized {
            self.authorize(token.unwrap_or(""))?;
        }
        ensure!(
            fs::metadata(source)?.len() <= MAX_BACKUP + 64,
            "The selected backup is too large."
        );
        let bytes = decrypt(&fs::read(source)?, password)?;
        let mut temporary = NamedTempFile::new_in(&self.root)?;
        temporary.write_all(&bytes)?;
        temporary.as_file().sync_all()?;
        self.replace_from_snapshot(temporary.path())
    }

    pub fn restore_local_snapshot(
        &mut self,
        token: &str,
        backup_id: &str,
        confirmation: &str,
    ) -> Result<()> {
        self.authorize(token)?;
        ensure!(
            confirmation == "RESTORE",
            "Type RESTORE to confirm replacing current records."
        );
        let stored: String = self
            .conn
            .query_row(
                "SELECT path FROM backups WHERE id=?1 AND kind='local'",
                [backup_id],
                |r| r.get(0),
            )
            .context("Local snapshot not found.")?;
        let source =
            fs::canonicalize(stored).context("This local snapshot is missing on this computer.")?;
        let directory = fs::canonicalize(self.root.join("backups"))?;
        ensure!(
            source.parent() == Some(directory.as_path()),
            "Choose a snapshot created on this computer."
        );
        ensure!(
            fs::metadata(&source)?.len() <= MAX_BACKUP,
            "The snapshot is too large for this build."
        );
        let temporary = NamedTempFile::new_in(&self.root)?;
        fs::copy(source, temporary.path())?;
        self.replace_from_snapshot(temporary.path())
    }

    fn replace_from_snapshot(&mut self, source: &Path) -> Result<()> {
        validate_database(source)?;
        {
            let staging = Connection::open(source)?;
            let version: i64 = staging.pragma_query_value(None, "user_version", |r| r.get(0))?;
            if version == 1 {
                crate::database::migrate_v2(&staging)?;
            }
            if version <= 2 {
                crate::database::migrate_v3(&staging)?;
            }
            if version <= 3 {
                crate::database::migrate_v4(&staging)?;
            }
            if version <= 4 {
                crate::database::migrate_v5(&staging)?;
            }
        }
        let safety: Option<(String, String, String)> = if self.boot()?.initialized {
            self.create_local_backup()?;
            Some(self.conn.query_row("SELECT id,created_at,path FROM backups WHERE kind='local' ORDER BY rowid DESC LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?)
        } else {
            None
        };
        let validated = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        SqliteBackup::new(&validated, &mut self.conn)?.run_to_completion(
            100,
            Duration::from_millis(5),
            None,
        )?;
        self.conn.execute_batch(
            "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;",
        )?;
        self.clear_session();
        if let Some((backup_id, created_at, path)) = safety {
            self.conn.execute(
                "INSERT OR IGNORE INTO backups VALUES (?1,?2,?3,'local',0)",
                params![backup_id, created_at, path],
            )?;
        }
        audit(
            &self.conn,
            "backup.restored",
            "1",
            "Validated backup restored; sign-in required",
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn archived_snapshot(
        db: &Database,
        source: &Path,
        directory: &Path,
        created: chrono::DateTime<chrono::Utc>,
        kind: &str,
    ) -> std::path::PathBuf {
        fs::create_dir_all(directory).unwrap();
        let backup_id = id();
        let path = directory.join(format!(
            "karivo-{}-{backup_id}.sqlite3",
            created.format("%Y%m%d-%H%M%S")
        ));
        fs::copy(source, &path).unwrap();
        db.conn
            .execute(
                "INSERT INTO backups VALUES (?1,?2,?3,?4,0)",
                params![
                    backup_id,
                    created.to_rfc3339(),
                    path.to_string_lossy(),
                    kind
                ],
            )
            .unwrap();
        path
    }
    fn retention_fixture() -> (tempfile::TempDir, Database, std::path::PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let mut db = Database::open(root.path()).unwrap();
        db.setup("Retention shop", "owner", "local-password-123")
            .unwrap();
        db.create_local_backup().unwrap();
        let source: String = db
            .conn
            .query_row(
                "SELECT path FROM backups WHERE kind='local' LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        (root, db, source.into())
    }
    #[test]
    fn local_retention_uses_elapsed_48_hours_not_row_count_or_insertion_order() {
        let (_root, mut db, source) = retention_fixture();
        let current = chrono::Utc::now() + chrono::Duration::seconds(1);
        let directory = db.root.join("backups");
        let boundary = archived_snapshot(
            &db,
            &source,
            &directory,
            current - chrono::Duration::hours(48),
            "local",
        );
        let recent = archived_snapshot(
            &db,
            &source,
            &directory,
            current - chrono::Duration::hours(47),
            "local",
        );
        for minute in 1..=50 {
            archived_snapshot(
                &db,
                &source,
                &directory,
                current - chrono::Duration::minutes(minute),
                "local",
            );
        }
        // Insert the expired record last; row order must not make it "recent".
        let old = archived_snapshot(
            &db,
            &source,
            &directory,
            current - chrono::Duration::hours(49),
            "local",
        );
        assert_eq!(db.prune_local_backups_at(current).unwrap(), 1);
        assert!(!old.exists());
        assert!(boundary.exists() && recent.exists() && source.exists());
        assert_eq!(
            db.conn
                .query_row("SELECT COUNT(*) FROM backups WHERE kind='local'", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            53
        );
    }
    #[test]
    fn local_retention_waits_for_a_verified_recent_recovery_point() {
        let (_root, mut db, source) = retention_fixture();
        let current = chrono::Utc::now() + chrono::Duration::seconds(1);
        let old = archived_snapshot(
            &db,
            &source,
            &db.root.join("backups"),
            current - chrono::Duration::hours(49),
            "local",
        );
        fs::write(&source, b"damaged recent snapshot").unwrap();
        assert_eq!(db.prune_local_backups_at(current).unwrap(), 0);
        assert!(old.exists());
        fs::copy(&old, &source).unwrap();
        assert_eq!(db.prune_local_backups_at(current).unwrap(), 1);
        assert!(!old.exists());
        assert!(source.exists());
    }
    #[test]
    fn local_retention_preserves_exports_external_files_migration_copies_and_unknown_dates() {
        let (root, mut db, source) = retention_fixture();
        let current = chrono::Utc::now() + chrono::Duration::seconds(1);
        let old_date = current - chrono::Duration::hours(72);
        let external = archived_snapshot(&db, &source, &root.path().join("usb"), old_date, "local");
        let exported =
            archived_snapshot(&db, &source, &db.root.join("backups"), old_date, "export");
        let migration = db.root.join("before-v3-recovery.sqlite3");
        fs::copy(&source, &migration).unwrap();
        let unknown = archived_snapshot(&db, &source, &db.root.join("backups"), old_date, "local");
        db.conn
            .execute(
                "UPDATE backups SET created_at='unknown' WHERE path=?1",
                [unknown.to_string_lossy()],
            )
            .unwrap();
        assert_eq!(db.prune_local_backups_at(current).unwrap(), 1);
        assert!(external.exists() && exported.exists() && migration.exists() && unknown.exists());
        assert_eq!(
            db.conn
                .query_row(
                    "SELECT COUNT(*) FROM backups WHERE kind='export'",
                    [],
                    |r| r.get::<_, i64>(0)
                )
                .unwrap(),
            1
        );
    }
    #[cfg(unix)]
    #[test]
    fn local_retention_never_follows_snapshot_symlinks() {
        let (root, mut db, source) = retention_fixture();
        let current = chrono::Utc::now() + chrono::Duration::seconds(1);
        let old = archived_snapshot(
            &db,
            &source,
            &db.root.join("backups"),
            current - chrono::Duration::hours(72),
            "local",
        );
        let protected = root.path().join("external-original.sqlite3");
        fs::rename(&old, &protected).unwrap();
        std::os::unix::fs::symlink(&protected, &old).unwrap();
        assert_eq!(db.prune_local_backups_at(current).unwrap(), 1);
        assert!(protected.exists() && old.is_symlink());
    }
    #[test]
    fn encrypted_archive_rejects_wrong_password_and_tampering() {
        let password = "a long recovery passphrase";
        let mut encrypted = encrypt(b"precious shop records", password).unwrap();
        assert_eq!(
            decrypt(&encrypted, password).unwrap(),
            b"precious shop records"
        );
        assert!(decrypt(&encrypted, "wrong password").is_err());
        let last = encrypted.len() - 1;
        encrypted[last] ^= 1;
        assert!(decrypt(&encrypted, password).is_err());
    }
    #[test]
    fn version_one_encrypted_archive_is_upgraded_before_restoring() {
        let directory = tempfile::tempdir().unwrap();
        let mut current = Database::open(&directory.path().join("current")).unwrap();
        current
            .setup("Original shop", "owner", "local-password-123")
            .unwrap();
        let hash: String = current
            .conn
            .query_row("SELECT password_hash FROM users WHERE id=1", [], |r| {
                r.get(0)
            })
            .unwrap();
        let legacy_file = directory.path().join("legacy.sqlite3");
        let legacy = Connection::open(&legacy_file).unwrap();
        legacy.execute_batch(include_str!("schema.sql")).unwrap();
        legacy
            .execute(
                "INSERT INTO shop(id,name,owner) VALUES (1,'Old archive shop','owner')",
                [],
            )
            .unwrap();
        legacy
            .execute("INSERT INTO users VALUES (1,'owner',?1)", [hash])
            .unwrap();
        drop(legacy);
        let encrypted = encrypt(
            &fs::read(&legacy_file).unwrap(),
            "portable archive recovery",
        )
        .unwrap();
        let archive = directory.path().join("legacy.karivo");
        fs::write(&archive, encrypted).unwrap();
        let mut restored = Database::open(&directory.path().join("restored")).unwrap();
        restored
            .restore_backup(None, &archive, "portable archive recovery", "RESTORE")
            .unwrap();
        let session = restored.login("owner", "local-password-123").unwrap();
        let snapshot = restored.snapshot(&session.token).unwrap();
        assert_eq!(snapshot.shop.name, "Old archive shop");
        assert_eq!(snapshot.shop.address, "");
        assert_eq!(
            restored
                .conn
                .pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                .unwrap(),
            5
        );
    }
}
