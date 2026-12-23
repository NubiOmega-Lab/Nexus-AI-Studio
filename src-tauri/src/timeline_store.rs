//! M3.2 SQLite persistence for the native timeline engine
//! (migration `0004_timeline_engine.sql`).
//!
//! Basic create/load layer for the gateway slice (M3.3): sequences, tracks,
//! clips, texts, effects, transitions, history rows and materialized
//! snapshot revisions. All queries are parameterized; referential integrity
//! is enforced by foreign keys (enabled at `Database::open`) plus explicit
//! existence checks that map to contract error codes. Clips reference
//! `assets.id` only — no arbitrary filesystem path is ever stored here.

use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::db::{now_utc, Database};
use crate::timeline::{
    Clip, EffectItem, EffectParameters, EffectPreset, EffectType, RationalFps, Sequence, TextItem,
    TimelineError, TimelineErrorCode, Track, TrackKind, Transform, TransitionItem, TransitionType,
    Volume, EFFECT_REGISTRY_VERSION, TIMELINE_SCHEMA_VERSION,
};

type Result<T> = std::result::Result<T, TimelineError>;

fn internal<T>() -> Result<T> {
    Err(TimelineError::new(
        TimelineErrorCode::Internal,
        "Timeline persistence operation failed",
    ))
}

fn constraint<T>(message: &str) -> Result<T> {
    Err(TimelineError::new(
        TimelineErrorCode::ConstraintViolation,
        message,
    ))
}

/// Map a rusqlite error: constraint violations (FK/unique/check) become
/// `ConstraintViolation`, everything else a redacted `Internal`.
fn map_sql<T>(result: rusqlite::Result<T>, constraint_message: &str) -> Result<T> {
    match result {
        Ok(value) => Ok(value),
        Err(rusqlite::Error::SqliteFailure(err, _))
            if err.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            constraint(constraint_message)
        }
        Err(_) => internal(),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct TimelineSequenceRow {
    pub project_id: String,
    pub name: String,
    pub sequence: Sequence,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TimelineState {
    pub project_id: String,
    pub name: String,
    pub sequence: Sequence,
    pub tracks: Vec<Track>,
    pub clips: Vec<Clip>,
    pub texts: Vec<TextItem>,
    pub effects: Vec<EffectItem>,
    pub transitions: Vec<TransitionItem>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HistoryEntry {
    pub id: String,
    pub sequence_id: String,
    pub correlation_id: String,
    pub command_type: String,
    pub command_json: String,
    pub inverse_command_json: String,
    pub command_history_version: String,
    pub pre_revision: i64,
    pub post_revision: i64,
    pub status: String,
    pub created_at: String,
}

pub struct TimelineStore<'a> {
    conn: &'a mut Connection,
}

impl Database {
    pub fn timeline_store(&mut self) -> TimelineStore<'_> {
        TimelineStore {
            conn: self.connection_mut(),
        }
    }
}

impl TimelineStore<'_> {
    /// Expose the connection for the gateway slice, which must run
    /// validation + mutation + history in one transaction.
    pub fn connection_mut(&mut self) -> &mut Connection {
        self.conn
    }

    pub fn create_sequence(
        &mut self,
        project_id: &str,
        name: &str,
        width: i64,
        height: i64,
        fps: RationalFps,
    ) -> Result<Sequence> {
        let sequence_id = format!("seq-{}", Uuid::new_v4().simple());
        let sequence = Sequence::new(sequence_id, 0, width, height, fps)?;
        // Legacy `timebase` column = ticks_per_second = fps_num (contract §1).
        map_sql(
            self.conn.execute(
                "INSERT INTO sequences (id, project_id, name, width, height, fps_num, fps_den, timebase, duration_ticks, revision, schema_version) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,0,0,?9)",
                params![
                    sequence.sequence_id,
                    project_id,
                    name,
                    width,
                    height,
                    fps.fps_num,
                    fps.fps_den,
                    fps.fps_num,
                    TIMELINE_SCHEMA_VERSION
                ],
            ),
            "Sequence could not be created for this project",
        )?;
        Ok(sequence)
    }

    pub fn load_sequence(&mut self, sequence_id: &str) -> Result<Option<TimelineSequenceRow>> {
        let row = map_sql(
            self.conn
                .query_row(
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
        let Some((project_id, name, revision, schema_version, width, height, fps_num, fps_den)) =
            row
        else {
            return Ok(None);
        };
        if schema_version != TIMELINE_SCHEMA_VERSION {
            return Err(TimelineError::new(
                TimelineErrorCode::UnsupportedSnapshotSchemaVersion,
                "Sequence schema version is unsupported",
            ));
        }
        let sequence = Sequence::new(
            sequence_id.to_string(),
            revision,
            width,
            height,
            RationalFps { fps_num, fps_den },
        )?;
        Ok(Some(TimelineSequenceRow {
            project_id,
            name,
            sequence,
        }))
    }

    fn require_sequence(&mut self, sequence_id: &str) -> Result<TimelineSequenceRow> {
        self.load_sequence(sequence_id)?.ok_or_else(|| {
            TimelineError::new(
                TimelineErrorCode::SequenceNotFound,
                "Sequence does not exist",
            )
        })
    }

    /// Atomic revision guard primitive for the gateway: increments the
    /// revision by exactly 1 only if it still equals `expected_revision`.
    /// The gateway slice calls this inside the mutation transaction.
    pub fn bump_revision(&mut self, sequence_id: &str, expected_revision: i64) -> Result<i64> {
        let updated = map_sql(
            self.conn.execute(
                "UPDATE sequences SET revision = revision + 1 WHERE id = ?1 AND revision = ?2",
                params![sequence_id, expected_revision],
            ),
            "Revision update failed",
        )?;
        if updated == 1 {
            return Ok(expected_revision + 1);
        }
        match self.load_sequence(sequence_id)? {
            Some(row) => Err(TimelineError::new(
                TimelineErrorCode::InvalidRevision,
                "Stale revision",
            )
            .with_sequence(sequence_id, Some(row.sequence.revision))),
            None => Err(TimelineError::new(
                TimelineErrorCode::SequenceNotFound,
                "Sequence does not exist",
            )),
        }
    }

    pub fn asset_exists(&mut self, asset_id: &str) -> Result<bool> {
        let found: Option<String> = map_sql(
            self.conn
                .query_row(
                    "SELECT id FROM assets WHERE id = ?1",
                    params![asset_id],
                    |r| r.get(0),
                )
                .optional(),
            "Asset lookup failed",
        )?;
        Ok(found.is_some())
    }

    pub fn insert_track(&mut self, sequence_id: &str, track: &Track) -> Result<()> {
        self.require_sequence(sequence_id)?;
        track.validate()?;
        map_sql(
            self.conn.execute(
                "INSERT INTO tracks (id, sequence_id, name, track_type, order_index, muted, locked) VALUES (?1,?2,?3,?4,?5,?6,?7)",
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
            "Track could not be inserted (duplicate id or order_index)",
        )?;
        Ok(())
    }

    pub fn load_tracks(&mut self, sequence_id: &str) -> Result<Vec<Track>> {
        let mut stmt = map_sql(
            self.conn.prepare(
                "SELECT id, track_type, name, order_index, muted, locked FROM tracks WHERE sequence_id = ?1 ORDER BY order_index, id",
            ),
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
        let mut tracks = Vec::new();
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
        Ok(tracks)
    }

    pub fn insert_clip(&mut self, sequence_id: &str, clip: &Clip) -> Result<()> {
        let row = self.require_sequence(sequence_id)?;
        clip.validate(row.sequence.fps())?;
        if !self.asset_exists(&clip.asset_id)? {
            return Err(TimelineError::new(
                TimelineErrorCode::AssetNotFound,
                "Referenced asset does not exist",
            ));
        }
        map_sql(
            self.conn.execute(
                "INSERT INTO timeline_clips (id, sequence_id, track_id, asset_id, timeline_start_tick, duration_ticks, source_in_tick, source_out_tick, fps_num, fps_den, transform_x, transform_y, transform_scale, transform_opacity, transform_rotation, volume) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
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
            "Clip could not be inserted (track not in sequence or duplicate id)",
        )?;
        Ok(())
    }

    pub fn load_clips(&mut self, sequence_id: &str) -> Result<Vec<Clip>> {
        let mut stmt = map_sql(
            self.conn.prepare(
                "SELECT id, track_id, asset_id, timeline_start_tick, duration_ticks, source_in_tick, source_out_tick, fps_num, fps_den, transform_x, transform_y, transform_scale, transform_opacity, transform_rotation, volume FROM timeline_clips WHERE sequence_id = ?1 ORDER BY timeline_start_tick, track_id, id",
            ),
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
        let mut clips = Vec::new();
        for row in rows {
            clips.push(map_sql(row, "Clip query failed")?);
        }
        Ok(clips)
    }

    pub fn insert_text(&mut self, sequence_id: &str, text: &TextItem) -> Result<()> {
        let row = self.require_sequence(sequence_id)?;
        text.validate(row.sequence.fps())?;
        map_sql(
            self.conn.execute(
                "INSERT INTO text_items (id, sequence_id, track_id, clip_id, text, timeline_start_tick, duration_ticks) VALUES (?1,?2,?3,?4,?5,?6,?7)",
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
            "Text item could not be inserted (track not in sequence or duplicate id)",
        )?;
        Ok(())
    }

    pub fn load_texts(&mut self, sequence_id: &str) -> Result<Vec<TextItem>> {
        let mut stmt = map_sql(
            self.conn.prepare(
                "SELECT id, track_id, clip_id, text, timeline_start_tick, duration_ticks FROM text_items WHERE sequence_id = ?1 ORDER BY timeline_start_tick, track_id, id",
            ),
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
        let mut texts = Vec::new();
        for row in rows {
            texts.push(map_sql(row, "Text query failed")?);
        }
        Ok(texts)
    }

    pub fn insert_effect(&mut self, sequence_id: &str, effect: &EffectItem) -> Result<()> {
        self.require_sequence(sequence_id)?;
        effect.validate()?;
        map_sql(
            self.conn.execute(
                "INSERT INTO effects (id, sequence_id, clip_id, effect_type, intensity, preset, effect_registry_version) VALUES (?1,?2,?3,?4,?5,?6,?7)",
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
            "Effect could not be inserted (clip does not exist or duplicate id)",
        )?;
        Ok(())
    }

    pub fn load_effects(&mut self, sequence_id: &str) -> Result<Vec<EffectItem>> {
        let mut stmt = map_sql(
            self.conn.prepare(
                "SELECT id, clip_id, effect_type, intensity, preset FROM effects WHERE sequence_id = ?1 ORDER BY clip_id, id",
            ),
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
        let mut effects = Vec::new();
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
        Ok(effects)
    }

    pub fn insert_transition(
        &mut self,
        sequence_id: &str,
        transition: &TransitionItem,
    ) -> Result<()> {
        let row = self.require_sequence(sequence_id)?;
        transition.validate(row.sequence.fps())?;
        map_sql(
            self.conn.execute(
                "INSERT INTO transitions (id, sequence_id, track_id, left_clip_id, right_clip_id, transition_type, duration_ticks) VALUES (?1,?2,?3,?4,?5,?6,?7)",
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
            "Transition could not be inserted (clips/track invalid or duplicate id)",
        )?;
        Ok(())
    }

    pub fn load_transitions(&mut self, sequence_id: &str) -> Result<Vec<TransitionItem>> {
        let mut stmt = map_sql(
            self.conn.prepare(
                "SELECT id, track_id, left_clip_id, right_clip_id, transition_type, duration_ticks FROM transitions WHERE sequence_id = ?1 ORDER BY track_id, id",
            ),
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
        let mut transitions = Vec::new();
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
        Ok(transitions)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn append_history(
        &mut self,
        sequence_id: &str,
        correlation_id: &str,
        command_type: &str,
        command_json: &str,
        inverse_command_json: &str,
        command_history_version: &str,
        pre_revision: i64,
        post_revision: i64,
    ) -> Result<HistoryEntry> {
        self.require_sequence(sequence_id)?;
        let entry = HistoryEntry {
            id: format!("hist-{}", Uuid::new_v4().simple()),
            sequence_id: sequence_id.to_string(),
            correlation_id: correlation_id.to_string(),
            command_type: command_type.to_string(),
            command_json: command_json.to_string(),
            inverse_command_json: inverse_command_json.to_string(),
            command_history_version: command_history_version.to_string(),
            pre_revision,
            post_revision,
            status: "applied".to_string(),
            created_at: now_utc(),
        };
        map_sql(
            self.conn.execute(
                "INSERT INTO history_commands (id, sequence_id, correlation_id, command_type, command_json, inverse_command_json, command_history_version, pre_revision, post_revision, status, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
                params![
                    entry.id,
                    entry.sequence_id,
                    entry.correlation_id,
                    entry.command_type,
                    entry.command_json,
                    entry.inverse_command_json,
                    entry.command_history_version,
                    entry.pre_revision,
                    entry.post_revision,
                    entry.status,
                    entry.created_at
                ],
            ),
            "History entry could not be appended (duplicate or invalid revision step)",
        )?;
        Ok(entry)
    }

    pub fn load_history(&mut self, sequence_id: &str) -> Result<Vec<HistoryEntry>> {
        let mut stmt = map_sql(
            self.conn.prepare(
                "SELECT id, correlation_id, command_type, command_json, inverse_command_json, command_history_version, pre_revision, post_revision, status, created_at FROM history_commands WHERE sequence_id = ?1 ORDER BY post_revision",
            ),
            "History query failed",
        )?;
        let rows = map_sql(
            stmt.query_map(params![sequence_id], |r| {
                Ok(HistoryEntry {
                    id: r.get(0)?,
                    sequence_id: sequence_id.to_string(),
                    correlation_id: r.get(1)?,
                    command_type: r.get(2)?,
                    command_json: r.get(3)?,
                    inverse_command_json: r.get(4)?,
                    command_history_version: r.get(5)?,
                    pre_revision: r.get(6)?,
                    post_revision: r.get(7)?,
                    status: r.get(8)?,
                    created_at: r.get(9)?,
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

    pub fn save_snapshot_revision(
        &mut self,
        sequence_id: &str,
        revision: i64,
        snapshot_json: &str,
    ) -> Result<()> {
        self.require_sequence(sequence_id)?;
        map_sql(
            self.conn.execute(
                "INSERT INTO timeline_snapshot_revisions (sequence_id, revision, snapshot_json, created_at) VALUES (?1,?2,?3,?4) ON CONFLICT(sequence_id, revision) DO UPDATE SET snapshot_json = excluded.snapshot_json, created_at = excluded.created_at",
                params![sequence_id, revision, snapshot_json, now_utc()],
            ),
            "Snapshot revision could not be saved",
        )?;
        Ok(())
    }

    pub fn load_snapshot_revision(
        &mut self,
        sequence_id: &str,
        revision: i64,
    ) -> Result<Option<String>> {
        map_sql(
            self.conn
                .query_row(
                    "SELECT snapshot_json FROM timeline_snapshot_revisions WHERE sequence_id = ?1 AND revision = ?2",
                    params![sequence_id, revision],
                    |r| r.get(0),
                )
                .optional(),
            "Snapshot revision lookup failed",
        )
    }

    /// Load the full current timeline state in deterministic order
    /// (snapshot ordering, contract §7). The gateway builds its runtime
    /// context from this inside the mutation transaction.
    pub fn load_state(&mut self, sequence_id: &str) -> Result<Option<TimelineState>> {
        let Some(row) = self.load_sequence(sequence_id)? else {
            return Ok(None);
        };
        Ok(Some(TimelineState {
            project_id: row.project_id,
            name: row.name,
            sequence: row.sequence,
            tracks: self.load_tracks(sequence_id)?,
            clips: self.load_clips(sequence_id)?,
            texts: self.load_texts(sequence_id)?,
            effects: self.load_effects(sequence_id)?,
            transitions: self.load_transitions(sequence_id)?,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "nexus-m3-store-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A database created before M3 (migrations 0001-0003 only, with legacy
    /// track/clip rows) upgrades through 0004 preserving data.
    #[test]
    fn legacy_database_upgrades_through_0004_preserving_rows() {
        let dir = temp_dir("legacy");
        {
            let conn = Connection::open(dir.join("nexus.db")).unwrap();
            conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
            for sql in [
                include_str!("../../migrations/0001_initial_schema.sql"),
                include_str!("../../migrations/0002_recovery.sql"),
                include_str!("../../migrations/0003_media_assets.sql"),
            ] {
                conn.execute_batch(sql).unwrap();
            }
            conn.execute_batch(
                "CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
                 INSERT INTO schema_migrations VALUES ('0001_initial_schema.sql','t'),('0002_recovery.sql','t'),('0003_media_assets.sql','t');
                 INSERT INTO projects VALUES ('prj-legacy','Legacy','root',1,'{}','t','t');
                 INSERT INTO sequences VALUES ('seq-legacy','prj-legacy','Main',1920,1080,30,1,1000,0);
                 INSERT INTO tracks VALUES ('tr-legacy-v','seq-legacy','V1','video',7,2,0);
                 INSERT INTO tracks VALUES ('tr-legacy-a','seq-legacy','A1','audio',7,0,0);
                 INSERT INTO assets (id, project_id, relative_path, media_type, created_at)
                   VALUES ('ast-legacy','prj-legacy','media/a.mp4','video','t');
                 INSERT INTO clips (id, track_id, asset_id, timeline_start_tick, source_in_tick, source_out_tick)
                   VALUES ('clip-legacy','tr-legacy-v','ast-legacy',0,0,10);",
            )
            .unwrap();
        }

        let mut db = Database::open(&dir).unwrap();
        let applied = db.migrate().unwrap();
        assert_eq!(applied, vec!["0004_timeline_engine.sql"]);
        assert!(db.migrate().unwrap().is_empty());

        let mut store = db.timeline_store();
        let row = store.load_sequence("seq-legacy").unwrap().unwrap();
        assert_eq!(row.sequence.revision, 0);
        let tracks = store.load_tracks("seq-legacy").unwrap();
        assert_eq!(tracks.len(), 2);
        // Relative order preserved, order_index normalized, muted coerced.
        assert_eq!(tracks[0].track_id, "tr-legacy-a");
        assert_eq!(tracks[0].order_index, 0);
        assert_eq!(tracks[1].track_id, "tr-legacy-v");
        assert_eq!(tracks[1].order_index, 1);
        assert!(tracks[1].muted);
        // Text tracks are now allowed.
        store
            .insert_track(
                "seq-legacy",
                &Track {
                    track_id: "tr-legacy-t".into(),
                    kind: TrackKind::Text,
                    name: "Titles".into(),
                    order_index: 2,
                    muted: false,
                    locked: false,
                },
            )
            .unwrap();
        // Legacy clip row survived the tracks rebuild (FK intact).
        let legacy_clips: i64 = store
            .connection_mut()
            .query_row(
                "SELECT COUNT(*) FROM clips WHERE id = 'clip-legacy'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(legacy_clips, 1);
        let fk_violations: i64 = store
            .connection_mut()
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(fk_violations, 0);
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
