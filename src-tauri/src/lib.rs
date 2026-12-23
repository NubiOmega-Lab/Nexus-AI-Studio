pub mod commands;
pub mod db;
pub mod ipc;
pub mod media;
pub mod models;
pub mod path_policy;
pub mod process;
pub mod timeline;
pub mod timeline_gateway;
pub mod timeline_store;

use std::sync::{Arc, Mutex};

use commands::AppState;
use db::Database;
use media::MediaService;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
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
            commands::media_import,
            commands::media_list,
            commands::media_jobs,
            commands::media_job_cancel,
            commands::media_job_retry,
            commands::media_relink,
            commands::media_remove,
            commands::media_thumbnail,
            commands::media_waveform,
            commands::media_probe,
            commands::timeline_apply_command,
            commands::timeline_get_snapshot,
            commands::timeline_undo,
            commands::timeline_redo,
            commands::timeline_create_sequence,
        ])
        .setup(|app| {
            let dir = app
                .path()
                .app_data_dir()
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            let mut db = Database::open(&dir).map_err(|e| std::io::Error::other(e.message))?;
            db.migrate().map_err(|e| std::io::Error::other(e.message))?;
            let db = Arc::new(Mutex::new(db));
            let media = MediaService::new(db.clone());
            app.manage(AppState { db, media });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running NEXUS AI Video Studio");
}
