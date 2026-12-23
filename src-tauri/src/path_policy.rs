use std::path::{Component, Path, PathBuf};

use crate::ipc::RpcError;

/// Validate a project-relative path. Rejects absolute paths, drive prefixes,
/// parent traversal, null bytes and colon-prefixed Windows ADS paths.
pub fn validate_project_relative(relative: &str) -> Result<PathBuf, RpcError> {
    if relative.is_empty() || relative.contains('\0') {
        return Err(RpcError::invalid_input("Empty or invalid path"));
    }
    let normalized = relative.replace('\\', "/");
    if normalized.starts_with('/') || normalized.starts_with("//") {
        return Err(RpcError::invalid_input("Absolute paths are not allowed"));
    }
    if normalized.len() >= 2 && normalized.as_bytes()[1] == b':' {
        return Err(RpcError::invalid_input(
            "Drive-qualified paths are not allowed",
        ));
    }
    let path = Path::new(&normalized);
    for component in path.components() {
        match component {
            Component::Normal(part) => {
                let text = part.to_string_lossy();
                if text.contains(':') {
                    return Err(RpcError::invalid_input(
                        "Alternate data streams are not allowed",
                    ));
                }
            }
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(RpcError::invalid_input("Path traversal is not allowed"));
            }
            Component::CurDir => {}
        }
    }
    Ok(PathBuf::from(&normalized))
}

/// Ensure a resolved path stays inside the canonical project root (symlink escape check).
pub fn ensure_within_base(base: &Path, relative: &str) -> Result<PathBuf, RpcError> {
    let rel = validate_project_relative(relative)?;
    let candidate = base.join(&rel);
    if !base.exists() {
        return Ok(candidate);
    }
    let canonical_base = base
        .canonicalize()
        .map_err(|_| RpcError::internal("Cannot resolve project root"))?;
    if candidate.exists() {
        let canonical_candidate = candidate
            .canonicalize()
            .map_err(|_| RpcError::internal("Cannot resolve target"))?;
        if !canonical_candidate.starts_with(&canonical_base) {
            return Err(RpcError::invalid_input("Path escapes project root"));
        }
        return Ok(canonical_candidate);
    }
    Ok(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_safe_relative_paths() {
        assert_eq!(
            validate_project_relative("media/clip.mp4").unwrap(),
            PathBuf::from("media/clip.mp4")
        );
        assert_eq!(
            validate_project_relative("./media/clip.mp4").unwrap(),
            PathBuf::from("./media/clip.mp4")
        );
        assert!(validate_project_relative("CGA Production Épisode 01/clip 1.mp4").is_ok());
    }

    #[test]
    fn rejects_absolute_traversal_and_nul() {
        for bad in [
            "",
            "../secret",
            "media/../secret",
            "C:\\Windows\\win.ini",
            "/etc/passwd",
            "media\\..\\secret",
            "media\0x.mp4",
            "media/file.mp4:stream",
        ] {
            assert!(
                validate_project_relative(bad).is_err(),
                "should reject: {bad}"
            );
        }
    }
}
