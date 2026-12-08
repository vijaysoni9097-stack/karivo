use crate::{
    database::Database,
    licensing::{Access, LicenseManager, LicenseStatus, MAX_LICENSE_BYTES},
    models::*,
};
use std::{sync::Mutex, thread, time::Duration};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

struct DesktopState {
    db: Database,
    licensing: LicenseManager,
}
type Db<'a> = State<'a, Mutex<DesktopState>>;
macro_rules! db_call {
    ($state:expr, $access:expr, $method:ident $(, $arg:expr)*) => {{
        #[allow(unused_mut)]
        let mut guard=$state.lock().map_err(|_| "The workspace is busy. Restart Karivo.".to_string())?;
        guard.licensing.require($access).map_err(|e|e.to_string())?;
        guard.db.$method($($arg),*).map_err(|e|e.to_string())
    }};
}

#[tauri::command(async)]
fn boot(db: Db<'_>) -> Result<Boot, String> {
    let guard = db.lock().map_err(|e| e.to_string())?;
    let mut boot = guard.db.boot().map_err(|e| e.to_string())?;
    boot.license = Some(guard.licensing.status().map_err(|e| e.to_string())?);
    Ok(boot)
}
#[tauri::command(async)]
fn setup(
    db: Db<'_>,
    name: String,
    owner: String,
    password: String,
    opening_cash: String,
    opening_date: String,
) -> Result<Session, String> {
    db_call!(
        db,
        Access::Write,
        setup_with_opening_cash,
        &name,
        &owner,
        &password,
        &opening_cash,
        &opening_date
    )
}
#[tauri::command(async)]
fn set_opening_cash(db: Db<'_>, token: String, input: CashOpeningInput) -> Result<(), String> {
    db_call!(db, Access::Write, set_opening_cash, &token, input)
}
#[tauri::command(async)]
fn add_expense(db: Db<'_>, token: String, input: ExpenseInput) -> Result<String, String> {
    db_call!(db, Access::Write, add_expense, &token, input)
}
#[tauri::command(async)]
fn cancel_expense(db: Db<'_>, token: String, id: String, reason: String) -> Result<(), String> {
    db_call!(db, Access::Write, cancel_expense, &token, &id, &reason)
}
#[tauri::command(async)]
fn login(db: Db<'_>, owner: String, password: String) -> Result<Session, String> {
    db_call!(db, Access::Read, login, &owner, &password)
}
#[tauri::command(async)]
fn logout(db: Db<'_>, token: String) -> Result<(), String> {
    db_call!(db, Access::Read, logout, &token)
}
#[tauri::command(async)]
fn snapshot(db: Db<'_>, token: String) -> Result<Snapshot, String> {
    db_call!(db, Access::Read, snapshot, &token)
}
#[tauri::command(async)]
fn save_rate(
    db: Db<'_>,
    token: String,
    metal: Metal,
    date: String,
    amount: String,
) -> Result<(), String> {
    db_call!(db, Access::Write, save_rate, &token, metal, &date, &amount)
}
#[tauri::command(async)]
fn add_type(db: Db<'_>, token: String, metal: Metal, name: String) -> Result<(), String> {
    db_call!(db, Access::Write, add_type, &token, metal, &name)
}
#[tauri::command(async)]
fn archive_type(db: Db<'_>, token: String, id: String) -> Result<(), String> {
    db_call!(db, Access::Write, archive_type, &token, &id)
}
#[tauri::command(async)]
fn add_party(db: Db<'_>, token: String, name: String, phone: String) -> Result<(), String> {
    db_call!(db, Access::Write, add_party, &token, &name, &phone)
}
#[tauri::command(async)]
fn save_party(db: Db<'_>, token: String, input: PartyInput) -> Result<(), String> {
    db_call!(db, Access::Write, save_party, &token, input)
}
#[tauri::command(async)]
fn save_shop(db: Db<'_>, token: String, input: Shop) -> Result<(), String> {
    db_call!(db, Access::Write, save_shop, &token, input)
}
#[tauri::command(async)]
fn post_bill(db: Db<'_>, token: String, input: BillInput) -> Result<String, String> {
    db_call!(db, Access::Write, post_bill, &token, input)
}
#[tauri::command(async)]
fn record_payment(db: Db<'_>, token: String, input: PaymentInput) -> Result<(), String> {
    db_call!(db, Access::Write, record_payment, &token, input)
}
#[tauri::command(async)]
fn void_bill(db: Db<'_>, token: String, id: String, reason: String) -> Result<(), String> {
    db_call!(db, Access::Write, void_bill, &token, &id, &reason)
}
#[tauri::command(async)]
fn add_opening_stock(
    db: Db<'_>,
    token: String,
    input: LineInput,
    note: String,
) -> Result<(), String> {
    db_call!(db, Access::Write, add_opening_stock, &token, input, &note)
}
#[tauri::command(async)]
fn local_backup(db: Db<'_>, token: String) -> Result<(), String> {
    db_call!(db, Access::Read, manual_local_backup, &token)
}

#[tauri::command(async)]
fn restore_local_snapshot(
    db: Db<'_>,
    token: String,
    id: String,
    confirmation: String,
) -> Result<(), String> {
    db_call!(
        db,
        Access::Write,
        restore_local_snapshot,
        &token,
        &id,
        &confirmation
    )
}

#[tauri::command(async)]
fn export_backup(
    app: tauri::AppHandle,
    db: Db<'_>,
    token: String,
    password: String,
) -> Result<bool, String> {
    {
        let guard = db.lock().map_err(|e| e.to_string())?;
        guard
            .licensing
            .require(Access::Read)
            .map_err(|e| e.to_string())?;
        guard.db.authorize(&token).map_err(|e| e.to_string())?;
    }
    let selected = app
        .dialog()
        .file()
        .add_filter("Karivo encrypted backup", &["karivo"])
        .set_file_name(format!(
            "karivo-{}.karivo",
            chrono::Utc::now().format("%Y%m%d-%H%M%S")
        ))
        .blocking_save_file();
    let Some(file) = selected else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    db_call!(db, Access::Read, export_backup, &token, &path, &password)?;
    Ok(true)
}

#[tauri::command(async)]
fn restore_backup(
    app: tauri::AppHandle,
    db: Db<'_>,
    token: Option<String>,
    password: String,
    confirmation: String,
) -> Result<bool, String> {
    {
        let guard = db.lock().map_err(|e| e.to_string())?;
        guard
            .licensing
            .require(Access::Write)
            .map_err(|e| e.to_string())?;
        if guard.db.boot().map_err(|e| e.to_string())?.initialized {
            guard
                .db
                .authorize(token.as_deref().unwrap_or(""))
                .map_err(|e| e.to_string())?;
        }
    }
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Karivo encrypted backup", &["karivo"])
        .blocking_pick_file()
    else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    db_call!(
        db,
        Access::Write,
        restore_backup,
        token.as_deref(),
        &path,
        &password,
        &confirmation
    )?;
    Ok(true)
}

#[tauri::command]
fn print_bill(window: tauri::WebviewWindow, db: Db<'_>, token: String) -> Result<(), String> {
    db_call!(db, Access::Read, authorize, &token)?;
    window.print().map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn online_license_state(db:Db<'_>)->Result<crate::cloud_licensing::OnlineStatus,String>{db.lock().map_err(|e|e.to_string())?.licensing.online_state().map_err(|e|e.to_string())}
#[tauri::command(async)]
fn register_online(db:Db<'_>,contact:crate::cloud_licensing::Contact)->Result<crate::cloud_licensing::OnlineStatus,String>{db.lock().map_err(|e|e.to_string())?.licensing.register_online(contact).map_err(|e|e.to_string())}
#[tauri::command(async)]
fn activate_online(db:Db<'_>,code:String)->Result<crate::cloud_licensing::OnlineStatus,String>{db.lock().map_err(|e|e.to_string())?.licensing.activate_online(&code).map_err(|e|e.to_string())}
#[tauri::command(async)]
fn refresh_online(db:Db<'_>)->Result<crate::cloud_licensing::OnlineStatus,String>{db.lock().map_err(|e|e.to_string())?.licensing.refresh_online().map_err(|e|e.to_string())}
#[tauri::command(async)]
fn license_status(db: Db<'_>) -> Result<LicenseStatus, String> {
    db.lock()
        .map_err(|e| e.to_string())?
        .licensing
        .status()
        .map_err(|e| e.to_string())
}
#[tauri::command(async)]
fn import_license(app: tauri::AppHandle, db: Db<'_>) -> Result<Option<LicenseStatus>, String> {
    let Some(selected) = app
        .dialog()
        .file()
        .add_filter("Karivo signed license", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = selected.into_path().map_err(|e| e.to_string())?;
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_LICENSE_BYTES as u64 {
        return Err("Choose a Karivo license file no larger than 16 KB.".into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let status = db
        .lock()
        .map_err(|e| e.to_string())?
        .licensing
        .import_license(&bytes)
        .map_err(|e| e.to_string())?;
    Ok(Some(status))
}
#[tauri::command(async)]
fn export_activation_request(app: tauri::AppHandle, db: Db<'_>) -> Result<bool, String> {
    let request = db
        .lock()
        .map_err(|e| e.to_string())?
        .licensing
        .activation_request()
        .map_err(|e| e.to_string())?;
    let Some(selected) = app
        .dialog()
        .file()
        .add_filter("Karivo activation request", &["json"])
        .set_file_name("Karivo-activation-request.json")
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = selected.into_path().map_err(|e| e.to_string())?;
    let parent = path
        .parent()
        .ok_or_else(|| "Choose an existing folder or pendrive.".to_string())?;
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    file.write_all(request.as_bytes())
        .map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist_noclobber(path)
        .map_err(|_| "That filename already exists. Choose a new request filename.".to_string())?;
    Ok(true)
}

type Drive<'a> = State<'a, Mutex<crate::drive_backup::DriveService>>;
fn drive_authorize(db: &Db<'_>, token: &str) -> Result<(), String> {
    db.lock().map_err(|_| "The workspace is busy.".to_string())?.db.authorize(token).map_err(|e|e.to_string())
}
#[tauri::command(async)]
fn drive_status(db: Db<'_>, drive: Drive<'_>, token: String) -> Result<crate::drive_backup::DriveStatus,String> {
    drive_authorize(&db,&token)?;
    drive.try_lock().map_err(|_|"Google Drive is busy. Try again shortly.".to_string())?.status().map_err(|e|e.to_string())
}
#[tauri::command(async)]
fn connect_drive(db: Db<'_>, drive: Drive<'_>, token: String, passphrase:String) -> Result<(),String> {
    drive_authorize(&db,&token)?;
    let service=drive.lock().map_err(|e|e.to_string())?;
    service.connect(&passphrase).map_err(|e|e.to_string())?;
    service.run(true,|password|db.lock().map_err(|_|anyhow::anyhow!("The workspace is busy"))?.db.drive_snapshot(password)).map_err(|e|e.to_string())
}
#[tauri::command(async)]
fn backup_to_drive(db: Db<'_>, drive: Drive<'_>, token: String) -> Result<(),String> {
    drive_authorize(&db,&token)?;
    drive.lock().map_err(|e|e.to_string())?.run(true,|password|db.lock().map_err(|_|anyhow::anyhow!("The workspace is busy"))?.db.drive_snapshot(password)).map_err(|e|e.to_string())
}
#[tauri::command(async)]
fn disconnect_drive(db: Db<'_>, drive: Drive<'_>, token: String) -> Result<(),String> {
    drive_authorize(&db,&token)?;
    drive.lock().map_err(|e|e.to_string())?.disconnect().map_err(|e|e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let path = if cfg!(debug_assertions) {
                std::env::var_os("KARIVO_DATA_DIR")
                    .map(std::path::PathBuf::from)
                    .unwrap_or(app.path().app_data_dir()?)
            } else {
                app.path().app_data_dir()?
            };
            app.manage(Mutex::new(crate::drive_backup::DriveService::new(path.join("google-drive"))?));
            let mut licensing = LicenseManager::for_this_computer(&path.join("licensing"))?;
            let _ = licensing.refresh_online();
            app.manage(Mutex::new(DesktopState {
                db: Database::open(&path)?,
                licensing,
            }));
            let handle = app.handle().clone();
            thread::spawn(move || {
              let mut cloud_ticks=0u32;
              loop {
                let db = handle.state::<Mutex<DesktopState>>();
                if let Ok(mut db) = db.lock() {
                    cloud_ticks+=1;
                    if cloud_ticks%15==0 { let _=db.licensing.refresh_online(); }
                    let result = (|| -> anyhow::Result<()> {
                        if db.db.local_backup_due()? {
                            db.db.create_local_backup()?;
                        } else {
                            db.db.prune_local_backups()?;
                        }
                        Ok(())
                    })();
                    if let Err(error) = result {
                        let _ = handle.emit("backup-error", error.to_string());
                    }
                }
                // Network uploads run without holding the business database lock.
                let drive=handle.state::<Mutex<crate::drive_backup::DriveService>>();
                if let Ok(service)=drive.try_lock() {
                    let _=service.run(false,|password|db.lock().map_err(|_|anyhow::anyhow!("The workspace is busy"))?.db.drive_snapshot(password));
                }
                thread::sleep(Duration::from_secs(60));
              }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            drive_status, connect_drive, backup_to_drive, disconnect_drive,
            boot,
            license_status,
            online_license_state,
            register_online,
            activate_online,
            refresh_online,
            import_license,
            export_activation_request,
            setup,
            login,
            logout,
            snapshot,
            set_opening_cash,
            add_expense,
            cancel_expense,
            save_rate,
            add_type,
            archive_type,
            add_party,
            save_party,
            save_shop,
            post_bill,
            record_payment,
            void_bill,
            add_opening_stock,
            local_backup,
            restore_local_snapshot,
            export_backup,
            restore_backup,
            print_bill
        ])
        .run(tauri::generate_context!())
        .expect("Karivo could not start. Check that the local data folder is accessible.");
}
