use nexus_core::ipc::{normalize_error, Envelope, RpcError};
use nexus_core::path_policy::validate_project_relative;

#[test]
fn envelope_carries_schema_version_and_correlation_id() {
    let env = Envelope::new("corr-123".to_string(), serde_json::json!({ "ping": "ok" }));
    assert_eq!(env.schema_version, "1.0");
    assert_eq!(env.correlation_id, "corr-123");
    let json = serde_json::to_string(&env).unwrap();
    assert!(json.contains("\"schema_version\":\"1.0\""));
    assert!(json.contains("\"correlation_id\":\"corr-123\""));
}

#[test]
fn normalized_error_redacts_secrets_and_paths() {
    let err = RpcError::internal("API key sk-12345 at F:\\secret\\file.db");
    let normalized = normalize_error(&err);
    assert_eq!(normalized.code, "Internal");
    assert!(!normalized.message.contains("sk-12345"));
    assert!(!normalized.message.contains("F:\\"));
}

#[test]
fn path_policy_rejects_traversal_absolute_and_unsafe_inputs() {
    assert!(validate_project_relative("media/clip.mp4").is_ok());
    assert!(validate_project_relative("../../secrets.txt").is_err());
    assert!(validate_project_relative("media/../private.txt").is_err());
    assert!(validate_project_relative("C:\\Windows\\win.ini").is_err());
    assert!(validate_project_relative("/etc/passwd").is_err());
    assert!(validate_project_relative("media\\..\\secret").is_err());
    assert!(validate_project_relative("media\0file.mp4").is_err());
}
