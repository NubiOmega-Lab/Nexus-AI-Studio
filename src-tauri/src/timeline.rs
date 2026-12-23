//! M3 native timeline domain model and contract validator (slice M3.1).
//!
//! Pure, I/O-free port of the normative contract in
//! `docs/TIMELINE_CONTRACT.md`, `schemas/timeline-*.schema.json` and
//! `src/services/timelineContracts.ts`. Accept/reject semantics, error codes
//! and validation precedence mirror the TypeScript validator so the shared
//! fixtures (`tests/fixtures/timeline-contract-fixtures.json`) produce
//! identical results in both layers.
//!
//! Canonical time is integer ticks defined by the sequence rational FPS:
//! `ticks_per_second = fps_num`, `ticks_per_frame = fps_den`. Source ranges
//! are source-media ticks (inclusive in, end-exclusive out); durations and
//! timeline positions are canonical sequence ticks. All conversion uses
//! `i128` intermediates and rejects results above the shared ceiling.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::ipc::RpcError;

pub const TIMELINE_SCHEMA_VERSION: &str = "1.0";
/// Shared integer ceiling: Number.MAX_SAFE_INTEGER (2^53 - 1).
pub const CONTRACT_MAX_INTEGER: i64 = 9_007_199_254_740_991;
pub const MAX_TICK: i64 = CONTRACT_MAX_INTEGER;
pub const MAX_FPS_NUM: i64 = 240_000;
pub const MAX_FPS_DEN: i64 = 100_000;
pub const MAX_FPS_RATIO: i64 = 240;
pub const MAX_COORD: f64 = 1_000_000_000.0;
pub const MAX_SCALE: f64 = 100.0;
pub const MAX_VOLUME: f64 = 4.0;
pub const MAX_TEXT_LENGTH: usize = 500;
pub const MAX_NAME_LENGTH: usize = 80;
pub const MAX_AFFECTED_IDS: usize = 5000;
pub const EFFECT_REGISTRY_VERSION: &str = "1";
pub const SNAPSHOT_MAX_TRACKS: usize = 64;
pub const SNAPSHOT_MAX_CLIPS_PER_PAGE: usize = 2000;
pub const SNAPSHOT_MAX_ITEMS_PER_PAGE: usize = 5000;
pub const SNAPSHOT_MAX_PAGE_BYTES: usize = 4 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Structured errors (contract §5.8, §7, §8.1, §9, §11)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TimelineErrorCode {
    InvalidSchemaVersion,
    InvalidCorrelationId,
    InvalidRevision,
    UnsupportedCommand,
    UnknownProperty,
    InvalidId,
    InvalidTick,
    UnalignedTick,
    InvalidRationalFps,
    InvalidRange,
    InvalidPayload,
    UnsupportedEffect,
    UnsupportedTransition,
    TrackLocked,
    ClipNotFound,
    AssetNotFound,
    PermissionDenied,
    ConstraintViolation,
    SequenceNotFound,
    RevisionUnavailable,
    UnsupportedSnapshotSchemaVersion,
    SnapshotTooLarge,
    UnsupportedHistoryVersion,
    AssetMissing,
    ProxyNotReady,
    MediaCorrupt,
    UnsupportedCodec,
    InvalidTimestamp,
    Internal,
}

impl TimelineErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidSchemaVersion => "InvalidSchemaVersion",
            Self::InvalidCorrelationId => "InvalidCorrelationId",
            Self::InvalidRevision => "InvalidRevision",
            Self::UnsupportedCommand => "UnsupportedCommand",
            Self::UnknownProperty => "UnknownProperty",
            Self::InvalidId => "InvalidId",
            Self::InvalidTick => "InvalidTick",
            Self::UnalignedTick => "UnalignedTick",
            Self::InvalidRationalFps => "InvalidRationalFps",
            Self::InvalidRange => "InvalidRange",
            Self::InvalidPayload => "InvalidPayload",
            Self::UnsupportedEffect => "UnsupportedEffect",
            Self::UnsupportedTransition => "UnsupportedTransition",
            Self::TrackLocked => "TrackLocked",
            Self::ClipNotFound => "ClipNotFound",
            Self::AssetNotFound => "AssetNotFound",
            Self::PermissionDenied => "PermissionDenied",
            Self::ConstraintViolation => "ConstraintViolation",
            Self::SequenceNotFound => "SequenceNotFound",
            Self::RevisionUnavailable => "RevisionUnavailable",
            Self::UnsupportedSnapshotSchemaVersion => "UnsupportedSnapshotSchemaVersion",
            Self::SnapshotTooLarge => "SnapshotTooLarge",
            Self::UnsupportedHistoryVersion => "UnsupportedHistoryVersion",
            Self::AssetMissing => "AssetMissing",
            Self::ProxyNotReady => "ProxyNotReady",
            Self::MediaCorrupt => "MediaCorrupt",
            Self::UnsupportedCodec => "UnsupportedCodec",
            Self::InvalidTimestamp => "InvalidTimestamp",
            Self::Internal => "Internal",
        }
    }

    /// Fixed per contract §8.1/§9: revision/lock conflicts are retryable
    /// after re-read/unlock; validation and constraint failures are not.
    pub fn retryable(self) -> bool {
        matches!(
            self,
            Self::InvalidRevision | Self::TrackLocked | Self::ProxyNotReady
        )
    }
}

/// Structured contract error (contract §8.1). `message` is static safe text:
/// no filesystem paths, secrets or interpolated identifiers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TimelineError {
    pub code: TimelineErrorCode,
    pub message: String,
    pub retryable: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub correlation_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sequence_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<i64>,
}

impl TimelineError {
    pub fn new(code: TimelineErrorCode, message: &str) -> Self {
        Self {
            code,
            message: message.chars().take(240).collect(),
            retryable: code.retryable(),
            correlation_id: None,
            sequence_id: None,
            asset_id: None,
            revision: None,
        }
    }

    pub fn with_correlation(mut self, correlation_id: &str) -> Self {
        self.correlation_id = Some(correlation_id.to_string());
        self
    }

    pub fn with_sequence(mut self, sequence_id: &str, revision: Option<i64>) -> Self {
        self.sequence_id = Some(sequence_id.to_string());
        self.revision = revision;
        self
    }

    /// Map to the legacy IPC error shape (code preserved) for surfaces that
    /// cannot carry the structured shape yet.
    pub fn to_rpc_error(&self) -> RpcError {
        RpcError {
            code: self.code.as_str().to_string(),
            message: self.message.clone(),
        }
    }
}

impl std::fmt::Display for TimelineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code.as_str(), self.message)
    }
}

impl std::error::Error for TimelineError {}

type Result<T> = std::result::Result<T, TimelineError>;

fn err<T>(code: TimelineErrorCode, message: &str) -> Result<T> {
    Err(TimelineError::new(code, message))
}

// ---------------------------------------------------------------------------
// Rational FPS and tick conversion (contract §1, §3)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RationalFps {
    pub fps_num: i64,
    pub fps_den: i64,
}

impl RationalFps {
    pub fn new(fps_num: i64, fps_den: i64) -> Result<Self> {
        let fps = Self { fps_num, fps_den };
        if fps.is_valid() {
            Ok(fps)
        } else {
            err(
                TimelineErrorCode::InvalidRationalFps,
                "fps_num/fps_den must be positive rationals within contract bounds",
            )
        }
    }

    pub fn is_valid(self) -> bool {
        self.fps_num > 0
            && self.fps_den > 0
            && self.fps_num <= MAX_FPS_NUM
            && self.fps_den <= MAX_FPS_DEN
            // ratio <= 240 without floating point
            && (self.fps_num as i128) <= MAX_FPS_RATIO as i128 * self.fps_den as i128
    }

    pub fn ticks_per_second(self) -> i64 {
        self.fps_num
    }

    pub fn ticks_per_frame(self) -> i64 {
        self.fps_den
    }
}

fn check_tick(value: i64) -> Result<i64> {
    if (0..=MAX_TICK).contains(&value) {
        Ok(value)
    } else {
        err(
            TimelineErrorCode::InvalidTick,
            "tick must be a non-negative integer within the shared ceiling",
        )
    }
}

pub fn frame_to_tick(frame: i64, fps: RationalFps) -> Result<i64> {
    if !(0..=CONTRACT_MAX_INTEGER).contains(&frame) {
        return err(TimelineErrorCode::InvalidTick, "frame out of range");
    }
    let fps = RationalFps::new(fps.fps_num, fps.fps_den)?;
    let tick = frame as i128 * fps.fps_den as i128;
    if tick > MAX_TICK as i128 {
        return err(
            TimelineErrorCode::InvalidRange,
            "frame tick overflow exceeds the shared integer ceiling",
        );
    }
    Ok(tick as i64)
}

pub fn tick_to_frame(tick: i64, fps: RationalFps) -> Result<i64> {
    let tick = check_tick(tick)?;
    let fps = RationalFps::new(fps.fps_num, fps.fps_den)?;
    if tick % fps.fps_den != 0 {
        return err(
            TimelineErrorCode::UnalignedTick,
            "tick is not on a frame boundary",
        );
    }
    Ok(tick / fps.fps_den)
}

/// Source-media duration: in inclusive, out end-exclusive, both in
/// source-media ticks. Not the canonical `duration_ticks` across FPS.
pub fn source_duration_ticks(source_in_tick: i64, source_out_tick: i64) -> Result<i64> {
    check_tick(source_in_tick)?;
    check_tick(source_out_tick)?;
    if source_out_tick <= source_in_tick {
        return err(
            TimelineErrorCode::InvalidRange,
            "source_out_tick must exceed source_in_tick (end-exclusive)",
        );
    }
    Ok(source_out_tick - source_in_tick)
}

/// Convert a source-media tick to canonical sequence ticks: exact rational
/// arithmetic with `i128` intermediates, truncating (floor) to the preceding
/// sequence frame boundary. Overflow beyond the shared ceiling is rejected.
pub fn convert_source_tick_to_sequence_tick(
    source_tick: i64,
    source_fps: RationalFps,
    sequence_fps: RationalFps,
) -> Result<i64> {
    let source_tick = check_tick(source_tick)?;
    let source_fps = RationalFps::new(source_fps.fps_num, source_fps.fps_den)?;
    let sequence_fps = RationalFps::new(sequence_fps.fps_num, sequence_fps.fps_den)?;
    // seq_tick = floor(source_tick * fps_num_seq * fps_den_src
    //                  / (fps_den_seq * fps_num_src))
    let numerator = source_tick as i128 * sequence_fps.fps_num as i128 * source_fps.fps_den as i128;
    let denominator = sequence_fps.fps_den as i128 * source_fps.fps_num as i128;
    let converted = numerator / denominator;
    let frame = sequence_fps.fps_den as i128;
    let aligned = (converted / frame) * frame;
    if aligned > MAX_TICK as i128 {
        return err(
            TimelineErrorCode::InvalidRange,
            "converted tick overflow exceeds the shared integer ceiling",
        );
    }
    Ok(aligned as i64)
}

/// Canonical duration of a source range: converted endpoints difference.
pub fn canonical_duration_ticks(
    source_in_tick: i64,
    source_out_tick: i64,
    source_fps: RationalFps,
    sequence_fps: RationalFps,
) -> Result<i64> {
    source_duration_ticks(source_in_tick, source_out_tick)?;
    let start = convert_source_tick_to_sequence_tick(source_in_tick, source_fps, sequence_fps)?;
    let end = convert_source_tick_to_sequence_tick(source_out_tick, source_fps, sequence_fps)?;
    let duration = end - start;
    if duration <= 0 {
        return err(
            TimelineErrorCode::InvalidRange,
            "source range converts to zero canonical sequence frames",
        );
    }
    Ok(duration)
}

// ---------------------------------------------------------------------------
// Domain model (snapshot shapes, contract §5/§7)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrackKind {
    Video,
    Audio,
    Overlay,
    Text,
}

impl TrackKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Video => "video",
            Self::Audio => "audio",
            Self::Overlay => "overlay",
            Self::Text => "text",
        }
    }

    pub fn parse_contract(value: &str) -> Option<Self> {
        match value {
            "video" => Some(Self::Video),
            "audio" => Some(Self::Audio),
            "overlay" => Some(Self::Overlay),
            "text" => Some(Self::Text),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EffectType {
    Brightness,
    Contrast,
    Saturation,
    Blur,
    Grayscale,
    Sharpen,
    Vignette,
}

impl EffectType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Brightness => "brightness",
            Self::Contrast => "contrast",
            Self::Saturation => "saturation",
            Self::Blur => "blur",
            Self::Grayscale => "grayscale",
            Self::Sharpen => "sharpen",
            Self::Vignette => "vignette",
        }
    }

    pub fn parse_contract(value: &str) -> Option<Self> {
        match value {
            "brightness" => Some(Self::Brightness),
            "contrast" => Some(Self::Contrast),
            "saturation" => Some(Self::Saturation),
            "blur" => Some(Self::Blur),
            "grayscale" => Some(Self::Grayscale),
            "sharpen" => Some(Self::Sharpen),
            "vignette" => Some(Self::Vignette),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EffectPreset {
    Default,
    Soft,
    Strong,
}

impl EffectPreset {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::Soft => "soft",
            Self::Strong => "strong",
        }
    }

    pub fn parse_contract(value: &str) -> Option<Self> {
        match value {
            "default" => Some(Self::Default),
            "soft" => Some(Self::Soft),
            "strong" => Some(Self::Strong),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransitionType {
    CrossDissolve,
    DipToBlack,
    WipeLeft,
    Slide,
    Cut,
}

impl TransitionType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::CrossDissolve => "cross_dissolve",
            Self::DipToBlack => "dip_to_black",
            Self::WipeLeft => "wipe_left",
            Self::Slide => "slide",
            Self::Cut => "cut",
        }
    }

    pub fn parse_contract(value: &str) -> Option<Self> {
        match value {
            "cross_dissolve" => Some(Self::CrossDissolve),
            "dip_to_black" => Some(Self::DipToBlack),
            "wipe_left" => Some(Self::WipeLeft),
            "slide" => Some(Self::Slide),
            "cut" => Some(Self::Cut),
            _ => None,
        }
    }
}

/// Materialized transform (snapshot form: all fields present).
/// Sequence pixels, top-left origin, uniform scale, linear opacity,
/// rotation in degrees clockwise.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transform {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub opacity: f64,
    pub rotation: f64,
}

impl Default for Transform {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            scale: 1.0,
            opacity: 1.0,
            rotation: 0.0,
        }
    }
}

impl Transform {
    pub fn validate(&self) -> Result<()> {
        validate_transform_values(
            Some(self.x),
            Some(self.y),
            Some(self.scale),
            Some(self.opacity),
            Some(self.rotation),
        )
    }

    /// Apply a `SetTransform` patch; omitted fields are unchanged.
    pub fn apply_patch(&mut self, patch: &TransformPatch) {
        if let Some(v) = patch.x {
            self.x = v;
        }
        if let Some(v) = patch.y {
            self.y = v;
        }
        if let Some(v) = patch.scale {
            self.scale = v;
        }
        if let Some(v) = patch.opacity {
            self.opacity = v;
        }
        if let Some(v) = patch.rotation {
            self.rotation = v;
        }
    }
}

/// Partial transform as sent by `SetTransform` (empty object = valid no-op).
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TransformPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
}

impl TransformPatch {
    pub fn validate(&self) -> Result<()> {
        validate_transform_values(self.x, self.y, self.scale, self.opacity, self.rotation)
    }
}

fn finite_in(value: f64, min: f64, max: f64) -> bool {
    value.is_finite() && value >= min && value <= max
}

fn validate_transform_values(
    x: Option<f64>,
    y: Option<f64>,
    scale: Option<f64>,
    opacity: Option<f64>,
    rotation: Option<f64>,
) -> Result<()> {
    if let Some(v) = x {
        if !finite_in(v, -MAX_COORD, MAX_COORD) {
            return err(
                TimelineErrorCode::InvalidPayload,
                "transform.x out of range",
            );
        }
    }
    if let Some(v) = y {
        if !finite_in(v, -MAX_COORD, MAX_COORD) {
            return err(
                TimelineErrorCode::InvalidPayload,
                "transform.y out of range",
            );
        }
    }
    if let Some(v) = scale {
        if !v.is_finite() || v <= 0.0 || v > MAX_SCALE {
            return err(
                TimelineErrorCode::InvalidPayload,
                "transform.scale must be > 0 and finite",
            );
        }
    }
    if let Some(v) = opacity {
        if !finite_in(v, 0.0, 1.0) {
            return err(
                TimelineErrorCode::InvalidPayload,
                "transform.opacity must be in 0..1",
            );
        }
    }
    if let Some(v) = rotation {
        if !finite_in(v, -360.0, 360.0) {
            return err(
                TimelineErrorCode::InvalidPayload,
                "transform.rotation must be in -360..360 degrees",
            );
        }
    }
    Ok(())
}

/// Linear gain multiplier in [0, 4] (not dB). Default 1, 0 is silence.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Volume(pub f64);

impl Default for Volume {
    fn default() -> Self {
        Self(1.0)
    }
}

impl Volume {
    pub fn new(value: f64) -> Result<Self> {
        if finite_in(value, 0.0, MAX_VOLUME) {
            Ok(Self(value))
        } else {
            err(
                TimelineErrorCode::InvalidPayload,
                "volume must be a finite linear gain in 0..4",
            )
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EffectParameters {
    pub intensity: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<EffectPreset>,
}

impl EffectParameters {
    pub fn validate(&self) -> Result<()> {
        if finite_in(self.intensity, 0.0, 1.0) {
            Ok(())
        } else {
            err(
                TimelineErrorCode::InvalidPayload,
                "parameters.intensity is required and must be in 0..1",
            )
        }
    }
}

/// Snapshot sequence block (contract §7).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sequence {
    pub sequence_id: String,
    pub revision: i64,
    pub schema_version: String,
    pub width: i64,
    pub height: i64,
    pub fps_num: i64,
    pub fps_den: i64,
    pub ticks_per_second: i64,
    pub ticks_per_frame: i64,
    pub timebase: String,
}

impl Sequence {
    pub fn new(
        sequence_id: String,
        revision: i64,
        width: i64,
        height: i64,
        fps: RationalFps,
    ) -> Result<Self> {
        validate_id(&sequence_id)?;
        if !(0..=CONTRACT_MAX_INTEGER).contains(&revision) {
            return err(TimelineErrorCode::InvalidRevision, "revision out of range");
        }
        if !(1..=32768).contains(&width) || !(1..=32768).contains(&height) {
            return err(
                TimelineErrorCode::InvalidPayload,
                "sequence width/height must be in 1..32768",
            );
        }
        let fps = RationalFps::new(fps.fps_num, fps.fps_den)?;
        Ok(Self {
            sequence_id,
            revision,
            schema_version: TIMELINE_SCHEMA_VERSION.to_string(),
            width,
            height,
            fps_num: fps.fps_num,
            fps_den: fps.fps_den,
            ticks_per_second: fps.ticks_per_second(),
            ticks_per_frame: fps.ticks_per_frame(),
            timebase: "rational_frame_ticks".to_string(),
        })
    }

    pub fn fps(&self) -> RationalFps {
        RationalFps {
            fps_num: self.fps_num,
            fps_den: self.fps_den,
        }
    }

    pub fn snapshot_token(&self) -> String {
        format!("{}:r{}", self.sequence_id, self.revision)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Track {
    pub track_id: String,
    pub kind: TrackKind,
    pub name: String,
    pub order_index: i64,
    pub muted: bool,
    pub locked: bool,
}

impl Track {
    pub fn validate(&self) -> Result<()> {
        validate_id(&self.track_id)?;
        validate_name(&self.name)?;
        if !(0..=CONTRACT_MAX_INTEGER).contains(&self.order_index) {
            return err(
                TimelineErrorCode::InvalidPayload,
                "order_index must be a non-negative safe integer",
            );
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Clip {
    pub clip_id: String,
    pub track_id: String,
    pub asset_id: String,
    /// Canonical sequence ticks.
    pub timeline_start_tick: i64,
    /// Canonical sequence ticks: convert(source_out) - convert(source_in).
    pub duration_ticks: i64,
    /// Source-media ticks, inclusive.
    pub source_in_tick: i64,
    /// Source-media ticks, end-exclusive.
    pub source_out_tick: i64,
    /// Source-media FPS.
    pub fps_num: i64,
    pub fps_den: i64,
    pub transform: Transform,
    pub volume: Volume,
}

impl Clip {
    pub fn source_fps(&self) -> RationalFps {
        RationalFps {
            fps_num: self.fps_num,
            fps_den: self.fps_den,
        }
    }

    pub fn end_tick(&self) -> i128 {
        self.timeline_start_tick as i128 + self.duration_ticks as i128
    }

    /// Validate against the sequence timebase: alignment in both tick
    /// units and canonical duration consistency.
    pub fn validate(&self, sequence_fps: RationalFps) -> Result<()> {
        validate_id(&self.clip_id)?;
        validate_id(&self.track_id)?;
        validate_id(&self.asset_id)?;
        let sequence_fps = RationalFps::new(sequence_fps.fps_num, sequence_fps.fps_den)?;
        let source_fps = RationalFps::new(self.fps_num, self.fps_den)?;
        check_tick(self.timeline_start_tick)?;
        if self.timeline_start_tick % sequence_fps.fps_den != 0 {
            return err(
                TimelineErrorCode::UnalignedTick,
                "timeline_start_tick is not on a sequence frame boundary",
            );
        }
        check_tick(self.source_in_tick)?;
        check_tick(self.source_out_tick)?;
        if self.source_in_tick % source_fps.fps_den != 0
            || self.source_out_tick % source_fps.fps_den != 0
        {
            return err(
                TimelineErrorCode::UnalignedTick,
                "source ticks are not on a source frame boundary",
            );
        }
        let expected = canonical_duration_ticks(
            self.source_in_tick,
            self.source_out_tick,
            source_fps,
            sequence_fps,
        )?;
        if self.duration_ticks != expected {
            return err(
                TimelineErrorCode::InvalidRange,
                "duration_ticks must equal converted source endpoints difference",
            );
        }
        self.transform.validate()?;
        Volume::new(self.volume.0)?;
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TextItem {
    pub text_id: String,
    pub track_id: String,
    pub clip_id: String,
    pub text: String,
    pub timeline_start_tick: i64,
    pub duration_ticks: i64,
}

impl TextItem {
    pub fn validate(&self, sequence_fps: RationalFps) -> Result<()> {
        validate_id(&self.text_id)?;
        validate_id(&self.track_id)?;
        validate_id(&self.clip_id)?;
        validate_text(&self.text)?;
        validate_canonical_range(self.timeline_start_tick, self.duration_ticks, sequence_fps)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EffectItem {
    pub effect_id: String,
    pub clip_id: String,
    pub effect_type: EffectType,
    pub parameters: EffectParameters,
}

impl EffectItem {
    pub fn validate(&self) -> Result<()> {
        validate_id(&self.effect_id)?;
        validate_id(&self.clip_id)?;
        self.parameters.validate()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TransitionItem {
    pub transition_id: String,
    pub track_id: String,
    pub left_clip_id: String,
    pub right_clip_id: String,
    pub transition_type: TransitionType,
    pub duration_ticks: i64,
}

impl TransitionItem {
    pub fn validate(&self, sequence_fps: RationalFps) -> Result<()> {
        validate_id(&self.transition_id)?;
        validate_id(&self.track_id)?;
        validate_id(&self.left_clip_id)?;
        validate_id(&self.right_clip_id)?;
        if self.left_clip_id == self.right_clip_id {
            return err(
                TimelineErrorCode::ConstraintViolation,
                "transition clips must be distinct",
            );
        }
        let sequence_fps = RationalFps::new(sequence_fps.fps_num, sequence_fps.fps_den)?;
        check_tick(self.duration_ticks)?;
        if self.duration_ticks <= 0 {
            return err(
                TimelineErrorCode::InvalidRange,
                "duration_ticks must be positive",
            );
        }
        if self.duration_ticks % sequence_fps.fps_den != 0 {
            return err(
                TimelineErrorCode::UnalignedTick,
                "duration_ticks is not on a sequence frame boundary",
            );
        }
        Ok(())
    }
}

fn validate_canonical_range(start: i64, duration: i64, sequence_fps: RationalFps) -> Result<()> {
    let sequence_fps = RationalFps::new(sequence_fps.fps_num, sequence_fps.fps_den)?;
    check_tick(start)?;
    check_tick(duration)?;
    if duration <= 0 {
        return err(
            TimelineErrorCode::InvalidRange,
            "duration_ticks must be positive",
        );
    }
    if start % sequence_fps.fps_den != 0 || duration % sequence_fps.fps_den != 0 {
        return err(
            TimelineErrorCode::UnalignedTick,
            "tick is not on a sequence frame boundary",
        );
    }
    Ok(())
}

pub fn validate_id(value: &str) -> Result<()> {
    if is_valid_id(value) {
        Ok(())
    } else {
        err(TimelineErrorCode::InvalidId, "invalid identifier")
    }
}

/// `^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$`
pub fn is_valid_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() < 2 || bytes.len() > 64 {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
}

/// `^[A-Za-z0-9][A-Za-z0-9_.:-]{3,127}$`
pub fn is_valid_correlation_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() < 4 || bytes.len() > 128 {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'))
}

fn validate_name(value: &str) -> Result<()> {
    let len = value.chars().count();
    if (1..=MAX_NAME_LENGTH).contains(&len) {
        Ok(())
    } else {
        err(
            TimelineErrorCode::InvalidPayload,
            "name must be 1..80 Unicode characters",
        )
    }
}

fn validate_text(value: &str) -> Result<()> {
    let len = value.chars().count();
    if (1..=MAX_TEXT_LENGTH).contains(&len) {
        Ok(())
    } else {
        err(
            TimelineErrorCode::InvalidPayload,
            "text must be 1..500 Unicode characters",
        )
    }
}

// ---------------------------------------------------------------------------
// Snapshot (contract §7)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PageInfo {
    pub page_index: i64,
    pub page_size: i64,
    pub total_items: i64,
    pub total_pages: i64,
    pub has_more: bool,
    pub page_token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_page_token: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotPagination {
    pub clips: PageInfo,
    pub texts: PageInfo,
    pub effects: PageInfo,
    pub transitions: PageInfo,
}

/// Immutable snapshot page (ok response). Pagination is always present
/// (contract §7 prose; see plan blocker B5).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    pub schema_version: String,
    pub status: String,
    pub snapshot_token: String,
    pub sequence: Sequence,
    pub tracks: Vec<Track>,
    pub clips: Vec<Clip>,
    pub texts: Vec<TextItem>,
    pub effects: Vec<EffectItem>,
    pub transitions: Vec<TransitionItem>,
    pub pagination: SnapshotPagination,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotErrorResponse {
    pub schema_version: String,
    pub status: String,
    pub error: SnapshotErrorBody,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotErrorBody {
    pub code: String,
    pub message: String,
    pub retryable: bool,
    pub correlation_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sequence_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_pages: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_size: Option<i64>,
}

/// Parse a page token bound to one snapshot token + collection
/// (contract §7.1). Returns the cursor offset.
pub fn parse_page_token(page_token: &str, snapshot_token: &str, collection: &str) -> Result<i64> {
    let prefix = format!("{snapshot_token}:{collection}:");
    let cursor_text = page_token.strip_prefix(&prefix).ok_or_else(|| {
        TimelineError::new(
            TimelineErrorCode::InvalidRevision,
            "page token is not bound to this snapshot and collection",
        )
    })?;
    let valid_shape = !cursor_text.is_empty()
        && cursor_text.bytes().all(|b| b.is_ascii_digit())
        && (cursor_text == "0" || !cursor_text.starts_with('0'));
    if !valid_shape {
        return err(
            TimelineErrorCode::InvalidRevision,
            "page token cursor must be a non-negative decimal offset",
        );
    }
    let cursor: i128 = cursor_text.parse().map_err(|_| {
        TimelineError::new(
            TimelineErrorCode::InvalidRevision,
            "page token cursor exceeds the shared integer ceiling",
        )
    })?;
    if cursor > CONTRACT_MAX_INTEGER as i128 {
        return err(
            TimelineErrorCode::InvalidRevision,
            "page token cursor exceeds the shared integer ceiling",
        );
    }
    Ok(cursor as i64)
}

// ---------------------------------------------------------------------------
// Events (contract §8)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TimelineEventType {
    #[serde(rename = "timeline.command.applied")]
    CommandApplied,
    #[serde(rename = "timeline.command.rejected")]
    CommandRejected,
    #[serde(rename = "timeline.revision.changed")]
    RevisionChanged,
    #[serde(rename = "timeline.undo.applied")]
    UndoApplied,
    #[serde(rename = "timeline.redo.applied")]
    RedoApplied,
}

impl TimelineEventType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::CommandApplied => "timeline.command.applied",
            Self::CommandRejected => "timeline.command.rejected",
            Self::RevisionChanged => "timeline.revision.changed",
            Self::UndoApplied => "timeline.undo.applied",
            Self::RedoApplied => "timeline.redo.applied",
        }
    }

    pub fn parse_contract(value: &str) -> Option<Self> {
        match value {
            "timeline.command.applied" => Some(Self::CommandApplied),
            "timeline.command.rejected" => Some(Self::CommandRejected),
            "timeline.revision.changed" => Some(Self::RevisionChanged),
            "timeline.undo.applied" => Some(Self::UndoApplied),
            "timeline.redo.applied" => Some(Self::RedoApplied),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InvalidationScope {
    AffectedRanges,
    None,
    SequenceFull,
    AssetResolution,
    Unknown,
}

impl InvalidationScope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::AffectedRanges => "affected_ranges",
            Self::None => "none",
            Self::SequenceFull => "sequence_full",
            Self::AssetResolution => "asset_resolution",
            Self::Unknown => "unknown",
        }
    }

    pub fn parse_contract(value: &str) -> Option<Self> {
        match value {
            "affected_ranges" => Some(Self::AffectedRanges),
            "none" => Some(Self::None),
            "sequence_full" => Some(Self::SequenceFull),
            "asset_resolution" => Some(Self::AssetResolution),
            "unknown" => Some(Self::Unknown),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AffectedRange {
    /// Canonical sequence ticks, inclusive.
    pub start_tick: i64,
    /// Canonical sequence ticks, exclusive.
    pub end_tick: i64,
}

/// Typed timeline event. Optional fields follow the per-type schema;
/// `validate_event` enforces the invariants on untrusted JSON.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TimelineEvent {
    pub event_id: String,
    pub schema_version: String,
    pub event_type: TimelineEventType,
    pub timestamp: String,
    pub correlation_id: String,
    pub sequence_id: String,
    pub revision: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous_revision: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inverse_command_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_revision: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub actual_revision: Option<i64>,
    pub affected_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub affected_ranges: Option<Vec<AffectedRange>>,
    pub invalidation_scope: InvalidationScope,
}

/// Calendar-valid ISO-8601 UTC microsecond timestamp
/// (`YYYY-MM-DDTHH:MM:SS.ffffffZ`, real month lengths/leap years,
/// hour < 24, minute/second < 60; leap seconds rejected).
pub fn is_valid_event_timestamp(value: &str) -> bool {
    let b = value.as_bytes();
    if b.len() != 27
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
        || b[19] != b'.'
        || b[26] != b'Z'
    {
        return false;
    }
    let digits = |range: std::ops::Range<usize>| -> Option<i64> {
        let mut n: i64 = 0;
        for i in range {
            if !b[i].is_ascii_digit() {
                return None;
            }
            n = n * 10 + (b[i] - b'0') as i64;
        }
        Some(n)
    };
    let (Some(year), Some(month), Some(day), Some(hour), Some(min), Some(sec)) = (
        digits(0..4),
        digits(5..7),
        digits(8..10),
        digits(11..13),
        digits(14..16),
        digits(17..19),
    ) else {
        return false;
    };
    if digits(20..26).is_none() {
        return false;
    }
    if !(1..=12).contains(&month) || hour > 23 || min > 59 || sec > 59 {
        return false;
    }
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let days_in_month = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if leap {
                29
            } else {
                28
            }
        }
        _ => return false,
    };
    day >= 1 && day <= days_in_month
}

// ---------------------------------------------------------------------------
// Commands (contract §4/§5)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", deny_unknown_fields)]
pub enum TimelineCommand {
    CreateTrack {
        track_id: String,
        name: String,
        track_type: TrackKind,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        muted: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        locked: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        order_index: Option<i64>,
    },
    UpdateTrack {
        track_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        muted: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        locked: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        order_index: Option<i64>,
    },
    InsertClip {
        track_id: String,
        asset_id: String,
        timeline_start_tick: i64,
        source_in_tick: i64,
        source_out_tick: i64,
        fps_num: i64,
        fps_den: i64,
    },
    SplitClip {
        clip_id: String,
        at_tick: i64,
    },
    TrimClip {
        clip_id: String,
        timeline_start_tick: i64,
        duration_ticks: i64,
    },
    MoveClip {
        clip_id: String,
        timeline_start_tick: i64,
    },
    DeleteClip {
        clip_id: String,
    },
    SetTransform {
        clip_id: String,
        transform: TransformPatch,
    },
    SetVolume {
        clip_id: String,
        volume: Volume,
    },
    AddText {
        track_id: String,
        text: String,
        timeline_start_tick: i64,
        duration_ticks: i64,
    },
    AddEffect {
        clip_id: String,
        effect_type: EffectType,
        parameters: EffectParameters,
    },
    AddTransition {
        left_clip_id: String,
        right_clip_id: String,
        transition_type: TransitionType,
        duration_ticks: i64,
    },
}

impl TimelineCommand {
    pub fn command_type(&self) -> &'static str {
        match self {
            Self::CreateTrack { .. } => "CreateTrack",
            Self::UpdateTrack { .. } => "UpdateTrack",
            Self::InsertClip { .. } => "InsertClip",
            Self::SplitClip { .. } => "SplitClip",
            Self::TrimClip { .. } => "TrimClip",
            Self::MoveClip { .. } => "MoveClip",
            Self::DeleteClip { .. } => "DeleteClip",
            Self::SetTransform { .. } => "SetTransform",
            Self::SetVolume { .. } => "SetVolume",
            Self::AddText { .. } => "AddText",
            Self::AddEffect { .. } => "AddEffect",
            Self::AddTransition { .. } => "AddTransition",
        }
    }
}

pub const ALLOWED_COMMANDS: [&str; 12] = [
    "CreateTrack",
    "UpdateTrack",
    "InsertClip",
    "SplitClip",
    "TrimClip",
    "MoveClip",
    "DeleteClip",
    "SetTransform",
    "SetVolume",
    "AddText",
    "AddEffect",
    "AddTransition",
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CommandEnvelope {
    pub schema_version: String,
    pub correlation_id: String,
    pub expected_revision: i64,
    pub command: TimelineCommand,
}

/// Runtime context for envelope validation (mirrors TS ValidationContext).
#[derive(Debug, Clone, Default)]
pub struct ValidationContext {
    pub timebase: Option<RationalFps>,
    pub current_revision: Option<i64>,
    /// Asset duration in source-media ticks, bounding `source_out_tick`.
    pub asset_source_duration_ticks: Option<i64>,
}

// ---------------------------------------------------------------------------
// JSON value helpers mirroring TS numeric semantics
// ---------------------------------------------------------------------------

/// Integer within the shared ceiling. Accepts JSON integers and
/// integer-valued numbers (e.g. `1001.0`), like JS `Number.isSafeInteger`
/// and JSON Schema `integer`.
fn as_contract_int(value: &Value) -> Option<i64> {
    if let Some(n) = value.as_i64() {
        if n.abs() <= CONTRACT_MAX_INTEGER {
            return Some(n);
        }
        return None;
    }
    if let Some(n) = value.as_u64() {
        if n <= CONTRACT_MAX_INTEGER as u64 {
            return Some(n as i64);
        }
        return None;
    }
    let f = value.as_f64()?;
    if f.is_finite() && f.fract() == 0.0 && f.abs() <= CONTRACT_MAX_INTEGER as f64 {
        Some(f as i64)
    } else {
        None
    }
}

fn as_tick(value: &Value) -> Option<i64> {
    as_contract_int(value).filter(|n| *n >= 0)
}

fn as_finite_in(value: &Value, min: f64, max: f64) -> bool {
    value.as_f64().is_some_and(|f| finite_in(f, min, max))
}

struct CommandSpec {
    required: &'static [&'static str],
    allowed: &'static [&'static str],
}

fn command_spec(command_type: &str) -> Option<CommandSpec> {
    let spec = match command_type {
        "CreateTrack" => CommandSpec {
            required: &["type", "track_id", "name", "track_type"],
            allowed: &[
                "type",
                "track_id",
                "name",
                "track_type",
                "muted",
                "locked",
                "order_index",
            ],
        },
        "UpdateTrack" => CommandSpec {
            required: &["type", "track_id"],
            allowed: &["type", "track_id", "name", "muted", "locked", "order_index"],
        },
        "InsertClip" => CommandSpec {
            required: &[
                "type",
                "track_id",
                "asset_id",
                "timeline_start_tick",
                "source_in_tick",
                "source_out_tick",
                "fps_num",
                "fps_den",
            ],
            allowed: &[
                "type",
                "track_id",
                "asset_id",
                "timeline_start_tick",
                "source_in_tick",
                "source_out_tick",
                "fps_num",
                "fps_den",
            ],
        },
        "SplitClip" => CommandSpec {
            required: &["type", "clip_id", "at_tick"],
            allowed: &["type", "clip_id", "at_tick"],
        },
        "TrimClip" => CommandSpec {
            required: &["type", "clip_id", "timeline_start_tick", "duration_ticks"],
            allowed: &["type", "clip_id", "timeline_start_tick", "duration_ticks"],
        },
        "MoveClip" => CommandSpec {
            required: &["type", "clip_id", "timeline_start_tick"],
            allowed: &["type", "clip_id", "timeline_start_tick"],
        },
        "DeleteClip" => CommandSpec {
            required: &["type", "clip_id"],
            allowed: &["type", "clip_id"],
        },
        "SetTransform" => CommandSpec {
            required: &["type", "clip_id", "transform"],
            allowed: &["type", "clip_id", "transform"],
        },
        "SetVolume" => CommandSpec {
            required: &["type", "clip_id", "volume"],
            allowed: &["type", "clip_id", "volume"],
        },
        "AddText" => CommandSpec {
            required: &[
                "type",
                "track_id",
                "text",
                "timeline_start_tick",
                "duration_ticks",
            ],
            allowed: &[
                "type",
                "track_id",
                "text",
                "timeline_start_tick",
                "duration_ticks",
            ],
        },
        "AddEffect" => CommandSpec {
            required: &["type", "clip_id", "effect_type", "parameters"],
            allowed: &["type", "clip_id", "effect_type", "parameters"],
        },
        "AddTransition" => CommandSpec {
            required: &[
                "type",
                "left_clip_id",
                "right_clip_id",
                "transition_type",
                "duration_ticks",
            ],
            allowed: &[
                "type",
                "left_clip_id",
                "right_clip_id",
                "transition_type",
                "duration_ticks",
            ],
        },
        _ => return None,
    };
    Some(spec)
}

const ID_FIELDS: [&str; 5] = [
    "track_id",
    "clip_id",
    "asset_id",
    "left_clip_id",
    "right_clip_id",
];
const TICK_FIELDS: [&str; 5] = [
    "at_tick",
    "timeline_start_tick",
    "source_in_tick",
    "source_out_tick",
    "duration_ticks",
];
const SEQUENCE_TICK_FIELDS: [&str; 3] = ["at_tick", "timeline_start_tick", "duration_ticks"];
const SOURCE_TICK_FIELDS: [&str; 2] = ["source_in_tick", "source_out_tick"];
const BOOL_FIELDS: [&str; 2] = ["muted", "locked"];
const TRANSFORM_KEYS: [&str; 5] = ["x", "y", "scale", "opacity", "rotation"];
const PARAMETER_KEYS: [&str; 2] = ["intensity", "preset"];
const ENVELOPE_KEYS: [&str; 4] = [
    "schema_version",
    "correlation_id",
    "expected_revision",
    "command",
];

/// Validate an untrusted command envelope JSON value and decode it into the
/// typed model. Validation order and error codes mirror
/// `validateCommandEnvelope` in `src/services/timelineContracts.ts`.
pub fn validate_command_envelope(
    envelope: &Value,
    context: &ValidationContext,
) -> Result<CommandEnvelope> {
    let Some(env) = envelope.as_object() else {
        return err(
            TimelineErrorCode::InvalidPayload,
            "Envelope must be an object",
        );
    };
    for key in env.keys() {
        if !ENVELOPE_KEYS.contains(&key.as_str()) {
            return err(
                TimelineErrorCode::UnknownProperty,
                "Unknown envelope property",
            );
        }
    }
    if env.get("schema_version").and_then(Value::as_str) != Some(TIMELINE_SCHEMA_VERSION) {
        return err(
            TimelineErrorCode::InvalidSchemaVersion,
            "Unsupported schema version",
        );
    }
    let correlation_id = env.get("correlation_id").and_then(Value::as_str);
    if !correlation_id.is_some_and(is_valid_correlation_id) {
        return err(
            TimelineErrorCode::InvalidCorrelationId,
            "Invalid correlation_id",
        );
    }
    let expected_revision = env
        .get("expected_revision")
        .and_then(as_contract_int)
        .filter(|n| *n >= 0);
    let Some(expected_revision) = expected_revision else {
        return err(
            TimelineErrorCode::InvalidRevision,
            "expected_revision must be a non-negative safe integer",
        );
    };
    if let Some(current) = context.current_revision {
        if expected_revision != current {
            return err(TimelineErrorCode::InvalidRevision, "Stale revision");
        }
    }

    let Some(cmd) = env.get("command").and_then(Value::as_object) else {
        return err(
            TimelineErrorCode::InvalidPayload,
            "command must be a typed object",
        );
    };
    let Some(command_type) = cmd.get("type").and_then(Value::as_str) else {
        return err(
            TimelineErrorCode::InvalidPayload,
            "command must be a typed object",
        );
    };
    let Some(spec) = command_spec(command_type) else {
        return err(
            TimelineErrorCode::UnsupportedCommand,
            "Command type not in allowlist",
        );
    };
    for key in cmd.keys() {
        if !spec.allowed.contains(&key.as_str()) {
            return err(
                TimelineErrorCode::UnknownProperty,
                "Unknown command property",
            );
        }
    }
    for key in spec.required {
        match cmd.get(*key) {
            None | Some(Value::Null) => {
                return err(
                    TimelineErrorCode::InvalidPayload,
                    "command is missing a required property",
                );
            }
            _ => {}
        }
    }
    for key in ID_FIELDS {
        if let Some(value) = cmd.get(key) {
            if !value.as_str().is_some_and(is_valid_id) {
                return err(TimelineErrorCode::InvalidId, "Invalid identifier field");
            }
        }
    }
    // The rational timebase is validated BEFORE any alignment modulo: an
    // invalid timebase (e.g. fps_den = 0) must never reach a `% fps_den`.
    if let Some(timebase) = context.timebase {
        if !timebase.is_valid() {
            return err(
                TimelineErrorCode::InvalidRationalFps,
                "sequence timebase is not a valid rational FPS",
            );
        }
    }
    for key in TICK_FIELDS {
        if let Some(value) = cmd.get(key) {
            if as_tick(value).is_none() {
                return err(
                    TimelineErrorCode::InvalidTick,
                    "tick field must be a non-negative safe integer tick",
                );
            }
        }
    }
    if let Some(timebase) = context.timebase {
        for key in SEQUENCE_TICK_FIELDS {
            if let Some(value) = cmd.get(key) {
                let tick = as_tick(value).unwrap_or(0);
                if tick % timebase.fps_den != 0 {
                    return err(
                        TimelineErrorCode::UnalignedTick,
                        "tick is not on a sequence frame boundary",
                    );
                }
            }
        }
    }
    // Source ticks align to the SOURCE frame boundary; guarded by source
    // FPS validity here, FPS itself is rejected below (TS order).
    let source_fps = match (cmd.get("fps_num"), cmd.get("fps_den")) {
        (Some(n), Some(d)) => match (as_contract_int(n), as_contract_int(d)) {
            (Some(fps_num), Some(fps_den)) => Some(RationalFps { fps_num, fps_den }),
            _ => None,
        },
        _ => None,
    };
    if let Some(fps) = source_fps {
        if fps.is_valid() {
            for key in SOURCE_TICK_FIELDS {
                if let Some(value) = cmd.get(key) {
                    let tick = as_tick(value).unwrap_or(0);
                    if tick % fps.fps_den != 0 {
                        return err(
                            TimelineErrorCode::UnalignedTick,
                            "tick is not on a source frame boundary",
                        );
                    }
                }
            }
        }
    }
    for key in BOOL_FIELDS {
        if let Some(value) = cmd.get(key) {
            if !value.is_boolean() {
                return err(
                    TimelineErrorCode::InvalidPayload,
                    "boolean field must be a boolean",
                );
            }
        }
    }
    if (cmd.contains_key("fps_num") || cmd.contains_key("fps_den"))
        && !source_fps.is_some_and(|fps| fps.is_valid())
    {
        return err(
            TimelineErrorCode::InvalidRationalFps,
            "fps_num/fps_den must be positive rationals within contract bounds",
        );
    }
    if let Some(value) = cmd.get("order_index") {
        if as_contract_int(value).filter(|n| *n >= 0).is_none() {
            return err(
                TimelineErrorCode::InvalidPayload,
                "order_index must be a non-negative safe integer",
            );
        }
    }
    if let Some(value) = cmd.get("name") {
        if !value.as_str().is_some_and(|s| validate_name(s).is_ok()) {
            return err(
                TimelineErrorCode::InvalidPayload,
                "name must be 1..80 Unicode characters",
            );
        }
    }
    if let Some(value) = cmd.get("track_type") {
        if !value
            .as_str()
            .is_some_and(|s| TrackKind::parse_contract(s).is_some())
        {
            return err(
                TimelineErrorCode::InvalidPayload,
                "track_type must be in the closed track kind enum",
            );
        }
    }

    match command_type {
        "InsertClip" => {
            let source_in = as_tick(&cmd["source_in_tick"]).unwrap_or(0);
            let source_out = as_tick(&cmd["source_out_tick"]).unwrap_or(0);
            if source_out <= source_in {
                return err(
                    TimelineErrorCode::InvalidRange,
                    "source_out_tick must exceed source_in_tick (end-exclusive)",
                );
            }
            if let Some(asset_ticks) = context.asset_source_duration_ticks {
                if source_out > asset_ticks {
                    return err(
                        TimelineErrorCode::InvalidRange,
                        "source_out_tick exceeds asset duration in source-media ticks",
                    );
                }
            }
            if let (Some(timebase), Some(fps)) = (context.timebase, source_fps) {
                // Zero canonical duration (or conversion overflow, where TS
                // throws) is a structured InvalidRange here (plan B6).
                canonical_duration_ticks(source_in, source_out, fps, timebase)?;
            }
        }
        "TrimClip" => {
            if as_tick(&cmd["duration_ticks"]).unwrap_or(0) <= 0 {
                return err(
                    TimelineErrorCode::InvalidRange,
                    "duration_ticks must be positive",
                );
            }
        }
        "SetVolume" => {
            if !as_finite_in(&cmd["volume"], 0.0, MAX_VOLUME) {
                return err(
                    TimelineErrorCode::InvalidPayload,
                    "volume must be a finite linear gain in 0..4",
                );
            }
        }
        "SetTransform" => {
            let Some(transform) = cmd["transform"].as_object() else {
                return err(
                    TimelineErrorCode::InvalidPayload,
                    "transform must be an object",
                );
            };
            for key in transform.keys() {
                if !TRANSFORM_KEYS.contains(&key.as_str()) {
                    return err(
                        TimelineErrorCode::UnknownProperty,
                        "Unknown transform property",
                    );
                }
            }
            let get = |k: &str| transform.get(k).and_then(Value::as_f64);
            // Present-but-non-numeric (incl. null) must reject, not skip.
            for key in TRANSFORM_KEYS {
                if let Some(value) = transform.get(key) {
                    if value.as_f64().is_none() {
                        return err(
                            TimelineErrorCode::InvalidPayload,
                            "transform field must be a finite number",
                        );
                    }
                }
            }
            validate_transform_values(
                get("x"),
                get("y"),
                get("scale"),
                get("opacity"),
                get("rotation"),
            )?;
        }
        "AddText" => {
            if !cmd["text"]
                .as_str()
                .is_some_and(|s| validate_text(s).is_ok())
            {
                return err(
                    TimelineErrorCode::InvalidPayload,
                    "text must be 1..500 Unicode characters",
                );
            }
            if as_tick(&cmd["duration_ticks"]).unwrap_or(0) <= 0 {
                return err(
                    TimelineErrorCode::InvalidPayload,
                    "duration_ticks must be positive",
                );
            }
        }
        "AddEffect" => {
            if !cmd["effect_type"]
                .as_str()
                .is_some_and(|s| EffectType::parse_contract(s).is_some())
            {
                return err(
                    TimelineErrorCode::UnsupportedEffect,
                    "effect_type is not in the versioned effect registry v1",
                );
            }
            let Some(params) = cmd["parameters"].as_object() else {
                return err(
                    TimelineErrorCode::InvalidPayload,
                    "parameters must be an object",
                );
            };
            for key in params.keys() {
                if !PARAMETER_KEYS.contains(&key.as_str()) {
                    return err(
                        TimelineErrorCode::UnknownProperty,
                        "Unknown effect parameter",
                    );
                }
            }
            if !params
                .get("intensity")
                .is_some_and(|v| as_finite_in(v, 0.0, 1.0))
            {
                return err(
                    TimelineErrorCode::InvalidPayload,
                    "parameters.intensity is required and must be in 0..1",
                );
            }
            if let Some(preset) = params.get("preset") {
                if !preset
                    .as_str()
                    .is_some_and(|s| EffectPreset::parse_contract(s).is_some())
                {
                    return err(
                        TimelineErrorCode::InvalidPayload,
                        "parameters.preset must be in the closed preset enum",
                    );
                }
            }
        }
        "AddTransition" => {
            if !cmd["transition_type"]
                .as_str()
                .is_some_and(|s| TransitionType::parse_contract(s).is_some())
            {
                return err(
                    TimelineErrorCode::UnsupportedTransition,
                    "transition_type is not in the closed enum",
                );
            }
            if as_tick(&cmd["duration_ticks"]).unwrap_or(0) <= 0 {
                return err(
                    TimelineErrorCode::InvalidRange,
                    "duration_ticks must be positive",
                );
            }
        }
        _ => {}
    }

    // All checks passed; decode into the typed model. Integer-valued
    // numbers (1001.0) are normalized first so serde i64 fields accept
    // exactly what the validator accepted.
    let normalized = normalize_contract_ints(envelope);
    serde_json::from_value::<CommandEnvelope>(normalized).map_err(|_| {
        TimelineError::new(
            TimelineErrorCode::InvalidPayload,
            "command payload could not be decoded",
        )
    })
}

fn normalize_contract_ints(value: &Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(k, v)| (k.clone(), normalize_contract_ints(v)))
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(normalize_contract_ints).collect()),
        Value::Number(n) => {
            if n.is_i64() || n.is_u64() {
                value.clone()
            } else if let Some(i) = as_contract_int(value) {
                // Only normalize fields the validator treats as integers;
                // a float field like volume 1.0 keeps its JSON number form
                // either way, and 1 == 1.0 for serde f64.
                Value::Number(i.into())
            } else {
                value.clone()
            }
        }
        _ => value.clone(),
    }
}

// ---------------------------------------------------------------------------
// Runtime-context constraints (contract §5.10; mirrors TS
// validateRuntimeConstraints / computeAffectedRanges)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct RuntimeTrack {
    pub track_id: String,
    pub locked: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RuntimeClip {
    pub clip_id: String,
    pub track_id: String,
    pub timeline_start_tick: i64,
    pub duration_ticks: i64,
    pub source_in_tick: i64,
    pub source_out_tick: i64,
    pub fps_num: i64,
    pub fps_den: i64,
    pub asset_source_duration_ticks: i64,
}

impl RuntimeClip {
    fn range(&self) -> (i128, i128) {
        (
            self.timeline_start_tick as i128,
            self.timeline_start_tick as i128 + self.duration_ticks as i128,
        )
    }

    fn source_fps(&self) -> RationalFps {
        RationalFps {
            fps_num: self.fps_num,
            fps_den: self.fps_den,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct RuntimeContext {
    pub timebase: RationalFps,
    pub tracks: Vec<RuntimeTrack>,
    pub clips: Vec<RuntimeClip>,
}

impl RuntimeContext {
    fn track(&self, track_id: &str) -> Option<&RuntimeTrack> {
        self.tracks.iter().find(|t| t.track_id == track_id)
    }

    fn clip(&self, clip_id: &str) -> Option<&RuntimeClip> {
        self.clips.iter().find(|c| c.clip_id == clip_id)
    }

    fn is_locked(&self, track_id: &str) -> bool {
        self.track(track_id).is_some_and(|t| t.locked)
    }

    fn check_placement(
        &self,
        track_id: &str,
        range: (i128, i128),
        exclude_clip_id: Option<&str>,
    ) -> Result<()> {
        if self.is_locked(track_id) {
            return err(TimelineErrorCode::TrackLocked, "target track is locked");
        }
        for other in &self.clips {
            if other.track_id != track_id || Some(other.clip_id.as_str()) == exclude_clip_id {
                continue;
            }
            let other_range = other.range();
            if range.0 < other_range.1 && other_range.0 < range.1 {
                return err(
                    TimelineErrorCode::ConstraintViolation,
                    "clip would overlap a neighbour on the same track",
                );
            }
        }
        Ok(())
    }

    fn require_clip(&self, clip_id: &str) -> Result<&RuntimeClip> {
        self.clip(clip_id).ok_or_else(|| {
            TimelineError::new(TimelineErrorCode::ClipNotFound, "clip does not exist")
        })
    }

    fn require_unlocked_clip(&self, clip_id: &str) -> Result<&RuntimeClip> {
        let clip = self.require_clip(clip_id)?;
        if self.is_locked(&clip.track_id) {
            return err(TimelineErrorCode::TrackLocked, "target track is locked");
        }
        Ok(clip)
    }
}

/// Context-dependent rules evaluated against state loaded inside the
/// mutation transaction. Mirrors TS `validateRuntimeConstraints`, including
/// its treatment of references it does not check (missing track on
/// insert/text placement is a gateway existence concern; plan blocker B4).
pub fn validate_runtime_constraints(
    command: &TimelineCommand,
    context: &RuntimeContext,
) -> Result<()> {
    if !context.timebase.is_valid() {
        return err(
            TimelineErrorCode::InvalidRationalFps,
            "sequence timebase is not a valid rational FPS",
        );
    }
    match command {
        TimelineCommand::InsertClip {
            track_id,
            timeline_start_tick,
            source_in_tick,
            source_out_tick,
            fps_num,
            fps_den,
            ..
        } => {
            let source_fps = RationalFps {
                fps_num: *fps_num,
                fps_den: *fps_den,
            };
            if !source_fps.is_valid() {
                return err(TimelineErrorCode::InvalidRationalFps, "source FPS invalid");
            }
            let duration = canonical_duration_ticks(
                *source_in_tick,
                *source_out_tick,
                source_fps,
                context.timebase,
            )?;
            let start = *timeline_start_tick as i128;
            context.check_placement(track_id, (start, start + duration as i128), None)
        }
        TimelineCommand::MoveClip {
            clip_id,
            timeline_start_tick,
        } => {
            let clip = context.require_clip(clip_id)?;
            let start = *timeline_start_tick as i128;
            context.check_placement(
                &clip.track_id.clone(),
                (start, start + clip.duration_ticks as i128),
                Some(clip_id),
            )
        }
        TimelineCommand::TrimClip {
            clip_id,
            timeline_start_tick,
            duration_ticks,
        } => {
            let clip = context.require_clip(clip_id)?;
            let source_fps = clip.source_fps();
            let asset_canonical = convert_source_tick_to_sequence_tick(
                clip.asset_source_duration_ticks,
                source_fps,
                context.timebase,
            )
            .map_err(|_| {
                TimelineError::new(
                    TimelineErrorCode::ConstraintViolation,
                    "trim would exceed the asset source handles",
                )
            })?;
            let head_delta = *timeline_start_tick as i128 - clip.timeline_start_tick as i128;
            let new_source_in_canonical = convert_source_tick_to_sequence_tick(
                clip.source_in_tick,
                source_fps,
                context.timebase,
            )
            .map_err(|_| {
                TimelineError::new(
                    TimelineErrorCode::ConstraintViolation,
                    "trim would exceed the asset source handles",
                )
            })? as i128
                + head_delta;
            if new_source_in_canonical < 0
                || new_source_in_canonical + *duration_ticks as i128 > asset_canonical as i128
            {
                return err(
                    TimelineErrorCode::ConstraintViolation,
                    "trim would exceed the asset source handles",
                );
            }
            let start = *timeline_start_tick as i128;
            context.check_placement(
                &clip.track_id.clone(),
                (start, start + *duration_ticks as i128),
                Some(clip_id),
            )
        }
        TimelineCommand::SplitClip { clip_id, at_tick } => {
            let clip = context.require_unlocked_clip(clip_id)?;
            let (start, end) = clip.range();
            let at = *at_tick as i128;
            if at <= start || at >= end {
                return err(
                    TimelineErrorCode::ConstraintViolation,
                    "split point must lie strictly inside the clip range",
                );
            }
            Ok(())
        }
        TimelineCommand::DeleteClip { clip_id }
        | TimelineCommand::SetTransform { clip_id, .. }
        | TimelineCommand::SetVolume { clip_id, .. }
        | TimelineCommand::AddEffect { clip_id, .. } => {
            context.require_unlocked_clip(clip_id)?;
            Ok(())
        }
        TimelineCommand::AddText { track_id, .. } => {
            if context.is_locked(track_id) {
                return err(TimelineErrorCode::TrackLocked, "target track is locked");
            }
            Ok(())
        }
        TimelineCommand::AddTransition {
            left_clip_id,
            right_clip_id,
            duration_ticks,
            ..
        } => {
            let left = context.clip(left_clip_id).ok_or_else(|| {
                TimelineError::new(
                    TimelineErrorCode::ClipNotFound,
                    "transition clip does not exist",
                )
            })?;
            let right = context.clip(right_clip_id).ok_or_else(|| {
                TimelineError::new(
                    TimelineErrorCode::ClipNotFound,
                    "transition clip does not exist",
                )
            })?;
            if left.clip_id == right.clip_id || left.track_id != right.track_id {
                return err(
                    TimelineErrorCode::ConstraintViolation,
                    "transition clips must be distinct clips on the same track",
                );
            }
            if context.is_locked(&left.track_id) {
                return err(TimelineErrorCode::TrackLocked, "target track is locked");
            }
            if left.range().1 != right.timeline_start_tick as i128 {
                return err(
                    TimelineErrorCode::ConstraintViolation,
                    "transition clips must be adjacent (left end = right start)",
                );
            }
            // Handles in canonical ticks; each must cover ceil(duration/2).
            let half = (*duration_ticks as i128 + 1) / 2;
            let convert = |tick: i64, clip: &RuntimeClip| -> Result<i128> {
                convert_source_tick_to_sequence_tick(tick, clip.source_fps(), context.timebase)
                    .map(|v| v as i128)
                    .map_err(|_| {
                        TimelineError::new(
                            TimelineErrorCode::ConstraintViolation,
                            "insufficient source handle for transition duration",
                        )
                    })
            };
            let left_handle = convert(left.asset_source_duration_ticks, left)?
                - convert(left.source_out_tick, left)?;
            let right_handle = convert(right.source_in_tick, right)?;
            if left_handle < half || right_handle < half {
                return err(
                    TimelineErrorCode::ConstraintViolation,
                    "insufficient source handle for transition duration",
                );
            }
            Ok(())
        }
        TimelineCommand::CreateTrack { .. } | TimelineCommand::UpdateTrack { .. } => Ok(()),
    }
}

/// Invalidation range for a range-changing command: union of the clip's old
/// and new timeline ranges (merged when overlapping or touching).
pub fn compute_affected_ranges(
    command: &TimelineCommand,
    context: &RuntimeContext,
) -> Vec<AffectedRange> {
    let clip_id = match command {
        TimelineCommand::MoveClip { clip_id, .. }
        | TimelineCommand::TrimClip { clip_id, .. }
        | TimelineCommand::DeleteClip { clip_id }
        | TimelineCommand::SplitClip { clip_id, .. } => clip_id,
        _ => return Vec::new(),
    };
    let Some(clip) = context.clip(clip_id) else {
        return Vec::new();
    };
    let old = clip.range();
    let new = match command {
        TimelineCommand::MoveClip {
            timeline_start_tick,
            ..
        } => {
            let start = *timeline_start_tick as i128;
            (start, start + clip.duration_ticks as i128)
        }
        TimelineCommand::TrimClip {
            timeline_start_tick,
            duration_ticks,
            ..
        } => {
            let start = *timeline_start_tick as i128;
            (start, start + *duration_ticks as i128)
        }
        TimelineCommand::DeleteClip { .. } => {
            return vec![AffectedRange {
                start_tick: old.0 as i64,
                end_tick: old.1 as i64,
            }];
        }
        _ => old,
    };
    vec![AffectedRange {
        start_tick: old.0.min(new.0) as i64,
        end_tick: old.1.max(new.1) as i64,
    }]
}

// ---------------------------------------------------------------------------
// Event / structured-error validation on untrusted JSON (mirrors TS
// assertEventContract / validateStructuredError)
// ---------------------------------------------------------------------------

pub fn validate_event(event: &Value) -> Result<TimelineEvent> {
    let Some(e) = event.as_object() else {
        return err(TimelineErrorCode::InvalidPayload, "event must be an object");
    };
    if e.get("schema_version").and_then(Value::as_str) != Some(TIMELINE_SCHEMA_VERSION) {
        return err(
            TimelineErrorCode::InvalidSchemaVersion,
            "unsupported event schema_version",
        );
    }
    let event_type = e
        .get("event_type")
        .and_then(Value::as_str)
        .and_then(TimelineEventType::parse_contract);
    let Some(event_type) = event_type else {
        return err(TimelineErrorCode::InvalidPayload, "unknown event_type");
    };
    if !e
        .get("timestamp")
        .and_then(Value::as_str)
        .is_some_and(is_valid_event_timestamp)
    {
        return err(
            TimelineErrorCode::InvalidTimestamp,
            "timestamp must be a calendar-valid ISO-8601 UTC instant with 6 fractional digits",
        );
    }
    let revision = e.get("revision").and_then(as_tick);
    let Some(revision) = revision else {
        return err(
            TimelineErrorCode::InvalidRevision,
            "event requires an explicit revision",
        );
    };
    let affected_ids = e.get("affected_ids").and_then(Value::as_array);
    if !affected_ids.is_some_and(|ids| ids.len() <= MAX_AFFECTED_IDS) {
        return err(
            TimelineErrorCode::InvalidPayload,
            "affected_ids must be a bounded array",
        );
    }
    let scope = e
        .get("invalidation_scope")
        .and_then(Value::as_str)
        .and_then(InvalidationScope::parse_contract);
    let Some(scope) = scope else {
        return err(
            TimelineErrorCode::InvalidPayload,
            "unknown invalidation_scope",
        );
    };
    let has_ranges = e.contains_key("affected_ranges");
    if has_ranges {
        let ranges = e["affected_ranges"].as_array();
        let Some(ranges) = ranges.filter(|r| !r.is_empty()) else {
            return err(
                TimelineErrorCode::InvalidRange,
                "affected_ranges must be a non-empty array when present",
            );
        };
        for range in ranges {
            let start = range.get("start_tick").and_then(as_tick);
            let end = range.get("end_tick").and_then(as_tick);
            match (start, end) {
                (Some(s), Some(en)) if en > s => {}
                _ => {
                    return err(
                        TimelineErrorCode::InvalidRange,
                        "affected_ranges require start_tick inclusive < end_tick exclusive",
                    );
                }
            }
        }
    }
    if (scope == InvalidationScope::AffectedRanges) != has_ranges {
        return err(
            TimelineErrorCode::InvalidPayload,
            "invalidation_scope affected_ranges requires ranges; other scopes forbid them",
        );
    }
    if event_type == TimelineEventType::CommandRejected {
        let actual = e.get("actual_revision").and_then(as_tick);
        let expected = e.get("expected_revision").and_then(as_tick);
        let error_code_ok = e
            .get("error_code")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.is_empty());
        if scope != InvalidationScope::None
            || has_ranges
            || !affected_ids.is_some_and(|ids| ids.is_empty())
            || e.contains_key("previous_revision")
            || actual != Some(revision)
            || expected.is_none()
            || !error_code_ok
        {
            return err(
                TimelineErrorCode::InvalidPayload,
                "rejected event must carry the unchanged actual revision, scope none, empty affected_ids and no ranges",
            );
        }
    } else {
        let previous = e.get("previous_revision").and_then(as_tick);
        if !previous.is_some_and(|p| p < revision) {
            return err(
                TimelineErrorCode::InvalidRevision,
                "change event requires previous_revision below the new revision",
            );
        }
    }
    serde_json::from_value::<TimelineEvent>(normalize_contract_ints(event)).map_err(|_| {
        TimelineError::new(
            TimelineErrorCode::InvalidPayload,
            "event payload could not be decoded",
        )
    })
}

fn message_has_unsafe_path(message: &str) -> bool {
    // Mirrors TS UNSAFE_PATH: drive paths, UNC, file://, unix roots, ../
    let bytes = message.as_bytes();
    for i in 0..bytes.len() {
        if i + 2 < bytes.len()
            && bytes[i].is_ascii_alphabetic()
            && bytes[i + 1] == b':'
            && bytes[i + 2] == b'\\'
        {
            return true;
        }
    }
    message.contains("\\\\")
        || message.contains("file://")
        || message.contains("../")
        || ["/home/", "/Users/", "/var/", "/etc/", "/tmp/"]
            .iter()
            .any(|root| message.contains(root))
}

pub fn validate_structured_error(error: &Value) -> Result<()> {
    let Some(e) = error.as_object() else {
        return err(TimelineErrorCode::InvalidPayload, "error must be an object");
    };
    let code_ok = e
        .get("code")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty() && s.chars().count() <= 64);
    if !code_ok {
        return err(TimelineErrorCode::InvalidPayload, "error.code is required");
    }
    let message_ok = e
        .get("message")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty() && s.chars().count() <= 240 && !message_has_unsafe_path(s));
    if !message_ok {
        return err(
            TimelineErrorCode::InvalidPayload,
            "error.message must be safe and contain no filesystem path",
        );
    }
    if !e.get("retryable").is_some_and(Value::is_boolean) {
        return err(
            TimelineErrorCode::InvalidPayload,
            "error.retryable is required on every structured error",
        );
    }
    if !e
        .get("correlation_id")
        .and_then(Value::as_str)
        .is_some_and(is_valid_correlation_id)
    {
        return err(
            TimelineErrorCode::InvalidCorrelationId,
            "error.correlation_id is invalid",
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_retryable_flags_follow_contract() {
        assert!(TimelineErrorCode::InvalidRevision.retryable());
        assert!(TimelineErrorCode::TrackLocked.retryable());
        assert!(TimelineErrorCode::ProxyNotReady.retryable());
        assert!(!TimelineErrorCode::InvalidPayload.retryable());
        assert!(!TimelineErrorCode::ConstraintViolation.retryable());
        assert!(!TimelineErrorCode::AssetMissing.retryable());
    }

    #[test]
    fn id_and_correlation_patterns() {
        assert!(is_valid_id("clip-0001"));
        assert!(is_valid_id("tr_v1"));
        assert!(!is_valid_id("x"));
        assert!(!is_valid_id("../escape"));
        assert!(!is_valid_id("-leading"));
        assert!(is_valid_correlation_id("corr-m3-001"));
        assert!(!is_valid_correlation_id("x"));
        assert!(!is_valid_correlation_id("has space in it"));
    }
}
