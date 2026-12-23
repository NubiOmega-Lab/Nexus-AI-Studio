use nexus_core::db::Database;

fn temp_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "nexus-m1-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn migrations_are_repeatable_and_foreign_keys_are_enforced() {
    let dir = temp_dir("migrations");
    let mut db = Database::open(&dir).unwrap();
    let first = db.migrate().unwrap();
    assert_eq!(
        first,
        vec![
            "0001_initial_schema.sql",
            "0002_recovery.sql",
            "0003_media_assets.sql",
            "0004_timeline_engine.sql"
        ]
    );
    let second = db.migrate().unwrap();
    assert!(second.is_empty());
    assert_eq!(db.foreign_keys_enabled().unwrap(), 1);
    assert_eq!(db.journal_mode().unwrap().to_lowercase(), "wal");

    // Foreign key enforcement: asset referencing missing project must fail.
    let err = db
        .execute_raw(
            "INSERT INTO assets (id, project_id, relative_path, media_type, created_at) VALUES ('a1','missing','media/a.mp4','video','2026-12-23')",
        )
        .unwrap_err();
    assert_eq!(err.code, "InvalidInput");
    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn project_crud_survives_reopen_with_unicode_and_spaces() {
    let dir = temp_dir("crud");
    let mut db = Database::open(&dir).unwrap();
    db.migrate().unwrap();
    let created = db
        .create_project("CGA Production Épisode 01", r#"{"local_only":true}"#)
        .unwrap();
    assert!(created
        .root_path
        .starts_with(dir.to_string_lossy().as_ref()));
    assert!(std::path::Path::new(&created.manifest_path).is_file());
    assert_eq!(db.list_projects().unwrap().len(), 1);

    db.save_project(
        &created.id,
        "CGA Production Épisode 01 — Final",
        r#"{"autosave_sec":30}"#,
    )
    .unwrap();
    let copy = db.duplicate_project(&created.id, "CGA Copy").unwrap();
    assert_ne!(copy.id, created.id);
    assert_eq!(db.list_projects().unwrap().len(), 2);

    drop(db);
    let mut reopened = Database::open(&dir).unwrap();
    reopened.migrate().unwrap();
    let loaded = reopened.open_project(&created.id).unwrap();
    assert_eq!(loaded.project.name, "CGA Production Épisode 01 — Final");
    assert_eq!(loaded.sequences.len(), 1);
    assert_eq!(loaded.sequences[0].fps_num, 30);
    assert_eq!(loaded.sequences[0].fps_den, 1);

    reopened.delete_project(&copy.id).unwrap();
    assert_eq!(reopened.list_projects().unwrap().len(), 1);
    drop(reopened);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn checkpoint_recovery_restores_last_valid_manifest_after_interrupted_write() {
    let dir = temp_dir("recovery");
    let mut db = Database::open(&dir).unwrap();
    db.migrate().unwrap();
    let project = db.create_project("Recovery Test", "{}").unwrap();
    db.autosave_checkpoint(&project.id, 7, r#"{"revision":7,"clips":[]}"#)
        .unwrap();

    // Simulate an interrupted atomic write: truncated/corrupt manifest on disk.
    std::fs::write(&project.manifest_path, b"{corrupt-half-of-manifest").unwrap();
    let report = db.recover_project(&project.id).unwrap();
    assert!(report.recovered);
    assert_eq!(report.revision, 7);
    assert!(
        std::fs::read_to_string(&project.manifest_path)
            .unwrap()
            .contains("\"revision\": 7")
            || std::fs::read_to_string(&project.manifest_path)
                .unwrap()
                .contains("\"revision\":7")
    );
    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn settings_reject_secret_keys_and_project_path_traversal() {
    let dir = temp_dir("security");
    let mut db = Database::open(&dir).unwrap();
    db.migrate().unwrap();
    assert!(db.set_setting("local_only", "true").is_ok());
    assert_eq!(db.get_settings().unwrap()["local_only"], true);
    let denied = db
        .set_setting("gemini_api_key", "\"sk-secret\"")
        .unwrap_err();
    assert_eq!(denied.code, "PermissionDenied");
    let bad = db.create_project("../../escape", "{}").unwrap_err();
    assert_eq!(bad.code, "InvalidInput");
    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}
