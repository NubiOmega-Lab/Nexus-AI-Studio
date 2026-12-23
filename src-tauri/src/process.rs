use std::fs;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::ipc::RpcError;

#[derive(Debug)]
pub enum ProcessError {
    MissingBinary,
    Timeout,
    Cancelled,
    ProcessFailed { code: Option<i32>, stderr: String },
    Io,
}

impl std::fmt::Display for ProcessError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::MissingBinary => write!(f, "Required media binary is missing"),
            Self::Timeout => write!(f, "Media process timed out"),
            Self::Cancelled => write!(f, "Media process cancelled"),
            Self::ProcessFailed { code, .. } => write!(f, "Media process failed (code {:?})", code),
            Self::Io => write!(f, "Media process I/O error"),
        }
    }
}

impl std::error::Error for ProcessError {}

#[derive(Debug)]
pub struct ProcessOutput {
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub stdout_len: usize,
    pub stderr_len: usize,
}

fn read_bounded<R: Read>(mut reader: R, limit: usize) -> Vec<u8> {
    let mut out = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let remaining = limit.saturating_sub(out.len());
                out.extend_from_slice(&buf[..n.min(remaining)]);
            }
        }
    }
    out
}

/// Run an external binary with an argument vector only (never a shell string),
/// bounded stdout/stderr, timeout and cooperative cancellation.
pub fn run_with_timeout(
    program: &str,
    args: &[&str],
    timeout_secs: u64,
    max_output_bytes: usize,
    cancel: Option<&AtomicBool>,
) -> Result<ProcessOutput, ProcessError> {
    if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
        return Err(ProcessError::Cancelled);
    }
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| match err.kind() {
            std::io::ErrorKind::NotFound => ProcessError::MissingBinary,
            std::io::ErrorKind::PermissionDenied => ProcessError::ProcessFailed {
                code: None,
                stderr: String::new(),
            },
            _ => ProcessError::Io,
        })?;
    let stdout = child.stdout.take().ok_or(ProcessError::Io)?;
    let stderr = child.stderr.take().ok_or(ProcessError::Io)?;
    let limit = max_output_bytes.max(1024);
    let out_thread = std::thread::spawn(move || read_bounded(stdout, limit));
    let err_thread = std::thread::spawn(move || read_bounded(stderr, limit));

    let started = Instant::now();
    let timeout = Duration::from_secs(timeout_secs.max(1));
    let status = loop {
        if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(ProcessError::Cancelled);
        }
        if let Some(status) = child.try_wait().map_err(|_| ProcessError::Io)? {
            break status;
        }
        if started.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err(ProcessError::Timeout);
        }
        std::thread::sleep(Duration::from_millis(80));
    };
    let stdout = out_thread.join().unwrap_or_default();
    let stderr = err_thread.join().unwrap_or_default();
    if !status.success() {
        let preview = String::from_utf8_lossy(&stderr[..stderr.len().min(2048)]).to_string();
        return Err(ProcessError::ProcessFailed {
            code: status.code(),
            stderr: preview,
        });
    }
    Ok(ProcessOutput {
        stdout_len: stdout.len(),
        stderr_len: stderr.len(),
        stdout,
        stderr,
    })
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct MediaMetadata {
    pub container_format: Option<String>,
    pub duration_sec: f64,
    pub size_bytes: u64,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub pix_fmt: Option<String>,
    pub fps_num: Option<i64>,
    pub fps_den: Option<i64>,
    pub sample_rate: Option<i64>,
    pub channels: Option<i64>,
    pub stream_count: usize,
}

#[derive(Deserialize)]
struct FfprobeStream {
    codec_type: Option<String>,
    codec_name: Option<String>,
    width: Option<i64>,
    height: Option<i64>,
    pix_fmt: Option<String>,
    r_frame_rate: Option<String>,
    avg_frame_rate: Option<String>,
    sample_rate: Option<String>,
    channels: Option<i64>,
}

#[derive(Default, Deserialize)]
struct FfprobeFormat {
    format_name: Option<String>,
    duration: Option<String>,
    size: Option<String>,
}

#[derive(Deserialize)]
struct FfprobeRoot {
    format: Option<FfprobeFormat>,
    streams: Option<Vec<FfprobeStream>>,
}

fn parse_rational(rate: Option<&str>) -> Option<(i64, i64)> {
    let raw = rate?;
    let (num, den) = raw.split_once('/')?;
    let n = num.parse::<i64>().ok()?;
    let d = den.parse::<i64>().ok()?;
    if n > 0 && d > 0 {
        Some((n, d))
    } else {
        None
    }
}

pub fn probe_media(path: &Path) -> Result<MediaMetadata, RpcError> {
    let abs =
        fs::canonicalize(path).map_err(|_| RpcError::invalid_input("Media file not found"))?;
    if !abs.is_file() {
        return Err(RpcError::invalid_input("Path is not a regular file"));
    }
    let path_str = abs.to_string_lossy().to_string();
    let args = [
        "-v", "error",
        "-show_entries", "format=format_name,duration,size:stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,sample_rate,channels",
        "-of", "json",
        &path_str,
    ];
    let output = run_with_timeout("ffprobe", &args, 20, 512 * 1024, None)
        .map_err(|e| RpcError::internal(&e.to_string()))?;
    let root: FfprobeRoot = serde_json::from_slice(&output.stdout)
        .map_err(|_| RpcError::invalid_input("Unsupported or malformed media"))?;
    let streams = root.streams.unwrap_or_default();
    if streams.is_empty() {
        return Err(RpcError::invalid_input(
            "Media contains no readable streams",
        ));
    }
    let format = root.format.unwrap_or_default();
    let mut meta = MediaMetadata {
        container_format: format.format_name,
        duration_sec: format
            .duration
            .as_deref()
            .and_then(|s| s.parse().ok())
            .unwrap_or(0.0),
        size_bytes: format
            .size
            .as_deref()
            .and_then(|s| s.parse().ok())
            .unwrap_or(0),
        stream_count: streams.len(),
        ..Default::default()
    };
    if meta.size_bytes == 0 {
        meta.size_bytes = fs::metadata(&abs).map(|m| m.len()).unwrap_or(0);
    }
    for stream in streams {
        match stream.codec_type.as_deref() {
            Some("video") => {
                meta.video_codec = stream.codec_name;
                meta.width = stream.width;
                meta.height = stream.height;
                meta.pix_fmt = stream.pix_fmt;
                let (n, d) = parse_rational(stream.r_frame_rate.as_deref())
                    .or_else(|| parse_rational(stream.avg_frame_rate.as_deref()))
                    .unwrap_or((0, 0));
                meta.fps_num = Some(n);
                meta.fps_den = Some(d);
            }
            Some("audio") => {
                meta.audio_codec = stream.codec_name;
                meta.sample_rate = stream.sample_rate.as_deref().and_then(|s| s.parse().ok());
                meta.channels = stream.channels;
            }
            _ => {}
        }
    }
    if meta.video_codec.is_none() && meta.audio_codec.is_none() {
        return Err(RpcError::invalid_input("Unsupported media codec"));
    }
    Ok(meta)
}
