use serde::{Deserialize, Serialize};

pub const SCHEMA_VERSION: &str = "1.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Envelope<T> {
    pub schema_version: String,
    pub correlation_id: String,
    pub payload: T,
}

impl<T> Envelope<T> {
    pub fn new(correlation_id: String, payload: T) -> Self {
        Self {
            schema_version: SCHEMA_VERSION.to_string(),
            correlation_id,
            payload,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RpcError {
    pub code: String,
    pub message: String,
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for RpcError {}

impl From<std::io::Error> for RpcError {
    fn from(_: std::io::Error) -> Self {
        Self::internal("I/O error")
    }
}

impl RpcError {
    pub fn invalid_input(msg: &str) -> Self {
        Self {
            code: "InvalidInput".to_string(),
            message: redact(msg),
        }
    }
    pub fn internal(msg: &str) -> Self {
        Self {
            code: "Internal".to_string(),
            message: redact(msg),
        }
    }
}

pub fn validate_envelope<T>(envelope: &Envelope<T>) -> Result<(), RpcError> {
    if envelope.schema_version != SCHEMA_VERSION {
        return Err(RpcError::invalid_input("Unsupported IPC schema version"));
    }
    if envelope.correlation_id.is_empty() || envelope.correlation_id.len() > 128 {
        return Err(RpcError::invalid_input("Invalid correlation id"));
    }
    Ok(())
}

/// Normalized error with credential and absolute-path redaction for logs and IPC responses.
pub fn normalize_error(error: &RpcError) -> RpcError {
    RpcError {
        code: error.code.clone(),
        message: redact(&error.message),
    }
}

fn redact(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        // Redact API-key-like tokens (sk-... or AIza...).
        if input[i..].starts_with("sk-") || input[i..].starts_with("AIza") {
            out.push_str("[redacted]");
            i += 3;
            while i < bytes.len()
                && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'-' || bytes[i] == b'_')
            {
                i += 1;
            }
            continue;
        }
        // Redact absolute Windows paths (C:\...) and Unix paths (/...).
        let is_drive =
            i + 1 < bytes.len() && bytes[i].is_ascii_alphabetic() && bytes[i + 1] == b':';
        let is_unix_root = bytes[i] == b'/' && i > 0 && bytes[i - 1].is_ascii_whitespace();
        if is_drive || is_unix_root {
            out.push_str("[path]");
            while i < bytes.len()
                && !bytes[i].is_ascii_whitespace()
                && bytes[i] != b'"'
                && bytes[i] != b'\''
            {
                i += 1;
            }
            continue;
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    if out.len() > 240 {
        out.truncate(240);
        out.push('…');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelope_validation_enforces_schema_and_correlation_id() {
        assert!(validate_envelope(&Envelope::new("c1".into(), 1)).is_ok());
        let mut bad = Envelope::new("c1".into(), 1);
        bad.schema_version = "9.9".into();
        assert_eq!(validate_envelope(&bad).unwrap_err().code, "InvalidInput");
        let mut bad_id = Envelope::new("".into(), 1);
        assert_eq!(validate_envelope(&bad_id).unwrap_err().code, "InvalidInput");
        bad_id.correlation_id = "x".repeat(129);
        assert_eq!(validate_envelope(&bad_id).unwrap_err().code, "InvalidInput");
    }

    #[test]
    fn normalization_redacts_credentials_and_paths() {
        let err = RpcError::internal("API key sk-secret123 at F:\\secret\\file.db /etc/passwd");
        let clean = normalize_error(&err);
        assert_eq!(clean.code, "Internal");
        assert!(!clean.message.contains("sk-secret123"));
        assert!(!clean.message.contains("F:\\"));
        assert!(!clean.message.contains("/etc/passwd"));
    }
}
