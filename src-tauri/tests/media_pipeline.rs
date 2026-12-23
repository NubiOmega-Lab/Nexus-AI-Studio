use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::{Duration, Instant};

use nexus_core::db::Database;
use nexus_core::media::MediaService;
use nexus_core::process::{probe_media, run_with_timeout, ProcessError};

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "nexus-m2-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn make_fixtures(dir: &Path) -> (PathBuf, PathBuf, PathBuf, PathBuf) {
    let mp4 = dir.join("sample clip.mp4");
    let wav = dir.join("sample audio.wav");
    let png = dir.join("sample image.png");
    let corrupt = dir.join("corrupt.mp4");

    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=320x180:rate=30:duration=1",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1",
            "-shortest",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            mp4.to_str().unwrap(),
        ])
        .status()
        .unwrap();
    assert!(status.success(), "ffmpeg mp4 fixture");
    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1",
            "-ac",
            "1",
            "-ar",
            "44100",
            wav.to_str().unwrap(),
        ])
        .status()
        .unwrap();
    assert!(status.success(), "ffmpeg wav fixture");
    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=blue:size=64x64:duration=0.1",
            "-frames:v",
            "1",
            png.to_str().unwrap(),
        ])
        .status()
        .unwrap();
    assert!(status.success(), "ffmpeg png fixture");
    std::fs::write(&corrupt, b"this is not a valid mp4 container").unwrap();
    (mp4, wav, png, corrupt)
}

#[test]
fn ffprobe_extracts_real_metadata_and_rejects_corrupt_media() {
    let dir = temp_dir("probe");
    let (mp4, _, _, corrupt) = make_fixtures(&dir);
    let meta = probe_media(&mp4).unwrap();
    assert_eq!(meta.width, Some(320));
    assert_eq!(meta.height, Some(180));
    assert_eq!(meta.fps_num, Some(30));
    assert_eq!(meta.fps_den, Some(1));
    assert!(meta.video_codec.as_deref().unwrap_or("").contains("h264"));
    assert!(meta.duration_sec > 0.5 && meta.duration_sec < 2.0);
    assert!(meta.size_bytes > 0);
    assert!(probe_media(&corrupt).is_err());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn process_manager_enforces_timeout_and_reports_missing_binary() {
    let out = run_with_timeout("ffmpeg", &["-version"], 8, 32 * 1024, None).unwrap();
    assert!(out.stdout_len > 0);
    let missing = run_with_timeout("nexus_nonexistent_binary_xyz", &[], 5, 1024, None).unwrap_err();
    assert!(matches!(missing, ProcessError::MissingBinary));
    let timeout = run_with_timeout(
        "ffmpeg",
        &[
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=1280x720:rate=60:duration=120",
            "-c:v",
            "libx264",
            "-preset",
            "slow",
            "-f",
            "null",
            "-",
        ],
        1,
        4096,
        None,
    )
    .unwrap_err();
    assert!(matches!(timeout, ProcessError::Timeout));
    let cancel = Arc::new(AtomicBool::new(true));
    let cancelled = run_with_timeout("ffmpeg", &["-version"], 8, 4096, Some(&cancel)).unwrap_err();
    assert!(matches!(cancelled, ProcessError::Cancelled));
}

#[test]
fn batch_import_generates_thumbnail_proxy_waveform_and_isolates_corrupt_file() {
    let dir = temp_dir("batch");
    let fixtures = temp_dir("fixtures");
    let (mp4, wav, png, corrupt) = make_fixtures(&fixtures);
    let mut db = Database::open(&dir).unwrap();
    db.migrate().unwrap();
    let project = db.create_project("Media Batch", "{}").unwrap();
    let service = MediaService::new(Arc::new(std::sync::Mutex::new(db)));
    let job_ids = service
        .import_assets(
            &project.id,
            &[
                mp4.to_string_lossy().to_string(),
                wav.to_string_lossy().to_string(),
                png.to_string_lossy().to_string(),
                corrupt.to_string_lossy().to_string(),
            ],
            "copy",
        )
        .unwrap();
    assert_eq!(job_ids.len(), 4);

    let deadline = Instant::now() + Duration::from_secs(90);
    let assets = loop {
        let list = service.list_assets(&project.id).unwrap();
        if list
            .iter()
            .all(|a| a.processing_status == "completed" || a.processing_status == "failed")
        {
            break list;
        }
        assert!(
            Instant::now() < deadline,
            "media jobs did not finish in time"
        );
        std::thread::sleep(Duration::from_millis(250));
    };
    assert_eq!(assets.len(), 4);
    assert_eq!(
        assets
            .iter()
            .filter(|a| a.processing_status == "completed")
            .count(),
        3
    );
    assert_eq!(
        assets
            .iter()
            .filter(|a| a.processing_status == "failed")
            .count(),
        1
    );
    let video = assets
        .iter()
        .find(|a| a.original_filename.contains("sample clip"))
        .unwrap();
    assert!(video.thumbnail_path.is_some());
    assert!(video.proxy_path.is_some());
    assert_eq!(video.checksum.as_ref().unwrap().len(), 64);
    let audio = assets
        .iter()
        .find(|a| a.original_filename.contains("sample audio"))
        .unwrap();
    assert!(audio.waveform_path.is_some());
    let image = assets
        .iter()
        .find(|a| a.original_filename.contains("sample image"))
        .unwrap();
    assert_eq!(image.media_type, "image");
    assert!(image.thumbnail_path.is_some());
    assert!(image.proxy_path.is_none());
    // Original files were never modified or removed.
    assert!(mp4.is_file() && wav.is_file() && png.is_file());
    drop(service);
    std::fs::remove_dir_all(dir).unwrap();
    std::fs::remove_dir_all(fixtures).unwrap();
}

#[test]
fn reference_mode_detects_missing_media_and_relinks() {
    let dir = temp_dir("relink");
    let fixtures = temp_dir("ref-fixtures");
    let (mp4, _, _, _) = make_fixtures(&fixtures);
    let mut db = Database::open(&dir).unwrap();
    db.migrate().unwrap();
    let project = db.create_project("Reference Test", "{}").unwrap();
    let service = MediaService::new(Arc::new(std::sync::Mutex::new(db)));
    service
        .import_assets(
            &project.id,
            &[mp4.to_string_lossy().to_string()],
            "reference",
        )
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(60);
    let asset = loop {
        let list = service.list_assets(&project.id).unwrap();
        if let Some(a) = list.first() {
            if a.processing_status == "completed" || a.processing_status == "failed" {
                break a.clone();
            }
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(250));
    };
    assert_eq!(asset.processing_status, "completed");
    assert_eq!(asset.import_mode, "reference");
    assert!(!asset.missing);

    let moved = fixtures.join("moved clip.mp4");
    std::fs::rename(&mp4, &moved).unwrap();
    let missing = service.list_assets(&project.id).unwrap();
    assert!(missing[0].missing);

    service
        .relink_asset(&asset.id, &moved.to_string_lossy())
        .unwrap();
    let relinked = service.list_assets(&project.id).unwrap();
    assert!(!relinked[0].missing);
    assert_eq!(relinked[0].checksum, asset.checksum);
    drop(service);
    std::fs::remove_dir_all(dir).unwrap();
    std::fs::remove_dir_all(fixtures).unwrap();
}
