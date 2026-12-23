-- M3 native timeline engine (ADR-007, docs/TIMELINE_CONTRACT.md).
-- Evolves the M0-M2 schema without dropping existing data:
--   * sequences gains revision + schema_version (canonical timebase is
--     fps_num/fps_den; legacy timebase column kept for SequenceRecord).
--   * tracks is rebuilt to allow the 'text' kind, boolean checks and a
--     unique order_index per sequence; legacy clips is rebuilt alongside
--     so its foreign key survives and no legacy clip row is cascade-deleted.
--   * new contract tables: timeline_clips, text_items, effects,
--     transitions, history_commands, timeline_snapshot_revisions.
-- Tick/revision columns carry the shared ceiling 9007199254740991.
-- This migration runs once per database inside one transaction together
-- with its schema_migrations row (see Database::migrate); a failure rolls
-- back completely and is retried on next start.
PRAGMA foreign_keys = ON;

ALTER TABLE sequences ADD COLUMN revision INTEGER NOT NULL DEFAULT 0
  CHECK(revision >= 0 AND revision <= 9007199254740991);
ALTER TABLE sequences ADD COLUMN schema_version TEXT NOT NULL DEFAULT '1.0';

CREATE TABLE tracks_new (
  id TEXT PRIMARY KEY,
  sequence_id TEXT NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  track_type TEXT NOT NULL CHECK(track_type IN ('video','audio','overlay','text')),
  order_index INTEGER NOT NULL CHECK(order_index >= 0 AND order_index <= 9007199254740991),
  muted INTEGER NOT NULL DEFAULT 0 CHECK(muted IN (0, 1)),
  locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0, 1)),
  UNIQUE(sequence_id, order_index),
  UNIQUE(id, sequence_id)
);

-- Normalize order_index to 0..n-1 per sequence (relative order preserved)
-- and coerce legacy muted/locked to 0/1 so existing rows cannot fail the
-- new constraints.
INSERT INTO tracks_new (id, sequence_id, name, track_type, order_index, muted, locked)
SELECT
  id,
  sequence_id,
  name,
  track_type,
  ROW_NUMBER() OVER (PARTITION BY sequence_id ORDER BY order_index, id) - 1,
  CASE WHEN muted <> 0 THEN 1 ELSE 0 END,
  CASE WHEN locked <> 0 THEN 1 ELSE 0 END
FROM tracks;

CREATE TABLE clips_new (
  id TEXT PRIMARY KEY,
  track_id TEXT NOT NULL REFERENCES tracks_new(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  timeline_start_tick INTEGER NOT NULL CHECK(timeline_start_tick >= 0),
  source_in_tick INTEGER NOT NULL CHECK(source_in_tick >= 0),
  source_out_tick INTEGER NOT NULL,
  playback_rate_num INTEGER NOT NULL DEFAULT 1 CHECK(playback_rate_num > 0),
  playback_rate_den INTEGER NOT NULL DEFAULT 1 CHECK(playback_rate_den > 0),
  transform_json TEXT NOT NULL DEFAULT '{}',
  CHECK(source_out_tick > source_in_tick)
);

INSERT INTO clips_new SELECT * FROM clips;

DROP TABLE clips;
DROP TABLE tracks;
ALTER TABLE tracks_new RENAME TO tracks;
ALTER TABLE clips_new RENAME TO clips;

CREATE INDEX idx_tracks_sequence ON tracks(sequence_id);
CREATE INDEX idx_clips_track_start ON clips(track_id, timeline_start_tick);

CREATE TABLE timeline_clips (
  id TEXT PRIMARY KEY,
  sequence_id TEXT NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
  timeline_start_tick INTEGER NOT NULL
    CHECK(timeline_start_tick >= 0 AND timeline_start_tick <= 9007199254740991),
  duration_ticks INTEGER NOT NULL
    CHECK(duration_ticks > 0 AND duration_ticks <= 9007199254740991),
  source_in_tick INTEGER NOT NULL
    CHECK(source_in_tick >= 0 AND source_in_tick <= 9007199254740991),
  source_out_tick INTEGER NOT NULL
    CHECK(source_out_tick > 0 AND source_out_tick <= 9007199254740991),
  fps_num INTEGER NOT NULL CHECK(fps_num >= 1 AND fps_num <= 240000),
  fps_den INTEGER NOT NULL CHECK(fps_den >= 1 AND fps_den <= 100000),
  transform_x REAL NOT NULL DEFAULT 0 CHECK(transform_x >= -1000000000 AND transform_x <= 1000000000),
  transform_y REAL NOT NULL DEFAULT 0 CHECK(transform_y >= -1000000000 AND transform_y <= 1000000000),
  transform_scale REAL NOT NULL DEFAULT 1 CHECK(transform_scale > 0 AND transform_scale <= 100),
  transform_opacity REAL NOT NULL DEFAULT 1 CHECK(transform_opacity >= 0 AND transform_opacity <= 1),
  transform_rotation REAL NOT NULL DEFAULT 0 CHECK(transform_rotation >= -360 AND transform_rotation <= 360),
  volume REAL NOT NULL DEFAULT 1 CHECK(volume >= 0 AND volume <= 4),
  CHECK(source_out_tick > source_in_tick),
  FOREIGN KEY (track_id, sequence_id) REFERENCES tracks(id, sequence_id) ON DELETE CASCADE
);

CREATE INDEX idx_timeline_clips_sequence_start
  ON timeline_clips(sequence_id, timeline_start_tick, track_id, id);
CREATE INDEX idx_timeline_clips_track_start
  ON timeline_clips(track_id, timeline_start_tick);
CREATE INDEX idx_timeline_clips_asset ON timeline_clips(asset_id);

CREATE TABLE text_items (
  id TEXT PRIMARY KEY,
  sequence_id TEXT NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL,
  -- Snapshot text items carry clip_id but AddText has no clip input
  -- (plan blocker B1): stored as required text without an FK until the
  -- gateway slice gets a contract ruling.
  clip_id TEXT NOT NULL,
  text TEXT NOT NULL CHECK(length(text) >= 1 AND length(text) <= 500),
  timeline_start_tick INTEGER NOT NULL
    CHECK(timeline_start_tick >= 0 AND timeline_start_tick <= 9007199254740991),
  duration_ticks INTEGER NOT NULL
    CHECK(duration_ticks > 0 AND duration_ticks <= 9007199254740991),
  FOREIGN KEY (track_id, sequence_id) REFERENCES tracks(id, sequence_id) ON DELETE CASCADE
);

CREATE INDEX idx_text_items_sequence_start
  ON text_items(sequence_id, timeline_start_tick, track_id, id);

CREATE TABLE effects (
  id TEXT PRIMARY KEY,
  sequence_id TEXT NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  clip_id TEXT NOT NULL REFERENCES timeline_clips(id) ON DELETE CASCADE,
  effect_type TEXT NOT NULL CHECK(effect_type IN
    ('brightness','contrast','saturation','blur','grayscale','sharpen','vignette')),
  intensity REAL NOT NULL CHECK(intensity >= 0 AND intensity <= 1),
  preset TEXT CHECK(preset IS NULL OR preset IN ('default','soft','strong')),
  effect_registry_version TEXT NOT NULL DEFAULT '1'
);

CREATE INDEX idx_effects_sequence_clip ON effects(sequence_id, clip_id, id);

CREATE TABLE transitions (
  id TEXT PRIMARY KEY,
  sequence_id TEXT NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL,
  left_clip_id TEXT NOT NULL REFERENCES timeline_clips(id) ON DELETE CASCADE,
  right_clip_id TEXT NOT NULL REFERENCES timeline_clips(id) ON DELETE CASCADE,
  transition_type TEXT NOT NULL CHECK(transition_type IN
    ('cross_dissolve','dip_to_black','wipe_left','slide','cut')),
  duration_ticks INTEGER NOT NULL
    CHECK(duration_ticks > 0 AND duration_ticks <= 9007199254740991),
  CHECK(left_clip_id <> right_clip_id),
  FOREIGN KEY (track_id, sequence_id) REFERENCES tracks(id, sequence_id) ON DELETE CASCADE
);

CREATE INDEX idx_transitions_sequence_track
  ON transitions(sequence_id, track_id, id);

CREATE TABLE history_commands (
  id TEXT PRIMARY KEY,
  sequence_id TEXT NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  correlation_id TEXT NOT NULL,
  command_type TEXT NOT NULL,
  command_json TEXT NOT NULL,
  inverse_command_json TEXT NOT NULL,
  command_history_version TEXT NOT NULL,
  pre_revision INTEGER NOT NULL
    CHECK(pre_revision >= 0 AND pre_revision <= 9007199254740991),
  post_revision INTEGER NOT NULL
    CHECK(post_revision > 0 AND post_revision <= 9007199254740991),
  status TEXT NOT NULL DEFAULT 'applied' CHECK(status IN ('applied','undone')),
  created_at TEXT NOT NULL,
  CHECK(post_revision = pre_revision + 1),
  UNIQUE(sequence_id, post_revision)
);

CREATE INDEX idx_history_sequence_revision
  ON history_commands(sequence_id, post_revision);

CREATE TABLE timeline_snapshot_revisions (
  sequence_id TEXT NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL
    CHECK(revision >= 0 AND revision <= 9007199254740991),
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (sequence_id, revision)
);
