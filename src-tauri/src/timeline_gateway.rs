//! M3.3–M3.7 native timeline command gateway, history/undo/redo/recovery,
//! pinned snapshot pagination and typed events.
//!
//! Every mutation runs in one `BEGIN IMMEDIATE` SQLite transaction:
//! envelope validation (closed payload, schema version, correlation id),
//! atomic `expected_revision` guard, runtime-context constraints against
//! state loaded in the same transaction, in-memory mutation, full state
//! validation, diff persistence, history append (command + inverse) and
//! materialized pinned snapshots for the pre/post revisions. Any failure
//! rolls the whole transaction back; events are returned to the caller
//! only after commit (events are hints, the pinned snapshot is truth).
//!
//! Interim decisions for plan blockers B1–B6 are documented in
//! `docs/M3_IMPLEMENTATION_PLAN.md` §10 and summarized at each site below.

use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::db::{now_utc, Database};
use crate::timeline::{
    canonical_duration_ticks, compute_affected_ranges, convert_source_tick_to_sequence_tick,
    is_valid_correlation_id, is_valid_id, parse_page_token, validate_command_envelope,
    validate_runtime_constraints, AffectedRange, Clip, CommandEnvelope, EffectItem,
    EffectParameters, EffectPreset, EffectType, InvalidationScope, PageInfo, RationalFps,
    RuntimeClip, RuntimeContext, RuntimeTrack, Sequence, Snapshot, SnapshotErrorBody,
    SnapshotErrorResponse, SnapshotPagination, TextItem, TimelineCommand, TimelineError,
    TimelineErrorCode, TimelineEvent, TimelineEventType, Track, TrackKind, Transform,
    TransitionItem, TransitionType, ValidationContext, Volume, CONTRACT_MAX_INTEGER,
    EFFECT_REGISTRY_VERSION, SNAPSHOT_MAX_CLIPS_PER_PAGE, SNAPSHOT_MAX_ITEMS_PER_PAGE,
    SNAPSHOT_MAX_PAGE_BYTES, SNAPSHOT_MAX_TRACKS, TIMELINE_SCHEMA_VERSION,
};
use crate::timeline_store::TimelineState;

type Result<T> = std::result::Result<T, TimelineError>;

/// M3.9 stored-JSON bounds: rows are size-capped in SQL before they reach
/// memory or a JSON parser, so corrupt/hostile database content cannot
/// force unbounded allocation during history validation or snapshot
/// reads. Legitimate rows are far below these caps (command payloads are
/// contract-bounded; a materialized state above 32 MiB would need tens of
/// thousands of items, beyond the snapshot pagination design point).
const MAX_HISTORY_JSON_BYTES: i64 = 1024 * 1024;
const MAX_STORED_SNAPSHOT_BYTES: i64 = 32 * 1024 * 1024;
const MAX_ASSET_METADATA_BYTES: i64 = 256 * 1024;

fn err<T>(code: TimelineErrorCode, message: &str) -> Result<T> {
    Err(TimelineError::new(code, message))
}

fn internal<T>() -> Result<T> {
    err(TimelineErrorCode::Internal, "Timeline operation failed")
}

fn constraint<T>(message: &str) -> Result<T> {
    err(TimelineErrorCode::ConstraintViolation, message)
}

fn map_sql<T>(result: rusqlite::Result<T>, constraint_message: &str) -> Result<T> {
    match result {
        Ok(value) => Ok(value),
        Err(rusqlite::Error::SqliteFailure(e, _))
            if e.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            constraint(constraint_message)
        }
        Err(_) => internal(),
    }
}

fn generated_id(prefix: &str) -> String {
    format!("{prefix}-{}", Uuid::new_v4().simple())
}

/// Real UTC timestamp with exactly 6 fractional digits (microseconds),
/// calendar-valid by construction (contract §8).
pub fn event_timestamp_now() -> String {
    let micros = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_micros() as i128;
    let secs = micros.div_euclid(1_000_000) as i64;
    let micro = micros.rem_euclid(1_000_000) as i64;
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    // Civil-from-days (Howard Hinnant's algorithm, as in db::now_utc).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{micro:06}Z",
        sod / 3600,
        (sod % 3600) / 60,
        sod % 60
    )
}

// ---------------------------------------------------------------------------
// Public request/outcome types (Tauri IPC boundary, M3.7)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ApplyOutcome {
    pub sequence_id: String,
    pub revision: i64,
    pub previous_revision: i64,
    pub command_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generated_id: Option<String>,
    pub affected_ids: Vec<String>,
    pub events: Vec<TimelineEvent>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Rejection {
    pub error: TimelineError,
    pub events: Vec<TimelineEvent>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UndoRedoRequest {
    pub sequence_id: String,
    pub correlation_id: String,
    pub expected_revision: i64,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotRequest {
    pub sequence_id: String,
    pub correlation_id: String,
    #[serde(default)]
    pub revision: Option<i64>,
    #[serde(default)]
    pub pages: Option<BTreeMap<String, String>>,
    #[serde(default)]
    pub page_size: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateSequenceRequest {
    pub project_id: String,
    pub name: String,
    pub width: i64,
    pub height: i64,
    pub fps_num: i64,
    pub fps_den: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TimelineRecoveryReport {
    pub sequence_id: String,
    pub revision: i64,
    pub history_entries: usize,
    pub undo_depth: usize,
    pub redo_depth: usize,
}

// ---------------------------------------------------------------------------
// Internal resolved/inverse operations stored in history.
//
// The contract command allowlist cannot express every inverse (DeleteTrack
// is unsupported, un-deleting a clip/effect/text/transition has no variant),
// so history stores a resolved internal operation for both directions.
// `command_json` keeps the original client envelope plus the resolved
// forward operation (so redo recreates identical generated ids);
// `inverse_command_json` is the inverse operation. Undo/redo apply these
// through the same full state validation as client commands — never a raw
// snapshot restore.
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op")]
enum InternalOp {
    UpsertTrack {
        track: Track,
    },
    DeleteTrack {
        track_id: String,
    },
    UpsertClip {
        clip: Clip,
    },
    DeleteClip {
        clip_id: String,
    },
    RestoreClip {
        clip: Clip,
        effects: Vec<EffectItem>,
        transitions: Vec<TransitionItem>,
    },
    Split {
        left: Clip,
        right: Clip,
        transitions: Vec<TransitionItem>,
    },
    Unsplit {
        original: Clip,
        new_clip_id: String,
        transitions: Vec<TransitionItem>,
    },
    UpsertText {
        text: TextItem,
    },
    DeleteText {
        text_id: String,
    },
    UpsertEffect {
        effect: EffectItem,
    },
    DeleteEffect {
        effect_id: String,
    },
    UpsertTransition {
        transition: TransitionItem,
    },
    DeleteTransition {
        transition_id: String,
    },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum HistoryCommandJson {
    Command {
        envelope: Box<CommandEnvelope>,
        resolved: Box<InternalOp>,
    },
    Undo {
        target_history_id: String,
        target_command_type: String,
    },
    Redo {
        target_history_id: String,
        target_command_type: String,
    },
}

#[derive(Debug, Clone)]
struct HistoryRow {
    id: String,
    command_type: String,
    command_json: String,
    inverse_command_json: String,
    command_history_version: String,
    pre_revision: i64,
    post_revision: i64,
    status: String,
}

// ---------------------------------------------------------------------------
// State loading / persistence inside a caller-owned transaction
// ---------------------------------------------------------------------------

fn load_sequence_row(
    conn: &Connection,
    sequence_id: &str,
) -> Result<Option<(String, String, Sequence)>> {
    let row = map_sql(
        conn.query_row(
            "SELECT project_id, name, revision, schema_version, width, height, fps_num, fps_den FROM sequences WHERE id = ?1",
            params![sequence_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, i64>(7)?,
                ))
            },
        )
        .optional(),
        "Sequence lookup failed",
    )?;
    let Some((project_id, name, revision, schema_version, width, height, fps_num, fps_den)) = row
    else {
        return Ok(None);
    };
    if schema_version != TIMELINE_SCHEMA_VERSION {
        return err(
            TimelineErrorCode::UnsupportedSnapshotSchemaVersion,
            "Sequence schema version is unsupported",
        );
    }
    let sequence = Sequence::new(
        sequence_id.to_string(),
        revision,
        width,
        height,
        RationalFps { fps_num, fps_den },
    )?;
    Ok(Some((project_id, name, sequence)))
}

fn load_state(conn: &Connection, sequence_id: &str) -> Result<Option<TimelineState>> {
    let Some((project_id, name, sequence)) = load_sequence_row(conn, sequence_id)? else {
        return Ok(None);
    };
    let mut tracks = Vec::new();
    {
        let mut stmt = map_sql(
            conn.prepare("SELECT id, track_type, name, order_index, muted, locked FROM tracks WHERE sequence_id = ?1 ORDER BY order_index, id"),
            "Track query failed",
        )?;
        let rows = map_sql(
            stmt.query_map(params![sequence_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                ))
            }),
            "Track query failed",
        )?;
        for row in rows {
            let (track_id, kind, name, order_index, muted, locked) =
                map_sql(row, "Track query failed")?;
            let kind = TrackKind::parse_contract(&kind).ok_or_else(|| {
                TimelineError::new(
                    TimelineErrorCode::Internal,
                    "Stored track kind is not in the closed enum",
                )
            })?;
            tracks.push(Track {
                track_id,
                kind,
                name,
                order_index,
                muted: muted != 0,
                locked: locked != 0,
            });
        }
    }
    let mut clips = Vec::new();
    {
        let mut stmt = map_sql(
            conn.prepare("SELECT id, track_id, asset_id, timeline_start_tick, duration_ticks, source_in_tick, source_out_tick, fps_num, fps_den, transform_x, transform_y, transform_scale, transform_opacity, transform_rotation, volume FROM timeline_clips WHERE sequence_id = ?1 ORDER BY timeline_start_tick, track_id, id"),
            "Clip query failed",
        )?;
        let rows = map_sql(
            stmt.query_map(params![sequence_id], |r| {
                Ok(Clip {
                    clip_id: r.get(0)?,
                    track_id: r.get(1)?,
                    asset_id: r.get(2)?,
                    timeline_start_tick: r.get(3)?,
                    duration_ticks: r.get(4)?,
                    source_in_tick: r.get(5)?,
                    source_out_tick: r.get(6)?,
                    fps_num: r.get(7)?,
                    fps_den: r.get(8)?,
                    transform: Transform {
                        x: r.get(9)?,
                        y: r.get(10)?,
                        scale: r.get(11)?,
                        opacity: r.get(12)?,
                        rotation: r.get(13)?,
                    },
                    volume: Volume(r.get(14)?),
                })
            }),
            "Clip query failed",
        )?;
        for row in rows {
            clips.push(map_sql(row, "Clip query failed")?);
        }
    }
    let mut texts = Vec::new();
    {
        let mut stmt = map_sql(
            conn.prepare("SELECT id, track_id, clip_id, text, timeline_start_tick, duration_ticks FROM text_items WHERE sequence_id = ?1 ORDER BY timeline_start_tick, track_id, id"),
            "Text query failed",
        )?;
        let rows = map_sql(
            stmt.query_map(params![sequence_id], |r| {
                Ok(TextItem {
                    text_id: r.get(0)?,
                    track_id: r.get(1)?,
                    clip_id: r.get(2)?,
                    text: r.get(3)?,
                    timeline_start_tick: r.get(4)?,
                    duration_ticks: r.get(5)?,
                })
            }),
            "Text query failed",
        )?;
        for row in rows {
            texts.push(map_sql(row, "Text query failed")?);
        }
    }
    let mut effects = Vec::new();
    {
        let mut stmt = map_sql(
            conn.prepare("SELECT id, clip_id, effect_type, intensity, preset FROM effects WHERE sequence_id = ?1 ORDER BY clip_id, id"),
            "Effect query failed",
        )?;
        let rows = map_sql(
            stmt.query_map(params![sequence_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, f64>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            }),
            "Effect query failed",
        )?;
        for row in rows {
            let (effect_id, clip_id, effect_type, intensity, preset) =
                map_sql(row, "Effect query failed")?;
            let effect_type = EffectType::parse_contract(&effect_type).ok_or_else(|| {
                TimelineError::new(
                    TimelineErrorCode::Internal,
                    "Stored effect type is not in the registry",
                )
            })?;
            let preset = match preset {
                Some(value) => Some(EffectPreset::parse_contract(&value).ok_or_else(|| {
                    TimelineError::new(
                        TimelineErrorCode::Internal,
                        "Stored effect preset is not in the closed enum",
                    )
                })?),
                None => None,
            };
            effects.push(EffectItem {
                effect_id,
                clip_id,
                effect_type,
                parameters: EffectParameters { intensity, preset },
            });
        }
    }
    let mut transitions = Vec::new();
    {
        let mut stmt = map_sql(
            conn.prepare("SELECT id, track_id, left_clip_id, right_clip_id, transition_type, duration_ticks FROM transitions WHERE sequence_id = ?1 ORDER BY track_id, id"),
            "Transition query failed",
        )?;
        let rows = map_sql(
            stmt.query_map(params![sequence_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)?,
                ))
            }),
            "Transition query failed",
        )?;
        for row in rows {
            let (transition_id, track_id, left_clip_id, right_clip_id, kind, duration_ticks) =
                map_sql(row, "Transition query failed")?;
            let transition_type = TransitionType::parse_contract(&kind).ok_or_else(|| {
                TimelineError::new(
                    TimelineErrorCode::Internal,
                    "Stored transition type is not in the closed enum",
                )
            })?;
            transitions.push(TransitionItem {
                transition_id,
                track_id,
                left_clip_id,
                right_clip_id,
                transition_type,
                duration_ticks,
            });
        }
    }
    Ok(Some(TimelineState {
        project_id,
        name,
        sequence,
        tracks,
        clips,
        texts,
        effects,
        transitions,
    }))
}

fn sort_state(state: &mut TimelineState) {
    state.tracks.sort_by(|a, b| {
        a.order_index
            .cmp(&b.order_index)
            .then(a.track_id.cmp(&b.track_id))
    });
    state.clips.sort_by(|a, b| {
        a.timeline_start_tick
            .cmp(&b.timeline_start_tick)
            .then(a.track_id.cmp(&b.track_id))
            .then(a.clip_id.cmp(&b.clip_id))
    });
    state.texts.sort_by(|a, b| {
        a.timeline_start_tick
            .cmp(&b.timeline_start_tick)
            .then(a.track_id.cmp(&b.track_id))
            .then(a.text_id.cmp(&b.text_id))
    });
    state.effects.sort_by(|a, b| {
        a.clip_id
            .cmp(&b.clip_id)
            .then(a.effect_id.cmp(&b.effect_id))
    });
    state.transitions.sort_by(|a, b| {
        a.track_id
            .cmp(&b.track_id)
            .then(a.transition_id.cmp(&b.transition_id))
    });
}

/// Full validation of a candidate state (used for client commands and for
/// undo/redo internal operations alike).
fn validate_state(conn: &Connection, state: &TimelineState) -> Result<()> {
    let seq_fps = state.sequence.fps();
    RationalFps::new(seq_fps.fps_num, seq_fps.fps_den)?;
    let mut track_ids = std::collections::HashSet::new();
    let mut order_indexes = std::collections::HashSet::new();
    for track in &state.tracks {
        track.validate()?;
        if !track_ids.insert(track.track_id.clone()) {
            return constraint("Duplicate track id in sequence");
        }
        if !order_indexes.insert(track.order_index) {
            return constraint("Duplicate track order_index in sequence");
        }
    }
    let track_kind = |track_id: &str| {
        state
            .tracks
            .iter()
            .find(|t| t.track_id == track_id)
            .map(|t| t.kind)
    };
    let mut clip_ids = std::collections::HashSet::new();
    for clip in &state.clips {
        clip.validate(seq_fps)?;
        if !clip_ids.insert(clip.clip_id.clone()) {
            return constraint("Duplicate clip id in sequence");
        }
        match track_kind(&clip.track_id) {
            None => return constraint("Referenced track does not exist"),
            Some(TrackKind::Text) => return constraint("Clips cannot be placed on a text track"),
            _ => {}
        }
        if clip.end_tick() > CONTRACT_MAX_INTEGER as i128 {
            return err(
                TimelineErrorCode::InvalidRange,
                "clip end exceeds the shared integer ceiling",
            );
        }
        if asset_metadata(conn, &clip.asset_id)?.is_none() {
            let mut e = TimelineError::new(
                TimelineErrorCode::AssetNotFound,
                "Referenced asset does not exist",
            );
            e.asset_id = Some(clip.asset_id.clone());
            return Err(e);
        }
    }
    // Same-track overlap forbidden; gaps allowed (contract §5.7).
    let mut sorted: Vec<&Clip> = state.clips.iter().collect();
    sorted.sort_by(|a, b| {
        a.track_id
            .cmp(&b.track_id)
            .then(a.timeline_start_tick.cmp(&b.timeline_start_tick))
            .then(a.clip_id.cmp(&b.clip_id))
    });
    for pair in sorted.windows(2) {
        if pair[0].track_id == pair[1].track_id
            && (pair[1].timeline_start_tick as i128) < pair[0].end_tick()
        {
            return constraint("Clips overlap on the same track");
        }
    }
    for text in &state.texts {
        text.validate(seq_fps)?;
        match track_kind(&text.track_id) {
            None => return constraint("Referenced track does not exist"),
            Some(TrackKind::Text) => {}
            _ => return constraint("Text items must be placed on a text track"),
        }
        if text.timeline_start_tick as i128 + text.duration_ticks as i128
            > CONTRACT_MAX_INTEGER as i128
        {
            return err(
                TimelineErrorCode::InvalidRange,
                "text end exceeds the shared integer ceiling",
            );
        }
    }
    for effect in &state.effects {
        effect.validate()?;
        if !clip_ids.contains(&effect.clip_id) {
            return err(TimelineErrorCode::ClipNotFound, "clip does not exist");
        }
    }
    for transition in &state.transitions {
        transition.validate(seq_fps)?;
        let left = state
            .clips
            .iter()
            .find(|c| c.clip_id == transition.left_clip_id);
        let right = state
            .clips
            .iter()
            .find(|c| c.clip_id == transition.right_clip_id);
        let (Some(left), Some(right)) = (left, right) else {
            return err(
                TimelineErrorCode::ClipNotFound,
                "transition clip does not exist",
            );
        };
        if left.track_id != transition.track_id
            || right.track_id != transition.track_id
            || left.end_tick() != right.timeline_start_tick as i128
        {
            return constraint(
                "Transition clips must be distinct adjacent clips on the same track",
            );
        }
    }
    Ok(())
}

/// Persist only the diff between two states, inside the caller's
/// transaction. Deletes run child-first, upserts parent-first.
fn persist_diff(conn: &Connection, old: &TimelineState, new: &TimelineState) -> Result<()> {
    let sequence_id = &new.sequence.sequence_id;
    for t in &old.transitions {
        if !new
            .transitions
            .iter()
            .any(|n| n.transition_id == t.transition_id)
        {
            map_sql(
                conn.execute(
                    "DELETE FROM transitions WHERE id = ?1",
                    params![t.transition_id],
                ),
                "Transition delete failed",
            )?;
        }
    }
    for e in &old.effects {
        if !new.effects.iter().any(|n| n.effect_id == e.effect_id) {
            map_sql(
                conn.execute("DELETE FROM effects WHERE id = ?1", params![e.effect_id]),
                "Effect delete failed",
            )?;
        }
    }
    for t in &old.texts {
        if !new.texts.iter().any(|n| n.text_id == t.text_id) {
            map_sql(
                conn.execute("DELETE FROM text_items WHERE id = ?1", params![t.text_id]),
                "Text delete failed",
            )?;
        }
    }
    for c in &old.clips {
        if !new.clips.iter().any(|n| n.clip_id == c.clip_id) {
            map_sql(
                conn.execute(
                    "DELETE FROM timeline_clips WHERE id = ?1",
                    params![c.clip_id],
                ),
                "Clip delete failed",
            )?;
        }
    }
    for t in &old.tracks {
        if !new.tracks.iter().any(|n| n.track_id == t.track_id) {
            map_sql(
                conn.execute("DELETE FROM tracks WHERE id = ?1", params![t.track_id]),
                "Track delete failed",
            )?;
        }
    }
    for track in &new.tracks {
        if old.tracks.iter().any(|o| o == track) {
            continue;
        }
        map_sql(
            conn.execute(
                "INSERT INTO tracks (id, sequence_id, name, track_type, order_index, muted, locked) VALUES (?1,?2,?3,?4,?5,?6,?7)
                 ON CONFLICT(id) DO UPDATE SET sequence_id=excluded.sequence_id, name=excluded.name, track_type=excluded.track_type, order_index=excluded.order_index, muted=excluded.muted, locked=excluded.locked",
                params![
                    track.track_id,
                    sequence_id,
                    track.name,
                    track.kind.as_str(),
                    track.order_index,
                    track.muted as i64,
                    track.locked as i64
                ],
            ),
            "Track could not be saved (duplicate id or order_index)",
        )?;
    }
    for clip in &new.clips {
        if old.clips.iter().any(|o| o == clip) {
            continue;
        }
        map_sql(
            conn.execute(
                "INSERT INTO timeline_clips (id, sequence_id, track_id, asset_id, timeline_start_tick, duration_ticks, source_in_tick, source_out_tick, fps_num, fps_den, transform_x, transform_y, transform_scale, transform_opacity, transform_rotation, volume) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)
                 ON CONFLICT(id) DO UPDATE SET sequence_id=excluded.sequence_id, track_id=excluded.track_id, asset_id=excluded.asset_id, timeline_start_tick=excluded.timeline_start_tick, duration_ticks=excluded.duration_ticks, source_in_tick=excluded.source_in_tick, source_out_tick=excluded.source_out_tick, fps_num=excluded.fps_num, fps_den=excluded.fps_den, transform_x=excluded.transform_x, transform_y=excluded.transform_y, transform_scale=excluded.transform_scale, transform_opacity=excluded.transform_opacity, transform_rotation=excluded.transform_rotation, volume=excluded.volume",
                params![
                    clip.clip_id,
                    sequence_id,
                    clip.track_id,
                    clip.asset_id,
                    clip.timeline_start_tick,
                    clip.duration_ticks,
                    clip.source_in_tick,
                    clip.source_out_tick,
                    clip.fps_num,
                    clip.fps_den,
                    clip.transform.x,
                    clip.transform.y,
                    clip.transform.scale,
                    clip.transform.opacity,
                    clip.transform.rotation,
                    clip.volume.0
                ],
            ),
            "Clip could not be saved (track or asset reference invalid)",
        )?;
    }
    for text in &new.texts {
        if old.texts.iter().any(|o| o == text) {
            continue;
        }
        map_sql(
            conn.execute(
                "INSERT INTO text_items (id, sequence_id, track_id, clip_id, text, timeline_start_tick, duration_ticks) VALUES (?1,?2,?3,?4,?5,?6,?7)
                 ON CONFLICT(id) DO UPDATE SET sequence_id=excluded.sequence_id, track_id=excluded.track_id, clip_id=excluded.clip_id, text=excluded.text, timeline_start_tick=excluded.timeline_start_tick, duration_ticks=excluded.duration_ticks",
                params![
                    text.text_id,
                    sequence_id,
                    text.track_id,
                    text.clip_id,
                    text.text,
                    text.timeline_start_tick,
                    text.duration_ticks
                ],
            ),
            "Text item could not be saved (track reference invalid)",
        )?;
    }
    for effect in &new.effects {
        if old.effects.iter().any(|o| o == effect) {
            continue;
        }
        map_sql(
            conn.execute(
                "INSERT INTO effects (id, sequence_id, clip_id, effect_type, intensity, preset, effect_registry_version) VALUES (?1,?2,?3,?4,?5,?6,?7)
                 ON CONFLICT(id) DO UPDATE SET sequence_id=excluded.sequence_id, clip_id=excluded.clip_id, effect_type=excluded.effect_type, intensity=excluded.intensity, preset=excluded.preset",
                params![
                    effect.effect_id,
                    sequence_id,
                    effect.clip_id,
                    effect.effect_type.as_str(),
                    effect.parameters.intensity,
                    effect.parameters.preset.map(|p| p.as_str()),
                    EFFECT_REGISTRY_VERSION
                ],
            ),
            "Effect could not be saved (clip reference invalid)",
        )?;
    }
    for transition in &new.transitions {
        if old.transitions.iter().any(|o| o == transition) {
            continue;
        }
        map_sql(
            conn.execute(
                "INSERT INTO transitions (id, sequence_id, track_id, left_clip_id, right_clip_id, transition_type, duration_ticks) VALUES (?1,?2,?3,?4,?5,?6,?7)
                 ON CONFLICT(id) DO UPDATE SET sequence_id=excluded.sequence_id, track_id=excluded.track_id, left_clip_id=excluded.left_clip_id, right_clip_id=excluded.right_clip_id, transition_type=excluded.transition_type, duration_ticks=excluded.duration_ticks",
                params![
                    transition.transition_id,
                    sequence_id,
                    transition.track_id,
                    transition.left_clip_id,
                    transition.right_clip_id,
                    transition.transition_type.as_str(),
                    transition.duration_ticks
                ],
            ),
            "Transition could not be saved (clip or track reference invalid)",
        )?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Materialized pinned snapshots (timeline_snapshot_revisions)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, Deserialize)]
struct StoredState {
    format: String,
    project_id: String,
    name: String,
    sequence: Sequence,
    tracks: Vec<Track>,
    clips: Vec<Clip>,
    texts: Vec<TextItem>,
    effects: Vec<EffectItem>,
    transitions: Vec<TransitionItem>,
}

const STORED_STATE_FORMAT: &str = "nexus-timeline-state-1";

fn stored_state_json(state: &TimelineState) -> Result<String> {
    serde_json::to_string(&StoredState {
        format: STORED_STATE_FORMAT.to_string(),
        project_id: state.project_id.clone(),
        name: state.name.clone(),
        sequence: state.sequence.clone(),
        tracks: state.tracks.clone(),
        clips: state.clips.clone(),
        texts: state.texts.clone(),
        effects: state.effects.clone(),
        transitions: state.transitions.clone(),
    })
    .map_err(|_| TimelineError::new(TimelineErrorCode::Internal, "Snapshot could not be stored"))
}

fn parse_stored_state(json: &str, sequence_id: &str, revision: i64) -> Result<TimelineState> {
    let stored: StoredState = serde_json::from_str(json).map_err(|_| {
        TimelineError::new(
            TimelineErrorCode::Internal,
            "Stored snapshot revision is corrupt",
        )
    })?;
    if stored.format != STORED_STATE_FORMAT
        || stored.sequence.sequence_id != sequence_id
        || stored.sequence.revision != revision
    {
        return err(
            TimelineErrorCode::Internal,
            "Stored snapshot revision is corrupt",
        );
    }
    Ok(TimelineState {
        project_id: stored.project_id,
        name: stored.name,
        sequence: stored.sequence,
        tracks: stored.tracks,
        clips: stored.clips,
        texts: stored.texts,
        effects: stored.effects,
        transitions: stored.transitions,
    })
}

fn materialize_snapshot(
    conn: &Connection,
    state: &TimelineState,
    only_if_missing: bool,
) -> Result<()> {
    let sql = if only_if_missing {
        "INSERT OR IGNORE INTO timeline_snapshot_revisions (sequence_id, revision, snapshot_json, created_at) VALUES (?1,?2,?3,?4)"
    } else {
        "INSERT INTO timeline_snapshot_revisions (sequence_id, revision, snapshot_json, created_at) VALUES (?1,?2,?3,?4) ON CONFLICT(sequence_id, revision) DO UPDATE SET snapshot_json = excluded.snapshot_json, created_at = excluded.created_at"
    };
    map_sql(
        conn.execute(
            sql,
            params![
                state.sequence.sequence_id,
                state.sequence.revision,
                stored_state_json(state)?,
                now_utc()
            ],
        ),
        "Snapshot revision could not be saved",
    )?;
    Ok(())
}

fn load_materialized(
    conn: &Connection,
    sequence_id: &str,
    revision: i64,
) -> Result<Option<TimelineState>> {
    let json: Option<String> = map_sql(
        conn.query_row(
            "SELECT CASE WHEN length(snapshot_json) > ?3 THEN '' ELSE snapshot_json END FROM timeline_snapshot_revisions WHERE sequence_id = ?1 AND revision = ?2",
            params![sequence_id, revision, MAX_STORED_SNAPSHOT_BYTES],
            |r| r.get(0),
        )
        .optional(),
        "Snapshot revision lookup failed",
    )?;
    match json {
        Some(json) => Ok(Some(parse_stored_state(&json, sequence_id, revision)?)),
        None => Ok(None),
    }
}

// ---------------------------------------------------------------------------
// Asset duration bound (blocker B3 interim)
// ---------------------------------------------------------------------------

/// Returns the asset `metadata_json` if the asset row exists.
fn asset_metadata(conn: &Connection, asset_id: &str) -> Result<Option<String>> {
    map_sql(
        conn.query_row(
            "SELECT CASE WHEN length(metadata_json) > ?2 THEN '{}' ELSE metadata_json END FROM assets WHERE id = ?1",
            params![asset_id, MAX_ASSET_METADATA_BYTES],
            |r| r.get::<_, String>(0),
        )
        .optional(),
        "Asset lookup failed",
    )
}

/// Interim B3 derivation: M2 stores only float `duration_sec` in
/// `metadata_json` (and sequence-rate `assets.duration_ticks`, which is
/// NOT source-media ticks and is never used here). The bound is
/// `floor(duration_sec * fps_num_src)` aligned down to `fps_den_src`,
/// following contract §3.3's formula but from float seconds, so it may be
/// off by a frame versus rational probe data. `None` when no usable probe
/// duration exists; callers then treat the tail handle as unknown.
fn asset_source_bound(metadata_json: &str, source_fps: RationalFps) -> Option<i64> {
    let value: Value = serde_json::from_str(metadata_json).ok()?;
    let duration_sec = value.get("duration_sec")?.as_f64()?;
    if !duration_sec.is_finite() || duration_sec <= 0.0 {
        return None;
    }
    let ticks = (duration_sec * source_fps.fps_num as f64).floor();
    if ticks < 0.0 || ticks > CONTRACT_MAX_INTEGER as f64 {
        return None;
    }
    let ticks = ticks as i64;
    Some(ticks - ticks % source_fps.fps_den)
}

// ---------------------------------------------------------------------------
// Rational time model helpers (M3.4): inverse conversion for trim/split.
// Conversion itself is the contract formula in timeline.rs (i128, floor to
// the preceding sequence frame). These helpers invert it exactly over
// source frame indices.
// ---------------------------------------------------------------------------

/// Converted canonical tick for source frame index `k` (source tick
/// `k * fps_den_src`), without the shared-ceiling check so callers can
/// compare against targets above the ceiling.
fn convert_frame_i128(k: i128, source_fps: RationalFps, sequence_fps: RationalFps) -> i128 {
    let source_tick = k * source_fps.fps_den as i128;
    let numerator = source_tick * sequence_fps.fps_num as i128 * source_fps.fps_den as i128;
    let denominator = sequence_fps.fps_den as i128 * source_fps.fps_num as i128;
    let converted = numerator.div_euclid(denominator);
    let frame = sequence_fps.fps_den as i128;
    converted.div_euclid(frame) * frame
}

/// Smallest source frame tick whose converted canonical tick is >= target
/// (first source frame at or after a canonical position; trim head rule).
fn first_source_tick_at_or_after(
    target_canonical: i128,
    source_fps: RationalFps,
    sequence_fps: RationalFps,
) -> i128 {
    if target_canonical <= 0 {
        return 0;
    }
    // Rational estimate, then exact adjustment (alignment shifts by <1 frame).
    let num = target_canonical * sequence_fps.fps_den as i128 * source_fps.fps_num as i128;
    let den =
        sequence_fps.fps_num as i128 * source_fps.fps_den as i128 * source_fps.fps_den as i128;
    let mut k = num.div_euclid(den);
    while convert_frame_i128(k, source_fps, sequence_fps) < target_canonical {
        k += 1;
    }
    while k > 0 && convert_frame_i128(k - 1, source_fps, sequence_fps) >= target_canonical {
        k -= 1;
    }
    k * source_fps.fps_den as i128
}

/// Largest source frame tick whose converted canonical tick is <= target
/// (last source frame at or before a canonical position; trim tail rule).
fn last_source_tick_at_or_before(
    target_canonical: i128,
    source_fps: RationalFps,
    sequence_fps: RationalFps,
) -> i128 {
    if target_canonical < 0 {
        return -1;
    }
    let num = target_canonical * sequence_fps.fps_den as i128 * source_fps.fps_num as i128;
    let den =
        sequence_fps.fps_num as i128 * source_fps.fps_den as i128 * source_fps.fps_den as i128;
    let mut k = num.div_euclid(den);
    while convert_frame_i128(k + 1, source_fps, sequence_fps) <= target_canonical {
        k += 1;
    }
    while k > 0 && convert_frame_i128(k, source_fps, sequence_fps) > target_canonical {
        k -= 1;
    }
    k * source_fps.fps_den as i128
}

/// TrimClip source recomputation (contract §5.7): inverse conversion
/// truncating toward the inside of the clip. Returns
/// (source_in, source_out, canonical duration), which may be less than the
/// requested duration; zero frames is a ConstraintViolation.
fn trim_source_range(
    clip: &Clip,
    sequence_fps: RationalFps,
    new_start: i64,
    new_duration: i64,
    asset_bound: Option<i64>,
) -> Result<(i64, i64, i64)> {
    let source_fps = clip.source_fps();
    let converted_in =
        convert_source_tick_to_sequence_tick(clip.source_in_tick, source_fps, sequence_fps)?
            as i128;
    let target_in = converted_in + (new_start as i128 - clip.timeline_start_tick as i128);
    let target_out = target_in + new_duration as i128;
    if target_in < 0 {
        return constraint("Trim would extend the source head handle beyond the asset start");
    }
    let new_in = first_source_tick_at_or_after(target_in, source_fps, sequence_fps);
    let new_out = last_source_tick_at_or_before(target_out, source_fps, sequence_fps);
    if new_out <= new_in {
        return constraint("Trim result is zero canonical sequence frames");
    }
    match asset_bound {
        Some(bound) if new_out > bound as i128 => {
            return constraint("Trim would exceed the asset source handles")
        }
        // Unknown tail handle (B3): never extend beyond the current out.
        None if new_out > clip.source_out_tick as i128 => {
            return constraint("Trim would exceed the known asset source handle")
        }
        _ => {}
    }
    if new_in > CONTRACT_MAX_INTEGER as i128 || new_out > CONTRACT_MAX_INTEGER as i128 {
        return err(
            TimelineErrorCode::InvalidRange,
            "trim source range exceeds the shared integer ceiling",
        );
    }
    let duration =
        canonical_duration_ticks(new_in as i64, new_out as i64, source_fps, sequence_fps).map_err(
            |_| {
                TimelineError::new(
                    TimelineErrorCode::ConstraintViolation,
                    "Trim result is zero canonical sequence frames",
                )
            },
        )?;
    Ok((new_in as i64, new_out as i64, duration))
}

// ---------------------------------------------------------------------------
// Command mutation (M3.3/M3.4) and internal-operation application (M3.5)
// ---------------------------------------------------------------------------

struct Mutation {
    state: TimelineState,
    resolved: InternalOp,
    inverse: InternalOp,
    generated_id: Option<String>,
    affected_ids: Vec<String>,
    scope: InvalidationScope,
    ranges: Option<Vec<AffectedRange>>,
}

fn clip_range(clip: &Clip) -> AffectedRange {
    AffectedRange {
        start_tick: clip.timeline_start_tick,
        end_tick: clip.end_tick() as i64,
    }
}

fn find_track<'a>(state: &'a TimelineState, track_id: &str) -> Result<&'a Track> {
    // B4 interim: no TrackNotFound code exists in the contract, so a
    // missing track is a structured ConstraintViolation at the gateway
    // (the TS runtime validator accepts it; parity fixtures are static
    // and unchanged). Awaiting GPT ruling on a dedicated code.
    state
        .tracks
        .iter()
        .find(|t| t.track_id == track_id)
        .ok_or_else(|| {
            TimelineError::new(
                TimelineErrorCode::ConstraintViolation,
                "Referenced track does not exist",
            )
        })
}

fn find_clip<'a>(state: &'a TimelineState, clip_id: &str) -> Result<&'a Clip> {
    state
        .clips
        .iter()
        .find(|c| c.clip_id == clip_id)
        .ok_or_else(|| TimelineError::new(TimelineErrorCode::ClipNotFound, "clip does not exist"))
}

#[allow(clippy::too_many_arguments)]
fn apply_command_to_state(
    conn: &Connection,
    state: &TimelineState,
    command: &TimelineCommand,
    runtime: &RuntimeContext,
) -> Result<Mutation> {
    let seq_fps = state.sequence.fps();
    let mut new = state.clone();
    let mutation = match command {
        TimelineCommand::CreateTrack {
            track_id,
            name,
            track_type,
            muted,
            locked,
            order_index,
        } => {
            // B2 interim: the command requires a client track_id, so it is
            // honored as written; a duplicate (in this or any sequence,
            // tracks.id is a global PK) is rejected structured.
            if state.tracks.iter().any(|t| &t.track_id == track_id)
                || map_sql(
                    conn.query_row(
                        "SELECT id FROM tracks WHERE id = ?1",
                        params![track_id],
                        |r| r.get::<_, String>(0),
                    )
                    .optional(),
                    "Track lookup failed",
                )?
                .is_some()
            {
                return constraint("Track id already exists");
            }
            let order_index = match order_index {
                Some(value) => *value,
                None => {
                    let next = state
                        .tracks
                        .iter()
                        .map(|t| t.order_index as i128 + 1)
                        .max()
                        .unwrap_or(0);
                    if next > CONTRACT_MAX_INTEGER as i128 {
                        return err(
                            TimelineErrorCode::InvalidPayload,
                            "order_index exceeds the shared integer ceiling",
                        );
                    }
                    next as i64
                }
            };
            let track = Track {
                track_id: track_id.clone(),
                kind: *track_type,
                name: name.clone(),
                order_index,
                muted: muted.unwrap_or(false),
                locked: locked.unwrap_or(false),
            };
            new.tracks.push(track.clone());
            Mutation {
                state: new,
                resolved: InternalOp::UpsertTrack { track },
                inverse: InternalOp::DeleteTrack {
                    track_id: track_id.clone(),
                },
                generated_id: None,
                affected_ids: vec![track_id.clone()],
                scope: InvalidationScope::SequenceFull,
                ranges: None,
            }
        }
        TimelineCommand::UpdateTrack {
            track_id,
            name,
            muted,
            locked,
            order_index,
        } => {
            let old = find_track(state, track_id)?.clone();
            let mut track = old.clone();
            if let Some(name) = name {
                track.name = name.clone();
            }
            if let Some(muted) = muted {
                track.muted = *muted;
            }
            if let Some(locked) = locked {
                track.locked = *locked;
            }
            if let Some(order_index) = order_index {
                track.order_index = *order_index;
            }
            let full = track.muted != old.muted || track.order_index != old.order_index;
            if let Some(slot) = new.tracks.iter_mut().find(|t| &t.track_id == track_id) {
                *slot = track.clone();
            }
            Mutation {
                state: new,
                resolved: InternalOp::UpsertTrack { track },
                inverse: InternalOp::UpsertTrack { track: old },
                generated_id: None,
                affected_ids: vec![track_id.clone()],
                scope: if full {
                    InvalidationScope::SequenceFull
                } else {
                    InvalidationScope::None
                },
                ranges: None,
            }
        }
        TimelineCommand::InsertClip {
            track_id,
            asset_id,
            timeline_start_tick,
            source_in_tick,
            source_out_tick,
            fps_num,
            fps_den,
        } => {
            let track = find_track(state, track_id)?;
            if track.kind == TrackKind::Text {
                return constraint("Clips cannot be placed on a text track");
            }
            let source_fps = RationalFps {
                fps_num: *fps_num,
                fps_den: *fps_den,
            };
            let duration =
                canonical_duration_ticks(*source_in_tick, *source_out_tick, source_fps, seq_fps)?;
            let clip = Clip {
                clip_id: generated_id("clip"),
                track_id: track_id.clone(),
                asset_id: asset_id.clone(),
                timeline_start_tick: *timeline_start_tick,
                duration_ticks: duration,
                source_in_tick: *source_in_tick,
                source_out_tick: *source_out_tick,
                fps_num: *fps_num,
                fps_den: *fps_den,
                transform: Transform::default(),
                volume: Volume::default(),
            };
            let range = clip_range(&clip);
            let clip_id = clip.clip_id.clone();
            new.clips.push(clip.clone());
            Mutation {
                state: new,
                resolved: InternalOp::UpsertClip { clip },
                inverse: InternalOp::DeleteClip {
                    clip_id: clip_id.clone(),
                },
                generated_id: Some(clip_id.clone()),
                affected_ids: vec![clip_id],
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(vec![range]),
            }
        }
        TimelineCommand::SplitClip { clip_id, at_tick } => {
            let clip = find_clip(state, clip_id)?.clone();
            let source_fps = clip.source_fps();
            let converted_in =
                convert_source_tick_to_sequence_tick(clip.source_in_tick, source_fps, seq_fps)?
                    as i128;
            let target = converted_in + (*at_tick as i128 - clip.timeline_start_tick as i128);
            // First source frame at or after the split point; both halves
            // must keep at least one canonical frame.
            let boundary = first_source_tick_at_or_after(target, source_fps, seq_fps);
            if boundary <= clip.source_in_tick as i128 || boundary >= clip.source_out_tick as i128 {
                return constraint("Split point must lie strictly inside the clip range");
            }
            let boundary = boundary as i64;
            let left_duration =
                canonical_duration_ticks(clip.source_in_tick, boundary, source_fps, seq_fps)
                    .map_err(|_| {
                        TimelineError::new(
                            TimelineErrorCode::ConstraintViolation,
                            "Split result is zero canonical sequence frames",
                        )
                    })?;
            let right_duration =
                canonical_duration_ticks(boundary, clip.source_out_tick, source_fps, seq_fps)
                    .map_err(|_| {
                        TimelineError::new(
                            TimelineErrorCode::ConstraintViolation,
                            "Split result is zero canonical sequence frames",
                        )
                    })?;
            let mut left = clip.clone();
            left.source_out_tick = boundary;
            left.duration_ticks = left_duration;
            let mut right = clip.clone();
            right.clip_id = generated_id("clip");
            right.timeline_start_tick = clip.timeline_start_tick + left_duration;
            right.duration_ticks = right_duration;
            right.source_in_tick = boundary;
            // Transitions after the original clip now follow the right
            // half (its end is the original end); transitions into the
            // original clip stay with the left half.
            let old_transitions = state.transitions.clone();
            let mut new_transitions = old_transitions.clone();
            for transition in &mut new_transitions {
                if transition.left_clip_id == *clip_id {
                    transition.left_clip_id = right.clip_id.clone();
                }
            }
            let range = clip_range(&clip);
            let right_id = right.clip_id.clone();
            if let Some(slot) = new.clips.iter_mut().find(|c| &c.clip_id == clip_id) {
                *slot = left.clone();
            }
            new.clips.push(right.clone());
            new.transitions = new_transitions.clone();
            Mutation {
                state: new,
                resolved: InternalOp::Split {
                    left,
                    right,
                    transitions: new_transitions,
                },
                inverse: InternalOp::Unsplit {
                    original: clip,
                    new_clip_id: right_id.clone(),
                    transitions: old_transitions,
                },
                generated_id: Some(right_id.clone()),
                affected_ids: vec![clip_id.clone(), right_id],
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(vec![range]),
            }
        }
        TimelineCommand::TrimClip {
            clip_id,
            timeline_start_tick,
            duration_ticks,
        } => {
            let clip = find_clip(state, clip_id)?.clone();
            let metadata = asset_metadata(conn, &clip.asset_id)?;
            let bound = metadata
                .as_deref()
                .and_then(|m| asset_source_bound(m, clip.source_fps()));
            let (source_in, source_out, duration) =
                trim_source_range(&clip, seq_fps, *timeline_start_tick, *duration_ticks, bound)?;
            let mut trimmed = clip.clone();
            trimmed.timeline_start_tick = *timeline_start_tick;
            trimmed.duration_ticks = duration;
            trimmed.source_in_tick = source_in;
            trimmed.source_out_tick = source_out;
            let ranges = compute_affected_ranges(command, runtime);
            if let Some(slot) = new.clips.iter_mut().find(|c| &c.clip_id == clip_id) {
                *slot = trimmed.clone();
            }
            Mutation {
                state: new,
                resolved: InternalOp::UpsertClip { clip: trimmed },
                inverse: InternalOp::UpsertClip { clip },
                generated_id: None,
                affected_ids: vec![clip_id.clone()],
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(ranges),
            }
        }
        TimelineCommand::MoveClip {
            clip_id,
            timeline_start_tick,
        } => {
            let clip = find_clip(state, clip_id)?.clone();
            let mut moved = clip.clone();
            moved.timeline_start_tick = *timeline_start_tick;
            let ranges = compute_affected_ranges(command, runtime);
            if let Some(slot) = new.clips.iter_mut().find(|c| &c.clip_id == clip_id) {
                *slot = moved.clone();
            }
            Mutation {
                state: new,
                resolved: InternalOp::UpsertClip { clip: moved },
                inverse: InternalOp::UpsertClip { clip },
                generated_id: None,
                affected_ids: vec![clip_id.clone()],
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(ranges),
            }
        }
        TimelineCommand::DeleteClip { clip_id } => {
            let clip = find_clip(state, clip_id)?.clone();
            let effects: Vec<EffectItem> = state
                .effects
                .iter()
                .filter(|e| &e.clip_id == clip_id)
                .cloned()
                .collect();
            let transitions: Vec<TransitionItem> = state
                .transitions
                .iter()
                .filter(|t| &t.left_clip_id == clip_id || &t.right_clip_id == clip_id)
                .cloned()
                .collect();
            let mut affected_ids = vec![clip_id.clone()];
            affected_ids.extend(effects.iter().map(|e| e.effect_id.clone()));
            affected_ids.extend(transitions.iter().map(|t| t.transition_id.clone()));
            let range = clip_range(&clip);
            new.clips.retain(|c| &c.clip_id != clip_id);
            new.effects.retain(|e| &e.clip_id != clip_id);
            new.transitions
                .retain(|t| &t.left_clip_id != clip_id && &t.right_clip_id != clip_id);
            Mutation {
                state: new,
                resolved: InternalOp::DeleteClip {
                    clip_id: clip_id.clone(),
                },
                inverse: InternalOp::RestoreClip {
                    clip,
                    effects,
                    transitions,
                },
                generated_id: None,
                affected_ids,
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(vec![range]),
            }
        }
        TimelineCommand::SetTransform { clip_id, transform } => {
            let clip = find_clip(state, clip_id)?.clone();
            let mut updated = clip.clone();
            updated.transform.apply_patch(transform);
            let range = clip_range(&clip);
            if let Some(slot) = new.clips.iter_mut().find(|c| &c.clip_id == clip_id) {
                *slot = updated.clone();
            }
            Mutation {
                state: new,
                resolved: InternalOp::UpsertClip { clip: updated },
                inverse: InternalOp::UpsertClip { clip },
                generated_id: None,
                affected_ids: vec![clip_id.clone()],
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(vec![range]),
            }
        }
        TimelineCommand::SetVolume { clip_id, volume } => {
            let clip = find_clip(state, clip_id)?.clone();
            let mut updated = clip.clone();
            updated.volume = *volume;
            let range = clip_range(&clip);
            if let Some(slot) = new.clips.iter_mut().find(|c| &c.clip_id == clip_id) {
                *slot = updated.clone();
            }
            Mutation {
                state: new,
                resolved: InternalOp::UpsertClip { clip: updated },
                inverse: InternalOp::UpsertClip { clip },
                generated_id: None,
                affected_ids: vec![clip_id.clone()],
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(vec![range]),
            }
        }
        TimelineCommand::AddText {
            track_id,
            text,
            timeline_start_tick,
            duration_ticks,
        } => {
            let track = find_track(state, track_id)?;
            if track.kind != TrackKind::Text {
                return constraint("Text items must be placed on a text track");
            }
            // B1 interim: AddText carries no clip_id but the snapshot
            // text_item requires one; the generated text_id is stored as
            // clip_id (no timeline_clips row is invented). Awaiting GPT
            // ruling: clip_id == text_id vs a real clip row vs optional.
            let text_id = generated_id("text");
            let item = TextItem {
                text_id: text_id.clone(),
                track_id: track_id.clone(),
                clip_id: text_id.clone(),
                text: text.clone(),
                timeline_start_tick: *timeline_start_tick,
                duration_ticks: *duration_ticks,
            };
            let range = AffectedRange {
                start_tick: *timeline_start_tick,
                end_tick: (*timeline_start_tick as i128 + *duration_ticks as i128) as i64,
            };
            new.texts.push(item.clone());
            Mutation {
                state: new,
                resolved: InternalOp::UpsertText { text: item },
                inverse: InternalOp::DeleteText {
                    text_id: text_id.clone(),
                },
                generated_id: Some(text_id.clone()),
                affected_ids: vec![text_id],
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(vec![range]),
            }
        }
        TimelineCommand::AddEffect {
            clip_id,
            effect_type,
            parameters,
        } => {
            let clip = find_clip(state, clip_id)?.clone();
            let effect = EffectItem {
                effect_id: generated_id("eff"),
                clip_id: clip_id.clone(),
                effect_type: *effect_type,
                parameters: *parameters,
            };
            let range = clip_range(&clip);
            let effect_id = effect.effect_id.clone();
            new.effects.push(effect.clone());
            Mutation {
                state: new,
                resolved: InternalOp::UpsertEffect { effect },
                inverse: InternalOp::DeleteEffect {
                    effect_id: effect_id.clone(),
                },
                generated_id: Some(effect_id.clone()),
                affected_ids: vec![effect_id, clip_id.clone()],
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(vec![range]),
            }
        }
        TimelineCommand::AddTransition {
            left_clip_id,
            right_clip_id,
            transition_type,
            duration_ticks,
        } => {
            let left = find_clip(state, left_clip_id)?.clone();
            let _right = find_clip(state, right_clip_id)?;
            if state
                .transitions
                .iter()
                .any(|t| &t.left_clip_id == left_clip_id && &t.right_clip_id == right_clip_id)
            {
                return constraint("A transition already exists between these clips");
            }
            let transition = TransitionItem {
                transition_id: generated_id("trn"),
                track_id: left.track_id.clone(),
                left_clip_id: left_clip_id.clone(),
                right_clip_id: right_clip_id.clone(),
                transition_type: *transition_type,
                duration_ticks: *duration_ticks,
            };
            // Overlap region centered on the cut point (contract §8).
            let cut = left.end_tick();
            let start = (cut - *duration_ticks as i128 / 2).max(0);
            let range = AffectedRange {
                start_tick: start as i64,
                end_tick: (start + *duration_ticks as i128) as i64,
            };
            let transition_id = transition.transition_id.clone();
            new.transitions.push(transition.clone());
            Mutation {
                state: new,
                resolved: InternalOp::UpsertTransition { transition },
                inverse: InternalOp::DeleteTransition {
                    transition_id: transition_id.clone(),
                },
                generated_id: Some(transition_id.clone()),
                affected_ids: vec![transition_id, left_clip_id.clone(), right_clip_id.clone()],
                scope: InvalidationScope::AffectedRanges,
                ranges: Some(vec![range]),
            }
        }
    };
    let mut mutation = mutation;
    sort_state(&mut mutation.state);
    Ok(mutation)
}

/// Apply a resolved internal operation (undo/redo). The caller validates
/// the resulting state in full before committing.
fn apply_internal_op(state: &TimelineState, op: &InternalOp) -> TimelineState {
    let mut new = state.clone();
    match op {
        InternalOp::UpsertTrack { track } => {
            if let Some(slot) = new.tracks.iter_mut().find(|t| t.track_id == track.track_id) {
                *slot = track.clone();
            } else {
                new.tracks.push(track.clone());
            }
        }
        InternalOp::DeleteTrack { track_id } => {
            let clip_ids: Vec<String> = new
                .clips
                .iter()
                .filter(|c| &c.track_id == track_id)
                .map(|c| c.clip_id.clone())
                .collect();
            new.transitions.retain(|t| &t.track_id != track_id);
            new.effects.retain(|e| !clip_ids.contains(&e.clip_id));
            new.texts.retain(|t| &t.track_id != track_id);
            new.clips.retain(|c| &c.track_id != track_id);
            new.tracks.retain(|t| &t.track_id != track_id);
        }
        InternalOp::UpsertClip { clip } => {
            if let Some(slot) = new.clips.iter_mut().find(|c| c.clip_id == clip.clip_id) {
                *slot = clip.clone();
            } else {
                new.clips.push(clip.clone());
            }
        }
        InternalOp::DeleteClip { clip_id } => {
            new.transitions
                .retain(|t| &t.left_clip_id != clip_id && &t.right_clip_id != clip_id);
            new.effects.retain(|e| &e.clip_id != clip_id);
            new.clips.retain(|c| &c.clip_id != clip_id);
        }
        InternalOp::RestoreClip {
            clip,
            effects,
            transitions,
        } => {
            if !new.clips.iter().any(|c| c.clip_id == clip.clip_id) {
                new.clips.push(clip.clone());
            }
            for effect in effects {
                if !new.effects.iter().any(|e| e.effect_id == effect.effect_id) {
                    new.effects.push(effect.clone());
                }
            }
            for transition in transitions {
                if !new
                    .transitions
                    .iter()
                    .any(|t| t.transition_id == transition.transition_id)
                {
                    new.transitions.push(transition.clone());
                }
            }
        }
        InternalOp::Split {
            left,
            right,
            transitions,
        } => {
            if let Some(slot) = new.clips.iter_mut().find(|c| c.clip_id == left.clip_id) {
                *slot = left.clone();
            } else {
                new.clips.push(left.clone());
            }
            if !new.clips.iter().any(|c| c.clip_id == right.clip_id) {
                new.clips.push(right.clone());
            }
            new.transitions = transitions.clone();
        }
        InternalOp::Unsplit {
            original,
            new_clip_id,
            transitions,
        } => {
            new.clips.retain(|c| &c.clip_id != new_clip_id);
            if let Some(slot) = new.clips.iter_mut().find(|c| c.clip_id == original.clip_id) {
                *slot = original.clone();
            } else {
                new.clips.push(original.clone());
            }
            new.transitions = transitions.clone();
        }
        InternalOp::UpsertText { text } => {
            if let Some(slot) = new.texts.iter_mut().find(|t| t.text_id == text.text_id) {
                *slot = text.clone();
            } else {
                new.texts.push(text.clone());
            }
        }
        InternalOp::DeleteText { text_id } => {
            new.texts.retain(|t| &t.text_id != text_id);
        }
        InternalOp::UpsertEffect { effect } => {
            if let Some(slot) = new
                .effects
                .iter_mut()
                .find(|e| e.effect_id == effect.effect_id)
            {
                *slot = effect.clone();
            } else {
                new.effects.push(effect.clone());
            }
        }
        InternalOp::DeleteEffect { effect_id } => {
            new.effects.retain(|e| &e.effect_id != effect_id);
        }
        InternalOp::UpsertTransition { transition } => {
            if let Some(slot) = new
                .transitions
                .iter_mut()
                .find(|t| t.transition_id == transition.transition_id)
            {
                *slot = transition.clone();
            } else {
                new.transitions.push(transition.clone());
            }
        }
        InternalOp::DeleteTransition { transition_id } => {
            new.transitions
                .retain(|t| &t.transition_id != transition_id);
        }
    }
    sort_state(&mut new);
    new
}

/// Affected ids/ranges/scope for an internal operation, derived from the
/// before/after states (undo/redo events carry the inverse ranges).
fn op_affected(
    before: &TimelineState,
    after: &TimelineState,
    op: &InternalOp,
) -> (Vec<String>, InvalidationScope, Option<Vec<AffectedRange>>) {
    let mut ids: Vec<String> = Vec::new();
    let mut push = |id: &str| {
        if !ids.iter().any(|i| i == id) {
            ids.push(id.to_string());
        }
    };
    match op {
        InternalOp::UpsertTrack { track } => push(&track.track_id),
        InternalOp::DeleteTrack { track_id } => push(track_id),
        InternalOp::UpsertClip { clip } => push(&clip.clip_id),
        InternalOp::DeleteClip { clip_id } => {
            push(clip_id);
            for e in before.effects.iter().filter(|e| &e.clip_id == clip_id) {
                push(&e.effect_id);
            }
            for t in before
                .transitions
                .iter()
                .filter(|t| &t.left_clip_id == clip_id || &t.right_clip_id == clip_id)
            {
                push(&t.transition_id);
            }
        }
        InternalOp::RestoreClip {
            clip,
            effects,
            transitions,
        } => {
            push(&clip.clip_id);
            for e in effects {
                push(&e.effect_id);
            }
            for t in transitions {
                push(&t.transition_id);
            }
        }
        InternalOp::Split { left, right, .. } => {
            push(&left.clip_id);
            push(&right.clip_id);
        }
        InternalOp::Unsplit {
            original,
            new_clip_id,
            ..
        } => {
            push(&original.clip_id);
            push(new_clip_id);
        }
        InternalOp::UpsertText { text } => push(&text.text_id),
        InternalOp::DeleteText { text_id } => push(text_id),
        InternalOp::UpsertEffect { effect } => {
            push(&effect.effect_id);
            push(&effect.clip_id);
        }
        InternalOp::DeleteEffect { effect_id } => {
            push(effect_id);
            if let Some(e) = before.effects.iter().find(|e| &e.effect_id == effect_id) {
                push(&e.clip_id);
            }
        }
        InternalOp::UpsertTransition { transition } => {
            push(&transition.transition_id);
            push(&transition.left_clip_id);
            push(&transition.right_clip_id);
        }
        InternalOp::DeleteTransition { transition_id } => {
            push(transition_id);
            if let Some(t) = before
                .transitions
                .iter()
                .find(|t| &t.transition_id == transition_id)
            {
                push(&t.left_clip_id);
                push(&t.right_clip_id);
            }
        }
    }
    // Ranges: union span of every affected clip/text range before + after.
    let mut span: Option<(i128, i128)> = None;
    let mut extend = |start: i128, end: i128| {
        span = Some(match span {
            None => (start, end),
            Some((s, e)) => (s.min(start), e.max(end)),
        });
    };
    for state in [before, after] {
        for clip in &state.clips {
            if ids.contains(&clip.clip_id) {
                extend(clip.timeline_start_tick as i128, clip.end_tick());
            }
        }
        for text in &state.texts {
            if ids.contains(&text.text_id) {
                extend(
                    text.timeline_start_tick as i128,
                    text.timeline_start_tick as i128 + text.duration_ticks as i128,
                );
            }
        }
    }
    match span {
        Some((start, end)) if end > start => (
            ids,
            InvalidationScope::AffectedRanges,
            Some(vec![AffectedRange {
                start_tick: start as i64,
                end_tick: end as i64,
            }]),
        ),
        _ => {
            // Track-only change: sequence_full when mute/order/kind set
            // changed or a track appeared/disappeared, else none.
            let track_changed = match op {
                InternalOp::DeleteTrack { .. } => true,
                InternalOp::UpsertTrack { track } => {
                    match before.tracks.iter().find(|t| t.track_id == track.track_id) {
                        None => true,
                        Some(old) => {
                            old.muted != track.muted
                                || old.order_index != track.order_index
                                || old.kind != track.kind
                        }
                    }
                }
                _ => false,
            };
            (
                ids,
                if track_changed {
                    InvalidationScope::SequenceFull
                } else {
                    InvalidationScope::None
                },
                None,
            )
        }
    }
}

// ---------------------------------------------------------------------------
// Events (M3.7)
// ---------------------------------------------------------------------------

fn base_event(
    event_type: TimelineEventType,
    correlation_id: &str,
    sequence_id: &str,
    revision: i64,
) -> TimelineEvent {
    TimelineEvent {
        event_id: generated_id("evt"),
        schema_version: TIMELINE_SCHEMA_VERSION.to_string(),
        event_type,
        timestamp: event_timestamp_now(),
        correlation_id: correlation_id.to_string(),
        sequence_id: sequence_id.to_string(),
        revision,
        previous_revision: None,
        command_type: None,
        inverse_command_type: None,
        source: None,
        error_code: None,
        expected_revision: None,
        actual_revision: None,
        affected_ids: Vec::new(),
        affected_ranges: None,
        invalidation_scope: InvalidationScope::None,
    }
}

#[allow(clippy::too_many_arguments)]
fn change_events(
    kind: TimelineEventType,
    source: &str,
    correlation_id: &str,
    sequence_id: &str,
    previous_revision: i64,
    revision: i64,
    command_type: &str,
    affected_ids: Vec<String>,
    scope: InvalidationScope,
    ranges: Option<Vec<AffectedRange>>,
) -> Vec<TimelineEvent> {
    let mut first = base_event(kind, correlation_id, sequence_id, revision);
    first.previous_revision = Some(previous_revision);
    match kind {
        TimelineEventType::CommandApplied => {
            first.command_type = Some(command_type.to_string());
        }
        // Undo/redo events require inverse_command_type in the schema; the
        // internal inverse op has no contract command name, so the
        // original command type is carried (documented interim).
        TimelineEventType::UndoApplied | TimelineEventType::RedoApplied => {
            first.inverse_command_type = Some(command_type.to_string());
        }
        _ => {}
    }
    // Event schema bounds affected_ids at 5000; ranges/scope still
    // describe the full change when the id list is truncated.
    let affected_ids: Vec<String> = affected_ids
        .into_iter()
        .take(crate::timeline::MAX_AFFECTED_IDS)
        .collect();
    first.affected_ids = affected_ids.clone();
    first.invalidation_scope = scope;
    first.affected_ranges = ranges.clone();

    let mut second = base_event(
        TimelineEventType::RevisionChanged,
        correlation_id,
        sequence_id,
        revision,
    );
    second.previous_revision = Some(previous_revision);
    second.source = Some(source.to_string());
    second.command_type = Some(command_type.to_string());
    second.affected_ids = affected_ids;
    second.invalidation_scope = scope;
    second.affected_ranges = ranges;
    vec![first, second]
}

fn rejected_event(
    correlation_id: &str,
    sequence_id: &str,
    expected_revision: i64,
    actual_revision: i64,
    error_code: TimelineErrorCode,
) -> TimelineEvent {
    let mut event = base_event(
        TimelineEventType::CommandRejected,
        correlation_id,
        sequence_id,
        actual_revision,
    );
    event.error_code = Some(error_code.as_str().to_string());
    event.expected_revision = Some(expected_revision);
    event.actual_revision = Some(actual_revision);
    event
}

/// Build a rejection: structured error enriched with correlation/sequence/
/// actual revision, plus a `timeline.command.rejected` event when the
/// request carried a valid correlation id and expected revision and the
/// sequence exists (otherwise no contract-valid rejected event exists).
fn make_rejection(
    mut error: TimelineError,
    sequence_id: &str,
    correlation_id: Option<&str>,
    expected_revision: Option<i64>,
    actual_revision: Option<i64>,
) -> Rejection {
    let valid_correlation = correlation_id.filter(|c| is_valid_correlation_id(c));
    error.correlation_id = Some(
        valid_correlation
            .map(str::to_string)
            .unwrap_or_else(|| generated_id("corr")),
    );
    if is_valid_id(sequence_id) {
        error.sequence_id = Some(sequence_id.to_string());
    }
    if error.revision.is_none() {
        error.revision = actual_revision;
    }
    let events = match (valid_correlation, expected_revision, actual_revision) {
        (Some(correlation), Some(expected), Some(actual)) if is_valid_id(sequence_id) => {
            vec![rejected_event(
                correlation,
                sequence_id,
                expected,
                actual,
                error.code,
            )]
        }
        _ => Vec::new(),
    };
    Rejection { error, events }
}

// ---------------------------------------------------------------------------
// History chain validation / recovery (M3.5)
// ---------------------------------------------------------------------------

fn load_history(
    conn: &Connection,
    sequence_id: &str,
    current_revision: i64,
) -> Result<Vec<HistoryRow>> {
    // Bounded replay: at most one row per revision can be legitimate, so
    // fetch at most revision+2 rows (the +2 lets validation detect extra
    // corrupt rows) and cap each JSON column in SQL before allocation.
    let limit = current_revision.saturating_add(2).max(1);
    let mut stmt = map_sql(
        conn.prepare("SELECT id, command_type, CASE WHEN length(command_json) > ?3 THEN '' ELSE command_json END, CASE WHEN length(inverse_command_json) > ?3 THEN '' ELSE inverse_command_json END, command_history_version, pre_revision, post_revision, status FROM history_commands WHERE sequence_id = ?1 ORDER BY post_revision LIMIT ?2"),
        "History query failed",
    )?;
    let rows = map_sql(
        stmt.query_map(params![sequence_id, limit, MAX_HISTORY_JSON_BYTES], |r| {
            Ok(HistoryRow {
                id: r.get(0)?,
                command_type: r.get(1)?,
                command_json: r.get(2)?,
                inverse_command_json: r.get(3)?,
                command_history_version: r.get(4)?,
                pre_revision: r.get(5)?,
                post_revision: r.get(6)?,
                status: r.get(7)?,
            })
        }),
        "History query failed",
    )?;
    let mut history = Vec::new();
    for row in rows {
        history.push(map_sql(row, "History query failed")?);
    }
    Ok(history)
}

fn corrupt<T>() -> Result<T> {
    err(
        TimelineErrorCode::Internal,
        "Timeline history is corrupt; recovery stopped at the last valid revision",
    )
}

struct HistoryChain {
    rows: Vec<HistoryRow>,
    /// Indices into `rows` of normal commands currently applied, in order.
    undo_stack: Vec<usize>,
    /// Indices into `rows` of normal commands currently undone and
    /// redoable, in the order they must be redone.
    redo_stack: Vec<usize>,
}

/// Validate committed history end to end: version majors, JSON shapes,
/// revision continuity, undo/redo target chain and status consistency.
/// Any defect is a structured error and nothing is applied (no partial
/// recovery). A new normal command after undo clears the redo branch.
fn validate_history_chain(rows: Vec<HistoryRow>, current_revision: i64) -> Result<HistoryChain> {
    if rows.len() as i64 > current_revision.saturating_add(1) {
        return corrupt();
    }
    let mut undo_stack: Vec<usize> = Vec::new();
    let mut redo_stack: Vec<usize> = Vec::new();
    let mut previous_post: Option<i64> = None;
    for (index, row) in rows.iter().enumerate() {
        let major = row.command_history_version.split('.').next().unwrap_or("");
        if major != "1" {
            return err(
                TimelineErrorCode::UnsupportedHistoryVersion,
                "History command version major is unsupported",
            );
        }
        if row.post_revision != row.pre_revision + 1
            || previous_post.is_some_and(|prev| row.pre_revision != prev)
            || !matches!(row.status.as_str(), "applied" | "undone")
        {
            return corrupt();
        }
        previous_post = Some(row.post_revision);
        if row.command_json.len() as i64 > MAX_HISTORY_JSON_BYTES
            || row.inverse_command_json.len() as i64 > MAX_HISTORY_JSON_BYTES
        {
            return corrupt();
        }
        let parsed: HistoryCommandJson = serde_json::from_str(&row.command_json).map_err(|_| {
            TimelineError::new(
                TimelineErrorCode::Internal,
                "Timeline history is corrupt; recovery stopped at the last valid revision",
            )
        })?;
        let _inverse: InternalOp =
            serde_json::from_str(&row.inverse_command_json).map_err(|_| {
                TimelineError::new(
                    TimelineErrorCode::Internal,
                    "Timeline history is corrupt; recovery stopped at the last valid revision",
                )
            })?;
        match (&parsed, row.command_type.as_str()) {
            (HistoryCommandJson::Command { envelope, .. }, command_type)
                if envelope.command.command_type() == command_type =>
            {
                undo_stack.push(index);
                redo_stack.clear();
            }
            (
                HistoryCommandJson::Undo {
                    target_history_id, ..
                },
                "Undo",
            ) => match undo_stack.last() {
                Some(&top) if rows[top].id == *target_history_id => {
                    undo_stack.pop();
                    redo_stack.push(top);
                }
                _ => return corrupt(),
            },
            (
                HistoryCommandJson::Redo {
                    target_history_id, ..
                },
                "Redo",
            ) => match redo_stack.last() {
                Some(&top) if rows[top].id == *target_history_id => {
                    redo_stack.pop();
                    undo_stack.push(top);
                }
                _ => return corrupt(),
            },
            _ => return corrupt(),
        }
    }
    if let Some(last) = rows.last() {
        if last.post_revision != current_revision {
            return corrupt();
        }
    }
    for &index in &undo_stack {
        if rows[index].status != "applied" {
            return corrupt();
        }
    }
    for &index in &redo_stack {
        if rows[index].status != "undone" {
            return corrupt();
        }
    }
    Ok(HistoryChain {
        rows,
        undo_stack,
        redo_stack,
    })
}

#[allow(clippy::too_many_arguments)]
fn append_history(
    conn: &Connection,
    sequence_id: &str,
    correlation_id: &str,
    command_type: &str,
    command_json: &HistoryCommandJson,
    inverse: &InternalOp,
    pre_revision: i64,
    post_revision: i64,
) -> Result<String> {
    let id = generated_id("hist");
    let command_text = serde_json::to_string(command_json).map_err(|_| {
        TimelineError::new(TimelineErrorCode::Internal, "History could not be stored")
    })?;
    let inverse_text = serde_json::to_string(inverse).map_err(|_| {
        TimelineError::new(TimelineErrorCode::Internal, "History could not be stored")
    })?;
    map_sql(
        conn.execute(
            "INSERT INTO history_commands (id, sequence_id, correlation_id, command_type, command_json, inverse_command_json, command_history_version, pre_revision, post_revision, status, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'applied',?10)",
            params![
                id,
                sequence_id,
                correlation_id,
                command_type,
                command_text,
                inverse_text,
                TIMELINE_SCHEMA_VERSION,
                pre_revision,
                post_revision,
                now_utc()
            ],
        ),
        "History entry could not be appended (duplicate or invalid revision step)",
    )?;
    Ok(id)
}

/// Atomic revision guard inside the mutation transaction: increments by
/// exactly 1 only when the stored revision still equals `expected`.
fn guard_revision(conn: &Connection, sequence_id: &str, expected: i64) -> Result<i64> {
    let updated = map_sql(
        conn.execute(
            "UPDATE sequences SET revision = revision + 1 WHERE id = ?1 AND revision = ?2",
            params![sequence_id, expected],
        ),
        "Revision update failed",
    )?;
    if updated == 1 {
        return Ok(expected + 1);
    }
    match load_sequence_row(conn, sequence_id)? {
        Some((_, _, sequence)) => {
            let mut e = TimelineError::new(TimelineErrorCode::InvalidRevision, "Stale revision");
            e.revision = Some(sequence.revision);
            Err(e)
        }
        None => err(
            TimelineErrorCode::SequenceNotFound,
            "Sequence does not exist",
        ),
    }
}

fn runtime_context(conn: &Connection, state: &TimelineState) -> Result<RuntimeContext> {
    let mut clips = Vec::new();
    for clip in &state.clips {
        let metadata = asset_metadata(conn, &clip.asset_id)?;
        // Unknown tail handle (B3): bound at the current source_out so
        // trim/transition cannot extend into unverified media.
        let bound = metadata
            .as_deref()
            .and_then(|m| asset_source_bound(m, clip.source_fps()))
            .unwrap_or(clip.source_out_tick);
        clips.push(RuntimeClip {
            clip_id: clip.clip_id.clone(),
            track_id: clip.track_id.clone(),
            timeline_start_tick: clip.timeline_start_tick,
            duration_ticks: clip.duration_ticks,
            source_in_tick: clip.source_in_tick,
            source_out_tick: clip.source_out_tick,
            fps_num: clip.fps_num,
            fps_den: clip.fps_den,
            asset_source_duration_ticks: bound,
        });
    }
    Ok(RuntimeContext {
        timebase: state.sequence.fps(),
        tracks: state
            .tracks
            .iter()
            .map(|t| RuntimeTrack {
                track_id: t.track_id.clone(),
                locked: t.locked,
            })
            .collect(),
        clips,
    })
}

// ---------------------------------------------------------------------------
// timeline_apply_command (M3.3)
// ---------------------------------------------------------------------------

pub fn timeline_apply_command(
    db: &mut Database,
    sequence_id: &str,
    envelope: &Value,
) -> std::result::Result<ApplyOutcome, Box<Rejection>> {
    let correlation = envelope
        .get("correlation_id")
        .and_then(Value::as_str)
        .map(str::to_string);
    let expected = envelope.get("expected_revision").and_then(|value| {
        value
            .as_i64()
            .or_else(|| {
                value
                    .as_f64()
                    .filter(|f| f.is_finite() && f.fract() == 0.0)
                    .map(|f| f as i64)
            })
            .filter(|n| *n >= 0 && *n <= CONTRACT_MAX_INTEGER)
    });
    let reject = |error: TimelineError, actual: Option<i64>| {
        Box::new(make_rejection(
            error,
            sequence_id,
            correlation.as_deref(),
            expected,
            actual,
        ))
    };
    if !is_valid_id(sequence_id) {
        return Err(reject(
            TimelineError::new(TimelineErrorCode::InvalidId, "invalid identifier"),
            None,
        ));
    }
    let conn = db.connection_mut();
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(tx) => tx,
        Err(_) => {
            return Err(reject(
                TimelineError::new(TimelineErrorCode::Internal, "Timeline operation failed"),
                None,
            ))
        }
    };
    let state = match load_state(&tx, sequence_id) {
        Ok(Some(state)) => state,
        Ok(None) => {
            return Err(reject(
                TimelineError::new(
                    TimelineErrorCode::SequenceNotFound,
                    "Sequence does not exist",
                ),
                None,
            ))
        }
        Err(e) => return Err(reject(e, None)),
    };
    let actual = state.sequence.revision;
    let reject = |error: TimelineError| {
        Box::new(make_rejection(
            error,
            sequence_id,
            correlation.as_deref(),
            expected,
            Some(actual),
        ))
    };

    // Asset bound context for InsertClip envelope validation (B3 interim).
    let mut asset_bound: Option<i64> = None;
    let mut insert_asset_id: Option<String> = None;
    if let Some(command) = envelope.get("command") {
        if command.get("type").and_then(Value::as_str) == Some("InsertClip") {
            if let Some(asset_id) = command.get("asset_id").and_then(Value::as_str) {
                insert_asset_id = Some(asset_id.to_string());
                let source_fps = match (
                    command.get("fps_num").and_then(Value::as_i64),
                    command.get("fps_den").and_then(Value::as_i64),
                ) {
                    (Some(fps_num), Some(fps_den)) => Some(RationalFps { fps_num, fps_den }),
                    _ => None,
                };
                if let (Ok(Some(metadata)), Some(fps)) = (asset_metadata(&tx, asset_id), source_fps)
                {
                    if fps.is_valid() {
                        asset_bound = asset_source_bound(&metadata, fps);
                    }
                }
            }
        }
    }

    let decoded = match validate_command_envelope(
        envelope,
        &ValidationContext {
            timebase: Some(state.sequence.fps()),
            current_revision: Some(actual),
            asset_source_duration_ticks: asset_bound,
        },
    ) {
        Ok(decoded) => decoded,
        Err(e) => return Err(reject(e)),
    };

    // History must be sound before appending to it (corrupt/unsupported
    // history stops mutation with a structured error, no partial write).
    if let Err(e) = load_history(&tx, sequence_id, actual)
        .and_then(|rows| validate_history_chain(rows, actual).map(|_| ()))
    {
        return Err(reject(e));
    }

    if let Some(asset_id) = &insert_asset_id {
        match asset_metadata(&tx, asset_id) {
            Ok(Some(_)) => {}
            Ok(None) => {
                let mut e = TimelineError::new(
                    TimelineErrorCode::AssetNotFound,
                    "Referenced asset does not exist",
                );
                e.asset_id = Some(asset_id.clone());
                return Err(reject(e));
            }
            Err(e) => return Err(reject(e)),
        }
    }

    let runtime = match runtime_context(&tx, &state) {
        Ok(runtime) => runtime,
        Err(e) => return Err(reject(e)),
    };
    if let Err(e) = validate_runtime_constraints(&decoded.command, &runtime) {
        return Err(reject(e));
    }
    let mutation = match apply_command_to_state(&tx, &state, &decoded.command, &runtime) {
        Ok(mutation) => mutation,
        Err(e) => return Err(reject(e)),
    };
    let mut new_state = mutation.state;
    new_state.sequence.revision = actual + 1;
    if let Err(e) = validate_state(&tx, &new_state) {
        return Err(reject(e));
    }

    // Atomic guard + persist + history + pinned snapshots, one transaction.
    let commit_result = (|| -> Result<i64> {
        let revision = guard_revision(&tx, sequence_id, decoded.expected_revision)?;
        persist_diff(&tx, &state, &new_state)?;
        append_history(
            &tx,
            sequence_id,
            &decoded.correlation_id,
            decoded.command.command_type(),
            &HistoryCommandJson::Command {
                envelope: Box::new(decoded.clone()),
                resolved: Box::new(mutation.resolved.clone()),
            },
            &mutation.inverse,
            actual,
            revision,
        )?;
        materialize_snapshot(&tx, &state, true)?;
        materialize_snapshot(&tx, &new_state, false)?;
        Ok(revision)
    })();
    let revision = match commit_result {
        Ok(revision) => revision,
        Err(e) => return Err(reject(e)),
    };
    if tx.commit().is_err() {
        return Err(reject(TimelineError::new(
            TimelineErrorCode::Internal,
            "Timeline operation failed",
        )));
    }
    // Events are emitted (returned) only after successful commit.
    let events = change_events(
        TimelineEventType::CommandApplied,
        "command",
        &decoded.correlation_id,
        sequence_id,
        actual,
        revision,
        decoded.command.command_type(),
        mutation.affected_ids.clone(),
        mutation.scope,
        mutation.ranges.clone(),
    );
    Ok(ApplyOutcome {
        sequence_id: sequence_id.to_string(),
        revision,
        previous_revision: actual,
        command_type: decoded.command.command_type().to_string(),
        generated_id: mutation.generated_id,
        affected_ids: mutation.affected_ids,
        events,
    })
}

// ---------------------------------------------------------------------------
// Undo / redo / recovery (M3.5)
// ---------------------------------------------------------------------------

fn timeline_undo_redo(
    db: &mut Database,
    request: &UndoRedoRequest,
    undo: bool,
) -> std::result::Result<ApplyOutcome, Box<Rejection>> {
    let sequence_id = request.sequence_id.as_str();
    let reject = |error: TimelineError, actual: Option<i64>| {
        Box::new(make_rejection(
            error,
            sequence_id,
            Some(&request.correlation_id),
            Some(request.expected_revision),
            actual,
        ))
    };
    if !is_valid_id(sequence_id) {
        return Err(reject(
            TimelineError::new(TimelineErrorCode::InvalidId, "invalid identifier"),
            None,
        ));
    }
    if !is_valid_correlation_id(&request.correlation_id) {
        return Err(reject(
            TimelineError::new(
                TimelineErrorCode::InvalidCorrelationId,
                "Invalid correlation_id",
            ),
            None,
        ));
    }
    if !(0..=CONTRACT_MAX_INTEGER).contains(&request.expected_revision) {
        return Err(reject(
            TimelineError::new(
                TimelineErrorCode::InvalidRevision,
                "expected_revision must be a non-negative safe integer",
            ),
            None,
        ));
    }
    let conn = db.connection_mut();
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(tx) => tx,
        Err(_) => {
            return Err(reject(
                TimelineError::new(TimelineErrorCode::Internal, "Timeline operation failed"),
                None,
            ))
        }
    };
    let state = match load_state(&tx, sequence_id) {
        Ok(Some(state)) => state,
        Ok(None) => {
            return Err(reject(
                TimelineError::new(
                    TimelineErrorCode::SequenceNotFound,
                    "Sequence does not exist",
                ),
                None,
            ))
        }
        Err(e) => return Err(reject(e, None)),
    };
    let actual = state.sequence.revision;
    let reject = |error: TimelineError| {
        Box::new(make_rejection(
            error,
            sequence_id,
            Some(&request.correlation_id),
            Some(request.expected_revision),
            Some(actual),
        ))
    };
    if request.expected_revision != actual {
        let mut e = TimelineError::new(TimelineErrorCode::InvalidRevision, "Stale revision");
        e.revision = Some(actual);
        return Err(reject(e));
    }
    let chain = match load_history(&tx, sequence_id, actual)
        .and_then(|rows| validate_history_chain(rows, actual))
    {
        Ok(chain) => chain,
        Err(e) => return Err(reject(e)),
    };
    let target_index = if undo {
        chain.undo_stack.last().copied()
    } else {
        chain.redo_stack.last().copied()
    };
    let Some(target_index) = target_index else {
        return Err(reject(TimelineError::new(
            TimelineErrorCode::ConstraintViolation,
            if undo {
                "Nothing to undo"
            } else {
                "Nothing to redo"
            },
        )));
    };
    let target = &chain.rows[target_index];
    let parsed: HistoryCommandJson = match serde_json::from_str(&target.command_json) {
        Ok(parsed) => parsed,
        Err(_) => return Err(reject(corrupt::<()>().unwrap_err())),
    };
    let (op, inverse_for_row) = if undo {
        let op: InternalOp = match serde_json::from_str(&target.inverse_command_json) {
            Ok(op) => op,
            Err(_) => return Err(reject(corrupt::<()>().unwrap_err())),
        };
        let resolved = match &parsed {
            HistoryCommandJson::Command { resolved, .. } => (**resolved).clone(),
            _ => return Err(reject(corrupt::<()>().unwrap_err())),
        };
        (op, resolved)
    } else {
        let resolved = match &parsed {
            HistoryCommandJson::Command { resolved, .. } => (**resolved).clone(),
            _ => return Err(reject(corrupt::<()>().unwrap_err())),
        };
        let inverse: InternalOp = match serde_json::from_str(&target.inverse_command_json) {
            Ok(op) => op,
            Err(_) => return Err(reject(corrupt::<()>().unwrap_err())),
        };
        (resolved, inverse)
    };
    let command_type = target.command_type.clone();
    let target_id = target.id.clone();

    // Full validation of the reversed state; revision moves forward.
    let mut new_state = apply_internal_op(&state, &op);
    new_state.sequence.revision = actual + 1;
    if let Err(e) = validate_state(&tx, &new_state) {
        return Err(reject(e));
    }
    let (affected_ids, scope, ranges) = op_affected(&state, &new_state, &op);
    let commit_result = (|| -> Result<i64> {
        let revision = guard_revision(&tx, sequence_id, request.expected_revision)?;
        persist_diff(&tx, &state, &new_state)?;
        map_sql(
            tx.execute(
                "UPDATE history_commands SET status = ?1 WHERE id = ?2",
                params![if undo { "undone" } else { "applied" }, target_id],
            ),
            "History status update failed",
        )?;
        append_history(
            &tx,
            sequence_id,
            &request.correlation_id,
            if undo { "Undo" } else { "Redo" },
            &if undo {
                HistoryCommandJson::Undo {
                    target_history_id: target_id.clone(),
                    target_command_type: command_type.clone(),
                }
            } else {
                HistoryCommandJson::Redo {
                    target_history_id: target_id.clone(),
                    target_command_type: command_type.clone(),
                }
            },
            &inverse_for_row,
            actual,
            revision,
        )?;
        materialize_snapshot(&tx, &state, true)?;
        materialize_snapshot(&tx, &new_state, false)?;
        Ok(revision)
    })();
    let revision = match commit_result {
        Ok(revision) => revision,
        Err(e) => return Err(reject(e)),
    };
    if tx.commit().is_err() {
        return Err(reject(TimelineError::new(
            TimelineErrorCode::Internal,
            "Timeline operation failed",
        )));
    }
    let events = change_events(
        if undo {
            TimelineEventType::UndoApplied
        } else {
            TimelineEventType::RedoApplied
        },
        if undo { "undo" } else { "redo" },
        &request.correlation_id,
        sequence_id,
        actual,
        revision,
        &command_type,
        affected_ids.clone(),
        scope,
        ranges,
    );
    Ok(ApplyOutcome {
        sequence_id: sequence_id.to_string(),
        revision,
        previous_revision: actual,
        command_type,
        generated_id: None,
        affected_ids,
        events,
    })
}

pub fn timeline_undo(
    db: &mut Database,
    request: &UndoRedoRequest,
) -> std::result::Result<ApplyOutcome, Box<Rejection>> {
    timeline_undo_redo(db, request, true)
}

pub fn timeline_redo(
    db: &mut Database,
    request: &UndoRedoRequest,
) -> std::result::Result<ApplyOutcome, Box<Rejection>> {
    timeline_undo_redo(db, request, false)
}

/// Recovery: validate committed history up to the current revision and
/// materialize the current pinned snapshot if missing. Corrupt or
/// unsupported history is a structured error; nothing is partially applied.
pub fn timeline_recover(db: &mut Database, sequence_id: &str) -> Result<TimelineRecoveryReport> {
    if !is_valid_id(sequence_id) {
        return err(TimelineErrorCode::InvalidId, "invalid identifier");
    }
    let conn = db.connection_mut();
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| {
            TimelineError::new(TimelineErrorCode::Internal, "Timeline operation failed")
        })?;
    let state = load_state(&tx, sequence_id)?.ok_or_else(|| {
        TimelineError::new(
            TimelineErrorCode::SequenceNotFound,
            "Sequence does not exist",
        )
    })?;
    let chain = validate_history_chain(
        load_history(&tx, sequence_id, state.sequence.revision)?,
        state.sequence.revision,
    )?;
    validate_state(&tx, &state)?;
    materialize_snapshot(&tx, &state, true)?;
    let report = TimelineRecoveryReport {
        sequence_id: sequence_id.to_string(),
        revision: state.sequence.revision,
        history_entries: chain.rows.len(),
        undo_depth: chain.undo_stack.len(),
        redo_depth: chain.redo_stack.len(),
    };
    tx.commit().map_err(|_| {
        TimelineError::new(TimelineErrorCode::Internal, "Timeline operation failed")
    })?;
    Ok(report)
}

// ---------------------------------------------------------------------------
// Sequence creation (needed by the M3.8 UI slice; revision 0 snapshot is
// materialized atomically with the sequence row)
// ---------------------------------------------------------------------------

pub fn timeline_create_sequence(
    db: &mut Database,
    request: &CreateSequenceRequest,
) -> Result<Sequence> {
    let name = request.name.trim();
    if name.is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
        return err(
            TimelineErrorCode::InvalidPayload,
            "sequence name must be 1..120 characters",
        );
    }
    let fps = RationalFps::new(request.fps_num, request.fps_den)?;
    let sequence = Sequence::new(generated_id("seq"), 0, request.width, request.height, fps)?;
    let conn = db.connection_mut();
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| {
            TimelineError::new(TimelineErrorCode::Internal, "Timeline operation failed")
        })?;
    let project_exists: Option<String> = map_sql(
        tx.query_row(
            "SELECT id FROM projects WHERE id = ?1",
            params![request.project_id],
            |r| r.get(0),
        )
        .optional(),
        "Project lookup failed",
    )?;
    if project_exists.is_none() {
        return constraint("Referenced project does not exist");
    }
    map_sql(
        tx.execute(
            "INSERT INTO sequences (id, project_id, name, width, height, fps_num, fps_den, timebase, duration_ticks, revision, schema_version) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,0,0,?9)",
            params![
                sequence.sequence_id,
                request.project_id,
                name,
                request.width,
                request.height,
                fps.fps_num,
                fps.fps_den,
                fps.fps_num,
                TIMELINE_SCHEMA_VERSION
            ],
        ),
        "Sequence could not be created for this project",
    )?;
    let state = TimelineState {
        project_id: request.project_id.clone(),
        name: name.to_string(),
        sequence: sequence.clone(),
        tracks: Vec::new(),
        clips: Vec::new(),
        texts: Vec::new(),
        effects: Vec::new(),
        transitions: Vec::new(),
    };
    materialize_snapshot(&tx, &state, false)?;
    tx.commit().map_err(|_| {
        TimelineError::new(TimelineErrorCode::Internal, "Timeline operation failed")
    })?;
    Ok(sequence)
}

// ---------------------------------------------------------------------------
// Immutable snapshot + pagination (M3.6)
// ---------------------------------------------------------------------------

fn snapshot_error(
    code: TimelineErrorCode,
    message: &str,
    correlation_id: &str,
    sequence_id: Option<&str>,
    revision: Option<i64>,
) -> Box<SnapshotErrorResponse> {
    Box::new(SnapshotErrorResponse {
        schema_version: TIMELINE_SCHEMA_VERSION.to_string(),
        status: "error".to_string(),
        error: SnapshotErrorBody {
            code: code.as_str().to_string(),
            message: message.chars().take(240).collect(),
            retryable: code.retryable(),
            correlation_id: if is_valid_correlation_id(correlation_id) {
                correlation_id.to_string()
            } else {
                generated_id("corr")
            },
            sequence_id: sequence_id.filter(|id| is_valid_id(id)).map(str::to_string),
            revision,
            snapshot_token: None,
            total_pages: None,
            page_size: None,
        },
    })
}

const COLLECTIONS: [&str; 4] = ["clips", "texts", "effects", "transitions"];

fn collection_limit(collection: &str, page_size: Option<i64>) -> usize {
    let max = if collection == "clips" {
        SNAPSHOT_MAX_CLIPS_PER_PAGE
    } else {
        SNAPSHOT_MAX_ITEMS_PER_PAGE
    };
    match page_size {
        Some(size) => (size as usize).min(max),
        None => max,
    }
}

fn page_info(
    snapshot_token: &str,
    collection: &str,
    cursor: usize,
    returned: usize,
    limit: usize,
    total: usize,
) -> PageInfo {
    let has_more = cursor + returned < total;
    PageInfo {
        page_index: cursor.checked_div(limit).unwrap_or(0) as i64,
        page_size: limit as i64,
        total_items: total as i64,
        total_pages: if total == 0 {
            1
        } else {
            total.div_ceil(limit) as i64
        },
        has_more,
        page_token: format!("{snapshot_token}:{collection}:{cursor}"),
        next_page_token: has_more
            .then(|| format!("{snapshot_token}:{collection}:{}", cursor + returned)),
    }
}

/// Build one snapshot page from a pinned state. Enforces track limit,
/// per-collection item limits and the 4 MiB serialized page bound by
/// shrinking collection pages (never by mixing revisions).
fn paginate_state(
    state: &TimelineState,
    cursors: &BTreeMap<String, usize>,
    page_size: Option<i64>,
    correlation_id: &str,
) -> std::result::Result<Snapshot, Box<SnapshotErrorResponse>> {
    let sequence_id = &state.sequence.sequence_id;
    let revision = state.sequence.revision;
    if state.tracks.len() > SNAPSHOT_MAX_TRACKS {
        return Err(snapshot_error(
            TimelineErrorCode::SnapshotTooLarge,
            "Sequence has more than 64 tracks; tracks are never paginated",
            correlation_id,
            Some(sequence_id),
            Some(revision),
        ));
    }
    let totals: BTreeMap<&str, usize> = BTreeMap::from([
        ("clips", state.clips.len()),
        ("texts", state.texts.len()),
        ("effects", state.effects.len()),
        ("transitions", state.transitions.len()),
    ]);
    for collection in COLLECTIONS {
        let cursor = cursors.get(collection).copied().unwrap_or(0);
        if cursor > totals[collection] {
            return Err(snapshot_error(
                TimelineErrorCode::InvalidRevision,
                "Page token cursor is beyond the pinned collection",
                correlation_id,
                Some(sequence_id),
                Some(revision),
            ));
        }
    }
    let mut counts: BTreeMap<&str, usize> = COLLECTIONS
        .iter()
        .map(|collection| {
            let cursor = cursors.get(*collection).copied().unwrap_or(0);
            let limit = collection_limit(collection, page_size);
            (
                *collection,
                limit.min(totals[collection].saturating_sub(cursor)),
            )
        })
        .collect();
    let snapshot_token = state.sequence.snapshot_token();
    loop {
        let cursor = |collection: &str| cursors.get(collection).copied().unwrap_or(0);
        let snapshot = Snapshot {
            schema_version: TIMELINE_SCHEMA_VERSION.to_string(),
            status: "ok".to_string(),
            snapshot_token: snapshot_token.clone(),
            sequence: state.sequence.clone(),
            tracks: state.tracks.clone(),
            clips: state.clips[cursor("clips")..cursor("clips") + counts["clips"]].to_vec(),
            texts: state.texts[cursor("texts")..cursor("texts") + counts["texts"]].to_vec(),
            effects: state.effects[cursor("effects")..cursor("effects") + counts["effects"]]
                .to_vec(),
            transitions: state.transitions
                [cursor("transitions")..cursor("transitions") + counts["transitions"]]
                .to_vec(),
            pagination: SnapshotPagination {
                clips: page_info(
                    &snapshot_token,
                    "clips",
                    cursor("clips"),
                    counts["clips"],
                    collection_limit("clips", page_size),
                    totals["clips"],
                ),
                texts: page_info(
                    &snapshot_token,
                    "texts",
                    cursor("texts"),
                    counts["texts"],
                    collection_limit("texts", page_size),
                    totals["texts"],
                ),
                effects: page_info(
                    &snapshot_token,
                    "effects",
                    cursor("effects"),
                    counts["effects"],
                    collection_limit("effects", page_size),
                    totals["effects"],
                ),
                transitions: page_info(
                    &snapshot_token,
                    "transitions",
                    cursor("transitions"),
                    counts["transitions"],
                    collection_limit("transitions", page_size),
                    totals["transitions"],
                ),
            },
        };
        let serialized_len = serde_json::to_string(&snapshot)
            .map(|s| s.len())
            .unwrap_or(usize::MAX);
        if serialized_len <= SNAPSHOT_MAX_PAGE_BYTES {
            return Ok(snapshot);
        }
        // Shrink the largest collection page; a one-item page that still
        // exceeds 4 MiB is SnapshotTooLarge (pagination cannot help).
        let largest = COLLECTIONS
            .iter()
            .max_by_key(|collection| counts[*collection])
            .copied()
            .unwrap_or("clips");
        if counts[largest] <= 1 {
            return Err(snapshot_error(
                TimelineErrorCode::SnapshotTooLarge,
                "A single snapshot item exceeds the 4 MiB page bound",
                correlation_id,
                Some(sequence_id),
                Some(revision),
            ));
        }
        counts.insert(largest, counts[largest] / 2);
    }
}

pub fn timeline_get_snapshot(
    db: &mut Database,
    request: &SnapshotRequest,
) -> std::result::Result<Snapshot, Box<SnapshotErrorResponse>> {
    let sequence_id = request.sequence_id.as_str();
    let correlation = request.correlation_id.as_str();
    let fail = |code: TimelineErrorCode, message: &str, revision: Option<i64>| {
        snapshot_error(code, message, correlation, Some(sequence_id), revision)
    };
    if !is_valid_id(sequence_id) {
        return Err(fail(
            TimelineErrorCode::InvalidPayload,
            "invalid sequence identifier",
            request.revision,
        ));
    }
    if !is_valid_correlation_id(correlation) {
        return Err(fail(
            TimelineErrorCode::InvalidPayload,
            "invalid correlation_id",
            request.revision,
        ));
    }
    if let Some(page_size) = request.page_size {
        if page_size < 1 || page_size > SNAPSHOT_MAX_ITEMS_PER_PAGE as i64 {
            return Err(fail(
                TimelineErrorCode::InvalidPayload,
                "page_size exceeds the per-page maximum",
                request.revision,
            ));
        }
        if page_size > SNAPSHOT_MAX_CLIPS_PER_PAGE as i64 {
            return Err(fail(
                TimelineErrorCode::InvalidPayload,
                "page_size exceeds maxClipsPerPage",
                request.revision,
            ));
        }
    }
    if let Some(revision) = request.revision {
        if !(0..=CONTRACT_MAX_INTEGER).contains(&revision) {
            return Err(fail(
                TimelineErrorCode::InvalidRevision,
                "revision must be a non-negative safe integer",
                None,
            ));
        }
    }
    // Validate page tokens structurally before touching the database:
    // "<sequence_id>:r<revision>:<collection>:<cursor>".
    let mut token_revision: Option<i64> = None;
    let mut cursors: BTreeMap<String, usize> = BTreeMap::new();
    if let Some(pages) = &request.pages {
        for (collection, token) in pages {
            if !COLLECTIONS.contains(&collection.as_str()) {
                return Err(fail(
                    TimelineErrorCode::InvalidPayload,
                    "unknown snapshot collection",
                    request.revision,
                ));
            }
            let parts: Vec<&str> = token.split(':').collect();
            let parsed_revision = if parts.len() == 4 && parts[0] == sequence_id {
                parts[1]
                    .strip_prefix('r')
                    .and_then(|r| r.parse::<i64>().ok())
                    .filter(|r| (0..=CONTRACT_MAX_INTEGER).contains(r))
            } else {
                None
            };
            let Some(parsed_revision) = parsed_revision else {
                return Err(fail(
                    TimelineErrorCode::InvalidRevision,
                    "page token is not bound to this sequence and revision",
                    request.revision,
                ));
            };
            if parts[2] != collection.as_str() {
                return Err(fail(
                    TimelineErrorCode::InvalidRevision,
                    "page token is not bound to this collection",
                    request.revision,
                ));
            }
            match token_revision {
                None => token_revision = Some(parsed_revision),
                Some(existing) if existing != parsed_revision => {
                    return Err(fail(
                        TimelineErrorCode::InvalidRevision,
                        "page tokens pin different revisions",
                        request.revision,
                    ));
                }
                _ => {}
            }
            if let Some(requested) = request.revision {
                if requested != parsed_revision {
                    return Err(fail(
                        TimelineErrorCode::InvalidRevision,
                        "page token revision does not match the requested revision",
                        request.revision,
                    ));
                }
            }
            let snapshot_token = format!("{sequence_id}:r{parsed_revision}");
            match parse_page_token(token, &snapshot_token, collection) {
                Ok(cursor) => {
                    cursors.insert(collection.clone(), cursor as usize);
                }
                Err(_) => {
                    return Err(fail(
                        TimelineErrorCode::InvalidRevision,
                        "page token cursor is malformed",
                        request.revision,
                    ))
                }
            }
        }
    }

    // One read transaction per page, pinned to one revision.
    let conn = db.connection_mut();
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Deferred) {
        Ok(tx) => tx,
        Err(_) => {
            return Err(fail(
                TimelineErrorCode::RevisionUnavailable,
                "snapshot revision is unavailable",
                request.revision,
            ))
        }
    };
    let current = match load_sequence_row(&tx, sequence_id) {
        Ok(Some((_, _, sequence))) => sequence,
        Ok(None) => {
            return Err(fail(
                TimelineErrorCode::SequenceNotFound,
                "Sequence does not exist",
                request.revision,
            ))
        }
        Err(e) => return Err(fail(e.code, &e.message, request.revision)),
    };
    let revision = request
        .revision
        .or(token_revision)
        .unwrap_or(current.revision);
    if revision > current.revision {
        return Err(fail(
            TimelineErrorCode::RevisionUnavailable,
            "Requested revision is not retained; latest revision is never substituted silently",
            Some(revision),
        ));
    }
    let mut lazy_materialize: Option<TimelineState> = None;
    let mut state =
        match load_materialized(&tx, sequence_id, revision) {
            Ok(Some(state)) => state,
            Ok(None) if revision == current.revision => match load_state(&tx, sequence_id) {
                Ok(Some(state)) => {
                    lazy_materialize = Some(state.clone());
                    state
                }
                Ok(None) => {
                    return Err(fail(
                        TimelineErrorCode::SequenceNotFound,
                        "Sequence does not exist",
                        Some(revision),
                    ))
                }
                Err(e) => return Err(fail(e.code, &e.message, Some(revision))),
            },
            Ok(None) => return Err(fail(
                TimelineErrorCode::RevisionUnavailable,
                "Requested revision is not retained; latest revision is never substituted silently",
                Some(revision),
            )),
            Err(_) => return Err(fail(
                TimelineErrorCode::RevisionUnavailable,
                "Requested revision is not retained; latest revision is never substituted silently",
                Some(revision),
            )),
        };
    sort_state(&mut state);
    let snapshot = paginate_state(&state, &cursors, request.page_size, correlation);
    drop(tx);
    // Lazily pin the current revision so later pages stay on it even after
    // a mutation (best effort; only if still current).
    if let (Ok(_), Some(state)) = (&snapshot, lazy_materialize) {
        if let Ok(tx) = conn.transaction_with_behavior(TransactionBehavior::Immediate) {
            if let Ok(Some((_, _, sequence))) = load_sequence_row(&tx, sequence_id) {
                if sequence.revision == revision {
                    let _ = materialize_snapshot(&tx, &state, true);
                    let _ = tx.commit();
                }
            }
        }
    }
    snapshot
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timestamp_is_calendar_valid_microsecond_utc() {
        let ts = event_timestamp_now();
        assert_eq!(ts.len(), 27);
        assert!(crate::timeline::is_valid_event_timestamp(&ts));
    }

    #[test]
    fn inverse_conversion_round_trips_frame_boundaries() {
        let seq = RationalFps {
            fps_num: 30000,
            fps_den: 1001,
        };
        let src = RationalFps {
            fps_num: 24000,
            fps_den: 1001,
        };
        for k in 0..50i128 {
            let canonical = convert_frame_i128(k, src, seq);
            let first = first_source_tick_at_or_after(canonical, src, seq);
            assert!(convert_frame_i128(first / 1001, src, seq) >= canonical);
            let last = last_source_tick_at_or_before(canonical, src, seq);
            assert!(convert_frame_i128(last / 1001, src, seq) <= canonical);
        }
    }

    #[test]
    fn paginate_shrinks_pages_to_byte_bound() {
        // 9000 large texts: one 5000-item page would exceed 4 MiB,
        // so pagination must shrink the page and report has_more.
        let sequence = Sequence::new(
            "seq-test".into(),
            7,
            1920,
            1080,
            RationalFps {
                fps_num: 30,
                fps_den: 1,
            },
        )
        .unwrap();
        let texts: Vec<TextItem> = (0..9000)
            .map(|i| TextItem {
                text_id: format!("text-{i:05}"),
                track_id: "tr-t1".into(),
                clip_id: format!("text-{i:05}"),
                text: "x".repeat(900),
                timeline_start_tick: i,
                duration_ticks: 1,
            })
            .collect();
        let state = TimelineState {
            project_id: "prj-test".into(),
            name: "Main".into(),
            sequence,
            tracks: vec![Track {
                track_id: "tr-t1".into(),
                kind: TrackKind::Text,
                name: "Titles".into(),
                order_index: 0,
                muted: false,
                locked: false,
            }],
            clips: Vec::new(),
            texts,
            effects: Vec::new(),
            transitions: Vec::new(),
        };
        let snapshot = paginate_state(&state, &BTreeMap::new(), None, "corr-unit-0001").unwrap();
        assert!(serde_json::to_string(&snapshot).unwrap().len() <= SNAPSHOT_MAX_PAGE_BYTES);
        assert_eq!(snapshot.pagination.texts.total_items, 9000);
        assert!(snapshot.pagination.texts.has_more);
        assert!(snapshot.texts.len() < 5000);
        assert!(snapshot.pagination.texts.next_page_token.is_some());
    }

    #[test]
    fn asset_bound_uses_probe_seconds_not_sequence_ticks() {
        let fps = RationalFps {
            fps_num: 30000,
            fps_den: 1001,
        };
        assert_eq!(
            asset_source_bound("{\"duration_sec\":10.01}", fps),
            Some(300300)
        );
        assert_eq!(asset_source_bound("{}", fps), None);
        assert_eq!(asset_source_bound("{\"duration_sec\":0}", fps), None);
    }
}
