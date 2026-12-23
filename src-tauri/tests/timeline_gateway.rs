//! M3.3–M3.7 gateway / history / snapshot / events / IPC integration tests.

use nexus_core::commands::{
    handle_timeline_apply, handle_timeline_create_sequence, handle_timeline_snapshot,
    handle_timeline_undo,
};
use nexus_core::db::Database;
use nexus_core::timeline::{
    is_valid_event_timestamp, validate_event, TimelineErrorCode, SNAPSHOT_MAX_PAGE_BYTES,
};
use nexus_core::timeline_gateway::{
    timeline_apply_command, timeline_create_sequence, timeline_get_snapshot, timeline_recover,
    timeline_redo, timeline_undo, CreateSequenceRequest, SnapshotRequest, UndoRedoRequest,
};
use serde_json::{json, Value};
use std::collections::BTreeMap;

fn temp_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "nexus-m3-gw-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

struct Fixture {
    dir: std::path::PathBuf,
    db: Database,
    project_id: String,
    sequence_id: String,
    revision: i64,
    corr: u64,
}

/// Sequence 30000/1001 (frame = 1001 ticks). Asset ast-0001 has probe
/// metadata duration_sec = 10.01s => interim source bound at 30000/1001 is
/// floor(10.01 * 30000) aligned down to 1001 = 300300 source ticks.
fn setup(tag: &str) -> Fixture {
    let dir = temp_dir(tag);
    let mut db = Database::open(&dir).unwrap();
    db.migrate().unwrap();
    let project = db.create_project("Gateway Project", "{}").unwrap();
    let project_id = project.id.clone();
    for asset in ["ast-0001", "ast-0002"] {
        db.execute_raw(&format!(
            "INSERT INTO assets (id, project_id, relative_path, media_type, metadata_json, created_at) VALUES ('{asset}','{project_id}','media/{asset}.mp4','video','{{\"duration_sec\":10.01}}','2026-12-24')"
        ))
        .unwrap();
    }
    let sequence = timeline_create_sequence(
        &mut db,
        &CreateSequenceRequest {
            project_id: project_id.clone(),
            name: "Main".into(),
            width: 1920,
            height: 1080,
            fps_num: 30000,
            fps_den: 1001,
        },
    )
    .unwrap();
    Fixture {
        dir,
        db,
        project_id,
        sequence_id: sequence.sequence_id,
        revision: 0,
        corr: 0,
    }
}

impl Fixture {
    fn envelope(&mut self, command: Value) -> Value {
        self.corr += 1;
        json!({
            "schema_version": "1.0",
            "correlation_id": format!("corr-gw-{:04}", self.corr),
            "expected_revision": self.revision,
            "command": command,
        })
    }

    fn apply(&mut self, command: Value) -> nexus_core::timeline_gateway::ApplyOutcome {
        let env = self.envelope(command);
        let outcome = timeline_apply_command(&mut self.db, &self.sequence_id, &env)
            .unwrap_or_else(|r| panic!("command rejected: {:?} {:?}", r.error, r.events));
        assert_eq!(outcome.previous_revision, self.revision);
        assert_eq!(outcome.revision, self.revision + 1);
        self.revision = outcome.revision;
        outcome
    }

    fn apply_err(&mut self, command: Value) -> Box<nexus_core::timeline_gateway::Rejection> {
        let env = self.envelope(command);
        timeline_apply_command(&mut self.db, &self.sequence_id, &env)
            .expect_err("command must be rejected")
    }

    fn snapshot(&mut self) -> nexus_core::timeline::Snapshot {
        self.corr += 1;
        timeline_get_snapshot(
            &mut self.db,
            &SnapshotRequest {
                sequence_id: self.sequence_id.clone(),
                correlation_id: format!("corr-gw-{:04}", self.corr),
                revision: None,
                pages: None,
                page_size: None,
            },
        )
        .unwrap()
    }

    fn create_track(&mut self, track_id: &str, kind: &str) {
        self.apply(json!({
            "type": "CreateTrack", "track_id": track_id,
            "name": track_id, "track_type": kind,
        }));
    }

    fn insert_clip(
        &mut self,
        track_id: &str,
        start: i64,
        source_in: i64,
        source_out: i64,
    ) -> String {
        let outcome = self.apply(json!({
            "type": "InsertClip", "track_id": track_id, "asset_id": "ast-0001",
            "timeline_start_tick": start, "source_in_tick": source_in,
            "source_out_tick": source_out, "fps_num": 30000, "fps_den": 1001,
        }));
        outcome.generated_id.expect("insert generates clip id")
    }

    fn undo(&mut self) -> nexus_core::timeline_gateway::ApplyOutcome {
        self.corr += 1;
        let outcome = timeline_undo(
            &mut self.db,
            &UndoRedoRequest {
                sequence_id: self.sequence_id.clone(),
                correlation_id: format!("corr-gw-{:04}", self.corr),
                expected_revision: self.revision,
            },
        )
        .unwrap();
        assert_eq!(outcome.revision, self.revision + 1);
        self.revision = outcome.revision;
        outcome
    }

    fn redo(&mut self) -> nexus_core::timeline_gateway::ApplyOutcome {
        self.corr += 1;
        let outcome = timeline_redo(
            &mut self.db,
            &UndoRedoRequest {
                sequence_id: self.sequence_id.clone(),
                correlation_id: format!("corr-gw-{:04}", self.corr),
                expected_revision: self.revision,
            },
        )
        .unwrap();
        assert_eq!(outcome.revision, self.revision + 1);
        self.revision = outcome.revision;
        outcome
    }

    fn cleanup(self) {
        let dir = self.dir.clone();
        drop(self.db);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[test]
fn all_twelve_commands_apply_with_revision_plus_one_and_events() {
    let mut fx = setup("twelve");
    fx.create_track("tr-v1", "video");
    fx.create_track("tr-t1", "text");
    // InsertClip: source 1001..11011 (10 frames) at tick 0, duration 10010.
    let clip_a = fx.insert_clip("tr-v1", 0, 1001, 11011);
    let clip_b = fx.insert_clip("tr-v1", 10010, 1001, 11011);

    // SplitClip clip_b at 15015 (5 frames in): left 10010..15015, right 15015..20020.
    let split = fx.apply(json!({"type":"SplitClip","clip_id":clip_b,"at_tick":15015}));
    let clip_c = split.generated_id.clone().unwrap();
    let snap = fx.snapshot();
    assert_eq!(snap.clips.len(), 3);
    let right = snap.clips.iter().find(|c| c.clip_id == clip_c).unwrap();
    assert_eq!(right.timeline_start_tick, 15015);
    assert_eq!(right.source_in_tick, 6006);
    assert_eq!(right.source_out_tick, 11011);

    // TrimClip clip_a tail: duration 10010 -> 8008, source_out 11011 -> 9009.
    fx.apply(
        json!({"type":"TrimClip","clip_id":clip_a,"timeline_start_tick":0,"duration_ticks":8008}),
    );
    // MoveClip clip_a into the gap at 20020 (gap allowed).
    fx.apply(json!({"type":"MoveClip","clip_id":clip_a,"timeline_start_tick":20020}));
    fx.apply(json!({"type":"SetTransform","clip_id":clip_a,"transform":{"x":10.0,"opacity":0.5}}));
    fx.apply(json!({"type":"SetVolume","clip_id":clip_a,"volume":0.25}));
    let text = fx.apply(json!({
        "type":"AddText","track_id":"tr-t1","text":"Halo",
        "timeline_start_tick":0,"duration_ticks":5005,
    }));
    let effect = fx.apply(json!({
        "type":"AddEffect","clip_id":clip_a,"effect_type":"blur",
        "parameters":{"intensity":0.5,"preset":"soft"},
    }));
    // Transition between split halves (adjacent at 15015), handles:
    // left tail = bound 300300 - 6006 huge; right head = 6006 canonical.
    let transition = fx.apply(json!({
        "type":"AddTransition","left_clip_id":clip_b,"right_clip_id":clip_c,
        "transition_type":"cross_dissolve","duration_ticks":2002,
    }));
    fx.apply(json!({
        "type":"UpdateTrack","track_id":"tr-v1","name":"Video Utama","muted":true,
    }));
    fx.apply(json!({"type":"DeleteClip","clip_id":clip_a}));

    let snap = fx.snapshot();
    assert_eq!(snap.sequence.revision, fx.revision);
    assert_eq!(snap.tracks.len(), 2);
    assert_eq!(snap.clips.len(), 2);
    assert_eq!(snap.texts.len(), 1);
    // B1 interim: clip_id == text_id.
    assert_eq!(snap.texts[0].clip_id, snap.texts[0].text_id);
    assert_eq!(
        text.generated_id.as_deref(),
        Some(snap.texts[0].text_id.as_str())
    );
    // Effect cascaded away with deleted clip_a.
    assert_eq!(snap.effects.len(), 0);
    assert!(effect.generated_id.is_some());
    assert_eq!(snap.transitions.len(), 1);
    assert_eq!(
        transition.generated_id.as_deref(),
        Some(snap.transitions[0].transition_id.as_str())
    );
    assert_eq!(snap.tracks[0].name, "Video Utama");
    assert!(snap.tracks[0].muted);
    fx.cleanup();
}

#[test]
fn stale_revision_rejected_atomically_with_actual_and_no_state_change() {
    let mut fx = setup("stale");
    fx.create_track("tr-v1", "video");
    let before = fx.snapshot();
    // Envelope claims revision 0 but actual is 1.
    let env = json!({
        "schema_version":"1.0","correlation_id":"corr-stale-1","expected_revision":0,
        "command":{"type":"CreateTrack","track_id":"tr-v2","name":"V2","track_type":"video"},
    });
    let rejection = timeline_apply_command(&mut fx.db, &fx.sequence_id, &env).unwrap_err();
    assert_eq!(rejection.error.code, TimelineErrorCode::InvalidRevision);
    assert_eq!(rejection.error.revision, Some(1));
    assert!(rejection.error.retryable);
    // Rejected event: no new revision, scope none, empty affected ids.
    assert_eq!(rejection.events.len(), 1);
    let event = &rejection.events[0];
    assert_eq!(event.event_type.as_str(), "timeline.command.rejected");
    assert_eq!(event.revision, 1);
    assert_eq!(event.actual_revision, Some(1));
    assert_eq!(event.expected_revision, Some(0));
    assert_eq!(event.error_code.as_deref(), Some("InvalidRevision"));
    assert!(event.affected_ids.is_empty());
    assert!(event.affected_ranges.is_none());
    assert!(event.previous_revision.is_none());
    validate_event(&serde_json::to_value(event).unwrap()).unwrap();
    // State unchanged.
    let after = fx.snapshot();
    assert_eq!(before.sequence.revision, after.sequence.revision);
    assert_eq!(after.tracks.len(), 1);
    fx.cleanup();
}

#[test]
fn concurrent_writers_no_lost_update() {
    let mut fx = setup("concurrent");
    fx.create_track("tr-v1", "video");
    let sequence_id = fx.sequence_id.clone();
    let dir = fx.dir.clone();
    drop(fx.db);

    let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
    let mut handles = Vec::new();
    for i in 0..2 {
        let barrier = barrier.clone();
        let dir = dir.clone();
        let sequence_id = sequence_id.clone();
        handles.push(std::thread::spawn(move || {
            let mut db = Database::open(&dir).unwrap();
            db.migrate().unwrap();
            barrier.wait();
            let env = json!({
                "schema_version":"1.0",
                "correlation_id": format!("corr-conc-{i}"),
                "expected_revision": 1,
                "command": {"type":"CreateTrack","track_id":format!("tr-c{i}"),
                            "name":"C","track_type":"audio"},
            });
            timeline_apply_command(&mut db, &sequence_id, &env)
                .map(|o| o.revision)
                .map_err(|r| (r.error.code, r.error.revision))
        }));
    }
    let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    let ok: Vec<_> = results.iter().filter(|r| r.is_ok()).collect();
    let err: Vec<_> = results.iter().filter(|r| r.is_err()).collect();
    assert_eq!(ok.len(), 1, "exactly one writer wins: {results:?}");
    assert_eq!(err.len(), 1);
    assert_eq!(
        err[0].as_ref().unwrap_err(),
        &(TimelineErrorCode::InvalidRevision, Some(2))
    );
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn unsupported_and_unknown_and_missing_references_rejected_structured() {
    let mut fx = setup("rejects");
    fx.create_track("tr-v1", "video");
    // DeleteTrack is not in the allowlist.
    let r = fx.apply_err(json!({"type":"DeleteTrack","track_id":"tr-v1"}));
    assert_eq!(r.error.code, TimelineErrorCode::UnsupportedCommand);
    // Unknown property (closed payload).
    let r = fx.apply_err(json!({
        "type":"CreateTrack","track_id":"tr-v2","name":"V2","track_type":"video","bogus":1,
    }));
    assert_eq!(r.error.code, TimelineErrorCode::UnknownProperty);
    // B2 interim: duplicate client track_id rejected structured.
    let r = fx.apply_err(json!({
        "type":"CreateTrack","track_id":"tr-v1","name":"Dup","track_type":"video",
    }));
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    // B4 interim: missing track rejected structured at the gateway.
    let r = fx.apply_err(json!({
        "type":"InsertClip","track_id":"tr-nope","asset_id":"ast-0001",
        "timeline_start_tick":0,"source_in_tick":0,"source_out_tick":1001,
        "fps_num":30000,"fps_den":1001,
    }));
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    let r = fx.apply_err(json!({
        "type":"UpdateTrack","track_id":"tr-nope","name":"X",
    }));
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    // Missing asset / clip keep their contract codes.
    let r = fx.apply_err(json!({
        "type":"InsertClip","track_id":"tr-v1","asset_id":"ast-nope",
        "timeline_start_tick":0,"source_in_tick":0,"source_out_tick":1001,
        "fps_num":30000,"fps_den":1001,
    }));
    assert_eq!(r.error.code, TimelineErrorCode::AssetNotFound);
    let r = fx.apply_err(json!({"type":"DeleteClip","clip_id":"clip-nope"}));
    assert_eq!(r.error.code, TimelineErrorCode::ClipNotFound);
    // B3 interim bound: source_out beyond probe-derived bound rejected.
    let r = fx.apply_err(json!({
        "type":"InsertClip","track_id":"tr-v1","asset_id":"ast-0001",
        "timeline_start_tick":0,"source_in_tick":0,"source_out_tick":400400,
        "fps_num":30000,"fps_den":1001,
    }));
    assert_eq!(r.error.code, TimelineErrorCode::InvalidRange);
    // Sequence not found: structured, no rejected event (no actual revision).
    let env = json!({
        "schema_version":"1.0","correlation_id":"corr-noseq-1","expected_revision":0,
        "command":{"type":"CreateTrack","track_id":"tr-x1","name":"X","track_type":"video"},
    });
    let r = timeline_apply_command(&mut fx.db, "seq-nope", &env).unwrap_err();
    assert_eq!(r.error.code, TimelineErrorCode::SequenceNotFound);
    assert!(r.events.is_empty());
    // Revision never moved by any rejection above (only create track = 1).
    assert_eq!(fx.snapshot().sequence.revision, 1);
    fx.cleanup();
}

#[test]
fn time_model_overlap_gap_locked_trim_handles_and_transition_rules() {
    let mut fx = setup("time");
    fx.create_track("tr-v1", "video");
    let a = fx.insert_clip("tr-v1", 0, 5005, 15015); // duration 10010
                                                     // Overlap rejected, gap allowed.
    let r = fx.apply_err(json!({
        "type":"InsertClip","track_id":"tr-v1","asset_id":"ast-0001",
        "timeline_start_tick":5005,"source_in_tick":0,"source_out_tick":5005,
        "fps_num":30000,"fps_den":1001,
    }));
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    let b = fx.insert_clip("tr-v1", 20020, 5005, 15015); // gap 10010..20020

    // Trim head extending into source handle: start 0 -> cannot go negative;
    // trim a head inward: start 2002 duration 8008 => source_in 5005+2002.
    fx.apply(
        json!({"type":"TrimClip","clip_id":a,"timeline_start_tick":2002,"duration_ticks":8008}),
    );
    let snap = fx.snapshot();
    let clip_a = snap.clips.iter().find(|c| c.clip_id == a).unwrap();
    assert_eq!(clip_a.source_in_tick, 7007);
    assert_eq!(clip_a.source_out_tick, 15015);
    // Trim tail beyond asset bound rejected (duration huge).
    let r = fx.apply_err(json!({
        "type":"TrimClip","clip_id":b,"timeline_start_tick":20020,"duration_ticks":400400,
    }));
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    // Split at edge rejected.
    let r = fx.apply_err(json!({"type":"SplitClip","clip_id":b,"at_tick":20020}));
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);

    // Locked track rejects clip mutation but UpdateTrack can unlock.
    fx.apply(json!({"type":"UpdateTrack","track_id":"tr-v1","locked":true}));
    let r = fx.apply_err(json!({"type":"MoveClip","clip_id":b,"timeline_start_tick":30030}));
    assert_eq!(r.error.code, TimelineErrorCode::TrackLocked);
    assert!(r.error.retryable);
    fx.apply(json!({"type":"UpdateTrack","track_id":"tr-v1","locked":false}));

    // Transition: a (2002..10010) and b (20020..30030) are not adjacent.
    let r = fx.apply_err(json!({
        "type":"AddTransition","left_clip_id":a,"right_clip_id":b,
        "transition_type":"wipe_left","duration_ticks":2002,
    }));
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    // Move b adjacent to a, then transition with too-long duration fails
    // handle check (right head handle = 5005 canonical, half of 20020 > it).
    fx.apply(json!({"type":"MoveClip","clip_id":b,"timeline_start_tick":10010}));
    let r = fx.apply_err(json!({
        "type":"AddTransition","left_clip_id":a,"right_clip_id":b,
        "transition_type":"wipe_left","duration_ticks":20020,
    }));
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    fx.apply(json!({
        "type":"AddTransition","left_clip_id":a,"right_clip_id":b,
        "transition_type":"wipe_left","duration_ticks":2002,
    }));
    // Moving a transition clip so adjacency breaks is rejected.
    let r = fx.apply_err(json!({"type":"MoveClip","clip_id":b,"timeline_start_tick":30030}));
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    fx.cleanup();
}

#[test]
fn cross_fps_insert_duration_from_converted_endpoints() {
    let mut fx = setup("crossfps");
    fx.create_track("tr-v1", "video");
    // Contract worked example adapted: seq 30000/1001, source 24000/1001,
    // source 0..8008 (8 source frames) converts to 0..10010 canonical.
    let outcome = fx.apply(json!({
        "type":"InsertClip","track_id":"tr-v1","asset_id":"ast-0001",
        "timeline_start_tick":0,"source_in_tick":0,"source_out_tick":8008,
        "fps_num":24000,"fps_den":1001,
    }));
    let snap = fx.snapshot();
    assert_eq!(snap.clips[0].duration_ticks, 10010);
    assert_eq!(snap.clips[0].source_out_tick, 8008);
    assert_eq!(
        outcome.generated_id.as_deref(),
        Some(snap.clips[0].clip_id.as_str())
    );
    fx.cleanup();
}

#[test]
fn undo_redo_create_insert_trim_delete_and_branching() {
    let mut fx = setup("undo");
    fx.create_track("tr-v1", "video");
    let clip = fx.insert_clip("tr-v1", 0, 1001, 11011);
    fx.apply(
        json!({"type":"TrimClip","clip_id":clip,"timeline_start_tick":0,"duration_ticks":5005}),
    );
    assert_eq!(fx.snapshot().clips[0].duration_ticks, 5005);

    // Undo trim, undo insert, undo create track; revision keeps moving up.
    let undo = fx.undo();
    assert_eq!(undo.events[0].event_type.as_str(), "timeline.undo.applied");
    assert_eq!(
        undo.events[1].event_type.as_str(),
        "timeline.revision.changed"
    );
    assert_eq!(undo.events[1].source.as_deref(), Some("undo"));
    assert_eq!(fx.snapshot().clips[0].duration_ticks, 10010);
    fx.undo();
    assert_eq!(fx.snapshot().clips.len(), 0);
    fx.undo();
    assert_eq!(fx.snapshot().tracks.len(), 0);
    // Nothing left to undo.
    fx.corr += 1;
    let r = timeline_undo(
        &mut fx.db,
        &UndoRedoRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: format!("corr-gw-{:04}", fx.corr),
            expected_revision: fx.revision,
        },
    )
    .unwrap_err();
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);

    // Redo all three; generated clip id is stable across redo.
    fx.redo();
    fx.redo();
    assert_eq!(fx.snapshot().clips[0].clip_id, clip);
    fx.redo();
    assert_eq!(fx.snapshot().clips[0].duration_ticks, 5005);

    // Undo delete restores clip + effect; new command clears redo branch.
    fx.apply(json!({
        "type":"AddEffect","clip_id":clip,"effect_type":"grayscale",
        "parameters":{"intensity":1.0},
    }));
    fx.apply(json!({"type":"DeleteClip","clip_id":clip}));
    assert_eq!(fx.snapshot().clips.len(), 0);
    fx.undo();
    let snap = fx.snapshot();
    assert_eq!(snap.clips.len(), 1);
    assert_eq!(snap.effects.len(), 1);
    // Branch: a fresh command after undo invalidates redo of the delete.
    fx.apply(json!({"type":"SetVolume","clip_id":clip,"volume":2.0}));
    fx.corr += 1;
    let r = timeline_redo(
        &mut fx.db,
        &UndoRedoRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: format!("corr-gw-{:04}", fx.corr),
            expected_revision: fx.revision,
        },
    )
    .unwrap_err();
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    fx.cleanup();
}

#[test]
fn stale_undo_redo_and_undo_after_new_revision() {
    let mut fx = setup("staleundo");
    fx.create_track("tr-v1", "video");
    let clip = fx.insert_clip("tr-v1", 0, 0, 5005);
    // Stale undo (expected 1, actual 2).
    let r = timeline_undo(
        &mut fx.db,
        &UndoRedoRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-stale-undo".into(),
            expected_revision: 1,
        },
    )
    .unwrap_err();
    assert_eq!(r.error.code, TimelineErrorCode::InvalidRevision);
    assert_eq!(r.error.revision, Some(2));
    // New revision on top, then undo walks back through it first.
    fx.apply(json!({"type":"SetVolume","clip_id":clip,"volume":0.5}));
    fx.undo(); // undoes SetVolume
    assert_eq!(fx.snapshot().clips[0].volume.0, 1.0);
    fx.undo(); // undoes InsertClip
    assert_eq!(fx.snapshot().clips.len(), 0);
    // Stale redo.
    let r = timeline_redo(
        &mut fx.db,
        &UndoRedoRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-stale-redo".into(),
            expected_revision: 0,
        },
    )
    .unwrap_err();
    assert_eq!(r.error.code, TimelineErrorCode::InvalidRevision);
    assert_eq!(r.error.revision, Some(fx.revision));
    fx.cleanup();
}

#[test]
fn recovery_restart_corrupt_and_unsupported_history() {
    let mut fx = setup("recovery");
    fx.create_track("tr-v1", "video");
    fx.insert_clip("tr-v1", 0, 0, 5005);
    let sequence_id = fx.sequence_id.clone();
    let dir = fx.dir.clone();
    let revision = fx.revision;
    drop(fx.db);

    // Restart: recovery validates committed history, undo still works.
    let mut db = Database::open(&dir).unwrap();
    db.migrate().unwrap();
    let report = timeline_recover(&mut db, &sequence_id).unwrap();
    assert_eq!(report.revision, revision);
    assert_eq!(report.history_entries, 2);
    assert_eq!(report.undo_depth, 2);
    assert_eq!(report.redo_depth, 0);
    let outcome = timeline_undo(
        &mut db,
        &UndoRedoRequest {
            sequence_id: sequence_id.clone(),
            correlation_id: "corr-after-restart".into(),
            expected_revision: revision,
        },
    )
    .unwrap();
    assert_eq!(outcome.revision, revision + 1);

    // Corrupt history row: structured error, no partial apply.
    {
        let mut store = db.timeline_store();
        store
            .connection_mut()
            .execute(
                "UPDATE history_commands SET inverse_command_json = '{broken' WHERE sequence_id = ?1 AND post_revision = 1",
                [sequence_id.as_str()],
            )
            .unwrap();
    }
    let err = timeline_recover(&mut db, &sequence_id).unwrap_err();
    assert_eq!(err.code, TimelineErrorCode::Internal);
    // Undo also refuses on corrupt history without changing revision.
    let r = timeline_undo(
        &mut db,
        &UndoRedoRequest {
            sequence_id: sequence_id.clone(),
            correlation_id: "corr-corrupt-undo".into(),
            expected_revision: revision + 1,
        },
    )
    .unwrap_err();
    assert_eq!(r.error.code, TimelineErrorCode::Internal);

    // Unsupported history major.
    {
        let mut store = db.timeline_store();
        store
            .connection_mut()
            .execute(
                "UPDATE history_commands SET inverse_command_json = '{\"op\":\"DeleteTrack\",\"track_id\":\"tr-v1\"}', command_history_version = '2.0' WHERE sequence_id = ?1 AND post_revision = 1",
                [sequence_id.as_str()],
            )
            .unwrap();
    }
    let err = timeline_recover(&mut db, &sequence_id).unwrap_err();
    assert_eq!(err.code, TimelineErrorCode::UnsupportedHistoryVersion);
    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn atomic_rollback_when_history_insert_fails() {
    let mut fx = setup("rollback");
    fx.create_track("tr-v1", "video");
    // A trigger aborts the history insert after the mutation writes;
    // everything in the transaction must roll back.
    {
        let mut store = fx.db.timeline_store();
        store
            .connection_mut()
            .execute_batch(
                "CREATE TRIGGER fail_history_insert BEFORE INSERT ON history_commands BEGIN SELECT RAISE(ABORT, 'planted failure'); END;",
            )
            .unwrap();
    }
    let env = fx.envelope(json!({
        "type":"CreateTrack","track_id":"tr-v2","name":"V2","track_type":"video",
    }));
    let r = timeline_apply_command(&mut fx.db, &fx.sequence_id, &env).unwrap_err();
    assert_eq!(r.error.code, TimelineErrorCode::ConstraintViolation);
    let snap = fx.snapshot();
    assert_eq!(snap.sequence.revision, 1);
    assert_eq!(snap.tracks.len(), 1);
    fx.cleanup();
}

#[test]
fn snapshot_pagination_pinned_across_mutation_and_token_binding() {
    let mut fx = setup("paging");
    fx.create_track("tr-v1", "video");
    // 5 clips, page_size 2 => 3 pages.
    for i in 0..5 {
        fx.insert_clip("tr-v1", i * 10010, 0, 10010);
    }
    let pinned_revision = fx.revision;
    let page1 = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-page-0001".into(),
            revision: None,
            pages: None,
            page_size: Some(2),
        },
    )
    .unwrap();
    assert_eq!(page1.sequence.revision, pinned_revision);
    assert_eq!(page1.clips.len(), 2);
    assert_eq!(page1.pagination.clips.total_items, 5);
    assert_eq!(page1.pagination.clips.total_pages, 3);
    assert!(page1.pagination.clips.has_more);
    let token2 = page1.pagination.clips.next_page_token.clone().unwrap();
    let first_ids: Vec<_> = page1.clips.iter().map(|c| c.clip_id.clone()).collect();

    // Mutate to revision N+1 (delete a clip that is on page 2 of revision N).
    let snap_all = fx.snapshot();
    let victim = snap_all.clips[3].clip_id.clone();
    fx.apply(json!({"type":"DeleteClip","clip_id":victim}));
    assert_eq!(fx.revision, pinned_revision + 1);

    // Page 2 via pinned token (revision omitted) still serves revision N.
    let mut pages = BTreeMap::new();
    pages.insert("clips".to_string(), token2.clone());
    let page2 = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-page-0002".into(),
            revision: None,
            pages: Some(pages),
            page_size: Some(2),
        },
    )
    .unwrap();
    assert_eq!(page2.sequence.revision, pinned_revision);
    assert_eq!(page2.pagination.clips.total_items, 5);
    assert_eq!(page2.clips.len(), 2);
    assert!(page2.clips.iter().any(|c| c.clip_id == victim));
    assert!(page2.clips.iter().all(|c| !first_ids.contains(&c.clip_id)));

    // Explicit older revision works; future revision is RevisionUnavailable
    // (never a silent fallback to latest).
    let old = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-page-0003".into(),
            revision: Some(1),
            pages: None,
            page_size: None,
        },
    )
    .unwrap();
    assert_eq!(old.sequence.revision, 1);
    assert_eq!(old.clips.len(), 0);
    let err = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-page-0004".into(),
            revision: Some(999),
            pages: None,
            page_size: None,
        },
    )
    .unwrap_err();
    assert_eq!(err.error.code, "RevisionUnavailable");
    assert_eq!(err.status, "error");

    // Cross-collection token use rejected.
    let mut pages = BTreeMap::new();
    pages.insert("texts".to_string(), token2.clone());
    let err = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-page-0005".into(),
            revision: Some(pinned_revision),
            pages: Some(pages),
            page_size: Some(2),
        },
    )
    .unwrap_err();
    assert_eq!(err.error.code, "InvalidRevision");
    // Token pinned to N presented with explicit revision N+1 rejected.
    let mut pages = BTreeMap::new();
    pages.insert("clips".to_string(), token2);
    let err = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-page-0006".into(),
            revision: Some(pinned_revision + 1),
            pages: Some(pages),
            page_size: Some(2),
        },
    )
    .unwrap_err();
    assert_eq!(err.error.code, "InvalidRevision");
    // Unknown collection and oversized page_size are InvalidPayload.
    let mut pages = BTreeMap::new();
    pages.insert("bogus".to_string(), "x".to_string());
    let err = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-page-0007".into(),
            revision: None,
            pages: Some(pages),
            page_size: None,
        },
    )
    .unwrap_err();
    assert_eq!(err.error.code, "InvalidPayload");
    let err = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-page-0008".into(),
            revision: None,
            pages: None,
            page_size: Some(2001),
        },
    )
    .unwrap_err();
    assert_eq!(err.error.code, "InvalidPayload");
    // Missing sequence.
    let err = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: "seq-nope".into(),
            correlation_id: "corr-page-0009".into(),
            revision: None,
            pages: None,
            page_size: None,
        },
    )
    .unwrap_err();
    assert_eq!(err.error.code, "SequenceNotFound");
    fx.cleanup();
}

#[test]
fn snapshot_limits_tracks_and_page_bytes() {
    let mut fx = setup("limits");
    // 65 tracks => SnapshotTooLarge (tracks are never paginated).
    for i in 0..65 {
        fx.create_track(&format!("tr-{i:02}"), "video");
    }
    let err = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-limit-001".into(),
            revision: None,
            pages: None,
            page_size: None,
        },
    )
    .unwrap_err();
    assert_eq!(err.error.code, "SnapshotTooLarge");
    fx.cleanup();

    // Serialized page stays within 4 MiB even with many large texts:
    // pagination shrinks the page instead of failing.
    let mut fx = setup("bytes");
    fx.create_track("tr-t1", "text");
    let big = "x".repeat(500);
    for i in 0..60 {
        fx.apply(json!({
            "type":"AddText","track_id":"tr-t1","text":big,
            "timeline_start_tick": i * 1001, "duration_ticks": 1001,
        }));
    }
    let snap = fx.snapshot();
    let serialized = serde_json::to_string(&snap).unwrap();
    assert!(serialized.len() <= SNAPSHOT_MAX_PAGE_BYTES);
    assert_eq!(snap.pagination.texts.total_items, 60);
    fx.cleanup();
}

#[test]
fn events_are_typed_ordered_and_contract_valid() {
    let mut fx = setup("events");
    let created = fx.apply(json!({
        "type":"CreateTrack","track_id":"tr-v1","name":"V1","track_type":"video",
    }));
    assert_eq!(created.events.len(), 2);
    assert_eq!(
        created.events[0].event_type.as_str(),
        "timeline.command.applied"
    );
    assert_eq!(
        created.events[1].event_type.as_str(),
        "timeline.revision.changed"
    );
    assert_eq!(created.events[1].source.as_deref(), Some("command"));
    assert_eq!(
        created.events[1].command_type.as_deref(),
        Some("CreateTrack")
    );
    // CreateTrack uses sequence_full scope without ranges.
    assert_eq!(
        created.events[0].invalidation_scope.as_str(),
        "sequence_full"
    );
    assert!(created.events[0].affected_ranges.is_none());
    for event in &created.events {
        assert!(is_valid_event_timestamp(&event.timestamp));
        assert_eq!(event.revision, 1);
        assert_eq!(event.previous_revision, Some(0));
        validate_event(&serde_json::to_value(event).unwrap()).unwrap();
    }
    // Name-only UpdateTrack: scope none. Mute change: sequence_full.
    let renamed = fx.apply(json!({"type":"UpdateTrack","track_id":"tr-v1","name":"V1b"}));
    assert_eq!(renamed.events[0].invalidation_scope.as_str(), "none");
    let muted = fx.apply(json!({"type":"UpdateTrack","track_id":"tr-v1","muted":true}));
    assert_eq!(muted.events[0].invalidation_scope.as_str(), "sequence_full");
    // MoveClip range is the union of old and new ranges.
    let clip = fx.insert_clip("tr-v1", 0, 0, 5005);
    let moved = fx.apply(json!({"type":"MoveClip","clip_id":clip,"timeline_start_tick":20020}));
    let ranges = moved.events[0].affected_ranges.clone().unwrap();
    assert_eq!(ranges.len(), 1);
    assert_eq!(ranges[0].start_tick, 0);
    assert_eq!(ranges[0].end_tick, 25025);
    assert_eq!(
        moved.events[0].invalidation_scope.as_str(),
        "affected_ranges"
    );
    validate_event(&serde_json::to_value(&moved.events[0]).unwrap()).unwrap();
    fx.cleanup();
}

#[test]
fn ipc_handlers_typed_closed_and_safe_errors() {
    let mut fx = setup("ipc");
    // Create sequence via IPC handler shape.
    let created = handle_timeline_create_sequence(
        &mut fx.db,
        &json!({
            "project_id": fx.project_id, "name": "Second", "width": 1280,
            "height": 720, "fps_num": 30, "fps_den": 1,
        }),
    );
    assert_eq!(created["status"], "ok");
    assert_eq!(created["sequence"]["revision"], 0);

    // Apply via IPC: applied status, events, generated id.
    let applied = handle_timeline_apply(
        &mut fx.db,
        &json!({
            "sequence_id": fx.sequence_id,
            "envelope": {
                "schema_version":"1.0","correlation_id":"corr-ipc-0001",
                "expected_revision":0,
                "command":{"type":"CreateTrack","track_id":"tr-v1","name":"V1","track_type":"video"},
            },
        }),
    );
    assert_eq!(applied["status"], "applied");
    assert_eq!(applied["revision"], 1);
    assert_eq!(applied["events"].as_array().unwrap().len(), 2);
    fx.revision = 1;

    // Unknown top-level request field rejected structured, no path leakage.
    let rejected = handle_timeline_apply(
        &mut fx.db,
        &json!({"sequence_id": fx.sequence_id, "envelope": {}, "bogus": "C:\\secret"}),
    );
    assert_eq!(rejected["status"], "rejected");
    assert_eq!(rejected["error"]["code"], "UnknownProperty");
    let text = rejected.to_string();
    assert!(!text.contains("secret"));
    assert!(!text.contains("C:\\"));

    // Snapshot + undo via IPC handlers.
    let snap = handle_timeline_snapshot(
        &mut fx.db,
        &json!({"sequence_id": fx.sequence_id, "correlation_id": "corr-ipc-0002"}),
    );
    assert_eq!(snap["status"], "ok");
    assert_eq!(snap["sequence"]["revision"], 1);
    let undone = handle_timeline_undo(
        &mut fx.db,
        &json!({
            "sequence_id": fx.sequence_id, "correlation_id": "corr-ipc-0003",
            "expected_revision": 1,
        }),
    );
    assert_eq!(undone["status"], "applied");
    assert_eq!(undone["revision"], 2);
    fx.cleanup();
}

#[test]
fn hardening_bounds_oversized_stored_json_and_rejects_path_like_ids() {
    // M3.9: stored JSON is size-bounded before parsing, so a corrupt or
    // hostile database row cannot force unbounded memory use during
    // history validation / snapshot reads. Trailing whitespace keeps the
    // JSON syntactically valid, proving the bound (not the parser) rejects.
    let mut fx = setup("hardening");
    fx.create_track("tr-v1", "video");

    // Path-like asset id and unknown command are rejected by the allowlist
    // validator before any filesystem or SQL use.
    let rejection = fx.apply_err(json!({
        "type": "InsertClip", "track_id": "tr-v1",
        "asset_id": "../../etc/passwd", "timeline_start_tick": 0,
        "source_in_tick": 0, "source_out_tick": 5005,
        "fps_num": 30000, "fps_den": 1001,
    }));
    assert_eq!(rejection.error.code, TimelineErrorCode::InvalidId);
    let rejection = fx.apply_err(json!({ "type": "DeleteTrack", "track_id": "tr-v1" }));
    assert_eq!(rejection.error.code, TimelineErrorCode::UnsupportedCommand);
    let rejection = fx.apply_err(json!({
        "type": "InsertClip", "track_id": "tr-v1", "asset_id": "ast-0001",
        "timeline_start_tick": 0, "source_in_tick": 0, "source_out_tick": 5005,
        "fps_num": 30000, "fps_den": 1001, "path": "C:\\secret\\clip.mp4",
    }));
    assert_eq!(rejection.error.code, TimelineErrorCode::UnknownProperty);

    // Oversized (but valid) history JSON: recovery refuses as corrupt.
    {
        let mut store = fx.db.timeline_store();
        store
            .connection_mut()
            .execute(
                "UPDATE history_commands SET command_json = command_json || printf('%.*c', 2097152, ' ') WHERE sequence_id = ?1",
                [fx.sequence_id.as_str()],
            )
            .unwrap();
    }
    let err = timeline_recover(&mut fx.db, &fx.sequence_id).unwrap_err();
    assert_eq!(err.code, TimelineErrorCode::Internal);
    {
        let mut store = fx.db.timeline_store();
        store
            .connection_mut()
            .execute(
                "UPDATE history_commands SET command_json = rtrim(command_json) WHERE sequence_id = ?1",
                [fx.sequence_id.as_str()],
            )
            .unwrap();
    }
    timeline_recover(&mut fx.db, &fx.sequence_id).unwrap();

    // Oversized (but valid) materialized snapshot JSON: pinned read fails
    // structured instead of parsing unbounded input.
    {
        let mut store = fx.db.timeline_store();
        store
            .connection_mut()
            .execute(
                "UPDATE timeline_snapshot_revisions SET snapshot_json = snapshot_json || printf('%.*c', 33554433, ' ') WHERE sequence_id = ?1 AND revision = ?2",
                (fx.sequence_id.clone(), fx.revision),
            )
            .unwrap();
    }
    let err = timeline_get_snapshot(
        &mut fx.db,
        &SnapshotRequest {
            sequence_id: fx.sequence_id.clone(),
            correlation_id: "corr-hardening-snap".into(),
            revision: Some(fx.revision),
            pages: None,
            page_size: None,
        },
    )
    .unwrap_err();
    assert_eq!(err.error.code, "RevisionUnavailable");
    assert!(!err.error.message.contains('\\'));
    fx.cleanup();
}
