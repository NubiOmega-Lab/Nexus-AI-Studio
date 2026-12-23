use std::path::Path;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::db::Database;
use crate::ipc::{validate_envelope, Envelope, RpcError, SCHEMA_VERSION};
use crate::media::{MediaJob, MediaService, NativeAsset};
use crate::models::{Checkpoint, ProjectBundle, ProjectRecord, RecoveryReport};
use crate::process::MediaMetadata;

pub struct AppState {
    pub db: Arc<Mutex<Database>>,
    pub media: MediaService,
}

fn string_param<'a>(envelope: &'a Envelope<Value>, key: &str) -> Result<&'a str, RpcError> {
    envelope
        .payload
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| RpcError::invalid_input("Missing required string parameter"))
}

fn check(envelope: &Envelope<Value>) -> Result<(), RpcError> {
    validate_envelope(envelope)
}

fn lock_db<'a>(
    state: &'a State<'_, AppState>,
) -> Result<std::sync::MutexGuard<'a, Database>, RpcError> {
    state
        .db
        .lock()
        .map_err(|_| RpcError::internal("Database lock poisoned"))
}

pub const APP_NAME: &str = "NEXUS AI Video Studio";
pub const APP_VERSION: &str = "1.3.0";

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct RuntimeInfo {
    pub app_name: &'static str,
    pub app_version: &'static str,
    pub schema_version: &'static str,
    pub runtime: &'static str,
    pub capabilities: Vec<&'static str>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct HealthResult {
    pub status: &'static str,
    pub app_name: &'static str,
    pub schema_version: &'static str,
    pub ffmpeg_available: bool,
}

#[tauri::command]
pub fn app_info(envelope: Envelope<Value>) -> Result<RuntimeInfo, RpcError> {
    validate_envelope(&envelope)?;
    Ok(RuntimeInfo {
        app_name: APP_NAME,
        app_version: APP_VERSION,
        schema_version: SCHEMA_VERSION,
        runtime: "tauri",
        capabilities: vec!["core:default", "app:info", "app:health"],
    })
}

#[tauri::command]
pub fn app_health(envelope: Envelope<Value>) -> Result<HealthResult, RpcError> {
    validate_envelope(&envelope)?;
    Ok(HealthResult {
        status: "ok",
        app_name: APP_NAME,
        schema_version: SCHEMA_VERSION,
        ffmpeg_available: ffmpeg_on_path(),
    })
}

#[tauri::command]
pub fn project_list(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<Vec<ProjectRecord>, RpcError> {
    check(&envelope)?;
    lock_db(&state)?.list_projects()
}

#[tauri::command]
pub fn project_create(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<ProjectRecord, RpcError> {
    check(&envelope)?;
    let name = string_param(&envelope, "name")?;
    let settings = envelope
        .payload
        .get("settings_json")
        .and_then(Value::as_str)
        .unwrap_or("{}");
    lock_db(&state)?.create_project(name, settings)
}

#[tauri::command]
pub fn project_open(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<ProjectBundle, RpcError> {
    check(&envelope)?;
    lock_db(&state)?.open_project(string_param(&envelope, "id")?)
}

#[tauri::command]
pub fn project_save(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<ProjectRecord, RpcError> {
    check(&envelope)?;
    let id = string_param(&envelope, "id")?;
    let name = string_param(&envelope, "name")?;
    let settings = envelope
        .payload
        .get("settings_json")
        .and_then(Value::as_str)
        .unwrap_or("{}");
    lock_db(&state)?.save_project(id, name, settings)
}

#[tauri::command]
pub fn project_duplicate(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<ProjectRecord, RpcError> {
    check(&envelope)?;
    let id = string_param(&envelope, "id")?;
    let new_name = string_param(&envelope, "new_name")?;
    lock_db(&state)?.duplicate_project(id, new_name)
}

#[tauri::command]
pub fn project_rename(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<ProjectRecord, RpcError> {
    check(&envelope)?;
    let id = string_param(&envelope, "id")?;
    let new_name = string_param(&envelope, "new_name")?;
    lock_db(&state)?.rename_project(id, new_name)
}

#[tauri::command]
pub fn project_delete(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<(), RpcError> {
    check(&envelope)?;
    lock_db(&state)?.delete_project(string_param(&envelope, "id")?)
}

#[tauri::command]
pub fn project_recover(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<RecoveryReport, RpcError> {
    check(&envelope)?;
    lock_db(&state)?.recover_project(string_param(&envelope, "id")?)
}

#[tauri::command]
pub fn project_autosave_checkpoint(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<Checkpoint, RpcError> {
    check(&envelope)?;
    let id = string_param(&envelope, "id")?;
    let revision = envelope
        .payload
        .get("revision")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let snapshot = envelope
        .payload
        .get("snapshot_json")
        .and_then(Value::as_str)
        .unwrap_or("{}");
    lock_db(&state)?.autosave_checkpoint(id, revision, snapshot)
}

#[tauri::command]
pub fn settings_get(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<Value, RpcError> {
    check(&envelope)?;
    lock_db(&state)?.get_settings()
}

#[tauri::command]
pub fn settings_set(state: State<'_, AppState>, envelope: Envelope<Value>) -> Result<(), RpcError> {
    check(&envelope)?;
    let key = string_param(&envelope, "key")?;
    let value = envelope
        .payload
        .get("value_json")
        .and_then(Value::as_str)
        .ok_or_else(|| RpcError::invalid_input("Missing value_json"))?;
    lock_db(&state)?.set_setting(key, value)
}

fn string_list_param(envelope: &Envelope<Value>, key: &str) -> Result<Vec<String>, RpcError> {
    envelope
        .payload
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| RpcError::invalid_input("Missing required array parameter"))?
        .iter()
        .map(|v| {
            v.as_str()
                .map(String::from)
                .ok_or_else(|| RpcError::invalid_input("Invalid path in array"))
        })
        .collect()
}

#[tauri::command]
pub fn media_import(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<Vec<String>, RpcError> {
    check(&envelope)?;
    let project_id = string_param(&envelope, "project_id")?;
    let paths = string_list_param(&envelope, "paths")?;
    let mode = envelope
        .payload
        .get("import_mode")
        .and_then(Value::as_str)
        .unwrap_or("copy");
    state.media.import_assets(project_id, &paths, mode)
}

#[tauri::command]
pub fn media_list(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<Vec<NativeAsset>, RpcError> {
    check(&envelope)?;
    state
        .media
        .list_assets(string_param(&envelope, "project_id")?)
}

#[tauri::command]
pub fn media_jobs(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<Vec<MediaJob>, RpcError> {
    check(&envelope)?;
    state
        .media
        .list_jobs(string_param(&envelope, "project_id")?)
}

#[tauri::command]
pub fn media_job_cancel(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<(), RpcError> {
    check(&envelope)?;
    state.media.cancel_job(string_param(&envelope, "job_id")?)
}

#[tauri::command]
pub fn media_job_retry(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<(), RpcError> {
    check(&envelope)?;
    state.media.retry_job(string_param(&envelope, "job_id")?)
}

#[tauri::command]
pub fn media_relink(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<NativeAsset, RpcError> {
    check(&envelope)?;
    let asset_id = string_param(&envelope, "asset_id")?;
    state
        .media
        .relink_asset(asset_id, string_param(&envelope, "new_path")?)
}

#[tauri::command]
pub fn media_remove(state: State<'_, AppState>, envelope: Envelope<Value>) -> Result<(), RpcError> {
    check(&envelope)?;
    state
        .media
        .remove_asset(string_param(&envelope, "asset_id")?)
}

#[tauri::command]
pub fn media_thumbnail(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<Option<String>, RpcError> {
    check(&envelope)?;
    state
        .media
        .thumbnail_data(string_param(&envelope, "asset_id")?)
}

#[tauri::command]
pub fn media_waveform(
    state: State<'_, AppState>,
    envelope: Envelope<Value>,
) -> Result<Option<Value>, RpcError> {
    check(&envelope)?;
    state
        .media
        .waveform_peaks(string_param(&envelope, "asset_id")?)
}

#[tauri::command]
pub fn media_probe(envelope: Envelope<Value>) -> Result<MediaMetadata, RpcError> {
    check(&envelope)?;
    crate::process::probe_media(Path::new(string_param(&envelope, "path")?))
}

fn ffmpeg_on_path() -> bool {
    let Some(paths) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&paths)
        .any(|dir| dir.join("ffmpeg.exe").is_file() || dir.join("ffmpeg").is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commands_reject_unknown_schema_version() {
        let mut env = Envelope::new("c1".into(), serde_json::json!({}));
        env.schema_version = "0.0".into();
        assert_eq!(app_info(env.clone()).unwrap_err().code, "InvalidInput");
        assert_eq!(app_health(env).unwrap_err().code, "InvalidInput");
    }

    #[test]
    fn commands_return_typed_payloads() {
        let info = app_info(Envelope::new("c2".into(), serde_json::json!({}))).unwrap();
        assert_eq!(info.runtime, "tauri");
        assert_eq!(info.schema_version, SCHEMA_VERSION);
        let health = app_health(Envelope::new("c3".into(), serde_json::json!({}))).unwrap();
        assert_eq!(health.status, "ok");
    }
}
