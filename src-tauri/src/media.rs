use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::db::{now_utc, write_atomic, Database};
use crate::ipc::RpcError;
use crate::process::{probe_media, run_with_timeout, MediaMetadata};
use sha2::{Digest, Sha256};

const ALLOWED_EXTENSIONS: [&str; 12] = [
    "mp4", "mov", "mkv", "webm", "avi", "wav", "mp3", "m4a", "flac", "png", "jpg", "jpeg",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct NativeAsset {
    pub id: String,
    pub project_id: String,
    pub original_filename: String,
    pub relative_path: String,
    pub original_path: String,
    pub media_type: String,
    pub import_mode: String,
    pub processing_status: String,
    pub file_size: u64,
    pub checksum: Option<String>,
    pub mime_type: Option<String>,
    pub container_format: Option<String>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub pix_fmt: Option<String>,
    pub fps_num: Option<i64>,
    pub fps_den: Option<i64>,
    pub sample_rate: Option<i64>,
    pub channels: Option<i64>,
    pub duration_ticks: Option<i64>,
    pub metadata_json: String,
    pub created_at: String,
    pub thumbnail_path: Option<String>,
    pub proxy_path: Option<String>,
    pub waveform_path: Option<String>,
    pub error_code: Option<String>,
    pub missing: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct MediaJob {
    pub id: String,
    pub project_id: String,
    pub asset_id: String,
    pub correlation_id: String,
    pub stage: String,
    pub state: String,
    pub progress: f64,
    pub error_code: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone)]
pub struct MediaService {
    db: Arc<Mutex<Database>>,
    cancels: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

fn classify_error(error: &RpcError) -> &'static str {
    let msg = error.message.to_lowercase();
    if msg.contains("timed out") {
        "Timeout"
    } else if msg.contains("cancelled") {
        "Cancelled"
    } else if msg.contains("unsupported")
        || msg.contains("malformed")
        || msg.contains("no readable")
    {
        "UnsupportedFormat"
    } else if msg.contains("missing") || msg.contains("not found") {
        "MissingSource"
    } else {
        "ProcessingFailed"
    }
}

fn sanitize_filename(name: &str) -> String {
    let stem = Path::new(name)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy();
    let ext = Path::new(name)
        .extension()
        .unwrap_or_default()
        .to_string_lossy();
    let safe: String = stem
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if ext.is_empty() {
        safe
    } else {
        format!("{safe}.{}", String::from(ext).to_lowercase())
    }
}

fn sha256_file(path: &Path) -> Result<String, RpcError> {
    use std::io::Read;
    let mut file =
        fs::File::open(path).map_err(|_| RpcError::invalid_input("Cannot read media file"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        match file.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => hasher.update(&buf[..n]),
            Err(_) => return Err(RpcError::internal("Failed while hashing media")),
        }
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

fn row_to_asset(row: &rusqlite::Row<'_>) -> rusqlite::Result<NativeAsset> {
    Ok(NativeAsset {
        id: row.get(0)?,
        project_id: row.get(1)?,
        original_filename: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
        relative_path: row.get(3)?,
        original_path: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
        media_type: row.get(5)?,
        import_mode: row.get(6)?,
        processing_status: row.get(7)?,
        file_size: row.get::<_, Option<i64>>(8)?.unwrap_or(0) as u64,
        checksum: row.get(9)?,
        mime_type: row.get(10)?,
        container_format: row.get(11)?,
        video_codec: row.get(12)?,
        audio_codec: row.get(13)?,
        width: row.get(14)?,
        height: row.get(15)?,
        pix_fmt: row.get(16)?,
        fps_num: row.get(17)?,
        fps_den: row.get(18)?,
        sample_rate: row.get(19)?,
        channels: row.get(20)?,
        duration_ticks: row.get(21)?,
        metadata_json: row.get(22)?,
        created_at: row.get(23)?,
        thumbnail_path: row.get(24)?,
        proxy_path: row.get(25)?,
        waveform_path: row.get(26)?,
        error_code: row.get(27)?,
        missing: false,
    })
}

const ASSET_COLUMNS: &str = "id, project_id, original_filename, relative_path, original_path, media_type, import_mode, processing_status, file_size, checksum, mime_type, container_format, video_codec, audio_codec, width, height, pix_fmt, fps_num, fps_den, sample_rate, channels, duration_ticks, metadata_json, created_at, thumbnail_path, proxy_path, waveform_path, error_code";

impl MediaService {
    pub fn new(db: Arc<Mutex<Database>>) -> Self {
        Self {
            db,
            cancels: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn set_job(
        &self,
        job_id: &str,
        stage: &str,
        state: &str,
        progress: f64,
        error_code: Option<&str>,
    ) {
        let Ok(db) = self.db.lock() else { return };
        let _ = db.connection().execute(
            "UPDATE media_jobs SET stage=?2, state=?3, progress=?4, error_code=?5, updated_at=?6 WHERE id=?1",
            params![job_id, stage, state, progress, error_code, now_utc()],
        );
    }

    fn set_asset_status(&self, asset_id: &str, status: &str, error_code: Option<&str>) {
        let Ok(db) = self.db.lock() else { return };
        let _ = db.connection().execute(
            "UPDATE assets SET processing_status=?2, error_code=?3 WHERE id=?1",
            params![asset_id, status, error_code],
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn update_asset_metadata(
        &self,
        asset_id: &str,
        meta: &MediaMetadata,
        media_type: &str,
        checksum: &str,
        file_size: u64,
        relative_path: &str,
        original_path: &str,
        duration_ticks: i64,
    ) -> Result<(), RpcError> {
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        let metadata_json = serde_json::to_string(meta).unwrap_or_else(|_| "{}".into());
        db.connection().execute(
            "UPDATE assets SET relative_path=?2, original_path=?3, media_type=?4, file_size=?5, checksum=?6,
             mime_type=?7, container_format=?8, video_codec=?9, audio_codec=?10, width=?11, height=?12,
             pix_fmt=?13, fps_num=?14, fps_den=?15, sample_rate=?16, channels=?17, duration_ticks=?18,
             metadata_json=?19, processing_status='processing' WHERE id=?1",
            params![
                asset_id, relative_path, original_path, media_type, file_size as i64, checksum,
                meta.container_format, meta.container_format, meta.video_codec, meta.audio_codec,
                meta.width, meta.height, meta.pix_fmt, meta.fps_num, meta.fps_den,
                meta.sample_rate, meta.channels, duration_ticks, metadata_json,
            ],
        ).map_err(|_| RpcError::internal("Cannot update asset metadata"))?;
        Ok(())
    }

    fn set_derived_paths(
        &self,
        asset_id: &str,
        thumbnail: Option<&str>,
        proxy: Option<&str>,
        waveform: Option<&str>,
    ) {
        let Ok(db) = self.db.lock() else { return };
        let _ = db.connection().execute(
            "UPDATE assets SET thumbnail_path=?2, proxy_path=?3, waveform_path=?4 WHERE id=?1",
            params![asset_id, thumbnail, proxy, waveform],
        );
    }

    fn project_fps(&self, project_id: &str) -> (i64, i64) {
        let Ok(db) = self.db.lock() else {
            return (30, 1);
        };
        let seqs = db.sequences_for(project_id).unwrap_or_default();
        seqs.first()
            .map(|s| (s.fps_num.max(1), s.fps_den.max(1)))
            .unwrap_or((30, 1))
    }

    fn project_root(&self, project_id: &str) -> Result<PathBuf, RpcError> {
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        Ok(PathBuf::from(db.get_project(project_id)?.root_path))
    }

    pub fn import_assets(
        &self,
        project_id: &str,
        paths: &[String],
        import_mode: &str,
    ) -> Result<Vec<String>, RpcError> {
        if import_mode != "copy" && import_mode != "reference" {
            return Err(RpcError::invalid_input("Invalid import mode"));
        }
        let (project_root, fps) = {
            let db = self
                .db
                .lock()
                .map_err(|_| RpcError::internal("Database lock poisoned"))?;
            let project = db.get_project(project_id)?;
            let seqs = db.sequences_for(project_id)?;
            let fps = seqs
                .first()
                .map(|s| (s.fps_num.max(1), s.fps_den.max(1)))
                .unwrap_or((30, 1));
            (PathBuf::from(project.root_path), fps)
        };
        let _ = fps;
        for sub in ["media", "thumbnails", "proxies", "waveforms"] {
            fs::create_dir_all(project_root.join(sub))
                .map_err(|_| RpcError::internal("Cannot create project media directories"))?;
        }
        let mut job_ids = Vec::new();
        for path_str in paths {
            let abs = match fs::canonicalize(path_str) {
                Ok(p) if p.is_file() => p,
                _ => continue, // One invalid path must not stop the batch.
            };
            let ext = abs
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if !ALLOWED_EXTENSIONS.contains(&ext.as_str()) {
                continue;
            }
            let original_filename = abs
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            let asset_id = format!("ast-{}", Uuid::new_v4().simple());
            let job_id = format!("job-{}", Uuid::new_v4().simple());
            let correlation_id = format!("corr-{}", Uuid::new_v4().simple());
            let ts = now_utc();
            let initial_path = if import_mode == "copy" {
                format!(
                    "media/{}_{}",
                    asset_id,
                    sanitize_filename(&original_filename)
                )
            } else {
                abs.to_string_lossy().to_string()
            };
            {
                let db = self
                    .db
                    .lock()
                    .map_err(|_| RpcError::internal("Database lock poisoned"))?;
                db.connection().execute(
                    "INSERT INTO assets (id, project_id, relative_path, media_type, original_filename, original_path, import_mode, processing_status, created_at) VALUES (?1,?2,?3,'unknown',?4,?5,?6,'queued',?7)",
                    params![asset_id, project_id, initial_path, original_filename, abs.to_string_lossy().to_string(), import_mode, ts],
                ).map_err(|_| RpcError::internal("Cannot insert asset"))?;
                db.connection().execute(
                    "INSERT INTO media_jobs (id, project_id, asset_id, correlation_id, stage, state, progress, created_at, updated_at) VALUES (?1,?2,?3,?4,'queued','queued',0,?5,?5)",
                    params![job_id, project_id, asset_id, correlation_id, ts],
                ).map_err(|_| RpcError::internal("Cannot insert media job"))?;
            }
            let cancel = Arc::new(AtomicBool::new(false));
            self.cancels
                .lock()
                .unwrap()
                .insert(job_id.clone(), cancel.clone());
            let worker = self.clone();
            let source = abs.clone();
            let filename = original_filename.clone();
            let mode = import_mode.to_string();
            let worker_job_id = job_id.clone();
            std::thread::spawn(move || {
                worker.process_asset(&asset_id, &worker_job_id, &source, &filename, &mode, cancel);
            });
            job_ids.push(job_id);
        }
        Ok(job_ids)
    }

    fn process_asset(
        &self,
        asset_id: &str,
        job_id: &str,
        source: &Path,
        original_filename: &str,
        import_mode: &str,
        cancel: Arc<AtomicBool>,
    ) {
        let run = || -> Result<(), RpcError> {
            self.set_job(job_id, "probing", "probing", 0.1, None);
            let meta = probe_media(source)?;
            if cancel.load(Ordering::Relaxed) {
                return Err(RpcError::internal("Cancelled"));
            }
            let is_still_image = meta
                .video_codec
                .as_deref()
                .is_some_and(|c| matches!(c, "png" | "mjpeg" | "bmp" | "webp" | "gif"))
                || meta.container_format.as_deref().is_some_and(|f| {
                    f.contains("png_pipe") || f.contains("image2") || f.contains("jpeg_pipe")
                });
            let media_type = if is_still_image {
                "image"
            } else if meta.video_codec.is_some() {
                "video"
            } else if meta.audio_codec.is_some() {
                "audio"
            } else {
                "unknown"
            }
            .to_string();
            let root = self.project_root(&self.asset_project_id(asset_id)?)?;
            let (fps_num, fps_den) = self.project_fps(&self.asset_project_id(asset_id)?);
            let duration_ticks = (meta.duration_sec * (fps_num as f64) / (fps_den as f64))
                .round()
                .max(0.0) as i64;

            let (managed_path, relative_path) = if import_mode == "copy" {
                let target = root.join("media").join(format!(
                    "{}_{}",
                    asset_id,
                    sanitize_filename(original_filename)
                ));
                if !target.exists() {
                    fs::copy(source, &target)
                        .map_err(|_| RpcError::internal("Cannot copy media into project"))?;
                }
                (
                    target.clone(),
                    format!(
                        "media/{}",
                        target.file_name().unwrap_or_default().to_string_lossy()
                    ),
                )
            } else {
                (source.to_path_buf(), source.to_string_lossy().to_string())
            };
            let checksum = sha256_file(&managed_path)?;
            let file_size = fs::metadata(&managed_path)
                .map(|m| m.len())
                .unwrap_or(meta.size_bytes);
            self.update_asset_metadata(
                asset_id,
                &meta,
                &media_type,
                &checksum,
                file_size,
                &relative_path,
                &source.to_string_lossy(),
                duration_ticks,
            )?;

            let mut thumbnail_path: Option<String> = None;
            let mut proxy_path: Option<String> = None;
            let mut waveform_path: Option<String> = None;

            if media_type == "video" || media_type == "image" {
                self.set_job(job_id, "thumbnail", "thumbnail", 0.35, None);
                let thumb = root.join("thumbnails").join(format!("{asset_id}.jpg"));
                self.generate_thumbnail(source, &thumb, &meta, cancel.clone())?;
                thumbnail_path = Some(thumb.to_string_lossy().to_string());
            }

            if media_type == "video" {
                self.set_job(job_id, "proxy", "proxy", 0.6, None);
                let proxy = root.join("proxies").join(format!("{asset_id}.mp4"));
                self.generate_proxy(source, &proxy, &cancel)?;
                proxy_path = Some(proxy.to_string_lossy().to_string());
            } else if media_type == "audio" {
                self.set_job(job_id, "waveform", "waveform", 0.6, None);
                let wave = root.join("waveforms").join(format!("{asset_id}.json"));
                self.generate_waveform(source, &wave, &cancel)?;
                waveform_path = Some(wave.to_string_lossy().to_string());
            }

            self.set_job(job_id, "validating", "validating", 0.9, None);
            if let Some(ref t) = thumbnail_path {
                if fs::metadata(t).map(|m| m.len()).unwrap_or(0) == 0 {
                    return Err(RpcError::internal("Empty thumbnail output"));
                }
            }
            if let Some(ref p) = proxy_path {
                let verified = probe_media(Path::new(p))
                    .map_err(|_| RpcError::internal("Proxy verification failed"))?;
                if verified.video_codec.is_none() {
                    return Err(RpcError::internal("Proxy has no video stream"));
                }
            }
            if let Some(ref w) = waveform_path {
                let peaks: Vec<f32> =
                    serde_json::from_str(&fs::read_to_string(w).unwrap_or_default())
                        .map_err(|_| RpcError::internal("Invalid waveform cache"))?;
                if peaks.is_empty() {
                    return Err(RpcError::internal("Empty waveform cache"));
                }
            }
            self.set_derived_paths(
                asset_id,
                thumbnail_path.as_deref(),
                proxy_path.as_deref(),
                waveform_path.as_deref(),
            );
            self.set_asset_status(asset_id, "completed", None);
            self.set_job(job_id, "validating", "completed", 1.0, None);
            Ok(())
        };
        if let Err(err) = run() {
            let code = classify_error(&err);
            let state = if code == "Cancelled" {
                "cancelled"
            } else {
                "failed"
            };
            self.set_asset_status(asset_id, state, Some(code));
            self.set_job(job_id, "validating", state, 1.0, Some(code));
        }
        self.cancels.lock().unwrap().remove(job_id);
    }

    fn asset_project_id(&self, asset_id: &str) -> Result<String, RpcError> {
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        db.connection()
            .query_row(
                "SELECT project_id FROM assets WHERE id=?1",
                params![asset_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|_| RpcError::internal("Query failed"))?
            .ok_or_else(|| RpcError::invalid_input("Asset not found"))
    }

    fn generate_thumbnail(
        &self,
        source: &Path,
        dest: &Path,
        meta: &MediaMetadata,
        cancel: Arc<AtomicBool>,
    ) -> Result<(), RpcError> {
        let tmp = dest.with_extension("tmp.jpg");
        let dest_str = tmp.to_string_lossy().to_string();
        let src_str = source.to_string_lossy().to_string();
        let scale = "scale=320:-2";
        let attempt = |seek: &str| -> Result<(), RpcError> {
            let args = [
                "-y",
                "-v",
                "error",
                "-ss",
                seek,
                "-i",
                &src_str,
                "-frames:v",
                "1",
                "-vf",
                scale,
                "-q:v",
                "5",
                &dest_str,
            ];
            run_with_timeout("ffmpeg", &args, 30, 64 * 1024, Some(&cancel))
                .map_err(|e| RpcError::internal(&e.to_string()))?;
            if tmp.is_file() && fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0) > 0 {
                Ok(())
            } else {
                Err(RpcError::internal("Thumbnail output missing"))
            }
        };
        let seek = format!("{:.2}", (meta.duration_sec / 2.0).clamp(0.0, 2.0));
        if attempt(&seek).is_err() {
            attempt("0")?;
        }
        write_atomic(dest, &fs::read(&tmp)?)?;
        let _ = fs::remove_file(&tmp);
        Ok(())
    }

    fn generate_proxy(
        &self,
        source: &Path,
        dest: &Path,
        cancel: &Arc<AtomicBool>,
    ) -> Result<(), RpcError> {
        let tmp = dest.with_extension("tmp.mp4");
        let src_str = source.to_string_lossy().to_string();
        let tmp_str = tmp.to_string_lossy().to_string();
        let args = [
            "-y",
            "-v",
            "error",
            "-i",
            &src_str,
            "-vf",
            "scale=960:-2",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-crf",
            "28",
            "-c:a",
            "aac",
            "-b:a",
            "96k",
            "-movflags",
            "+faststart",
            &tmp_str,
        ];
        run_with_timeout("ffmpeg", &args, 120, 64 * 1024, Some(cancel))
            .map_err(|e| RpcError::internal(&e.to_string()))?;
        if tmp.is_file() && fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0) > 0 {
            write_atomic(dest, &fs::read(&tmp)?)?;
            let _ = fs::remove_file(&tmp);
            Ok(())
        } else {
            Err(RpcError::internal("Proxy output missing"))
        }
    }

    fn generate_waveform(
        &self,
        source: &Path,
        dest: &Path,
        cancel: &Arc<AtomicBool>,
    ) -> Result<(), RpcError> {
        let src_str = source.to_string_lossy().to_string();
        let args = [
            "-v", "error", "-i", &src_str, "-vn", "-ac", "1", "-ar", "4000", "-t", "120", "-f",
            "f32le", "pipe:1",
        ];
        let output = run_with_timeout("ffmpeg", &args, 60, 4 * 1024 * 1024, Some(cancel))
            .map_err(|e| RpcError::internal(&e.to_string()))?;
        let samples: Vec<f32> = output
            .stdout
            .as_chunks::<4>()
            .0
            .iter()
            .map(|c| f32::from_le_bytes(*c))
            .collect();
        if samples.is_empty() {
            return Err(RpcError::internal("No audio samples decoded"));
        }
        let bins = 256usize;
        let chunk = samples.len().div_ceil(bins).max(1);
        let mut peaks = Vec::with_capacity(bins);
        for i in 0..bins {
            let start = (i * chunk).min(samples.len());
            let end = (start + chunk).min(samples.len());
            let peak = samples[start..end]
                .iter()
                .map(|s| s.abs())
                .fold(0.0f32, f32::max);
            peaks.push(peak.min(1.0));
        }
        let json = serde_json::to_string(&peaks)
            .map_err(|_| RpcError::internal("Cannot serialize waveform"))?;
        write_atomic(dest, json.as_bytes())
    }

    pub fn list_assets(&self, project_id: &str) -> Result<Vec<NativeAsset>, RpcError> {
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        db.get_project(project_id)?;
        let mut stmt = db
            .connection()
            .prepare(&format!(
                "SELECT {ASSET_COLUMNS} FROM assets WHERE project_id=?1 ORDER BY created_at DESC"
            ))
            .map_err(|_| RpcError::internal("Query failed"))?;
        let rows = stmt
            .query_map(params![project_id], row_to_asset)
            .map_err(|_| RpcError::internal("Query failed"))?;
        let mut assets = rows
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| RpcError::internal("Query failed"))?;
        let root = PathBuf::from(db.get_project(project_id)?.root_path);
        for asset in &mut assets {
            let target = if asset.import_mode == "reference" {
                PathBuf::from(&asset.original_path)
            } else {
                root.join(&asset.relative_path)
            };
            asset.missing = !target.is_file();
        }
        Ok(assets)
    }

    pub fn list_jobs(&self, project_id: &str) -> Result<Vec<MediaJob>, RpcError> {
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        let mut stmt = db.connection().prepare(
            "SELECT id, project_id, asset_id, correlation_id, stage, state, progress, error_code, created_at, updated_at FROM media_jobs WHERE project_id=?1 ORDER BY created_at DESC",
        ).map_err(|_| RpcError::internal("Query failed"))?;
        let rows = stmt
            .query_map(params![project_id], |r| {
                Ok(MediaJob {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    asset_id: r.get(2)?,
                    correlation_id: r.get(3)?,
                    stage: r.get(4)?,
                    state: r.get(5)?,
                    progress: r.get(6)?,
                    error_code: r.get(7)?,
                    created_at: r.get(8)?,
                    updated_at: r.get(9)?,
                })
            })
            .map_err(|_| RpcError::internal("Query failed"))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| RpcError::internal("Query failed"))
    }

    pub fn cancel_job(&self, job_id: &str) -> Result<(), RpcError> {
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        let row: Option<(String, String)> = db
            .connection()
            .query_row(
                "SELECT asset_id, state FROM media_jobs WHERE id=?1",
                params![job_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|_| RpcError::internal("Query failed"))?;
        let Some((asset_id, state)) = row else {
            return Err(RpcError::invalid_input("Job not found"));
        };
        if matches!(state.as_str(), "completed" | "failed" | "cancelled") {
            return Err(RpcError::invalid_input("Job already finished"));
        }
        drop(db);
        if let Some(flag) = self.cancels.lock().unwrap().get(job_id) {
            flag.store(true, Ordering::Relaxed);
        }
        self.set_asset_status(&asset_id, "cancelled", Some("Cancelled"));
        self.set_job(job_id, "validating", "cancelled", 1.0, Some("Cancelled"));
        Ok(())
    }

    pub fn retry_job(&self, job_id: &str) -> Result<(), RpcError> {
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        let row: Option<(String, String, String, String, String)> = db.connection().query_row(
            "SELECT j.asset_id, j.state, a.project_id, a.original_path, a.original_filename FROM media_jobs j JOIN assets a ON a.id=j.asset_id WHERE j.id=?1",
            params![job_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        ).optional().map_err(|_| RpcError::internal("Query failed"))?;
        let Some((asset_id, state, _project_id, source, filename)) = row else {
            return Err(RpcError::invalid_input("Job not found"));
        };
        if state != "failed" && state != "cancelled" {
            return Err(RpcError::invalid_input(
                "Only failed or cancelled jobs can be retried",
            ));
        }
        drop(db);
        let mode: String = {
            let db = self.db.lock().unwrap();
            db.connection()
                .query_row(
                    "SELECT import_mode FROM assets WHERE id=?1",
                    params![asset_id],
                    |r| r.get(0),
                )
                .map_err(|_| RpcError::internal("Query failed"))?
        };
        self.set_asset_status(&asset_id, "queued", None);
        self.set_job(job_id, "queued", "queued", 0.0, None);
        let cancel = Arc::new(AtomicBool::new(false));
        self.cancels
            .lock()
            .unwrap()
            .insert(job_id.to_string(), cancel.clone());
        let worker = self.clone();
        let worker_job_id = job_id.to_string();
        std::thread::spawn(move || {
            worker.process_asset(
                &asset_id,
                &worker_job_id,
                Path::new(&source),
                &filename,
                &mode,
                cancel,
            );
        });
        Ok(())
    }

    pub fn relink_asset(&self, asset_id: &str, new_path: &str) -> Result<NativeAsset, RpcError> {
        let abs = fs::canonicalize(new_path)
            .map_err(|_| RpcError::invalid_input("Replacement file not found"))?;
        let meta = probe_media(&abs)?;
        let checksum = sha256_file(&abs)?;
        {
            let db = self
                .db
                .lock()
                .map_err(|_| RpcError::internal("Database lock poisoned"))?;
            db.connection().execute(
                "UPDATE assets SET original_path=?2, relative_path=?2, file_size=?3, checksum=?4, metadata_json=?5, processing_status='completed', error_code=NULL, thumbnail_path=NULL, proxy_path=NULL, waveform_path=NULL WHERE id=?1",
                params![asset_id, abs.to_string_lossy().to_string(), meta.size_bytes as i64, checksum, serde_json::to_string(&meta).unwrap_or_default()],
            ).map_err(|_| RpcError::internal("Cannot relink asset"))?;
        }
        self.list_assets(&self.asset_project_id(asset_id)?)?
            .into_iter()
            .find(|a| a.id == asset_id)
            .ok_or_else(|| RpcError::invalid_input("Asset not found"))
    }

    pub fn remove_asset(&self, asset_id: &str) -> Result<(), RpcError> {
        let (project_id, import_mode, relative_path, original_path, thumb, proxy, wave) = {
            let db = self
                .db
                .lock()
                .map_err(|_| RpcError::internal("Database lock poisoned"))?;
            db.connection().query_row(
                "SELECT project_id, import_mode, relative_path, original_path, thumbnail_path, proxy_path, waveform_path FROM assets WHERE id=?1",
                params![asset_id],
                |r| Ok((
                    r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?, r.get::<_, Option<String>>(5)?, r.get::<_, Option<String>>(6)?,
                )),
            ).optional().map_err(|_| RpcError::internal("Query failed"))?
            .ok_or_else(|| RpcError::invalid_input("Asset not found"))?
        };
        let root = self.project_root(&project_id)?;
        for path in [thumb, proxy, wave].into_iter().flatten() {
            let p = Path::new(&path);
            if p.exists() && p.starts_with(&root) {
                let _ = fs::remove_file(p);
            }
        }
        if import_mode == "copy" {
            let managed = root.join(&relative_path);
            if managed.exists() && managed.starts_with(&root) {
                let _ = fs::remove_file(managed);
            }
        }
        // Referenced originals are never deleted.
        let _ = original_path;
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        db.connection()
            .execute("DELETE FROM assets WHERE id=?1", params![asset_id])
            .map_err(|_| RpcError::internal("Cannot remove asset"))?;
        Ok(())
    }

    pub fn thumbnail_data(&self, asset_id: &str) -> Result<Option<String>, RpcError> {
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        let path: Option<String> = db
            .connection()
            .query_row(
                "SELECT thumbnail_path FROM assets WHERE id=?1",
                params![asset_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|_| RpcError::internal("Query failed"))?
            .flatten();
        let Some(path) = path else {
            return Ok(None);
        };
        let bytes = fs::read(&path).map_err(|_| RpcError::internal("Cannot read thumbnail"))?;
        Ok(Some(
            base64::engine::general_purpose::STANDARD.encode(bytes),
        ))
    }

    pub fn waveform_peaks(&self, asset_id: &str) -> Result<Option<Value>, RpcError> {
        let db = self
            .db
            .lock()
            .map_err(|_| RpcError::internal("Database lock poisoned"))?;
        let path: Option<String> = db
            .connection()
            .query_row(
                "SELECT waveform_path FROM assets WHERE id=?1",
                params![asset_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|_| RpcError::internal("Query failed"))?
            .flatten();
        let Some(path) = path else {
            return Ok(None);
        };
        let raw =
            fs::read_to_string(&path).map_err(|_| RpcError::internal("Cannot read waveform"))?;
        let peaks: Value =
            serde_json::from_str(&raw).map_err(|_| RpcError::internal("Invalid waveform cache"))?;
        Ok(Some(peaks))
    }
}
