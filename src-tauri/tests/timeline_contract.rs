//! M3.1 native contract parity: Rust validator vs shared fixtures
//! (tests/fixtures/timeline-contract-fixtures.json), mirroring the TS
//! validator semantics in src/services/timelineContracts.ts.

use nexus_core::timeline::{
    compute_affected_ranges, convert_source_tick_to_sequence_tick, frame_to_tick,
    is_valid_event_timestamp, parse_page_token, source_duration_ticks, tick_to_frame,
    validate_command_envelope, validate_event, validate_runtime_constraints,
    validate_structured_error, AffectedRange, RationalFps, RuntimeClip, RuntimeContext,
    RuntimeTrack, TimelineCommand, ValidationContext, CONTRACT_MAX_INTEGER,
};
use serde_json::{json, Value};

fn fixtures() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../tests/fixtures/timeline-contract-fixtures.json"
    );
    let raw = std::fs::read_to_string(path).expect("shared fixtures must exist");
    serde_json::from_str(&raw).expect("fixtures must be valid JSON")
}

fn envelope(command: Value) -> Value {
    json!({
        "schema_version": "1.0",
        "correlation_id": "corr-m3-001",
        "expected_revision": 12,
        "command": command,
    })
}

fn fixture_context(fx: &Value, asset_ticks: Option<i64>) -> ValidationContext {
    ValidationContext {
        timebase: Some(RationalFps {
            fps_num: fx["timebase"]["fps_num"].as_i64().unwrap(),
            fps_den: fx["timebase"]["fps_den"].as_i64().unwrap(),
        }),
        current_revision: None,
        asset_source_duration_ticks: asset_ticks,
    }
}

#[test]
fn shared_fixtures_valid_accepted_invalid_rejected_with_same_codes() {
    let fx = fixtures();
    let valid = fx["valid"].as_array().unwrap();
    let invalid = fx["invalid"].as_array().unwrap();
    assert_eq!(
        valid.len(),
        15,
        "fixture count changed; update parity evidence"
    );
    assert_eq!(
        invalid.len(),
        33,
        "fixture count changed; update parity evidence"
    );

    for command in valid {
        let env = envelope(command.clone());
        let parsed = validate_command_envelope(&env, &fixture_context(&fx, None))
            .unwrap_or_else(|e| panic!("valid fixture rejected: {command} -> {e}"));
        assert_eq!(parsed.expected_revision, 12);
    }

    let mut context_only = 0;
    for item in invalid {
        let mut env = envelope(item["command"].clone());
        if let Some(extra) = item.get("envelope_extra").and_then(Value::as_object) {
            for (k, v) in extra {
                env[k] = v.clone();
            }
        }
        if let Some(v) = item.get("schema_version") {
            env["schema_version"] = v.clone();
        }
        if let Some(v) = item.get("correlation_id") {
            env["correlation_id"] = v.clone();
        }
        if let Some(v) = item.get("expected_revision") {
            env["expected_revision"] = v.clone();
        }
        let asset_ticks = item
            .get("asset_source_duration_ticks")
            .and_then(Value::as_i64);
        if item.get("context_only").and_then(Value::as_bool) == Some(true) {
            context_only += 1;
        }
        let err = validate_command_envelope(&env, &fixture_context(&fx, asset_ticks))
            .expect_err(&format!("invalid fixture accepted: {item}"));
        assert_eq!(
            err.code.as_str(),
            item["expect"].as_str().unwrap(),
            "wrong error code for fixture {item}"
        );
    }
    assert_eq!(context_only, 4);
}

#[test]
fn native_rejections_unknown_property_type_null_enum() {
    let ctx = ValidationContext {
        timebase: Some(RationalFps {
            fps_num: 30000,
            fps_den: 1001,
        }),
        ..Default::default()
    };
    let cases: Vec<(Value, &str)> = vec![
        // Unknown property at envelope, command and nested levels.
        (
            json!({"schema_version":"1.0","correlation_id":"corr-0001","expected_revision":0,"command":{"type":"DeleteClip","clip_id":"clip-0001"},"shell":"x"}),
            "UnknownProperty",
        ),
        (
            envelope(
                json!({"type":"MoveClip","clip_id":"clip-0001","timeline_start_tick":0,"path":"/tmp/x"}),
            ),
            "UnknownProperty",
        ),
        (
            envelope(
                json!({"type":"SetTransform","clip_id":"clip-0001","transform":{"blend_mode":"screen"}}),
            ),
            "UnknownProperty",
        ),
        (
            envelope(
                json!({"type":"AddEffect","clip_id":"clip-0001","effect_type":"blur","parameters":{"intensity":0.5,"radius":2}}),
            ),
            "UnknownProperty",
        ),
        // Invalid types.
        (
            envelope(json!({"type":"DeleteClip","clip_id":42})),
            "InvalidId",
        ),
        (
            envelope(json!({"type":"SplitClip","clip_id":"clip-0001","at_tick":"1001"})),
            "InvalidTick",
        ),
        (
            envelope(
                json!({"type":"CreateTrack","track_id":"tr-v1","name":"V1","track_type":"video","muted":"yes"}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(json!({"type":"SetVolume","clip_id":"clip-0001","volume":"loud"})),
            "InvalidPayload",
        ),
        (
            envelope(json!({"type":"SetTransform","clip_id":"clip-0001","transform":[]})),
            "InvalidPayload",
        ),
        (
            json!({"schema_version":"1.0","correlation_id":"corr-0001","expected_revision":"0","command":{"type":"DeleteClip","clip_id":"clip-0001"}}),
            "InvalidRevision",
        ),
        (
            json!({"schema_version":"1.0","correlation_id":7,"expected_revision":0,"command":{"type":"DeleteClip","clip_id":"clip-0001"}}),
            "InvalidCorrelationId",
        ),
        (
            json!({"schema_version":1.0,"correlation_id":"corr-0001","expected_revision":0,"command":{"type":"DeleteClip","clip_id":"clip-0001"}}),
            "InvalidSchemaVersion",
        ),
        (json!("not-an-object"), "InvalidPayload"),
        (envelope(json!({"type":7})), "InvalidPayload"),
        // Null is never valid for a present field.
        (
            envelope(json!({"type":"DeleteClip","clip_id":null})),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"CreateTrack","track_id":"tr-v1","name":"V1","track_type":"video","muted":null}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(json!({"type":"UpdateTrack","track_id":"tr-v1","name":null})),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"SetTransform","clip_id":"clip-0001","transform":{"opacity":null}}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"AddEffect","clip_id":"clip-0001","effect_type":"blur","parameters":{"intensity":null}}),
            ),
            "InvalidPayload",
        ),
        (
            json!({"schema_version":"1.0","correlation_id":"corr-0001","expected_revision":null,"command":{"type":"DeleteClip","clip_id":"clip-0001"}}),
            "InvalidRevision",
        ),
        // Missing required fields.
        (
            envelope(json!({"type":"InsertClip","track_id":"tr-v1"})),
            "InvalidPayload",
        ),
        (
            json!({"schema_version":"1.0","correlation_id":"corr-0001","expected_revision":0}),
            "InvalidPayload",
        ),
        // Invalid enums.
        (
            envelope(
                json!({"type":"CreateTrack","track_id":"tr-v1","name":"V1","track_type":"subtitle"}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"AddEffect","clip_id":"clip-0001","effect_type":"glow","parameters":{"intensity":0.5}}),
            ),
            "UnsupportedEffect",
        ),
        (
            envelope(
                json!({"type":"AddTransition","left_clip_id":"clip-0001","right_clip_id":"clip-0002","transition_type":"zoom","duration_ticks":1001}),
            ),
            "UnsupportedTransition",
        ),
        (
            envelope(json!({"type":"DeleteTrack","track_id":"tr-v1"})),
            "UnsupportedCommand",
        ),
        (
            envelope(json!({"type":"RunShell","command":"echo"})),
            "UnsupportedCommand",
        ),
    ];
    for (env, code) in cases {
        let err = validate_command_envelope(&env, &ctx)
            .expect_err(&format!("case should reject with {code}: {env}"));
        assert_eq!(err.code.as_str(), code, "case {env}");
        assert!(!err.message.is_empty() && err.message.chars().count() <= 240);
    }
}

#[test]
fn native_rejections_fps_overflow_alignment_range_duration() {
    let ctx = ValidationContext {
        timebase: Some(RationalFps {
            fps_num: 30000,
            fps_den: 1001,
        }),
        ..Default::default()
    };
    let insert = |extra: Value| {
        let mut cmd = json!({"type":"InsertClip","track_id":"tr-v1","asset_id":"ast-0001",
            "timeline_start_tick":0,"source_in_tick":0,"source_out_tick":4004,
            "fps_num":30000,"fps_den":1001});
        for (k, v) in extra.as_object().unwrap() {
            cmd[k] = v.clone();
        }
        envelope(cmd)
    };
    let cases: Vec<(Value, &str)> = vec![
        // Invalid FPS: zero, negative, over bounds, ratio, non-integer.
        (insert(json!({"fps_den":0})), "InvalidRationalFps"),
        (insert(json!({"fps_num":0})), "InvalidRationalFps"),
        (insert(json!({"fps_num":-30000})), "InvalidRationalFps"),
        (insert(json!({"fps_num":240001})), "InvalidRationalFps"),
        (insert(json!({"fps_den":100001})), "InvalidRationalFps"),
        (
            insert(json!({"fps_num":1000,"fps_den":1})),
            "InvalidRationalFps",
        ),
        (insert(json!({"fps_num":29.97})), "InvalidRationalFps"),
        // Overflow above shared ceiling.
        (
            insert(json!({"source_out_tick": CONTRACT_MAX_INTEGER + 1})),
            "InvalidTick",
        ),
        (
            envelope(
                json!({"type":"MoveClip","clip_id":"clip-0001","timeline_start_tick": CONTRACT_MAX_INTEGER + 1}),
            ),
            "InvalidTick",
        ),
        (
            json!({"schema_version":"1.0","correlation_id":"corr-0001","expected_revision": CONTRACT_MAX_INTEGER + 1,"command":{"type":"DeleteClip","clip_id":"clip-0001"}}),
            "InvalidRevision",
        ),
        // Unaligned sequence ticks (30000/1001 => frame = 1001 ticks).
        (
            envelope(json!({"type":"SplitClip","clip_id":"clip-0001","at_tick":1002})),
            "UnalignedTick",
        ),
        (
            envelope(json!({"type":"MoveClip","clip_id":"clip-0001","timeline_start_tick":500})),
            "UnalignedTick",
        ),
        (
            envelope(
                json!({"type":"AddText","track_id":"tr-t1","text":"Hi","timeline_start_tick":0,"duration_ticks":1500}),
            ),
            "UnalignedTick",
        ),
        // Unaligned source-media ticks (source fps_den = 1001).
        (insert(json!({"source_in_tick":500})), "UnalignedTick"),
        (insert(json!({"source_out_tick":4005})), "UnalignedTick"),
        // Invalid source range: empty, reversed.
        (
            insert(json!({"source_in_tick":4004,"source_out_tick":4004})),
            "InvalidRange",
        ),
        (
            insert(json!({"source_in_tick":8008,"source_out_tick":4004})),
            "InvalidRange",
        ),
        // Invalid durations.
        (
            envelope(
                json!({"type":"TrimClip","clip_id":"clip-0001","timeline_start_tick":0,"duration_ticks":0}),
            ),
            "InvalidRange",
        ),
        (
            envelope(
                json!({"type":"AddTransition","left_clip_id":"clip-0001","right_clip_id":"clip-0002","transition_type":"cut","duration_ticks":0}),
            ),
            "InvalidRange",
        ),
        (
            envelope(
                json!({"type":"AddText","track_id":"tr-t1","text":"Hi","timeline_start_tick":0,"duration_ticks":0}),
            ),
            "InvalidPayload",
        ),
    ];
    for (env, code) in cases {
        let err = validate_command_envelope(&env, &ctx)
            .expect_err(&format!("case should reject with {code}: {env}"));
        assert_eq!(err.code.as_str(), code, "case {env}");
    }

    // Asset duration bound in source-media ticks.
    let bounded = ValidationContext {
        asset_source_duration_ticks: Some(2002),
        ..ctx.clone()
    };
    let err = validate_command_envelope(&insert(json!({})), &bounded).unwrap_err();
    assert_eq!(err.code.as_str(), "InvalidRange");

    // Stale revision context.
    let stale = ValidationContext {
        current_revision: Some(13),
        ..ctx.clone()
    };
    let err = validate_command_envelope(
        &envelope(json!({"type":"DeleteClip","clip_id":"clip-0001"})),
        &stale,
    )
    .unwrap_err();
    assert_eq!(err.code.as_str(), "InvalidRevision");
    assert!(err.retryable);
}

#[test]
fn native_rejections_transform_volume_effect_text_transition_rules() {
    let ctx = ValidationContext {
        timebase: Some(RationalFps {
            fps_num: 30000,
            fps_den: 1001,
        }),
        ..Default::default()
    };
    let cases: Vec<(Value, &str)> = vec![
        (
            envelope(json!({"type":"SetTransform","clip_id":"clip-0001","transform":{"scale":0}})),
            "InvalidPayload",
        ),
        (
            envelope(json!({"type":"SetTransform","clip_id":"clip-0001","transform":{"scale":-1}})),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"SetTransform","clip_id":"clip-0001","transform":{"scale":100.1}}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"SetTransform","clip_id":"clip-0001","transform":{"opacity":-0.1}}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"SetTransform","clip_id":"clip-0001","transform":{"rotation":-361}}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"SetTransform","clip_id":"clip-0001","transform":{"y":1000000001}}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(json!({"type":"SetVolume","clip_id":"clip-0001","volume":-0.5})),
            "InvalidPayload",
        ),
        (
            envelope(json!({"type":"SetVolume","clip_id":"clip-0001","volume":4.0001})),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"AddEffect","clip_id":"clip-0001","effect_type":"blur","parameters":{}}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"AddEffect","clip_id":"clip-0001","effect_type":"blur","parameters":{"intensity":-0.1}}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"AddEffect","clip_id":"clip-0001","effect_type":"blur","parameters":{"intensity":0.5,"preset":"ultra"}}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"AddText","track_id":"tr-t1","text":"","timeline_start_tick":0,"duration_ticks":1001}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"AddText","track_id":"tr-t1","text":"x".repeat(501),"timeline_start_tick":0,"duration_ticks":1001}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"CreateTrack","track_id":"tr-v1","name":"x".repeat(81),"track_type":"video"}),
            ),
            "InvalidPayload",
        ),
        (
            envelope(
                json!({"type":"CreateTrack","track_id":"tr-v1","name":"V1","track_type":"video","order_index":-1}),
            ),
            "InvalidPayload",
        ),
    ];
    for (env, code) in cases {
        let err = validate_command_envelope(&env, &ctx)
            .expect_err(&format!("case should reject with {code}: {env}"));
        assert_eq!(err.code.as_str(), code, "case {env}");
    }
    // Boundary values are accepted.
    for env in [
        envelope(
            json!({"type":"SetTransform","clip_id":"clip-0001","transform":{"x":-1000000000,"y":1000000000,"scale":100,"opacity":0,"rotation":-360}}),
        ),
        envelope(json!({"type":"SetVolume","clip_id":"clip-0001","volume":4})),
        envelope(
            json!({"type":"AddText","track_id":"tr-t1","text":"x".repeat(500),"timeline_start_tick":0,"duration_ticks":1001}),
        ),
    ] {
        assert!(validate_command_envelope(&env, &ctx).is_ok(), "{env}");
    }
}

#[test]
fn rational_timebase_conversion_matches_contract_examples() {
    let seq_23976 = RationalFps {
        fps_num: 24000,
        fps_den: 1001,
    };
    let src_2997 = RationalFps {
        fps_num: 30000,
        fps_den: 1001,
    };
    // Worked example contract §3.2.
    assert_eq!(
        convert_source_tick_to_sequence_tick(5005, src_2997, seq_23976).unwrap(),
        4004
    );
    assert_eq!(
        convert_source_tick_to_sequence_tick(15015, src_2997, seq_23976).unwrap(),
        12012
    );
    assert_eq!(source_duration_ticks(5005, 15015).unwrap(), 10010);
    // Frame boundaries exact for NTSC rates.
    for fps in [
        RationalFps {
            fps_num: 24000,
            fps_den: 1001,
        },
        RationalFps {
            fps_num: 30000,
            fps_den: 1001,
        },
        RationalFps {
            fps_num: 60000,
            fps_den: 1001,
        },
    ] {
        assert_eq!(frame_to_tick(1, fps).unwrap(), 1001);
        assert_eq!(frame_to_tick(100, fps).unwrap(), 100100);
        assert_eq!(tick_to_frame(100100, fps).unwrap(), 100);
        assert!(tick_to_frame(1002, fps).is_err());
    }
    // Overflow rejected, never wrapped (i128 intermediate).
    let fast = RationalFps {
        fps_num: 240,
        fps_den: 1,
    };
    let slow = RationalFps {
        fps_num: 1,
        fps_den: 1,
    };
    assert!(convert_source_tick_to_sequence_tick(CONTRACT_MAX_INTEGER, slow, fast).is_err());
    assert!(frame_to_tick(CONTRACT_MAX_INTEGER, src_2997).is_err());
    // Invalid FPS never reaches modulo.
    assert!(RationalFps::new(30000, 0).is_err());
    assert!(RationalFps::new(1000, 1).is_err());
    assert!(RationalFps::new(240000, 1000).is_ok());
}

fn runtime_context() -> RuntimeContext {
    RuntimeContext {
        timebase: RationalFps {
            fps_num: 30000,
            fps_den: 1001,
        },
        tracks: vec![
            RuntimeTrack {
                track_id: "tr-v1".into(),
                locked: false,
            },
            RuntimeTrack {
                track_id: "tr-a1".into(),
                locked: true,
            },
        ],
        clips: vec![
            RuntimeClip {
                clip_id: "clip-0001".into(),
                track_id: "tr-v1".into(),
                timeline_start_tick: 0,
                duration_ticks: 4004,
                source_in_tick: 1001,
                source_out_tick: 5005,
                fps_num: 30000,
                fps_den: 1001,
                asset_source_duration_ticks: 20020,
            },
            RuntimeClip {
                clip_id: "clip-0002".into(),
                track_id: "tr-v1".into(),
                timeline_start_tick: 4004,
                duration_ticks: 4004,
                source_in_tick: 4004,
                source_out_tick: 8008,
                fps_num: 30000,
                fps_den: 1001,
                asset_source_duration_ticks: 20020,
            },
            RuntimeClip {
                clip_id: "clip-0003".into(),
                track_id: "tr-a1".into(),
                timeline_start_tick: 0,
                duration_ticks: 4004,
                source_in_tick: 0,
                source_out_tick: 4004,
                fps_num: 30000,
                fps_den: 1001,
                asset_source_duration_ticks: 20020,
            },
        ],
    }
}

fn parse_command(command: Value) -> TimelineCommand {
    validate_command_envelope(&envelope(command), &ValidationContext::default())
        .unwrap()
        .command
}

#[test]
fn runtime_constraints_overlap_locked_trim_split_transition() {
    let ctx = runtime_context();
    // Overlap on insert/move; gap allowed.
    let overlap = parse_command(
        json!({"type":"InsertClip","track_id":"tr-v1","asset_id":"ast-0009","timeline_start_tick":2002,"source_in_tick":0,"source_out_tick":4004,"fps_num":30000,"fps_den":1001}),
    );
    assert_eq!(
        validate_runtime_constraints(&overlap, &ctx)
            .unwrap_err()
            .code
            .as_str(),
        "ConstraintViolation"
    );
    let gap = parse_command(
        json!({"type":"InsertClip","track_id":"tr-v1","asset_id":"ast-0009","timeline_start_tick":10010,"source_in_tick":0,"source_out_tick":4004,"fps_num":30000,"fps_den":1001}),
    );
    assert!(validate_runtime_constraints(&gap, &ctx).is_ok());
    // Locked track rejects clip mutation.
    let locked = parse_command(json!({"type":"DeleteClip","clip_id":"clip-0003"}));
    assert_eq!(
        validate_runtime_constraints(&locked, &ctx)
            .unwrap_err()
            .code
            .as_str(),
        "TrackLocked"
    );
    // Missing clip.
    let missing = parse_command(json!({"type":"DeleteClip","clip_id":"clip-9999"}));
    assert_eq!(
        validate_runtime_constraints(&missing, &ctx)
            .unwrap_err()
            .code
            .as_str(),
        "ClipNotFound"
    );
    // Split strictly inside.
    for at in [0, 4004] {
        let split = parse_command(json!({"type":"SplitClip","clip_id":"clip-0001","at_tick":at}));
        assert_eq!(
            validate_runtime_constraints(&split, &ctx)
                .unwrap_err()
                .code
                .as_str(),
            "ConstraintViolation"
        );
    }
    let split = parse_command(json!({"type":"SplitClip","clip_id":"clip-0001","at_tick":2002}));
    assert!(validate_runtime_constraints(&split, &ctx).is_ok());
    // Trim beyond asset handles.
    let trim = parse_command(
        json!({"type":"TrimClip","clip_id":"clip-0001","timeline_start_tick":0,"duration_ticks":30030}),
    );
    assert_eq!(
        validate_runtime_constraints(&trim, &ctx)
            .unwrap_err()
            .code
            .as_str(),
        "ConstraintViolation"
    );
    // Transition adjacency + handles: clip-0001/clip-0002 adjacent, handles
    // left tail = 20020-5005, right head = 4004 canonical ticks.
    let ok = parse_command(
        json!({"type":"AddTransition","left_clip_id":"clip-0001","right_clip_id":"clip-0002","transition_type":"cross_dissolve","duration_ticks":2002}),
    );
    assert!(validate_runtime_constraints(&ok, &ctx).is_ok());
    let same = parse_command(
        json!({"type":"AddTransition","left_clip_id":"clip-0001","right_clip_id":"clip-0001","transition_type":"cut","duration_ticks":1001}),
    );
    assert_eq!(
        validate_runtime_constraints(&same, &ctx)
            .unwrap_err()
            .code
            .as_str(),
        "ConstraintViolation"
    );
    let reversed = parse_command(
        json!({"type":"AddTransition","left_clip_id":"clip-0002","right_clip_id":"clip-0001","transition_type":"cut","duration_ticks":1001}),
    );
    assert_eq!(
        validate_runtime_constraints(&reversed, &ctx)
            .unwrap_err()
            .code
            .as_str(),
        "ConstraintViolation"
    );
    // Invalidation union of old and new range on move.
    let mv =
        parse_command(json!({"type":"MoveClip","clip_id":"clip-0001","timeline_start_tick":10010}));
    assert_eq!(
        compute_affected_ranges(&mv, &ctx),
        vec![AffectedRange {
            start_tick: 0,
            end_tick: 14014
        }]
    );
}

#[test]
fn event_timestamp_calendar_and_scope_rules() {
    assert!(is_valid_event_timestamp("2024-02-29T23:59:59.999999Z"));
    assert!(!is_valid_event_timestamp("2026-02-30T12:00:00.000001Z"));
    assert!(!is_valid_event_timestamp("2026-01-01T24:00:00.000000Z"));
    assert!(!is_valid_event_timestamp("2026-01-01T12:00:60.000000Z"));
    assert!(!is_valid_event_timestamp("2026-01-01T12:00:00Z"));

    let applied = json!({
        "event_id":"evt-0001","schema_version":"1.0","event_type":"timeline.command.applied",
        "timestamp":"2026-12-24T00:00:00.000001Z","correlation_id":"corr-0001",
        "sequence_id":"seq-0001","revision":13,"previous_revision":12,
        "command_type":"MoveClip","affected_ids":["clip-0001"],
        "affected_ranges":[{"start_tick":0,"end_tick":4004}],
        "invalidation_scope":"affected_ranges"
    });
    assert!(validate_event(&applied).is_ok());
    // Scope/range mutual exclusion.
    let mut bad = applied.clone();
    bad["invalidation_scope"] = json!("sequence_full");
    assert!(validate_event(&bad).is_err());
    // Rejected event creates no revision.
    let rejected = json!({
        "event_id":"evt-0002","schema_version":"1.0","event_type":"timeline.command.rejected",
        "timestamp":"2026-12-24T00:00:00.000001Z","correlation_id":"corr-0001",
        "sequence_id":"seq-0001","revision":12,"error_code":"InvalidRevision",
        "expected_revision":11,"actual_revision":12,"affected_ids":[],
        "invalidation_scope":"none"
    });
    assert!(validate_event(&rejected).is_ok());
    let mut bad = rejected.clone();
    bad["revision"] = json!(13);
    assert!(validate_event(&bad).is_err());
}

#[test]
fn structured_error_and_page_token_rules() {
    assert!(validate_structured_error(&json!({
        "code":"InvalidRevision","message":"Stale revision","retryable":true,
        "correlation_id":"corr-0001","sequence_id":"seq-0001","revision":12
    }))
    .is_ok());
    // retryable required; paths forbidden in message.
    assert!(validate_structured_error(&json!({
        "code":"InvalidRevision","message":"Stale","correlation_id":"corr-0001"
    }))
    .is_err());
    assert!(validate_structured_error(&json!({
        "code":"Internal","message":"failed at F:\\secret\\file.db","retryable":false,
        "correlation_id":"corr-0001"
    }))
    .is_err());

    assert_eq!(
        parse_page_token("seq-0001:r17:clips:2000", "seq-0001:r17", "clips").unwrap(),
        2000
    );
    assert!(parse_page_token("seq-0001:r18:clips:0", "seq-0001:r17", "clips").is_err());
    assert!(parse_page_token("seq-0001:r17:texts:0", "seq-0001:r17", "clips").is_err());
    assert!(parse_page_token("seq-0001:r17:clips:-1", "seq-0001:r17", "clips").is_err());
    assert!(parse_page_token("seq-0001:r17:clips:01", "seq-0001:r17", "clips").is_err());
}
