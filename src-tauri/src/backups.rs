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
        (1..=2).contains(&version),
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
    if version == 2 {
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
    let tax_column = if version == 2 { "b.tax_total" } else { "0" };
    let inconsistent: bool = db.query_row(&format!("SELECT EXISTS(SELECT 1 FROM bills b WHERE b.total-{tax_column}<>(SELECT COALESCE(SUM(value),0) FROM bill_lines WHERE bill_id=b.id) OR (SELECT COALESCE(SUM(amount),0) FROM payments WHERE bill_id=b.id AND reversed=0)>b.total)"), [], |r| r.get(0))?;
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
        // Retain 48 successful local snapshots. Only delete files under our own
        // backup directory; restored history can contain paths from another PC.
        let stale = self.conn.prepare("SELECT id,path FROM backups WHERE kind='local' ORDER BY rowid DESC LIMIT -1 OFFSET 48")?.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        for (backup_id, path) in stale {
            let path = Path::new(&path);
            if path.parent() == Some(directory.as_path()) && path.is_file() {
                fs::remove_file(path)?;
            }
            self.conn
                .execute("DELETE FROM backups WHERE id=?1", [backup_id])?;
        }
        Ok(())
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
            2
        );
    }
}
