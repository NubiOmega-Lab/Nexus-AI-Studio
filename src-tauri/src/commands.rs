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
// ---------------------------------------------------------------------------
// M3.7 timeline IPC: typed request/response over the native gateway.
// Requests are closed objects; the command envelope stays raw JSON so the
// gateway's closed-payload validator sees unknown properties. Responses
// carry structured errors (never absolute paths or secrets) and typed
// events, which the Tauri wrappers also emit as `timeline-event` hints
// after the gateway transaction has committed.
// ---------------------------------------------------------------------------

use crate::timeline::{TimelineError, TimelineErrorCode};
use crate::timeline_gateway::{
    timeline_apply_command as gateway_apply_command,
    timeline_create_sequence as gateway_create_sequence,
    timeline_get_snapshot as gateway_get_snapshot, timeline_redo as gateway_redo,
    timeline_undo as gateway_undo, ApplyOutcome, CreateSequenceRequest, Rejection, SnapshotRequest,
    UndoRedoRequest,
};

fn timeline_request_error(
    code: TimelineErrorCode,
    message: &str,
    correlation_id: Option<&str>,
) -> Value {
    let mut error = TimelineError::new(code, message);
    error.correlation_id = Some(
        correlation_id
            .filter(|c| crate::timeline::is_valid_correlation_id(c))
            .map(str::to_string)
            .unwrap_or_else(|| format!("corr-{}", uuid::Uuid::new_v4().simple())),
    );
    serde_json::json!({
        "status": "rejected",
        "error": error,
        "events": [],
    })
}

/// Validate a closed IPC request object and return its fields.
fn closed_request<'a>(
    request: &'a Value,
    allowed: &[&str],
    required: &[&str],
) -> Result<&'a serde_json::Map<String, Value>, Value> {
    let Some(object) = request.as_object() else {
        return Err(timeline_request_error(
            TimelineErrorCode::InvalidPayload,
            "request must be an object",
            None,
        ));
    };
    let correlation = object.get("correlation_id").and_then(Value::as_str);
    for key in object.keys() {
        if !allowed.contains(&key.as_str()) {
            return Err(timeline_request_error(
                TimelineErrorCode::UnknownProperty,
                "Unknown request property",
                correlation,
            ));
        }
    }
    for key in required {
        match object.get(*key) {
            None | Some(Value::Null) => {
                return Err(timeline_request_error(
                    TimelineErrorCode::InvalidPayload,
                    "request is missing a required property",
                    correlation,
                ));
            }
            _ => {}
        }
    }
    Ok(object)
}

fn applied_response(outcome: &ApplyOutcome) -> Value {
    let mut value = serde_json::to_value(outcome).unwrap_or_else(|_| serde_json::json!({}));
    if let Some(object) = value.as_object_mut() {
        object.insert("status".to_string(), Value::String("applied".to_string()));
    }
    value
}

fn rejected_response(rejection: &Rejection) -> Value {
    serde_json::json!({
        "status": "rejected",
        "error": rejection.error,
        "events": rejection.events,
    })
}

pub fn handle_timeline_apply(db: &mut Database, request: &Value) -> Value {
    let object = match closed_request(
        request,
        &["sequence_id", "envelope"],
        &["sequence_id", "envelope"],
    ) {
        Ok(object) => object,
        Err(value) => return value,
    };
    let Some(sequence_id) = object.get("sequence_id").and_then(Value::as_str) else {
        return timeline_request_error(
            TimelineErrorCode::InvalidPayload,
            "sequence_id must be a string",
            None,
        );
    };
    let envelope = object.get("envelope").cloned().unwrap_or(Value::Null);
    match gateway_apply_command(db, sequence_id, &envelope) {
        Ok(outcome) => applied_response(&outcome),
        Err(rejection) => rejected_response(&rejection),
    }
}

pub fn handle_timeline_undo(db: &mut Database, request: &Value) -> Value {
    handle_timeline_undo_redo(db, request, true)
}

pub fn handle_timeline_redo(db: &mut Database, request: &Value) -> Value {
    handle_timeline_undo_redo(db, request, false)
}

fn handle_timeline_undo_redo(db: &mut Database, request: &Value, undo: bool) -> Value {
    if let Err(value) = closed_request(
        request,
        &["sequence_id", "correlation_id", "expected_revision"],
        &["sequence_id", "correlation_id", "expected_revision"],
    ) {
        return value;
    }
    let parsed: UndoRedoRequest = match serde_json::from_value(request.clone()) {
        Ok(parsed) => parsed,
        Err(_) => {
            return timeline_request_error(
                TimelineErrorCode::InvalidPayload,
                "request fields have invalid types",
                request.get("correlation_id").and_then(Value::as_str),
            )
        }
    };
    let result = if undo {
        gateway_undo(db, &parsed)
    } else {
        gateway_redo(db, &parsed)
    };
    match result {
        Ok(outcome) => applied_response(&outcome),
        Err(rejection) => rejected_response(&rejection),
    }
}

pub fn handle_timeline_snapshot(db: &mut Database, request: &Value) -> Value {
    if let Err(value) = closed_request(
        request,
        &[
            "sequence_id",
            "correlation_id",
            "revision",
            "pages",
            "page_size",
        ],
        &["sequence_id", "correlation_id"],
    ) {
        // Snapshot surface keeps the contract error-response shape.
        let correlation = request.get("correlation_id").and_then(Value::as_str);
        let code = value
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(Value::as_str)
            .unwrap_or("InvalidPayload")
            .to_string();
        return serde_json::json!({
            "schema_version": "1.0",
            "status": "error",
            "error": {
                "code": code,
                "message": "snapshot request is invalid",
                "retryable": false,
                "correlation_id": correlation
                    .filter(|c| crate::timeline::is_valid_correlation_id(c))
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("corr-{}", uuid::Uuid::new_v4().simple())),
            },
        });
    }
    let parsed: SnapshotRequest = match serde_json::from_value(request.clone()) {
        Ok(parsed) => parsed,
        Err(_) => {
            return serde_json::json!({
                "schema_version": "1.0",
                "status": "error",
                "error": {
                    "code": "InvalidPayload",
                    "message": "snapshot request fields have invalid types",
                    "retryable": false,
                    "correlation_id": request
                        .get("correlation_id")
                        .and_then(Value::as_str)
                        .filter(|c| crate::timeline::is_valid_correlation_id(c))
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("corr-{}", uuid::Uuid::new_v4().simple())),
                },
            })
        }
    };
    match gateway_get_snapshot(db, &parsed) {
        Ok(snapshot) => serde_json::to_value(snapshot).unwrap_or_else(|_| serde_json::json!({})),
        Err(error) => serde_json::to_value(error).unwrap_or_else(|_| serde_json::json!({})),
    }
}

pub fn handle_timeline_create_sequence(db: &mut Database, request: &Value) -> Value {
    if let Err(value) = closed_request(
        request,
        &[
            "project_id",
            "name",
            "width",
            "height",
            "fps_num",
            "fps_den",
        ],
        &[
            "project_id",
            "name",
            "width",
            "height",
            "fps_num",
            "fps_den",
        ],
    ) {
        return value;
    }
    let parsed: CreateSequenceRequest = match serde_json::from_value(request.clone()) {
        Ok(parsed) => parsed,
        Err(_) => {
            return timeline_request_error(
                TimelineErrorCode::InvalidPayload,
                "request fields have invalid types",
                None,
            )
        }
    };
    match gateway_create_sequence(db, &parsed) {
        Ok(sequence) => serde_json::json!({ "status": "ok", "sequence": sequence }),
        Err(mut error) => {
            if error.correlation_id.is_none() {
                error.correlation_id = Some(format!("corr-{}", uuid::Uuid::new_v4().simple()));
            }
            serde_json::json!({ "status": "rejected", "error": error, "events": [] })
        }
    }
}

fn emit_timeline_events(app: &tauri::AppHandle, response: &Value) {
    use tauri::Emitter;
    if let Some(events) = response.get("events").and_then(Value::as_array) {
        for event in events {
            // Events are hints; a failed emit never affects committed state.
            let _ = app.emit("timeline-event", event.clone());
        }
    }
}

fn lock_db_timeline<'a>(
    state: &'a State<'_, AppState>,
) -> Result<std::sync::MutexGuard<'a, Database>, Value> {
    state.db.lock().map_err(|_| {
        timeline_request_error(
            TimelineErrorCode::Internal,
            "Timeline operation failed",
            None,
        )
    })
}

#[tauri::command]
pub fn timeline_apply_command(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    request: Value,
) -> Value {
    let response = match lock_db_timeline(&state) {
        Ok(mut db) => handle_timeline_apply(&mut db, &request),
        Err(value) => value,
    };
    emit_timeline_events(&app, &response);
    response
}

#[tauri::command]
pub fn timeline_get_snapshot(state: State<'_, AppState>, request: Value) -> Value {
    match lock_db_timeline(&state) {
        Ok(mut db) => handle_timeline_snapshot(&mut db, &request),
        Err(value) => value,
    }
}

#[tauri::command]
pub fn timeline_undo(state: State<'_, AppState>, app: tauri::AppHandle, request: Value) -> Value {
    let response = match lock_db_timeline(&state) {
        Ok(mut db) => handle_timeline_undo(&mut db, &request),
        Err(value) => value,
    };
    emit_timeline_events(&app, &response);
    response
}

#[tauri::command]
pub fn timeline_redo(state: State<'_, AppState>, app: tauri::AppHandle, request: Value) -> Value {
    let response = match lock_db_timeline(&state) {
        Ok(mut db) => handle_timeline_redo(&mut db, &request),
        Err(value) => value,
    };
    emit_timeline_events(&app, &response);
    response
}

#[tauri::command]
pub fn timeline_create_sequence(state: State<'_, AppState>, request: Value) -> Value {
    match lock_db_timeline(&state) {
        Ok(mut db) => handle_timeline_create_sequence(&mut db, &request),
        Err(value) => value,
    }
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
