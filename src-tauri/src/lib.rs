pub mod commands;
pub mod db;
pub mod ipc;
pub mod models;
pub mod path_policy;

use std::sync::Mutex;

use commands::AppState;
use db::Database;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::app_health,
            commands::project_list,
            commands::project_create,
            commands::project_open,
            commands::project_save,
            commands::project_duplicate,
            commands::project_rename,
            commands::project_delete,
            commands::project_recover,
            commands::project_autosave_checkpoint,
            commands::settings_get,
            commands::settings_set,
        ])
        .setup(|app| {
            let dir = app
                .path()
                .app_data_dir()
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            let mut db = Database::open(&dir).map_err(|e| std::io::Error::other(e.message))?;
            db.migrate().map_err(|e| std::io::Error::other(e.message))?;
            app.manage(AppState { db: Mutex::new(db) });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running NEXUS AI Video Studio");
}
