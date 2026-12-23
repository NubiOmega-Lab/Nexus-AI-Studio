use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::ipc::RpcError;
use crate::models::{
    Checkpoint, ProjectBundle, ProjectRecord, RecoveryReport, SequenceRecord, MANIFEST_VERSION,
};
use crate::path_policy::ensure_within_base;

static CLOCK_SEQ: AtomicU64 = AtomicU64::new(0);

const MIGRATIONS: [(&str, &str); 4] = [
    (
        "0001_initial_schema.sql",
        include_str!("../../migrations/0001_initial_schema.sql"),
    ),
    (
        "0002_recovery.sql",
        include_str!("../../migrations/0002_recovery.sql"),
    ),
    (
        "0003_media_assets.sql",
        include_str!("../../migrations/0003_media_assets.sql"),
    ),
    (
        "0004_timeline_engine.sql",
        include_str!("../../migrations/0004_timeline_engine.sql"),
    ),
];

const ALLOWED_SETTINGS: [&str; 6] = [
    "local_only",
    "autosave_sec",
    "ui_zoom",
    "explicit_upload_consent",
    "show_demo_badge",
    "workspace",
];

pub struct Database {
    conn: Connection,
    base: PathBuf,
}

pub(crate) fn now_utc() -> String {
    chrono_like_utc()
}

/// Minimal ISO-8601 UTC timestamp without adding a chrono dependency.
fn chrono_like_utc() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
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
    let seq = CLOCK_SEQ.fetch_add(1, Ordering::Relaxed) % 1_000_000;
    format!(
        "{y:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{seq:06}Z",
        m,
        d,
        sod / 3600,
        (sod % 3600) / 60,
        sod % 60
    )
}

fn validate_name(name: &str) -> Result<String, RpcError> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 120 || trimmed.contains("..") {
        return Err(RpcError::invalid_input("Invalid project name"));
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':' | '\0'))
    {
        return Err(RpcError::invalid_input(
            "Project name contains forbidden characters",
        ));
    }
    Ok(trimmed.to_string())
}

fn validate_settings_json(raw: &str) -> Result<(), RpcError> {
    let value: Value =
        serde_json::from_str(raw).map_err(|_| RpcError::invalid_input("Invalid settings JSON"))?;
    let obj = value
        .as_object()
        .ok_or_else(|| RpcError::invalid_input("Settings must be a JSON object"))?;
    for key in obj.keys() {
        let lower = key.to_lowercase();
        if !ALLOWED_SETTINGS.contains(&key.as_str())
            || lower.contains("key")
            || lower.contains("token")
            || lower.contains("secret")
            || lower.contains("password")
        {
            return Err(RpcError::invalid_input(
                "Unsupported or secret-like setting key",
            ));
        }
    }
    Ok(())
}

pub(crate) fn write_atomic(path: &Path, contents: &[u8]) -> Result<(), RpcError> {
    let tmp = path.with_extension(format!("tmp-{}", Uuid::new_v4().simple()));
    fs::write(&tmp, contents).map_err(|_| RpcError::internal("Cannot write temporary file"))?;
    fs::rename(&tmp, path).map_err(|_| RpcError::internal("Cannot commit file atomically"))?;
    Ok(())
}

fn manifest_json(record: &ProjectRecord, snapshot: Option<&str>) -> String {
    let snapshot_value: Value = snapshot
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or_else(|| json!({}));
    json!({
        "format_version": MANIFEST_VERSION,
        "id": record.id,
        "name": record.name,
        "root_path": record.root_path,
        "settings_json": record.settings_json,
        "created_at": record.created_at,
        "updated_at": record.updated_at,
        "snapshot": snapshot_value,
    })
    .to_string()
}

impl Database {
    pub fn open(base: &Path) -> Result<Self, RpcError> {
        fs::create_dir_all(base)
            .map_err(|_| RpcError::internal("Cannot create application data directory"))?;
        let conn = Connection::open(base.join("nexus.db"))
            .map_err(|_| RpcError::internal("Cannot open SQLite database"))?;
        conn.execute_batch(
            "PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;",
        )
        .map_err(|_| RpcError::internal("Cannot configure SQLite pragmas"))?;
        Ok(Self {
            conn,
            base: base.to_path_buf(),
        })
    }

    pub fn migrate(&mut self) -> Result<Vec<String>, RpcError> {
        self.migrate_with(&MIGRATIONS)
    }

    /// Apply pending migrations in order. Each migration runs in one
    /// transaction together with its `schema_migrations` row: a failure
    /// rolls back both, leaving the database at the previous version so
    /// the next start retries. Already-applied versions are skipped.
    pub(crate) fn migrate_with(
        &mut self,
        migrations: &[(&str, &str)],
    ) -> Result<Vec<String>, RpcError> {
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);",
        ).map_err(|_| RpcError::internal("Cannot create migration table"))?;
        let mut applied = Vec::new();
        for &(version, sql) in migrations {
            let exists: Option<String> = self
                .conn
                .query_row(
                    "SELECT version FROM schema_migrations WHERE version = ?1",
                    params![version],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|_| RpcError::internal("Cannot inspect migrations"))?;
            if exists.is_some() {
                continue;
            }
            let tx = self
                .conn
                .transaction()
                .map_err(|_| RpcError::internal("Cannot begin migration"))?;
            tx.execute_batch(sql)
                .map_err(|_| RpcError::internal("Migration failed"))?;
            tx.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, ?2)",
                params![version, now_utc()],
            )
            .map_err(|_| RpcError::internal("Cannot record migration"))?;
            tx.commit()
                .map_err(|_| RpcError::internal("Cannot commit migration"))?;
            applied.push(version.to_string());
        }
        Ok(applied)
    }

    pub(crate) fn connection(&self) -> &Connection {
        &self.conn
    }

    pub(crate) fn connection_mut(&mut self) -> &mut Connection {
        &mut self.conn
    }

    pub fn foreign_keys_enabled(&self) -> Result<i64, RpcError> {
        self.conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .map_err(|_| RpcError::internal("PRAGMA failed"))
    }

    pub fn journal_mode(&self) -> Result<String, RpcError> {
        self.conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .map_err(|_| RpcError::internal("PRAGMA failed"))
    }

    pub fn execute_raw(&self, sql: &str) -> Result<usize, RpcError> {
        if !sql.trim().to_lowercase().starts_with("insert into assets") {
            return Err(RpcError::invalid_input(
                "Direct SQL execution is restricted",
            ));
        }
        self.conn
            .execute(sql, [])
            .map_err(|_| RpcError::invalid_input("Constraint violation"))
    }

    fn row_to_project(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectRecord> {
        let id: String = row.get(0)?;
        let name: String = row.get(1)?;
        let root_path: String = row.get(2)?;
        let manifest_version: i64 = row.get(3)?;
        let settings_json: String = row.get(4)?;
        let created_at: String = row.get(5)?;
        let updated_at: String = row.get(6)?;
        let manifest_path = PathBuf::from(&root_path)
            .join("project.json")
            .to_string_lossy()
            .to_string();
        Ok(ProjectRecord {
            id,
            name,
            root_path,
            manifest_path,
            manifest_version,
            settings_json,
            created_at,
            updated_at,
        })
    }

    pub fn list_projects(&self) -> Result<Vec<ProjectRecord>, RpcError> {
        let mut stmt = self.conn
            .prepare("SELECT id, name, root_path, manifest_version, settings_json, created_at, updated_at FROM projects ORDER BY updated_at DESC")
            .map_err(|_| RpcError::internal("Query failed"))?;
        let rows = stmt
            .query_map([], Self::row_to_project)
            .map_err(|_| RpcError::internal("Query failed"))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| RpcError::internal("Query failed"))
    }

    pub(crate) fn get_project(&self, id: &str) -> Result<ProjectRecord, RpcError> {
        self.conn
            .query_row(
                "SELECT id, name, root_path, manifest_version, settings_json, created_at, updated_at FROM projects WHERE id = ?1",
                params![id],
                Self::row_to_project,
            )
            .optional()
            .map_err(|_| RpcError::internal("Query failed"))?
            .ok_or_else(|| RpcError::invalid_input("Project not found"))
    }

    pub(crate) fn sequences_for(&self, project_id: &str) -> Result<Vec<SequenceRecord>, RpcError> {
        let mut stmt = self.conn
            .prepare("SELECT id, project_id, name, width, height, fps_num, fps_den, timebase, duration_ticks FROM sequences WHERE project_id = ?1 ORDER BY id")
            .map_err(|_| RpcError::internal("Query failed"))?;
        let rows = stmt
            .query_map(params![project_id], |r| {
                Ok(SequenceRecord {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    name: r.get(2)?,
                    width: r.get(3)?,
                    height: r.get(4)?,
                    fps_num: r.get(5)?,
                    fps_den: r.get(6)?,
                    timebase: r.get(7)?,
                    duration_ticks: r.get(8)?,
                })
            })
            .map_err(|_| RpcError::internal("Query failed"))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| RpcError::internal("Query failed"))
    }

    fn create_project_dir(&self, name: &str, id: &str) -> Result<PathBuf, RpcError> {
        let safe = name
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect::<String>();
        let folder = format!("{}--{}", safe.trim(), &id[id.len().saturating_sub(8)..]);
        let projects_base = self.base.join("projects");
        ensure_within_base(&projects_base, &folder)?;
        let root = projects_base.join(&folder);
        fs::create_dir_all(root.join("media"))
            .map_err(|_| RpcError::internal("Cannot create project media directory"))?;
        fs::create_dir_all(root.join("renders"))
            .map_err(|_| RpcError::internal("Cannot create project renders directory"))?;
        fs::create_dir_all(root.join("checkpoints"))
            .map_err(|_| RpcError::internal("Cannot create project checkpoints directory"))?;
        Ok(root)
    }

    pub fn create_project(
        &mut self,
        name: &str,
        settings_json: &str,
    ) -> Result<ProjectRecord, RpcError> {
        let name = validate_name(name)?;
        validate_settings_json(settings_json)?;
        let id = format!("prj-{}", Uuid::new_v4().simple());
        let root = self.create_project_dir(&name, &id)?;
        let ts = now_utc();
        let record = ProjectRecord {
            id,
            name,
            root_path: root.to_string_lossy().to_string(),
            manifest_path: root.join("project.json").to_string_lossy().to_string(),
            manifest_version: MANIFEST_VERSION,
            settings_json: settings_json.to_string(),
            created_at: ts.clone(),
            updated_at: ts,
        };
        let tx = self
            .conn
            .transaction()
            .map_err(|_| RpcError::internal("Cannot begin transaction"))?;
        tx.execute(
            "INSERT INTO projects (id, name, root_path, manifest_version, settings_json, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![record.id, record.name, record.root_path, record.manifest_version, record.settings_json, record.created_at, record.updated_at],
        ).map_err(|_| RpcError::invalid_input("Cannot insert project"))?;
        tx.execute(
            "INSERT INTO sequences (id, project_id, name, width, height, fps_num, fps_den, timebase, duration_ticks) VALUES (?1,?2,'Main',1920,1080,30,1,1000,0)",
            params![format!("seq-{}", Uuid::new_v4().simple()), record.id],
        ).map_err(|_| RpcError::internal("Cannot insert default sequence"))?;
        tx.commit()
            .map_err(|_| RpcError::internal("Cannot commit project"))?;
        write_atomic(
            Path::new(&record.manifest_path),
            manifest_json(&record, None).as_bytes(),
        )?;
        Ok(record)
    }

    pub fn save_project(
        &mut self,
        id: &str,
        name: &str,
        settings_json: &str,
    ) -> Result<ProjectRecord, RpcError> {
        let name = validate_name(name)?;
        validate_settings_json(settings_json)?;
        let mut record = self.get_project(id)?;
        record.name = name;
        record.settings_json = settings_json.to_string();
        record.updated_at = now_utc();
        self.conn
            .execute(
                "UPDATE projects SET name=?2, settings_json=?3, updated_at=?4 WHERE id=?1",
                params![
                    record.id,
                    record.name,
                    record.settings_json,
                    record.updated_at
                ],
            )
            .map_err(|_| RpcError::internal("Cannot update project"))?;
        write_atomic(
            Path::new(&record.manifest_path),
            manifest_json(&record, None).as_bytes(),
        )?;
        Ok(record)
    }

    pub fn rename_project(&mut self, id: &str, new_name: &str) -> Result<ProjectRecord, RpcError> {
        let current = self.get_project(id)?;
        self.save_project(id, new_name, &current.settings_json)
    }

    pub fn duplicate_project(
        &mut self,
        id: &str,
        new_name: &str,
    ) -> Result<ProjectRecord, RpcError> {
        let source = self.get_project(id)?;
        let copy = self.create_project(new_name, &source.settings_json)?;
        for seq in self.sequences_for(&source.id)? {
            self.conn.execute(
                "INSERT INTO sequences (id, project_id, name, width, height, fps_num, fps_den, timebase, duration_ticks) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![format!("seq-{}", Uuid::new_v4().simple()), copy.id, seq.name, seq.width, seq.height, seq.fps_num, seq.fps_den, seq.timebase, seq.duration_ticks],
            ).map_err(|_| RpcError::internal("Cannot copy sequence"))?;
        }
        Ok(copy)
    }

    pub fn delete_project(&mut self, id: &str) -> Result<(), RpcError> {
        let record = self.get_project(id)?;
        self.conn
            .execute("DELETE FROM projects WHERE id=?1", params![id])
            .map_err(|_| RpcError::internal("Cannot delete project"))?;
        let projects_base = self.base.join("projects");
        let root = PathBuf::from(&record.root_path);
        if root.exists() && root.starts_with(&projects_base) {
            fs::remove_dir_all(root)
                .map_err(|_| RpcError::internal("Cannot remove project directory"))?;
        }
        Ok(())
    }

    pub fn autosave_checkpoint(
        &mut self,
        id: &str,
        revision: i64,
        snapshot_json: &str,
    ) -> Result<Checkpoint, RpcError> {
        let _ = self.get_project(id)?;
        if revision < 0 || serde_json::from_str::<Value>(snapshot_json).is_err() {
            return Err(RpcError::invalid_input("Invalid checkpoint"));
        }
        let checkpoint = Checkpoint {
            id: format!("chk-{}", Uuid::new_v4().simple()),
            project_id: id.to_string(),
            revision,
            snapshot_json: snapshot_json.to_string(),
            created_at: now_utc(),
        };
        self.conn.execute(
            "INSERT INTO project_checkpoints (id, project_id, revision, snapshot_json, created_at) VALUES (?1,?2,?3,?4,?5)",
            params![checkpoint.id, checkpoint.project_id, checkpoint.revision, checkpoint.snapshot_json, checkpoint.created_at],
        ).map_err(|_| RpcError::internal("Cannot save checkpoint"))?;
        let stale: Vec<String> = {
            let mut stmt = self.conn.prepare(
                "SELECT id FROM project_checkpoints WHERE project_id=?1 ORDER BY revision DESC, created_at DESC LIMIT -1 OFFSET 20",
            ).map_err(|_| RpcError::internal("Cannot query checkpoints"))?;
            let rows = stmt
                .query_map(params![id], |r| r.get(0))
                .map_err(|_| RpcError::internal("Cannot query checkpoints"))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|_| RpcError::internal("Cannot query checkpoints"))?
        };
        let tx = self
            .conn
            .transaction()
            .map_err(|_| RpcError::internal("Cannot begin checkpoint prune"))?;
        for stale_id in stale {
            tx.execute(
                "DELETE FROM project_checkpoints WHERE id=?1",
                params![stale_id],
            )
            .map_err(|_| RpcError::internal("Cannot prune checkpoints"))?;
        }
        tx.commit()
            .map_err(|_| RpcError::internal("Cannot commit checkpoint prune"))?;
        Ok(checkpoint)
    }

    fn latest_checkpoint(&self, id: &str) -> Result<Option<Checkpoint>, RpcError> {
        self.conn.query_row(
            "SELECT id, project_id, revision, snapshot_json, created_at FROM project_checkpoints WHERE project_id=?1 ORDER BY revision DESC, created_at DESC LIMIT 1",
            params![id],
            |r| Ok(Checkpoint { id: r.get(0)?, project_id: r.get(1)?, revision: r.get(2)?, snapshot_json: r.get(3)?, created_at: r.get(4)? }),
        ).optional().map_err(|_| RpcError::internal("Checkpoint query failed"))
    }

    pub fn recover_project(&mut self, id: &str) -> Result<RecoveryReport, RpcError> {
        let record = self.get_project(id)?;
        let Some(checkpoint) = self.latest_checkpoint(id)? else {
            return Ok(RecoveryReport {
                recovered: false,
                revision: 0,
                reason: "No checkpoint available".into(),
            });
        };
        let mut repaired = record.clone();
        repaired.updated_at = now_utc();
        write_atomic(
            Path::new(&record.manifest_path),
            manifest_json(&repaired, Some(&checkpoint.snapshot_json)).as_bytes(),
        )?;
        self.conn
            .execute(
                "UPDATE projects SET updated_at=?2 WHERE id=?1",
                params![id, repaired.updated_at],
            )
            .map_err(|_| RpcError::internal("Cannot update project timestamp"))?;
        Ok(RecoveryReport {
            recovered: true,
            revision: checkpoint.revision,
            reason: "Restored latest checkpoint after interrupted write".into(),
        })
    }

    pub fn open_project(&mut self, id: &str) -> Result<ProjectBundle, RpcError> {
        let mut project = self.get_project(id)?;
        let manifest_path = Path::new(&project.manifest_path);
        let valid = fs::read_to_string(manifest_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .map(|v| v.get("format_version").and_then(Value::as_i64) == Some(MANIFEST_VERSION))
            .unwrap_or(false);
        let recovery = if valid {
            RecoveryReport {
                recovered: false,
                revision: 0,
                reason: "Manifest valid".into(),
            }
        } else {
            let report = self.recover_project(id)?;
            project = self.get_project(id)?;
            report
        };
        Ok(ProjectBundle {
            project,
            sequences: self.sequences_for(id)?,
            recovery,
        })
    }

    pub fn set_setting(&mut self, key: &str, value_json: &str) -> Result<(), RpcError> {
        let lower = key.to_lowercase();
        if !ALLOWED_SETTINGS.contains(&key)
            || lower.contains("key")
            || lower.contains("token")
            || lower.contains("secret")
            || lower.contains("password")
        {
            return Err(RpcError {
                code: "PermissionDenied".to_string(),
                message: "Setting key is not allowed".to_string(),
            });
        }
        if serde_json::from_str::<Value>(value_json).is_err() {
            return Err(RpcError::invalid_input("Invalid setting JSON"));
        }
        self.conn.execute(
            "INSERT INTO app_settings (key, value_json, updated_at) VALUES (?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
            params![key, value_json, now_utc()],
        ).map_err(|_| RpcError::internal("Cannot save setting"))?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<Value, RpcError> {
        let mut stmt = self
            .conn
            .prepare("SELECT key, value_json FROM app_settings")
            .map_err(|_| RpcError::internal("Query failed"))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|_| RpcError::internal("Query failed"))?;
        let mut map = serde_json::Map::new();
        for row in rows {
            let (key, raw) = row.map_err(|_| RpcError::internal("Query failed"))?;
            if let Ok(value) = serde_json::from_str::<Value>(&raw) {
                map.insert(key, value);
            }
        }
        Ok(Value::Object(map))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "nexus-m3-db-{tag}-{}-{}",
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
    fn failed_migration_rolls_back_schema_and_version_row() {
        let dir = temp_dir("rollback");
        let mut db = Database::open(&dir).unwrap();
        let bad: [(&str, &str); 1] = [(
            "9999_bad.sql",
            "CREATE TABLE rollback_probe (id TEXT PRIMARY KEY);
             INSERT INTO table_that_does_not_exist VALUES (1);",
        )];
        assert!(db.migrate_with(&bad).is_err());
        // Neither the partial DDL nor the version row survived.
        let probe: Option<String> = db
            .conn
            .query_row(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rollback_probe'",
                [],
                |r| r.get(0),
            )
            .optional()
            .unwrap();
        assert!(probe.is_none());
        let version: Option<String> = db
            .conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = '9999_bad.sql'",
                [],
                |r| r.get(0),
            )
            .optional()
            .unwrap();
        assert!(version.is_none());
        // Retry with a fixed migration under the same version succeeds.
        let good: [(&str, &str); 1] = [(
            "9999_bad.sql",
            "CREATE TABLE rollback_probe (id TEXT PRIMARY KEY);",
        )];
        assert_eq!(db.migrate_with(&good).unwrap(), vec!["9999_bad.sql"]);
        assert!(db.migrate_with(&good).unwrap().is_empty());
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
