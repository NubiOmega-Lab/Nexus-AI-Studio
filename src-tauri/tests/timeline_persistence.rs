//! M3.2 SQLite migration 0004 + timeline persistence layer tests.

use nexus_core::db::Database;
use nexus_core::timeline::{
    Clip, EffectItem, EffectParameters, EffectType, RationalFps, TextItem, Track, TrackKind,
    Transform, TransitionItem, TransitionType, Volume,
};

fn temp_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "nexus-m3-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn setup(tag: &str) -> (std::path::PathBuf, Database, String) {
    let dir = temp_dir(tag);
    let mut db = Database::open(&dir).unwrap();
    let applied = db.migrate().unwrap();
    assert_eq!(
        applied,
        vec![
            "0001_initial_schema.sql",
            "0002_recovery.sql",
            "0003_media_assets.sql",
            "0004_timeline_engine.sql"
        ]
    );
    let project = db.create_project("Timeline Project", "{}").unwrap();
    (dir, db, project.id)
}

fn insert_asset(db: &Database, project_id: &str, asset_id: &str) {
    db.execute_raw(&format!(
        "INSERT INTO assets (id, project_id, relative_path, media_type, created_at) VALUES ('{asset_id}','{project_id}','media/{asset_id}.mp4','video','2026-12-24')"
    ))
    .unwrap();
}

#[test]
fn migration_0004_is_repeat_safe_and_foreign_keys_stay_on() {
    let (dir, mut db, _project_id) = setup("repeat");
    assert!(db.migrate().unwrap().is_empty());
    assert_eq!(db.foreign_keys_enabled().unwrap(), 1);
    drop(db);
    // Reopen: no migration reapplies, schema intact.
    let mut reopened = Database::open(&dir).unwrap();
    assert!(reopened.migrate().unwrap().is_empty());
    drop(reopened);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn sequence_track_clip_text_effect_transition_roundtrip() {
    let (dir, mut db, project_id) = setup("roundtrip");
    insert_asset(&db, &project_id, "ast-0001");
    insert_asset(&db, &project_id, "ast-0002");

    let sequence = {
        let mut store = db.timeline_store();
        store
            .create_sequence(
                &project_id,
                "Main",
                1920,
                1080,
                RationalFps {
                    fps_num: 30000,
                    fps_den: 1001,
                },
            )
            .unwrap()
    };
    assert_eq!(sequence.revision, 0);
    assert_eq!(sequence.ticks_per_second, 30000);
    assert_eq!(sequence.ticks_per_frame, 1001);
    assert_eq!(sequence.timebase, "rational_frame_ticks");
    let seq_id = sequence.sequence_id.clone();

    let track_v = Track {
        track_id: "tr-v1".into(),
        kind: TrackKind::Video,
        name: "Video 1".into(),
        order_index: 0,
        muted: false,
        locked: false,
    };
    let track_t = Track {
        track_id: "tr-t1".into(),
        kind: TrackKind::Text,
        name: "Titles".into(),
        order_index: 1,
        muted: false,
        locked: false,
    };
    // Same-FPS clip: source 1001..5005 => canonical duration 4004.
    let clip1 = Clip {
        clip_id: "clip-0001".into(),
        track_id: "tr-v1".into(),
        asset_id: "ast-0001".into(),
        timeline_start_tick: 0,
        duration_ticks: 4004,
        source_in_tick: 1001,
        source_out_tick: 5005,
        fps_num: 30000,
        fps_den: 1001,
        transform: Transform::default(),
        volume: Volume(1.0),
    };
    // Cross-FPS clip: source 24000/1001, 0..4004 source ticks converts to
    // 0..5005 canonical ticks at 30000/1001.
    let clip2 = Clip {
        clip_id: "clip-0002".into(),
        track_id: "tr-v1".into(),
        asset_id: "ast-0002".into(),
        timeline_start_tick: 4004,
        duration_ticks: 5005,
        source_in_tick: 0,
        source_out_tick: 4004,
        fps_num: 24000,
        fps_den: 1001,
        transform: Transform {
            x: 10.5,
            y: -20.0,
            scale: 1.25,
            opacity: 0.75,
            rotation: 90.0,
        },
        volume: Volume(0.5),
    };
    let text = TextItem {
        text_id: "txt-0001".into(),
        track_id: "tr-t1".into(),
        clip_id: "txt-0001".into(),
        text: "Hello NEXUS".into(),
        timeline_start_tick: 1001,
        duration_ticks: 3003,
    };
    let effect = EffectItem {
        effect_id: "fx-0001".into(),
        clip_id: "clip-0001".into(),
        effect_type: EffectType::Brightness,
        parameters: EffectParameters {
            intensity: 0.5,
            preset: None,
        },
    };
    let transition = TransitionItem {
        transition_id: "trn-0001".into(),
        track_id: "tr-v1".into(),
        left_clip_id: "clip-0001".into(),
        right_clip_id: "clip-0002".into(),
        transition_type: TransitionType::CrossDissolve,
        duration_ticks: 1001,
    };

    {
        let mut store = db.timeline_store();
        // Insert tracks out of order; load must sort by order_index.
        store.insert_track(&seq_id, &track_t).unwrap();
        store.insert_track(&seq_id, &track_v).unwrap();
        store.insert_clip(&seq_id, &clip2).unwrap();
        store.insert_clip(&seq_id, &clip1).unwrap();
        store.insert_text(&seq_id, &text).unwrap();
        store.insert_effect(&seq_id, &effect).unwrap();
        store.insert_transition(&seq_id, &transition).unwrap();
    }

    let state = db
        .timeline_store()
        .load_state(&seq_id)
        .unwrap()
        .expect("sequence state must load");
    assert_eq!(state.project_id, project_id);
    assert_eq!(state.sequence, sequence);
    assert_eq!(state.tracks, vec![track_v, track_t]);
    assert_eq!(state.clips, vec![clip1, clip2]);
    assert_eq!(state.texts, vec![text]);
    assert_eq!(state.effects, vec![effect]);
    assert_eq!(state.transitions, vec![transition]);

    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn insert_clip_rejects_missing_asset_wrong_track_and_bad_duration() {
    let (dir, mut db, project_id) = setup("rejects");
    insert_asset(&db, &project_id, "ast-0001");
    let seq_id = {
        let mut store = db.timeline_store();
        let seq = store
            .create_sequence(
                &project_id,
                "Main",
                1920,
                1080,
                RationalFps {
                    fps_num: 30,
                    fps_den: 1,
                },
            )
            .unwrap();
        store
            .insert_track(
                &seq.sequence_id,
                &Track {
                    track_id: "tr-v1".into(),
                    kind: TrackKind::Video,
                    name: "V1".into(),
                    order_index: 0,
                    muted: false,
                    locked: false,
                },
            )
            .unwrap();
        seq.sequence_id
    };
    let base = Clip {
        clip_id: "clip-0001".into(),
        track_id: "tr-v1".into(),
        asset_id: "ast-0001".into(),
        timeline_start_tick: 0,
        duration_ticks: 30,
        source_in_tick: 0,
        source_out_tick: 30,
        fps_num: 30,
        fps_den: 1,
        transform: Transform::default(),
        volume: Volume(1.0),
    };
    let mut store = db.timeline_store();

    let mut missing_asset = base.clone();
    missing_asset.asset_id = "ast-9999".into();
    let err = store.insert_clip(&seq_id, &missing_asset).unwrap_err();
    assert_eq!(err.code.as_str(), "AssetNotFound");

    let mut wrong_track = base.clone();
    wrong_track.track_id = "tr-9999".into();
    let err = store.insert_clip(&seq_id, &wrong_track).unwrap_err();
    assert_eq!(err.code.as_str(), "ConstraintViolation");

    let mut bad_duration = base.clone();
    bad_duration.duration_ticks = 31;
    let err = store.insert_clip(&seq_id, &bad_duration).unwrap_err();
    assert_eq!(err.code.as_str(), "InvalidRange");

    let err = store.insert_clip("seq-9999", &base).unwrap_err();
    assert_eq!(err.code.as_str(), "SequenceNotFound");

    // Duplicate track order_index within a sequence is rejected.
    let dup = Track {
        track_id: "tr-v2".into(),
        kind: TrackKind::Video,
        name: "V2".into(),
        order_index: 0,
        muted: false,
        locked: false,
    };
    let err = store.insert_track(&seq_id, &dup).unwrap_err();
    assert_eq!(err.code.as_str(), "ConstraintViolation");

    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn history_snapshot_revision_and_revision_guard() {
    let (dir, mut db, project_id) = setup("history");
    let seq_id = db
        .timeline_store()
        .create_sequence(
            &project_id,
            "Main",
            1280,
            720,
            RationalFps {
                fps_num: 25,
                fps_den: 1,
            },
        )
        .unwrap()
        .sequence_id;

    let mut store = db.timeline_store();
    // Atomic revision guard: expected 0 -> 1; stale expected 0 then fails.
    assert_eq!(store.bump_revision(&seq_id, 0).unwrap(), 1);
    let err = store.bump_revision(&seq_id, 0).unwrap_err();
    assert_eq!(err.code.as_str(), "InvalidRevision");
    assert_eq!(err.revision, Some(1));

    let entry = store
        .append_history(
            &seq_id,
            "corr-0001",
            "CreateTrack",
            r#"{"type":"CreateTrack","track_id":"tr-v1"}"#,
            r#"{"type":"DeleteTrack","track_id":"tr-v1"}"#,
            "1.0",
            0,
            1,
        )
        .unwrap();
    assert_eq!(entry.post_revision, 1);
    assert_eq!(entry.status, "applied");
    // UNIQUE(sequence_id, post_revision).
    let err = store
        .append_history(&seq_id, "corr-0002", "CreateTrack", "{}", "{}", "1.0", 0, 1)
        .unwrap_err();
    assert_eq!(err.code.as_str(), "ConstraintViolation");
    // post must equal pre + 1.
    let err = store
        .append_history(&seq_id, "corr-0003", "CreateTrack", "{}", "{}", "1.0", 1, 3)
        .unwrap_err();
    assert_eq!(err.code.as_str(), "ConstraintViolation");

    let history = store.load_history(&seq_id).unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].command_type, "CreateTrack");

    store
        .save_snapshot_revision(&seq_id, 1, r#"{"revision":1}"#)
        .unwrap();
    assert_eq!(
        store.load_snapshot_revision(&seq_id, 1).unwrap().as_deref(),
        Some(r#"{"revision":1}"#)
    );
    assert!(store.load_snapshot_revision(&seq_id, 2).unwrap().is_none());

    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn deleting_project_cascades_timeline_rows() {
    let (dir, mut db, project_id) = setup("cascade");
    let seq_id = {
        let mut store = db.timeline_store();
        let seq = store
            .create_sequence(
                &project_id,
                "Main",
                1920,
                1080,
                RationalFps {
                    fps_num: 30,
                    fps_den: 1,
                },
            )
            .unwrap();
        store
            .insert_track(
                &seq.sequence_id,
                &Track {
                    track_id: "tr-v1".into(),
                    kind: TrackKind::Video,
                    name: "V1".into(),
                    order_index: 0,
                    muted: false,
                    locked: false,
                },
            )
            .unwrap();
        seq.sequence_id
    };
    db.delete_project(&project_id).unwrap();
    assert!(db.timeline_store().load_state(&seq_id).unwrap().is_none());
    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}
