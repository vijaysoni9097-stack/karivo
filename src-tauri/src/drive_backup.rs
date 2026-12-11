//! Owner-authorised Drive backups. Credentials never enter the business database.
use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{DateTime, Local, NaiveDate, Utc};
use md5::Md5;
use rand::{rngs::OsRng, RngCore};
use reqwest::{blocking::Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::{Duration, Instant},
};

const API: &str = "https://www.googleapis.com/drive/v3/files";
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveState {
    pub connected: bool,
    pub backup_set: String,
    pub enabled_at: DateTime<Utc>,
    pub last_success: Option<DateTime<Utc>>,
    pub last_attempt: Option<DateTime<Utc>>,
    pub folder_id: Option<String>,
    pub message: String,
}
impl Default for DriveState {
    fn default() -> Self {
        Self {
            connected: false,
            backup_set: uuid::Uuid::new_v4().simple().to_string(),
            enabled_at: Utc::now(),
            last_success: None,
            last_attempt: None,
            folder_id: None,
            message: "Connect your Google Drive for daily backups.".into(),
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveStatus {
    #[serde(flatten)]
    pub state: DriveState,
    pub needs_reminder: bool,
}
#[derive(Serialize, Deserialize)]
struct Credential {
    refresh_token: String,
    client_id: String,
    client_secret: String,
}
#[derive(Clone, Debug)]
pub struct RemoteBackup {
    pub id: String,
    pub date: String,
    pub created: String,
}
pub fn before_upload(files: &[RemoteBackup], today: &str) -> Vec<String> {
    let mut valid: Vec<_> = files
        .iter()
        .filter(|f| {
            NaiveDate::parse_from_str(&f.date, "%Y-%m-%d").is_ok() && f.date.as_str() < today
        })
        .collect();
    valid.sort_by(|a, b| b.date.cmp(&a.date).then(b.created.cmp(&a.created)));
    valid.into_iter().skip(1).map(|f| f.id.clone()).collect()
}
pub fn after_upload(files: &[RemoteBackup]) -> Vec<String> {
    let mut sorted: Vec<_> = files
        .iter()
        .filter(|f| NaiveDate::parse_from_str(&f.date, "%Y-%m-%d").is_ok())
        .collect();
    sorted.sort_by(|a, b| b.date.cmp(&a.date).then(b.created.cmp(&a.created)));
    let mut dates = std::collections::HashSet::new();
    let mut removed = vec![];
    for file in sorted {
        if dates.contains(&file.date) || dates.len() >= 2 {
            removed.push(file.id.clone());
        } else {
            dates.insert(file.date.clone());
        }
    }
    removed
}
pub fn needs_reminder(state: &DriveState, now: DateTime<Utc>) -> bool {
    state.connected
        && now
            .signed_duration_since(state.last_success.unwrap_or(state.enabled_at))
            .num_seconds()
            >= 7 * 86400
}
fn private_file(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path.parent().context("Invalid backup settings path")?;
    fs::create_dir_all(parent)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(parent, fs::Permissions::from_mode(0o700))?;
    }
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.as_file()
            .set_permissions(fs::Permissions::from_mode(0o600))?;
    }
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|e| e.error)?;
    Ok(())
}
pub struct DriveService {
    root: PathBuf,
    http: Client,
}
impl DriveService {
    pub fn new(root: PathBuf) -> Result<Self> {
        Ok(Self {
            root,
            http: Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(15))
                .timeout(Duration::from_secs(300))
                .build()?,
        })
    }
    fn state(&self) -> Result<DriveState> {
        let p = self.root.join("state.json");
        if p.exists() {
            Ok(serde_json::from_slice(&fs::read(p)?)?)
        } else {
            Ok(DriveState::default())
        }
    }
    fn save(&self, state: &DriveState) -> Result<()> {
        private_file(&self.root.join("state.json"), &serde_json::to_vec(state)?)
    }
    pub fn status(&self) -> Result<DriveStatus> {
        let mut state = self.state()?;
        if !state.connected && !self.oauth_configured() {
            state.message = "Google Drive is not configured in this build. Add the Karivo Google Drive OAuth client credentials, then rebuild the app.".into();
        }
        let reminder = needs_reminder(&state, Utc::now());
        Ok(DriveStatus {
            state,
            needs_reminder: reminder,
        })
    }
    fn key(&self) -> Result<Vec<u8>> {
        let path = self.root.join("credential.key");
        if !path.exists() {
            ensure!(
                !self.root.join("credential.encrypted").exists(),
                "Reconnect Google Drive: its installation key is missing."
            );
            let mut key = [0; 32];
            OsRng.fill_bytes(&mut key);
            #[cfg(target_os = "windows")]
            let bytes = crate::cloud_licensing::dpapi::transform(&key, true)?;
            #[cfg(not(target_os = "windows"))]
            let bytes = key.to_vec();
            private_file(&path, &bytes)?;
        }
        let bytes = fs::read(path)?;
        #[cfg(target_os = "windows")]
        let bytes = crate::cloud_licensing::dpapi::transform(&bytes, false)?;
        ensure!(
            bytes.len() == 32,
            "Reconnect Google Drive: its installation key is damaged."
        );
        Ok(bytes)
    }
    fn credential(&self) -> Result<Credential> {
        let data = fs::read(self.root.join("credential.encrypted"))?;
        ensure!(data.len() > 12, "Reconnect Google Drive.");
        let cipher = Aes256Gcm::new_from_slice(&self.key()?)
            .map_err(|_| anyhow::anyhow!("Invalid backup key"))?;
        let plain = cipher
            .decrypt(Nonce::from_slice(&data[..12]), &data[12..])
            .map_err(|_| {
                anyhow::anyhow!("Reconnect Google Drive: credentials could not be read.")
            })?;
        let mut value: Value = serde_json::from_slice(&plain)?;
        let had_legacy_passphrase = value
            .as_object_mut()
            .is_some_and(|credential| credential.remove("passphrase").is_some());
        let credential: Credential = serde_json::from_value(value)?;
        if had_legacy_passphrase {
            self.save_credential(&credential)?;
        }
        Ok(credential)
    }
    fn save_credential(&self, c: &Credential) -> Result<()> {
        let cipher = Aes256Gcm::new_from_slice(&self.key()?)
            .map_err(|_| anyhow::anyhow!("Invalid backup key"))?;
        let mut nonce = [0; 12];
        OsRng.fill_bytes(&mut nonce);
        let mut data = nonce.to_vec();
        data.extend(
            cipher
                .encrypt(Nonce::from_slice(&nonce), serde_json::to_vec(c)?.as_slice())
                .map_err(|_| anyhow::anyhow!("Could not protect Google credentials"))?,
        );
        private_file(&self.root.join("credential.encrypted"), &data)
    }
    fn token(&self, params: &[(&str, &str)]) -> Result<Value> {
        let result = self
            .http
            .post("https://oauth2.googleapis.com/token")
            .form(params)
            .send()?;
        ensure!(result.status().is_success(),"Google Drive access could not be renewed. Connect to the internet or reconnect your Google account.");
        Ok(result.json()?)
    }
    fn oauth_configured(&self) -> bool {
        self.root.join("google-drive-client.json").exists()
            || (!option_env!("KARIVO_GOOGLE_CLIENT_ID").unwrap_or("").is_empty()
                && !option_env!("KARIVO_GOOGLE_CLIENT_SECRET")
                    .unwrap_or("")
                    .is_empty())
    }
    pub fn connect(&self) -> Result<()> {
        let configured = self.root.join("google-drive-client.json");
        let (client_id, client_secret) = if configured.exists() {
            let v: Value = serde_json::from_slice(&fs::read(configured)?)?;
            (
                v["installed"]["client_id"]
                    .as_str()
                    .context("Invalid Google desktop configuration")?
                    .to_string(),
                v["installed"]["client_secret"]
                    .as_str()
                    .context("Invalid Google desktop configuration")?
                    .to_string(),
            )
        } else {
            (
                option_env!("KARIVO_GOOGLE_CLIENT_ID")
                    .unwrap_or("")
                    .to_string(),
                option_env!("KARIVO_GOOGLE_CLIENT_SECRET")
                    .unwrap_or("")
                    .to_string(),
            )
        };
        ensure!(
            !client_id.is_empty() && !client_secret.is_empty(),
            "Google Drive is not configured in this build. Add KARIVO_GOOGLE_CLIENT_ID and KARIVO_GOOGLE_CLIENT_SECRET to the desktop build, or place google-drive-client.json in the Karivo google-drive data folder."
        );
        let listener = TcpListener::bind("127.0.0.1:0")?;
        listener.set_nonblocking(true)?;
        let redirect = format!("http://127.0.0.1:{}/", listener.local_addr()?.port());
        let random = || {
            let mut bytes = [0; 32];
            OsRng.fill_bytes(&mut bytes);
            URL_SAFE_NO_PAD.encode(bytes)
        };
        let state = random();
        let verifier = random();
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let mut auth = Url::parse("https://accounts.google.com/o/oauth2/v2/auth")?;
        auth.query_pairs_mut().extend_pairs([
            ("client_id", client_id.as_str()),
            ("redirect_uri", redirect.as_str()),
            ("response_type", "code"),
            ("scope", "https://www.googleapis.com/auth/drive.file"),
            ("access_type", "offline"),
            ("prompt", "consent select_account"),
            ("state", state.as_str()),
            ("code_challenge_method", "S256"),
            ("code_challenge", challenge.as_str()),
        ]);
        #[cfg(target_os = "macos")]
        let mut open = Command::new("open");
        #[cfg(target_os = "windows")]
        let mut open = {
            let mut c = Command::new("rundll32.exe");
            c.arg("url.dll,FileProtocolHandler");
            c
        };
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let mut open = Command::new("xdg-open");
        ensure!(
            open.arg(auth.as_str()).status()?.success(),
            "Could not open the browser for Google Drive."
        );
        let deadline = Instant::now() + Duration::from_secs(300);
        let code = loop {
            ensure!(
                Instant::now() < deadline,
                "Google Drive connection timed out. Try again."
            );
            match listener.accept() {
                Ok((mut socket, _)) => {
                    socket.set_read_timeout(Some(Duration::from_secs(3)))?;
                    let mut data = vec![];
                    for byte in socket.try_clone()?.take(8192).bytes() {
                        let byte = byte?;
                        data.push(byte);
                        if byte == b'\n' {
                            break;
                        }
                    }
                    let line = String::from_utf8_lossy(&data);
                    let target = line.split_whitespace().nth(1).unwrap_or("/");
                    let callback =
                        Url::parse(&format!("{}{}", redirect.trim_end_matches('/'), target))?;
                    let q: std::collections::HashMap<_, _> =
                        callback.query_pairs().into_owned().collect();
                    let valid = line.starts_with("GET ") && q.get("state") == Some(&state);
                    let response = if valid {
                        "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to Karivo to finish connecting Google Drive."
                    } else {
                        "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\nInvalid connection response."
                    };
                    socket.write_all(response.as_bytes())?;
                    if valid {
                        break q
                            .get("code")
                            .context("Google Drive connection was cancelled.")?
                            .clone();
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(100))
                }
                Err(e) => return Err(e.into()),
            }
        };
        let tokens = self.token(&[
            ("client_id", &client_id),
            ("client_secret", &client_secret),
            ("redirect_uri", &redirect),
            ("code", &code),
            ("code_verifier", &verifier),
            ("grant_type", "authorization_code"),
        ])?;
        self.save_credential(&Credential {
            client_id,
            client_secret,
            refresh_token: tokens["refresh_token"]
                .as_str()
                .context("Google did not grant offline access. Reconnect and allow Drive backups.")?
                .into(),
        })?;
        self.save(&DriveState {
            backup_set: self.state()?.backup_set,
            connected: true,
            message: "Google Drive connected. Daily backups are enabled.".into(),
            ..DriveState::default()
        })
    }
    pub fn disconnect(&self) -> Result<()> {
        let mut s = self.state()?;
        let path = self.root.join("credential.encrypted");
        if path.exists() {
            fs::remove_file(path)?;
        }
        s.connected = false;
        s.message = "Google Drive disconnected. Existing backups were kept.".into();
        self.save(&s)
    }
    fn checked(response: reqwest::blocking::Response) -> Result<reqwest::blocking::Response> {
        ensure!(response.status().is_success(),"Google Drive backup could not complete. Check your connection, Drive storage and account access.");
        Ok(response)
    }
    fn files(&self, token: &str, state: &DriveState) -> Result<Vec<RemoteBackup>> {
        uuid::Uuid::parse_str(&state.backup_set)
            .context("Google Drive settings are damaged. Reconnect your account.")?;
        let mut files = vec![];
        let mut page = String::new();
        loop {
            let query=format!("trashed=false and 'me' in owners and appProperties has {{ key='backupSet' and value='{}' }} and appProperties has {{ key='product' and value='karivo' }}",state.backup_set);
            let value: Value = Self::checked(
                self.http
                    .get(API)
                    .bearer_auth(token)
                    .query(&[
                        ("q", query.as_str()),
                        (
                            "fields",
                            "nextPageToken,files(id,createdTime,appProperties)",
                        ),
                        ("pageSize", "100"),
                        ("pageToken", page.as_str()),
                    ])
                    .send()?,
            )?
            .json()?;
            for file in value["files"]
                .as_array()
                .context("Invalid Drive response")?
            {
                if let (Some(id), Some(date), Some(created)) = (
                    file["id"].as_str(),
                    file["appProperties"]["backupDate"].as_str(),
                    file["createdTime"].as_str(),
                ) {
                    files.push(RemoteBackup {
                        id: id.into(),
                        date: date.into(),
                        created: created.into(),
                    });
                }
            }
            if let Some(next) = value["nextPageToken"].as_str() {
                page = next.into()
            } else {
                break;
            }
        }
        Ok(files)
    }
    fn delete(&self, token: &str, ids: Vec<String>) -> Result<()> {
        for id in ids {
            ensure!(
                id.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'),
                "Invalid Drive file identifier"
            );
            Self::checked(
                self.http
                    .delete(format!("{API}/{id}"))
                    .bearer_auth(token)
                    .send()?,
            )?;
        }
        Ok(())
    }
    pub fn run(&self, force: bool, snapshot: impl FnOnce() -> Result<Vec<u8>>) -> Result<()> {
        let mut state = self.state()?;
        let now = Utc::now();
        if !state.connected
            || (!force
                && (state.last_success.is_some_and(|d| {
                    d.with_timezone(&Local).date_naive() >= Local::now().date_naive()
                }) || state
                    .last_attempt
                    .is_some_and(|d| now.signed_duration_since(d).num_seconds() < 900)))
        {
            return Ok(());
        }
        state.last_attempt = Some(now);
        self.save(&state)?;
        let result = (|| -> Result<()> {
            let mut credential = self.credential()?;
            let tokens = self.token(&[
                ("client_id", &credential.client_id),
                ("client_secret", &credential.client_secret),
                ("refresh_token", &credential.refresh_token),
                ("grant_type", "refresh_token"),
            ])?;
            let token = tokens["access_token"]
                .as_str()
                .context("Reconnect Google Drive")?;
            if let Some(refresh) = tokens["refresh_token"].as_str() {
                credential.refresh_token = refresh.into();
                self.save_credential(&credential)?;
            }
            let bytes = snapshot()?;
            let size = bytes.len();
            let checksum = format!("{:x}", Md5::digest(&bytes));
            let today = Local::now().format("%Y-%m-%d").to_string();
            self.delete(token, before_upload(&self.files(token, &state)?, &today))?;
            if state.folder_id.is_none() {
                let query = format!("trashed=false and 'me' in owners and mimeType='application/vnd.google-apps.folder' and appProperties has {{ key='backupSet' and value='{}' }} and appProperties has {{ key='product' and value='karivo' }}",state.backup_set);
                let found: Value = Self::checked(
                    self.http
                        .get(API)
                        .bearer_auth(token)
                        .query(&[
                            ("q", query.as_str()),
                            ("pageSize", "1"),
                            ("fields", "files(id)"),
                        ])
                        .send()?,
                )?
                .json()?;
                let folder = if let Some(first) =
                    found["files"].as_array().and_then(|rows| rows.first())
                {
                    first.clone()
                } else {
                    Self::checked(self.http.post(API).bearer_auth(token).query(&[("fields","id")]).json(&json!({"name":"Karivo Backups","mimeType":"application/vnd.google-apps.folder","appProperties":{"product":"karivo","backupSet":state.backup_set}})).send()?)?.json()?
                };
                state.folder_id = Some(
                    folder["id"]
                        .as_str()
                        .context("Invalid Drive folder")?
                        .into(),
                );
                self.save(&state)?;
            }
            let start=Self::checked(self.http.post("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size,md5Checksum").bearer_auth(token)
                .header("X-Upload-Content-Type","application/octet-stream").header("X-Upload-Content-Length",size.to_string())
                .json(&json!({"name":format!("Karivo-{today}.karivo"),"parents":[state.folder_id],"appProperties":{"product":"karivo","backupSet":state.backup_set,"backupDate":today}})).send()?)?;
            let url = Url::parse(
                start
                    .headers()
                    .get("location")
                    .context("Google did not return an upload address")?
                    .to_str()?,
            )?;
            ensure!(
                url.scheme() == "https"
                    && url.host_str() == Some("www.googleapis.com")
                    && url.path().starts_with("/upload/drive/"),
                "Invalid Google upload address"
            );
            let uploaded: Value = Self::checked(
                self.http
                    .put(url)
                    .bearer_auth(token)
                    .header("Content-Type", "application/octet-stream")
                    .body(bytes)
                    .send()?,
            )?
            .json()?;
            ensure!(
                uploaded["size"].as_str() == Some(size.to_string().as_str())
                    && uploaded["md5Checksum"].as_str() == Some(checksum.as_str()),
                "The uploaded backup could not be verified. The previous backup was kept."
            );
            state.last_success = Some(Utc::now());
            state.message = "Drive backup verified. Keeping the latest two backup days.".into();
            self.save(&state)?;
            self.delete(token, after_upload(&self.files(token, &state)?))?;
            Ok(())
        })();
        if result.is_err() {
            state.message="Google Drive backup needs attention. Connect to the internet; reconnect Drive if access was removed.".into();
            self.save(&state)?;
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn file(id: &str, date: &str) -> RemoteBackup {
        RemoteBackup {
            id: id.into(),
            date: date.into(),
            created: date.into(),
        }
    }
    #[test]
    fn retention_preserves_yesterday_and_handles_outages_duplicates_and_manual_retries() {
        let files = vec![
            file("today", "2026-12-08"),
            file("yesterday", "2026-12-07"),
            file("old", "2026-12-06"),
        ];
        assert_eq!(before_upload(&files, "2026-12-08"), vec!["old"]);
        assert_eq!(
            before_upload(&files[2..], "2026-12-08"),
            Vec::<String>::new()
        );
        assert_eq!(before_upload(&files[1..], "2026-12-20"), vec!["old"]);
        assert_eq!(after_upload(&files), vec!["old"]);
        let repeated = vec![
            file("today", "2026-12-08"),
            file("duplicate", "2026-12-08"),
            file("yesterday", "2026-12-07"),
        ];
        assert!(before_upload(&repeated, "2026-12-08").is_empty());
        assert_eq!(after_upload(&repeated), vec!["duplicate"]);
        assert!(before_upload(&[file("unknown", "invalid-date")], "2026-12-08").is_empty());
    }
    #[test]
    fn seven_day_boundary_and_success_reset() {
        let now = Utc::now();
        let mut state = DriveState {
            connected: true,
            enabled_at: now - chrono::Duration::days(7),
            ..DriveState::default()
        };
        assert!(needs_reminder(&state, now));
        assert!(!needs_reminder(&state, now - chrono::Duration::seconds(1)));
        state.last_success = Some(now - chrono::Duration::days(1));
        assert!(!needs_reminder(&state, now));
        state.last_success = None;
        state.connected = false;
        assert!(!needs_reminder(&state, now));
    }
    #[test]
    fn credentials_are_encrypted_outside_business_snapshots_and_disconnect_keeps_files() {
        let root = tempfile::tempdir().unwrap();
        let service = DriveService::new(root.path().join("drive")).unwrap();
        let c = Credential {
            client_id: "fake-client".into(),
            client_secret: "fake-secret".into(),
            refresh_token: "synthetic-refresh-token".into(),
        };
        service.save_credential(&c).unwrap();
        assert_eq!(service.credential().unwrap().refresh_token, c.refresh_token);
        assert!(!String::from_utf8_lossy(
            &fs::read(service.root.join("credential.encrypted")).unwrap()
        )
        .contains(&c.refresh_token));
        service
            .save(&DriveState {
                connected: true,
                ..DriveState::default()
            })
            .unwrap();
        service.disconnect().unwrap();
        assert!(!service.status().unwrap().state.connected);
        assert!(!service.root.join("credential.encrypted").exists());
        service
            .run(false, || {
                panic!("Disconnected backups must not snapshot or upload")
            })
            .unwrap();
    }
}
