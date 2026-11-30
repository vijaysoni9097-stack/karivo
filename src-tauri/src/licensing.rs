//! Offline, installation-bound licenses. Private signing keys never enter the app.
//! This storage is deliberately separate from the backed-up business database.
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{DateTime, Duration, Months, Utc};
use rsa::{
    pkcs8::DecodePublicKey,
    pss::{Signature, VerifyingKey},
    signature::Verifier,
    traits::PublicKeyParts,
    RsaPublicKey,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, path::Path, time::Duration as StdDuration};
use uuid::Uuid;

pub const PUBLIC_KEY: &str = include_str!("../licensing/public_key.pem");
pub const MAX_LICENSE_BYTES: usize = 16 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LicensePayload {
    pub schema_version: u32,
    pub product: String,
    pub license_id: String,
    pub customer_name: String,
    pub installation_id: String,
    pub issued_at_utc: DateTime<Utc>,
    pub valid_from_utc: DateTime<Utc>,
    pub expires_at_utc: DateTime<Utc>,
}

/// The signature covers the exact decoded payload bytes, avoiding JSON
/// reserialization differences between Python and Rust.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SignedLicense {
    payload: String,
    signature: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseStatus {
    pub state: String,
    pub installation_id: String,
    pub customer_name: Option<String>,
    pub license_id: Option<String>,
    pub valid_from_utc: Option<DateTime<Utc>>,
    pub expires_at_utc: Option<DateTime<Utc>>,
    pub days_remaining: i64,
    pub can_read: bool,
    pub can_write: bool,
    pub message: String,
}

#[derive(Clone, Copy)]
pub enum Access {
    Read,
    Write,
}

pub struct LicenseManager {
    pub(crate) conn: Connection,
    pub(crate) public_key: RsaPublicKey,
    pub(crate) machine_hash: String,
}

pub fn valid_installation_id(value: &str) -> bool {
    value.len() == 71
        && value.starts_with("KARIVO-")
        && value.as_bytes()[7..]
            .iter()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
}

pub fn verify_license(bytes: &[u8], public_key: &RsaPublicKey) -> Result<LicensePayload> {
    ensure!(
        !bytes.is_empty() && bytes.len() <= MAX_LICENSE_BYTES,
        "Choose a Karivo license file no larger than 16 KB."
    );
    let value: serde_json::Value = serde_json::from_slice(bytes).context(
        "Choose the original .karivo-license.json file created by the Karivo license generator.",
    )?;
    ensure!(
        !value.get("payload").is_some_and(serde_json::Value::is_object),
        "This file uses HisabPro or another product's license format. Generate a Karivo license with create_karivo_license.py using this installation's KARIVO- computer ID."
    );
    ensure!(
        value.get("product").and_then(serde_json::Value::as_str) != Some("karivo"),
        "This is an activation request, not an activation license. Give the request to the issuer, then import the generated .karivo-license.json file."
    );
    let envelope: SignedLicense = serde_json::from_value(value).context(
        "Choose the original .karivo-license.json file created by the Karivo license generator.",
    )?;
    let payload = STANDARD
        .decode(&envelope.payload)
        .context("The license payload is malformed.")?;
    ensure!(payload.len() <= 8192, "The license payload is too large.");
    let raw_signature = STANDARD
        .decode(&envelope.signature)
        .context("The license signature is malformed.")?;
    ensure!(
        raw_signature.len() == public_key.size(),
        "The license signature has an invalid length."
    );
    let signature = Signature::try_from(raw_signature.as_slice())
        .context("The license signature is malformed.")?;
    VerifyingKey::<Sha256>::new_with_salt_len(public_key.clone(), 32)
        .verify(&payload, &signature)
        .context(
            "This license signature is invalid. Use the original file supplied by the issuer.",
        )?;
    let payload: LicensePayload =
        serde_json::from_slice(&payload).context("The signed license details are invalid.")?;
    ensure!(
        payload.schema_version == 1 && payload.product == "karivo",
        "This license was not issued for Karivo."
    );
    let id = Uuid::parse_str(&payload.license_id).context("The license ID is invalid.")?;
    ensure!(
        id.to_string() == payload.license_id && id.get_version_num() == 4,
        "The license ID is invalid."
    );
    ensure!(
        valid_installation_id(&payload.installation_id),
        "The licensed computer ID is invalid."
    );
    ensure!(
        !payload.customer_name.trim().is_empty()
            && payload.customer_name.chars().count() <= 100
            && !payload.customer_name.chars().any(char::is_control),
        "The license customer name is invalid."
    );
    let anniversary = payload
        .valid_from_utc
        .checked_add_months(Months::new(12))
        .context("The license start date is invalid.")?;
    ensure!(
        payload.expires_at_utc == anniversary && payload.issued_at_utc < payload.expires_at_utc,
        "A Karivo license must be valid for exactly one calendar year from its start date."
    );
    Ok(payload)
}

impl LicenseManager {
    pub fn for_this_computer(root: &Path) -> Result<Self> {
        let identity=machine_uid::get().map_err(|_|anyhow::anyhow!("Could not read this computer's identity. Activation requires a stable computer ID."))?;
        Self::open(root, &identity, PUBLIC_KEY)
    }

    /// The native entry point supplies the OS identity and bundled public key.
    /// Explicit inputs let tests use disposable keys/identities without a bypass.
    pub fn open(root: &Path, machine_identity: &str, public_key_pem: &str) -> Result<Self> {
        ensure!(
            !machine_identity.trim().is_empty(),
            "This computer's identity is unavailable."
        );
        let public_key = RsaPublicKey::from_public_key_pem(public_key_pem)
            .context("The license verification key is invalid.")?;
        ensure!(
            (256..=512).contains(&public_key.size()),
            "Use an RSA verification key between 2048 and 4096 bits."
        );
        fs::create_dir_all(root)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(root, fs::Permissions::from_mode(0o700))?;
        }
        let path = root.join("activation.sqlite3");
        let mut conn = Connection::open(&path)?;
        conn.busy_timeout(StdDuration::from_secs(5))?;
        conn.execute_batch(
            "PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;",
        )?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        ensure!(
            version <= 1,
            "License storage requires a newer Karivo version."
        );
        let tx = conn.transaction()?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS activations(license_id TEXT PRIMARY KEY,license_json TEXT NOT NULL,activated_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS installation(id INTEGER PRIMARY KEY CHECK(id=1),nonce TEXT NOT NULL,active_license_id TEXT REFERENCES activations(license_id),last_seen_utc TEXT); PRAGMA user_version=1;")?;
        tx.execute(
            "INSERT OR IGNORE INTO installation(id,nonce) VALUES (1,?1)",
            [Uuid::new_v4().to_string()],
        )?;
        tx.commit()?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        }
        let machine_hash = format!(
            "{:x}",
            Sha256::digest(format!("karivo:machine:v1:{}", machine_identity.trim()).as_bytes())
        );
        Ok(Self {
            conn,
            public_key,
            machine_hash,
        })
    }

    pub fn installation_id(&self) -> Result<String> {
        let nonce: String =
            self.conn
                .query_row("SELECT nonce FROM installation WHERE id=1", [], |r| {
                    r.get(0)
                })?;
        Ok(format!(
            "KARIVO-{:x}",
            Sha256::digest(
                format!("karivo:installation:v1:{}:{nonce}", self.machine_hash).as_bytes()
            )
        ))
    }

    pub fn activation_request(&self) -> Result<String> {
        Ok(serde_json::to_string_pretty(
            &serde_json::json!({"schemaVersion":1,"product":"karivo","installationId":self.installation_id()?,"requestedAtUtc":Utc::now()}),
        )?)
    }

    pub fn status(&self) -> Result<LicenseStatus> {
        self.status_at(Utc::now())
    }

    pub fn status_at(&self, now: DateTime<Utc>) -> Result<LicenseStatus> {
        let id = self.installation_id()?;
        let mut status = LicenseStatus {
            state: "unactivated".into(),
            installation_id: id,
            customer_name: None,
            license_id: None,
            valid_from_utc: None,
            expires_at_utc: None,
            days_remaining: 0,
            can_read: false,
            can_write: false,
            message: "Import a signed license from your pendrive to activate this computer.".into(),
        };
        let encoded:Option<String>=self.conn.query_row("SELECT a.license_json FROM installation i JOIN activations a ON a.license_id=i.active_license_id WHERE i.id=1",[],|r|r.get(0)).optional()?;
        let Some(encoded) = encoded else {
            return Ok(status);
        };
        let payload = match self.verify_payload(encoded.as_bytes()) {
            Ok(payload) => payload,
            Err(_) => {
                status.state = "invalid".into();
                status.message =
                    "The saved license is invalid. Import a new signed license.".into();
                return Ok(status);
            }
        };
        if payload.installation_id != status.installation_id {
            status.state = "different_computer".into();
            status.message="This activation belongs to another computer or installation. Export a new request for this computer.".into();
            return Ok(status);
        }
        status.customer_name = Some(payload.customer_name);
        status.license_id = Some(payload.license_id);
        status.valid_from_utc = Some(payload.valid_from_utc);
        status.expires_at_utc = Some(payload.expires_at_utc);
        if now < payload.valid_from_utc || now + Duration::minutes(5) < payload.issued_at_utc {
            status.state = "not_yet_valid".into();
            status.message =
                "The license has not started yet, or this computer's date is incorrect.".into();
            return Ok(status);
        }
        let last_seen: Option<String> = self.conn.query_row(
            "SELECT last_seen_utc FROM installation WHERE id=1",
            [],
            |r| r.get(0),
        )?;
        if let Some(value) = last_seen {
            let latest = DateTime::parse_from_rfc3339(&value)
                .context("The saved license clock record is damaged.")?
                .with_timezone(&Utc);
            if now + Duration::minutes(5) < latest {
                status.state = "clock_error".into();
                status.can_read = true;
                status.message="The computer clock moved backwards. Correct its date/time or ask the issuer for a fresh renewal. Viewing and backups remain available.".into();
                return Ok(status);
            }
        }
        status.can_read = true;
        if self.site_revoked(payload.issued_at_utc)? {
            status.state="revoked".into();
            status.message="This licence was revoked. Contact Engineer Square for reactivation. Viewing and backups remain available.".into();
            return Ok(status);
        }
        if now >= payload.expires_at_utc {
            status.state = "expired".into();
            status.message="Your one-year license has expired. Import a renewed license to save new entries. Viewing, printing, and backup export remain available.".into();
            return Ok(status);
        }
        status.state = "active".into();
        status.can_write = true;
        status.days_remaining = ((payload.expires_at_utc - now).num_seconds() + 86399) / 86400;
        status.message = format!("Licensed for {} more day(s).", status.days_remaining);
        self.conn.execute("UPDATE installation SET last_seen_utc=?1 WHERE id=1 AND (last_seen_utc IS NULL OR last_seen_utc<?1)",[now.to_rfc3339()])?;
        Ok(status)
    }

    pub fn require(&self, access: Access) -> Result<()> {
        self.require_at(access, Utc::now())
    }
    pub fn require_at(&self, access: Access, now: DateTime<Utc>) -> Result<()> {
        let status = self.status_at(now)?;
        ensure!(
            match access {
                Access::Read => status.can_read,
                Access::Write => status.can_write,
            },
            "LICENSE_REQUIRED: {}",
            status.message
        );
        Ok(())
    }

    pub fn import_license(&mut self, bytes: &[u8]) -> Result<LicenseStatus> {
        self.import_at(bytes, Utc::now())
    }

    pub fn import_at(&mut self, bytes: &[u8], now: DateTime<Utc>) -> Result<LicenseStatus> {
        let payload = self.verify_payload(bytes)?;
        ensure!(
            payload.installation_id == self.installation_id()?,
            "This license was issued for a different computer or installation."
        );
        ensure!(now>=payload.valid_from_utc && now+Duration::minutes(5)>=payload.issued_at_utc,"This license has not started yet. Check the computer's date and the license start date.");
        ensure!(
            now < payload.expires_at_utc,
            "This license has expired. Obtain a new one-year license file."
        );
        ensure!(!self.conn.query_row("SELECT EXISTS(SELECT 1 FROM activations WHERE license_id=?1)",[&payload.license_id],|r|r.get::<_,bool>(0))?,"This license file has already been used on this installation. It cannot be imported again.");
        let current:Option<String>=self.conn.query_row("SELECT a.license_json FROM installation i JOIN activations a ON a.license_id=i.active_license_id WHERE i.id=1",[],|r|r.get(0)).optional()?;
        if let Some(ref current)=current { if let Ok(previous)=self.verify_payload(current.as_bytes()) {
            ensure!(payload.expires_at_utc>previous.expires_at_utc || (self.site_revoked(previous.issued_at_utc)? && payload.issued_at_utc>previous.issued_at_utc),"A renewal must extend the current licence or reactivate a revoked computer.");
        }}
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM activations WHERE license_id=?1)",[&payload.license_id],|r|r.get::<_,bool>(0))?,"This license file has already been used on this installation. It cannot be imported again.");
        let current:Option<String>=tx.query_row("SELECT a.license_json FROM installation i JOIN activations a ON a.license_id=i.active_license_id WHERE i.id=1",[],|r|r.get(0)).optional()?;
        if let Some(current) = current {
            if let Ok(previous) = verify_license(current.as_bytes(), &self.public_key) {
                if previous.installation_id == payload.installation_id {
                    ensure!(
                        payload.expires_at_utc > previous.expires_at_utc,
                        "A renewal must extend the current license's expiry date."
                    );
                }
            }
        }
        tx.execute(
            "INSERT INTO activations VALUES (?1,?2,?3)",
            params![
                payload.license_id,
                std::str::from_utf8(bytes)?,
                now.to_rfc3339()
            ],
        )?;
        // A new issuer-signed renewal may also repair a mistaken local clock
        // high-water mark; a consumed file cannot perform that reset.
        tx.execute(
            "UPDATE installation SET active_license_id=?1,last_seen_utc=?2 WHERE id=1",
            params![payload.license_id, now.to_rfc3339()],
        )?;
        tx.commit()?;
        self.status_at(now)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{SecondsFormat, TimeZone};
    use rand::rngs::OsRng;
    use rsa::{
        pkcs8::{EncodePrivateKey, EncodePublicKey, LineEnding},
        pss::SigningKey,
        signature::{RandomizedSigner, SignatureEncoding},
        RsaPrivateKey,
    };
    use std::{process::Command, sync::OnceLock};
    use tempfile::{tempdir, TempDir};

    fn key() -> &'static RsaPrivateKey {
        static KEY: OnceLock<RsaPrivateKey> = OnceLock::new();
        KEY.get_or_init(|| RsaPrivateKey::new(&mut OsRng, 2048).unwrap())
    }
    fn public() -> String {
        key()
            .to_public_key()
            .to_public_key_pem(LineEnding::LF)
            .unwrap()
    }
    fn today() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 11, 4, 12, 0, 0).unwrap()
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    #[test]
    fn platform_identity_and_bundled_key_create_a_stable_offline_request() {
        let root = tempdir().unwrap();
        let first = LicenseManager::for_this_computer(root.path()).unwrap();
        let id = first.installation_id().unwrap();
        assert!(valid_installation_id(&id));
        drop(first);
        let second = LicenseManager::for_this_computer(root.path()).unwrap();
        assert_eq!(id, second.installation_id().unwrap());
    }
    struct Fixture {
        root: TempDir,
        manager: LicenseManager,
    }
    impl Fixture {
        fn new() -> Self {
            let root = tempdir().unwrap();
            let manager = LicenseManager::open(root.path(), "test-computer-A", &public()).unwrap();
            Self { root, manager }
        }
        fn payload(&self, start: DateTime<Utc>) -> LicensePayload {
            LicensePayload {
                schema_version: 1,
                product: "karivo".into(),
                license_id: Uuid::new_v4().to_string(),
                customer_name: "Test Bullion".into(),
                installation_id: self.manager.installation_id().unwrap(),
                issued_at_utc: start,
                valid_from_utc: start,
                expires_at_utc: start.checked_add_months(Months::new(12)).unwrap(),
            }
        }
    }
    fn signed(payload: &LicensePayload) -> Vec<u8> {
        let bytes = serde_json::to_vec(payload).unwrap();
        let signature = SigningKey::<Sha256>::new_with_salt_len(key().clone(), 32)
            .sign_with_rng(&mut OsRng, &bytes);
        serde_json::to_vec(&SignedLicense {
            payload: STANDARD.encode(bytes),
            signature: STANDARD.encode(signature.to_vec()),
        })
        .unwrap()
    }

    #[test]
    fn missing_license_blocks_reads_and_writes_and_exports_an_installation_request() {
        let f = Fixture::new();
        let status = f.manager.status_at(today()).unwrap();
        assert_eq!(status.state, "unactivated");
        assert!(!status.can_read);
        assert!(!status.can_write);
        assert!(f.manager.require_at(Access::Read, today()).is_err());
        assert!(f.manager.require_at(Access::Write, today()).is_err());
        let request: serde_json::Value =
            serde_json::from_str(&f.manager.activation_request().unwrap()).unwrap();
        assert_eq!(request["product"], "karivo");
        assert_eq!(request["installationId"], status.installation_id);
        assert!(valid_installation_id(&status.installation_id));
    }
    #[test]
    fn valid_license_is_consumed_once_and_survives_normal_app_restarts() {
        let mut f = Fixture::new();
        let payload = f.payload(today());
        let file = signed(&payload);
        let status = f.manager.import_at(&file, today()).unwrap();
        assert!(status.can_write);
        assert_eq!(status.days_remaining, 365);
        assert!(f
            .manager
            .import_at(&file, today())
            .unwrap_err()
            .to_string()
            .contains("already been used"));
        drop(f.manager);
        let reopened = LicenseManager::open(f.root.path(), "test-computer-A", &public()).unwrap();
        assert!(reopened.status_at(today()).unwrap().can_write);
        assert_eq!(
            reopened.status_at(today()).unwrap().license_id.as_deref(),
            Some(payload.license_id.as_str())
        );
    }
    #[test]
    fn file_and_copied_activation_storage_cannot_activate_another_computer() {
        let mut f = Fixture::new();
        let file = signed(&f.payload(today()));
        f.manager.import_at(&file, today()).unwrap();
        let other = tempdir().unwrap();
        let mut target = LicenseManager::open(other.path(), "test-computer-B", &public()).unwrap();
        assert!(target.import_at(&file, today()).is_err());
        drop(target);
        fs::copy(
            f.root.path().join("activation.sqlite3"),
            other.path().join("activation.sqlite3"),
        )
        .unwrap();
        let target = LicenseManager::open(other.path(), "test-computer-B", &public()).unwrap();
        let status = target.status_at(today()).unwrap();
        assert_eq!(status.state, "different_computer");
        assert!(!status.can_read);
    }
    #[test]
    fn recreating_installation_storage_requires_a_new_issuer_file() {
        let mut f = Fixture::new();
        let file = signed(&f.payload(today()));
        f.manager.import_at(&file, today()).unwrap();
        drop(f.manager);
        fs::remove_file(f.root.path().join("activation.sqlite3")).unwrap();
        let mut replacement =
            LicenseManager::open(f.root.path(), "test-computer-A", &public()).unwrap();
        assert!(replacement.import_at(&file, today()).is_err());
    }
    #[test]
    fn changed_unsigned_and_wrong_product_files_leave_the_active_license_unchanged() {
        let mut f = Fixture::new();
        let original = f.payload(today());
        f.manager.import_at(&signed(&original), today()).unwrap();
        let mut envelope: serde_json::Value = serde_json::from_slice(&signed(&original)).unwrap();
        let mut altered = original.clone();
        altered.customer_name = "Modified customer".into();
        envelope["payload"] = STANDARD
            .encode(serde_json::to_vec(&altered).unwrap())
            .into();
        assert!(f
            .manager
            .import_at(&serde_json::to_vec(&envelope).unwrap(), today())
            .is_err());
        assert!(f.manager.import_at(b"{}", today()).is_err());
        altered.product = "HisabPro".into();
        assert!(f.manager.import_at(&signed(&altered), today()).is_err());
        assert_eq!(
            f.manager.status_at(today()).unwrap().license_id,
            Some(original.license_id)
        );
    }
    #[test]
    fn hisabpro_files_and_activation_requests_give_actionable_errors_without_consumption() {
        let mut f = Fixture::new();
        let foreign = serde_json::json!({"payload":{"kind":"HisabPro","installationId":"other"},"signature":"test"});
        let error = f
            .manager
            .import_at(&serde_json::to_vec(&foreign).unwrap(), today())
            .unwrap_err();
        assert!(error.to_string().contains("create_karivo_license.py"));
        let request = f.manager.activation_request().unwrap();
        let error = f
            .manager
            .import_at(request.as_bytes(), today())
            .unwrap_err();
        assert!(error
            .to_string()
            .contains("activation request, not an activation license"));
        assert!(f.manager.status_at(today()).unwrap().license_id.is_none());
        assert_eq!(
            f.manager
                .conn
                .query_row("SELECT COUNT(*) FROM activations", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn expiry_is_exact_and_still_allows_read_only_data_access() {
        let mut f = Fixture::new();
        let payload = f.payload(today());
        f.manager.import_at(&signed(&payload), today()).unwrap();
        assert!(
            f.manager
                .status_at(payload.expires_at_utc - Duration::seconds(1))
                .unwrap()
                .can_write
        );
        let status = f.manager.status_at(payload.expires_at_utc).unwrap();
        assert_eq!(status.state, "expired");
        assert!(status.can_read);
        assert!(!status.can_write);
        assert!(f
            .manager
            .require_at(Access::Read, payload.expires_at_utc)
            .is_ok());
        assert!(f
            .manager
            .require_at(Access::Write, payload.expires_at_utc)
            .is_err());
    }
    #[test]
    fn calendar_year_includes_leap_day_clamping_and_rejects_longer_terms() {
        let mut f = Fixture::new();
        let leap = Utc.with_ymd_and_hms(2028, 2, 29, 10, 30, 0).unwrap();
        let mut payload = f.payload(leap);
        assert_eq!(
            payload.expires_at_utc,
            Utc.with_ymd_and_hms(2029, 2, 28, 10, 30, 0).unwrap()
        );
        f.manager.import_at(&signed(&payload), leap).unwrap();
        payload.license_id = Uuid::new_v4().to_string();
        payload.expires_at_utc += Duration::days(1);
        assert!(f.manager.import_at(&signed(&payload), leap).is_err());
    }
    #[test]
    fn future_or_expired_files_are_not_consumed_and_later_renewal_unlocks_writes() {
        let mut f = Fixture::new();
        let original = f.payload(today());
        f.manager.import_at(&signed(&original), today()).unwrap();
        let renewal = f.payload(original.expires_at_utc);
        let file = signed(&renewal);
        assert!(f.manager.import_at(&file, today()).is_err());
        assert!(f.manager.status_at(today()).unwrap().can_write);
        assert!(
            f.manager
                .import_at(&file, renewal.valid_from_utc)
                .unwrap()
                .can_write
        );
        assert!(f
            .manager
            .import_at(&signed(&original), renewal.valid_from_utc)
            .is_err());
    }
    #[test]
    fn clock_rollback_blocks_writes_and_consumed_files_cannot_reset_the_clock() {
        let mut f = Fixture::new();
        let file = signed(&f.payload(today()));
        f.manager.import_at(&file, today()).unwrap();
        f.manager.status_at(today() + Duration::days(10)).unwrap();
        let status = f.manager.status_at(today()).unwrap();
        assert_eq!(status.state, "clock_error");
        assert!(status.can_read);
        assert!(!status.can_write);
        assert!(f.manager.import_at(&file, today()).is_err());
        assert!(
            f.manager
                .status_at(today() + Duration::days(10))
                .unwrap()
                .can_write
        );
    }
    #[test]
    fn shorter_replacements_do_not_consume_files_or_reduce_existing_validity() {
        let mut f = Fixture::new();
        let original = f.payload(today());
        f.manager.import_at(&signed(&original), today()).unwrap();
        let mut shorter = f.payload(today() - Duration::days(1));
        shorter.issued_at_utc = today();
        assert!(f.manager.import_at(&signed(&shorter), today()).is_err());
        assert_eq!(
            f.manager.status_at(today()).unwrap().expires_at_utc,
            Some(original.expires_at_utc)
        );
    }
    #[test]
    fn simultaneous_import_attempts_consume_only_one_activation() {
        let f = Fixture::new();
        let file = signed(&f.payload(today()));
        let second = LicenseManager::open(f.root.path(), "test-computer-A", &public()).unwrap();
        let (first, second) = std::thread::scope(|scope| {
            let a = scope.spawn(|| {
                let mut manager = f.manager;
                manager.import_at(&file, today()).is_ok()
            });
            let b = scope.spawn(|| {
                let mut manager = second;
                manager.import_at(&file, today()).is_ok()
            });
            (a.join().unwrap(), b.join().unwrap())
        });
        assert_ne!(first, second);
        let reopened = LicenseManager::open(f.root.path(), "test-computer-A", &public()).unwrap();
        assert_eq!(
            reopened
                .conn
                .query_row("SELECT COUNT(*) FROM activations", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    fn restoring_a_business_backup_does_not_reset_activation_history_or_expiry() {
        let root = tempdir().unwrap();
        let mut manager =
            LicenseManager::open(&root.path().join("licensing"), "test-computer-A", &public())
                .unwrap();
        let now = today();
        let payload = LicensePayload {
            schema_version: 1,
            product: "karivo".into(),
            license_id: Uuid::new_v4().to_string(),
            customer_name: "Backup test".into(),
            installation_id: manager.installation_id().unwrap(),
            issued_at_utc: now,
            valid_from_utc: now,
            expires_at_utc: now.checked_add_months(Months::new(12)).unwrap(),
        };
        let file = signed(&payload);
        manager.import_at(&file, now).unwrap();
        let mut db = crate::database::Database::open(root.path()).unwrap();
        let session = db
            .setup("Backup shop", "owner", "test-password-123")
            .unwrap();
        let archive = root.path().join("shop.karivo");
        db.export_backup(&session.token, &archive, "portable recovery password")
            .unwrap();
        db.restore_backup(
            Some(&session.token),
            &archive,
            "portable recovery password",
            "RESTORE",
        )
        .unwrap();
        assert_eq!(
            manager.status_at(payload.expires_at_utc).unwrap().state,
            "expired"
        );
        assert!(manager.import_at(&file, now).is_err());
    }
    #[test]
    fn python_issuer_produces_a_rust_verifiable_unicode_license() {
        let mut f = Fixture::new();
        let private = f.root.path().join("private.pem");
        let public_path = f.root.path().join("public.pem");
        fs::write(
            &private,
            key().to_pkcs8_pem(LineEnding::LF).unwrap().as_bytes(),
        )
        .unwrap();
        fs::write(&public_path, public()).unwrap();
        let request = f.root.path().join("request.json");
        fs::write(&request, f.manager.activation_request().unwrap()).unwrap();
        let output = f.root.path().join("portable.karivo-license.json");
        let tool = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("tools/create_karivo_license.py");
        let issued = Utc::now();
        let result = Command::new("python3")
            .arg(tool)
            .arg("--request")
            .arg(request)
            .args([
                "--customer",
                "श्री Test Bullion",
                "--starts-at",
                &issued.to_rfc3339_opts(SecondsFormat::Secs, true),
                "--key",
            ])
            .arg(private)
            .arg("--public-key")
            .arg(public_path)
            .arg("--output")
            .arg(&output)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "Python issuer failed: {}",
            String::from_utf8_lossy(&result.stderr)
        );
        let status = f
            .manager
            .import_at(&fs::read(output).unwrap(), Utc::now())
            .unwrap();
        assert!(status.can_write);
        assert_eq!(status.customer_name.as_deref(), Some("श्री Test Bullion"));
    }
}
