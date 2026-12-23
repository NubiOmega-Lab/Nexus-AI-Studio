use serde::Serialize;
use serde_json::Value;

use crate::ipc::{validate_envelope, Envelope, RpcError, SCHEMA_VERSION};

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
