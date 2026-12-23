pub mod commands;
pub mod ipc;
pub mod path_policy;

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::app_health
        ])
        .run(tauri::generate_context!())
        .expect("error while running NEXUS AI Video Studio");
}
