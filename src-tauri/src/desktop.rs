use crate::{database::Database, models::*};
use std::{sync::Mutex, thread, time::Duration};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

type Db<'a> = State<'a, Mutex<Database>>;
macro_rules! db_call {
    ($state:expr, $method:ident $(, $arg:expr)*) => {
        $state.lock().map_err(|_| "The database is busy. Restart Karivo.".to_string())?
            .$method($($arg),*).map_err(|e| e.to_string())
    };
}

#[tauri::command(async)]
fn boot(db: Db<'_>) -> Result<Boot, String> {
    db_call!(db, boot)
}
#[tauri::command(async)]
fn setup(db: Db<'_>, name: String, owner: String, password: String) -> Result<Session, String> {
    db_call!(db, setup, &name, &owner, &password)
}
#[tauri::command(async)]
fn login(db: Db<'_>, owner: String, password: String) -> Result<Session, String> {
    db_call!(db, login, &owner, &password)
}
#[tauri::command(async)]
fn logout(db: Db<'_>, token: String) -> Result<(), String> {
    db_call!(db, logout, &token)
}
#[tauri::command(async)]
fn snapshot(db: Db<'_>, token: String) -> Result<Snapshot, String> {
    db_call!(db, snapshot, &token)
}
#[tauri::command(async)]
fn save_rate(
    db: Db<'_>,
    token: String,
    metal: Metal,
    date: String,
    amount: String,
) -> Result<(), String> {
    db_call!(db, save_rate, &token, metal, &date, &amount)
}
#[tauri::command(async)]
fn add_type(db: Db<'_>, token: String, metal: Metal, name: String) -> Result<(), String> {
    db_call!(db, add_type, &token, metal, &name)
}
#[tauri::command(async)]
fn archive_type(db: Db<'_>, token: String, id: String) -> Result<(), String> {
    db_call!(db, archive_type, &token, &id)
}
#[tauri::command(async)]
fn add_party(db: Db<'_>, token: String, name: String, phone: String) -> Result<(), String> {
    db_call!(db, add_party, &token, &name, &phone)
}
#[tauri::command(async)]
fn save_party(db: Db<'_>, token: String, input: PartyInput) -> Result<(), String> {
    db_call!(db, save_party, &token, input)
}
#[tauri::command(async)]
fn save_shop(db: Db<'_>, token: String, input: Shop) -> Result<(), String> {
    db_call!(db, save_shop, &token, input)
}
#[tauri::command(async)]
fn post_bill(db: Db<'_>, token: String, input: BillInput) -> Result<String, String> {
    db_call!(db, post_bill, &token, input)
}
#[tauri::command(async)]
fn record_payment(db: Db<'_>, token: String, input: PaymentInput) -> Result<(), String> {
    db_call!(db, record_payment, &token, input)
}
#[tauri::command(async)]
fn void_bill(db: Db<'_>, token: String, id: String, reason: String) -> Result<(), String> {
    db_call!(db, void_bill, &token, &id, &reason)
}
#[tauri::command(async)]
fn add_opening_stock(
    db: Db<'_>,
    token: String,
    input: LineInput,
    note: String,
) -> Result<(), String> {
    db_call!(db, add_opening_stock, &token, input, &note)
}
#[tauri::command(async)]
fn local_backup(db: Db<'_>, token: String) -> Result<(), String> {
    db_call!(db, manual_local_backup, &token)
}

#[tauri::command(async)]
fn restore_local_snapshot(
    db: Db<'_>,
    token: String,
    id: String,
    confirmation: String,
) -> Result<(), String> {
    db_call!(db, restore_local_snapshot, &token, &id, &confirmation)
}

#[tauri::command(async)]
fn export_backup(
    app: tauri::AppHandle,
    db: Db<'_>,
    token: String,
    password: String,
) -> Result<bool, String> {
    {
        db.lock()
            .map_err(|e| e.to_string())?
            .authorize(&token)
            .map_err(|e| e.to_string())?;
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
    db_call!(db, export_backup, &token, &path, &password)?;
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
        if guard.boot().map_err(|e| e.to_string())?.initialized {
            guard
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
    db_call!(db, authorize, &token)?;
    window.print().map_err(|e| e.to_string())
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
            app.manage(Mutex::new(Database::open(&path)?));
            let handle = app.handle().clone();
            thread::spawn(move || loop {
                let db = handle.state::<Mutex<Database>>();
                if let Ok(mut db) = db.lock() {
                    let result = (|| -> anyhow::Result<()> {
                        if db.local_backup_due()? {
                            db.create_local_backup()?;
                        }
                        Ok(())
                    })();
                    if let Err(error) = result {
                        let _ = handle.emit("backup-error", error.to_string());
                    }
                }
                thread::sleep(Duration::from_secs(60));
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            boot,
            setup,
            login,
            logout,
            snapshot,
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
