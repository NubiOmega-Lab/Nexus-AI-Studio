PRAGMA foreign_keys = ON;

ALTER TABLE assets ADD COLUMN original_filename TEXT;
ALTER TABLE assets ADD COLUMN original_path TEXT;
ALTER TABLE assets ADD COLUMN import_mode TEXT NOT NULL DEFAULT 'copy' CHECK(import_mode IN ('copy', 'reference'));
ALTER TABLE assets ADD COLUMN file_size INTEGER NOT NULL DEFAULT 0;
ALTER TABLE assets ADD COLUMN mime_type TEXT;
ALTER TABLE assets ADD COLUMN container_format TEXT;
ALTER TABLE assets ADD COLUMN video_codec TEXT;
ALTER TABLE assets ADD COLUMN audio_codec TEXT;
ALTER TABLE assets ADD COLUMN width INTEGER;
ALTER TABLE assets ADD COLUMN height INTEGER;
ALTER TABLE assets ADD COLUMN pix_fmt TEXT;
ALTER TABLE assets ADD COLUMN fps_num INTEGER;
ALTER TABLE assets ADD COLUMN fps_den INTEGER;
ALTER TABLE assets ADD COLUMN sample_rate INTEGER;
ALTER TABLE assets ADD COLUMN channels INTEGER;
ALTER TABLE assets ADD COLUMN processing_status TEXT NOT NULL DEFAULT 'queued';
ALTER TABLE assets ADD COLUMN error_code TEXT;
ALTER TABLE assets ADD COLUMN thumbnail_path TEXT;
ALTER TABLE assets ADD COLUMN proxy_path TEXT;
ALTER TABLE assets ADD COLUMN waveform_path TEXT;

CREATE TABLE IF NOT EXISTS media_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  correlation_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','probing','thumbnail','proxy','waveform','validating','completed','failed','cancelled')),
  progress REAL NOT NULL DEFAULT 0 CHECK(progress >= 0 AND progress <= 1),
  error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_media_jobs_project ON media_jobs(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_assets_processing ON assets(project_id, processing_status);
