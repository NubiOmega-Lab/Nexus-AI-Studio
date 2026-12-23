PRAGMA foreign_keys = ON;

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL,
  manifest_version INTEGER NOT NULL DEFAULT 1,
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sequences (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  width INTEGER NOT NULL CHECK(width > 0),
  height INTEGER NOT NULL CHECK(height > 0),
  fps_num INTEGER NOT NULL CHECK(fps_num > 0),
  fps_den INTEGER NOT NULL CHECK(fps_den > 0),
  timebase INTEGER NOT NULL CHECK(timebase > 0),
  duration_ticks INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  relative_path TEXT NOT NULL,
  media_type TEXT NOT NULL,
  checksum TEXT,
  duration_ticks INTEGER,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE tracks (
  id TEXT PRIMARY KEY,
  sequence_id TEXT NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  track_type TEXT NOT NULL CHECK(track_type IN ('video','audio','overlay')),
  order_index INTEGER NOT NULL,
  muted INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE clips (
  id TEXT PRIMARY KEY,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  timeline_start_tick INTEGER NOT NULL CHECK(timeline_start_tick >= 0),
  source_in_tick INTEGER NOT NULL CHECK(source_in_tick >= 0),
  source_out_tick INTEGER NOT NULL,
  playback_rate_num INTEGER NOT NULL DEFAULT 1 CHECK(playback_rate_num > 0),
  playback_rate_den INTEGER NOT NULL DEFAULT 1 CHECK(playback_rate_den > 0),
  transform_json TEXT NOT NULL DEFAULT '{}',
  CHECK(source_out_tick > source_in_tick)
);

CREATE TABLE ai_tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_type TEXT NOT NULL,
  status TEXT NOT NULL,
  prompt TEXT NOT NULL,
  plan_json TEXT,
  expected_revision INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE render_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  config_json TEXT NOT NULL,
  progress REAL NOT NULL DEFAULT 0 CHECK(progress >= 0 AND progress <= 1),
  output_relative_path TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_assets_project ON assets(project_id);
CREATE INDEX idx_tracks_sequence ON tracks(sequence_id);
CREATE INDEX idx_clips_track_start ON clips(track_id, timeline_start_tick);
CREATE INDEX idx_ai_tasks_project_status ON ai_tasks(project_id, status);
CREATE INDEX idx_render_jobs_project_status ON render_jobs(project_id, status);
