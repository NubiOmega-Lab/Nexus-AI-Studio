/** M3 Timeline Contract — types, numeric bounds, pure validation and consumer helpers.
 *  Contract only: no native command handler, preview engine, render engine or FFmpeg graph.
 *  Canonical source of truth: docs/TIMELINE_CONTRACT.md and schemas/*.schema.json.
 */

export const TIMELINE_SCHEMA_VERSION = '1.0' as const;

/** Shared integer ceiling across JSON Schema, TypeScript, Rust i64 and SQLite INTEGER.
 *  Number.MAX_SAFE_INTEGER (2^53 - 1) is the tightest common bound; values above it
 *  are rejected so no layer can accept an integer another layer cannot represent. */
export const CONTRACT_MAX_INTEGER = 9007199254740991;
export const MAX_TICK = CONTRACT_MAX_INTEGER;
export const MAX_FPS_NUM = 240000;
export const MAX_FPS_DEN = 100000;
export const MAX_FPS_RATIO = 240;
export const MAX_COORD = 1000000000;
export const MAX_SCALE = 100;
export const MAX_VOLUME = 4;
export const MAX_TEXT_LENGTH = 500;
export const MAX_NAME_LENGTH = 80;
export const MAX_ID_LENGTH = 64;
export const MAX_AFFECTED_IDS = 5000;

export const ALLOWED_COMMANDS = [
  'CreateTrack', 'UpdateTrack', 'InsertClip', 'SplitClip', 'TrimClip', 'MoveClip',
  'DeleteClip', 'SetTransform', 'SetVolume', 'AddText', 'AddEffect', 'AddTransition',
] as const;

export type TimelineCommandType = (typeof ALLOWED_COMMANDS)[number];

export const TRACK_KINDS = ['video', 'audio', 'overlay', 'text'] as const;
export const EFFECT_REGISTRY_VERSION = '1' as const;
export const EFFECT_TYPES = ['brightness', 'contrast', 'saturation', 'blur', 'grayscale', 'sharpen', 'vignette'] as const;
export const EFFECT_PRESETS = ['default', 'soft', 'strong'] as const;
export const TRANSITION_TYPES = ['cross_dissolve', 'dip_to_black', 'wipe_left', 'slide', 'cut'] as const;
export const TIMELINE_EVENT_TYPES = [
  'timeline.command.applied', 'timeline.command.rejected', 'timeline.revision.changed',
  'timeline.undo.applied', 'timeline.redo.applied',
] as const;
export const INVALIDATION_SCOPES = [
  'affected_ranges', 'none', 'sequence_full', 'asset_resolution', 'unknown',
] as const;
export const EVENT_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
/** JSON Schema format name declared by schemas/timeline-event.schema.json for
 *  event timestamps. Schema consumers MUST register a format assertion with
 *  this exact name backed by isValidEventTimestamp (calendar-valid UTC
 *  microsecond check) before compiling; the regex pattern alone accepts
 *  impossible dates such as 2026-02-30 and hour 24. */
export const EVENT_TIMESTAMP_FORMAT = 'nexus-utc-microsecond';

/** Exact structured errors owned by M3 asset resolution (docs/TIMELINE_CONTRACT.md §9). */
export const ASSET_RESOLUTION_ERRORS = [
  { code: 'AssetMissing', message: 'Referenced asset or original media is unavailable', retryable: false },
  { code: 'ProxyNotReady', message: 'Preview proxy is missing, processing, failed or stale', retryable: true },
  { code: 'MediaCorrupt', message: 'Media failed checksum or decode verification', retryable: false },
  { code: 'UnsupportedCodec', message: 'Media codec is not supported', retryable: false },
] as const;

/** M4 render job boundary errors — declared only, not implemented in this contract. */
export const M4_RENDER_BOUNDARY_ERRORS = [
  { code: 'RenderCancelled', message: 'Render job was cancelled', retryable: true },
  { code: 'DiskFull', message: 'Insufficient disk space for render output', retryable: true },
  { code: 'OutputExists', message: 'Render output path already exists and overwrite is disabled', retryable: false },
] as const;

/** Snapshot pagination limits (contract §7). The 4 MiB bound is PER PAGE
 *  (one serialized response), never a whole-snapshot bound: a snapshot whose
 *  total exceeds one page is paginated, not rejected. maxClipsPerPage /
 *  maxItemsPerPage bound one page of a collection; total_items in the
 *  pagination block reports the whole collection size. */
export const SNAPSHOT_LIMITS = {
  maxTracks: 64,
  maxClipsPerPage: 2000,
  maxItemsPerPage: 5000,
  maxPageBytes: 4 * 1024 * 1024,
  maxAffectedIds: MAX_AFFECTED_IDS,
} as const;

export const SNAPSHOT_COLLECTIONS = ['clips', 'texts', 'effects', 'transitions'] as const;
export type SnapshotCollection = (typeof SNAPSHOT_COLLECTIONS)[number];

/** Frame-accurate rational timebase: ticks_per_second = fps_num, ticks_per_frame = fps_den.
 *  Sequence FPS is the sole authority for timeline positions and durations. */
export interface Timebase {
  fps_num: number;
  fps_den: number;
  ticks_per_second?: number;
}

export type RationalFps = { fps_num: number; fps_den: number };

export interface Transform {
  x?: number;
  y?: number;
  scale?: number;
  opacity?: number;
  rotation?: number;
}

export interface CommandEnvelope {
  schema_version: typeof TIMELINE_SCHEMA_VERSION;
  correlation_id: string;
  expected_revision: number;
  command: {
    type: TimelineCommandType;
    [key: string]: unknown;
  };
}

export interface ValidationContext {
  timebase?: Timebase;
  current_revision?: number;
  /** Asset duration in SOURCE-MEDIA ticks (source timebase), used to bound
   *  source_out_tick before any conversion to canonical sequence ticks. */
  assetSourceDurationTicks?: number;
}

export type ContractValidationError =
  | 'InvalidSchemaVersion'
  | 'InvalidCorrelationId'
  | 'InvalidRevision'
  | 'UnsupportedCommand'
  | 'UnknownProperty'
  | 'InvalidId'
  | 'InvalidTick'
  | 'UnalignedTick'
  | 'InvalidRationalFps'
  | 'InvalidRange'
  | 'InvalidPayload'
  | 'UnsupportedEffect'
  | 'UnsupportedTransition';

export type ContractValidationResult = { ok: true } | { ok: false; code: ContractValidationError; detail: string };
export type ContractCheckResult = { ok: true } | { ok: false; code: string; detail: string };

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;
const CORR = /^[A-Za-z0-9][A-Za-z0-9_.:-]{3,127}$/;
const ENVELOPE_KEYS = new Set(['schema_version', 'correlation_id', 'expected_revision', 'command']);

interface CommandPayloadSpec {
  required: readonly string[];
  allowed: readonly string[];
}

function spec(required: readonly string[], extra: readonly string[] = []): CommandPayloadSpec {
  return { required: ['type', ...required], allowed: ['type', ...required, ...extra] };
}

/** Closed per-command payload specifications. Any key outside `allowed` is rejected. */
export const COMMAND_PAYLOADS: Record<TimelineCommandType, CommandPayloadSpec> = {
  CreateTrack: spec(['track_id', 'name', 'track_type'], ['muted', 'locked', 'order_index']),
  UpdateTrack: spec(['track_id'], ['name', 'muted', 'locked', 'order_index']),
  InsertClip: spec(['track_id', 'asset_id', 'timeline_start_tick', 'source_in_tick', 'source_out_tick', 'fps_num', 'fps_den']),
  SplitClip: spec(['clip_id', 'at_tick']),
  TrimClip: spec(['clip_id', 'timeline_start_tick', 'duration_ticks']),
  MoveClip: spec(['clip_id', 'timeline_start_tick']),
  DeleteClip: spec(['clip_id']),
  SetTransform: spec(['clip_id', 'transform']),
  SetVolume: spec(['clip_id', 'volume']),
  AddText: spec(['track_id', 'text', 'timeline_start_tick', 'duration_ticks']),
  AddEffect: spec(['clip_id', 'effect_type', 'parameters']),
  AddTransition: spec(['left_clip_id', 'right_clip_id', 'transition_type', 'duration_ticks']),
};

const ID_FIELDS = ['track_id', 'clip_id', 'asset_id', 'left_clip_id', 'right_clip_id'] as const;
const TICK_FIELDS = ['at_tick', 'timeline_start_tick', 'source_in_tick', 'source_out_tick', 'duration_ticks'] as const;
/** Timeline-position fields are canonical sequence ticks (aligned to sequence fps_den).
 *  source_in_tick/source_out_tick are source-media ticks (aligned to the clip's
 *  source fps_den). See contract §3. */
const SEQUENCE_TICK_FIELDS = ['at_tick', 'timeline_start_tick', 'duration_ticks'] as const;
const SOURCE_TICK_FIELDS = ['source_in_tick', 'source_out_tick'] as const;
const BOOL_FIELDS = ['muted', 'locked'] as const;
const TRANSFORM_KEYS = new Set(['x', 'y', 'scale', 'opacity', 'rotation']);
const PARAMETER_KEYS = new Set(['intensity', 'preset']);

export function isValidRationalFps(fpsNum: unknown, fpsDen: unknown): fpsNum is number {
  if (!isInt(fpsNum) || !isInt(fpsDen)) return false;
  return fpsNum > 0 && fpsDen > 0
    && fpsNum <= MAX_FPS_NUM && fpsDen <= MAX_FPS_DEN
    && fpsNum / fpsDen <= MAX_FPS_RATIO;
}

export function ticksPerSecond(tb: Timebase): number {
  return tb.fps_num;
}

export function ticksPerFrame(tb: Timebase): number {
  return tb.fps_den;
}

export function frameToTick(frame: number, tb: Timebase): number {
  if (!isInt(frame) || frame < 0) throw new Error('frame must be a non-negative integer');
  if (!isValidRationalFps(tb.fps_num, tb.fps_den)) throw new Error('invalid rational FPS');
  const tick = frame * tb.fps_den;
  if (!Number.isSafeInteger(tick) || tick > MAX_TICK) {
    throw new RangeError('frame tick overflow exceeds contract MAX_SAFE_INTEGER');
  }
  return tick;
}

export function tickToFrame(tick: number, tb: Timebase): number {
  if (!isInt(tick) || tick < 0 || !isValidRationalFps(tb.fps_num, tb.fps_den)) {
    throw new Error('invalid tick or rational FPS');
  }
  if (tick % tb.fps_den !== 0) throw new Error('tick is not on a frame boundary');
  return tick / tb.fps_den;
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value <= CONTRACT_MAX_INTEGER;
}

function isTick(value: unknown): value is number {
  return isInt(value) && value >= 0;
}

function isFiniteNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/** Source-media duration: source_in_tick inclusive, source_out_tick end-exclusive,
 *  both in source-media ticks. This is NOT duration_ticks (canonical sequence
 *  ticks) when source and sequence FPS differ. */
export function sourceDurationTicks(sourceInTick: number, sourceOutTick: number): number {
  if (!isTick(sourceInTick) || !isTick(sourceOutTick) || sourceOutTick <= sourceInTick) {
    throw new RangeError('source_out_tick must exceed source_in_tick');
  }
  return sourceOutTick - sourceInTick;
}

/** Deterministic rational conversion from source-media ticks to canonical sequence ticks.
 *  Uses gcd-reduced integer arithmetic and truncates (floor) to the preceding sequence frame boundary.
 *  Rust implementations MUST use i128 intermediates and reject results above the shared ceiling. */
export function convertSourceTickToSequenceTick(
  sourceTick: number,
  sourceFps: RationalFps,
  sequenceFps: RationalFps,
): number {
  if (!isTick(sourceTick)) throw new RangeError('sourceTick must be a non-negative safe integer');
  if (!isValidRationalFps(sourceFps.fps_num, sourceFps.fps_den)
    || !isValidRationalFps(sequenceFps.fps_num, sequenceFps.fps_den)) {
    throw new RangeError('invalid rational FPS');
  }
  const g1 = gcd(sequenceFps.fps_num, sourceFps.fps_num);
  const g2 = gcd(sourceFps.fps_den, sequenceFps.fps_den);
  const num = BigInt(sequenceFps.fps_num / g1) * BigInt(sourceFps.fps_den / g2);
  const den = BigInt(sourceFps.fps_num / g1) * BigInt(sequenceFps.fps_den / g2);
  const converted = (BigInt(sourceTick) * num) / den;
  const aligned = (converted / BigInt(sequenceFps.fps_den)) * BigInt(sequenceFps.fps_den);
  if (aligned > BigInt(MAX_TICK)) {
    throw new RangeError('converted tick overflow exceeds contract MAX_SAFE_INTEGER');
  }
  return Number(aligned);
}

export function validateCommandEnvelope(envelope: CommandEnvelope, context: ValidationContext = {}): ContractValidationResult {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { ok: false, code: 'InvalidPayload', detail: 'Envelope must be an object' };
  }
  for (const key of Object.keys(envelope)) {
    if (!ENVELOPE_KEYS.has(key)) return { ok: false, code: 'UnknownProperty', detail: `Unknown envelope property: ${key}` };
  }
  if (envelope.schema_version !== TIMELINE_SCHEMA_VERSION) {
    return { ok: false, code: 'InvalidSchemaVersion', detail: 'Unsupported schema version' };
  }
  if (typeof envelope.correlation_id !== 'string' || !CORR.test(envelope.correlation_id)) {
    return { ok: false, code: 'InvalidCorrelationId', detail: 'Invalid correlation_id' };
  }
  if (!isInt(envelope.expected_revision) || envelope.expected_revision < 0) {
    return { ok: false, code: 'InvalidRevision', detail: 'expected_revision must be a non-negative safe integer' };
  }
  if (context.current_revision !== undefined && envelope.expected_revision !== context.current_revision) {
    return { ok: false, code: 'InvalidRevision', detail: 'Stale revision' };
  }

  const cmd = envelope.command;
  if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd) || typeof cmd.type !== 'string') {
    return { ok: false, code: 'InvalidPayload', detail: 'command must be a typed object' };
  }
  if (!(ALLOWED_COMMANDS as readonly string[]).includes(cmd.type)) {
    return { ok: false, code: 'UnsupportedCommand', detail: 'Command type not in allowlist' };
  }
  const type = cmd.type as TimelineCommandType;
  const payloadSpec = COMMAND_PAYLOADS[type];
  for (const key of Object.keys(cmd)) {
    if (!(payloadSpec.allowed as readonly string[]).includes(key)) {
      return { ok: false, code: 'UnknownProperty', detail: `Unknown ${type} property: ${key}` };
    }
  }
  for (const key of payloadSpec.required) {
    if (!(key in cmd) || cmd[key] === undefined || cmd[key] === null) {
      return { ok: false, code: 'InvalidPayload', detail: `${type} requires ${key}` };
    }
  }
  for (const key of ID_FIELDS) {
    if (key in cmd && (typeof cmd[key] !== 'string' || !ID.test(cmd[key] as string))) {
      return { ok: false, code: 'InvalidId', detail: `Invalid ${key}` };
    }
  }
  // The rational timebase is validated BEFORE any alignment modulo: an invalid
  // timebase (e.g. fps_den = 0) must never reach a `% fps_den` computation.
  if (context.timebase && !isValidRationalFps(context.timebase.fps_num, context.timebase.fps_den)) {
    return { ok: false, code: 'InvalidRationalFps', detail: 'sequence timebase is not a valid rational FPS' };
  }
  for (const key of TICK_FIELDS) {
    if (key in cmd && !isTick(cmd[key])) {
      return { ok: false, code: 'InvalidTick', detail: `${key} must be a non-negative safe integer tick <= ${MAX_TICK}` };
    }
  }
  if (context.timebase) {
    for (const key of SEQUENCE_TICK_FIELDS) {
      if (key in cmd && (cmd[key] as number) % context.timebase.fps_den !== 0) {
        return { ok: false, code: 'UnalignedTick', detail: `${key} is not on a sequence frame boundary for ${context.timebase.fps_num}/${context.timebase.fps_den}` };
      }
    }
  }
  // Source ticks align to the SOURCE frame boundary (clip fps_den), which is
  // validated as a rational FPS below before this modulo is trusted: guard here.
  if (isValidRationalFps(cmd.fps_num, cmd.fps_den)) {
    for (const key of SOURCE_TICK_FIELDS) {
      if (key in cmd && (cmd[key] as number) % (cmd.fps_den as number) !== 0) {
        return { ok: false, code: 'UnalignedTick', detail: `${key} is not on a source frame boundary for ${String(cmd.fps_num)}/${String(cmd.fps_den)}` };
      }
    }
  }
  for (const key of BOOL_FIELDS) {
    if (key in cmd && typeof cmd[key] !== 'boolean') {
      return { ok: false, code: 'InvalidPayload', detail: `${key} must be a boolean` };
    }
  }
  if ('fps_num' in cmd || 'fps_den' in cmd) {
    if (!isValidRationalFps(cmd.fps_num, cmd.fps_den)) {
      return { ok: false, code: 'InvalidRationalFps', detail: `fps_num/fps_den must be positive rationals with fps_num <= ${MAX_FPS_NUM}, fps_den <= ${MAX_FPS_DEN}, ratio <= ${MAX_FPS_RATIO}` };
    }
  }
  if ('order_index' in cmd && (!isInt(cmd.order_index) || (cmd.order_index as number) < 0)) {
    return { ok: false, code: 'InvalidPayload', detail: 'order_index must be a non-negative safe integer' };
  }
  if ('name' in cmd && (typeof cmd.name !== 'string' || [...cmd.name].length < 1 || [...cmd.name].length > MAX_NAME_LENGTH)) {
    return { ok: false, code: 'InvalidPayload', detail: `name must be 1..${MAX_NAME_LENGTH} Unicode characters` };
  }
  if ('track_type' in cmd && !(TRACK_KINDS as readonly string[]).includes(cmd.track_type as string)) {
    return { ok: false, code: 'InvalidPayload', detail: 'track_type must be in the closed track kind enum' };
  }
  if (type === 'InsertClip') {
    if ((cmd.source_out_tick as number) <= (cmd.source_in_tick as number)) {
      return { ok: false, code: 'InvalidRange', detail: 'source_out_tick must exceed source_in_tick (end-exclusive)' };
    }
    if (context.assetSourceDurationTicks !== undefined
      && (cmd.source_out_tick as number) > context.assetSourceDurationTicks) {
      return { ok: false, code: 'InvalidRange', detail: 'source_out_tick exceeds asset duration in source-media ticks' };
    }
    // The converted canonical duration must be positive: a source range that
    // collapses to zero sequence frames cannot be inserted.
    if (context.timebase && isValidRationalFps(cmd.fps_num, cmd.fps_den)) {
      const src = { fps_num: cmd.fps_num as number, fps_den: cmd.fps_den as number };
      const duration = convertSourceTickToSequenceTick(cmd.source_out_tick as number, src, context.timebase)
        - convertSourceTickToSequenceTick(cmd.source_in_tick as number, src, context.timebase);
      if (duration <= 0) {
        return { ok: false, code: 'InvalidRange', detail: 'source range converts to zero canonical sequence frames' };
      }
    }
  }
  if (type === 'TrimClip' && (cmd.duration_ticks as number) <= 0) {
    return { ok: false, code: 'InvalidRange', detail: 'duration_ticks must be positive' };
  }
  if (type === 'SetVolume' && !isFiniteNumber(cmd.volume, 0, MAX_VOLUME)) {
    return { ok: false, code: 'InvalidPayload', detail: `volume must be a finite linear gain in 0..${MAX_VOLUME}` };
  }
  if (type === 'SetTransform') {
    const t = cmd.transform;
    if (!t || typeof t !== 'object' || Array.isArray(t)) {
      return { ok: false, code: 'InvalidPayload', detail: 'transform must be an object' };
    }
    const obj = t as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (!TRANSFORM_KEYS.has(k)) return { ok: false, code: 'UnknownProperty', detail: `Unknown transform property: ${k}` };
    }
    if ('x' in obj && !isFiniteNumber(obj.x, -MAX_COORD, MAX_COORD)) return { ok: false, code: 'InvalidPayload', detail: 'transform.x out of range' };
    if ('y' in obj && !isFiniteNumber(obj.y, -MAX_COORD, MAX_COORD)) return { ok: false, code: 'InvalidPayload', detail: 'transform.y out of range' };
    if ('scale' in obj && !isFiniteNumber(obj.scale, Number.MIN_VALUE, MAX_SCALE)) return { ok: false, code: 'InvalidPayload', detail: 'transform.scale must be > 0 and finite' };
    if ('opacity' in obj && !isFiniteNumber(obj.opacity, 0, 1)) return { ok: false, code: 'InvalidPayload', detail: 'transform.opacity must be in 0..1' };
    if ('rotation' in obj && !isFiniteNumber(obj.rotation, -360, 360)) return { ok: false, code: 'InvalidPayload', detail: 'transform.rotation must be in -360..360 degrees' };
  }
  if (type === 'AddText') {
    if (typeof cmd.text !== 'string' || [...cmd.text].length < 1 || [...cmd.text].length > MAX_TEXT_LENGTH) {
      return { ok: false, code: 'InvalidPayload', detail: `text must be 1..${MAX_TEXT_LENGTH} Unicode characters` };
    }
    if ((cmd.duration_ticks as number) <= 0) return { ok: false, code: 'InvalidPayload', detail: 'duration_ticks must be positive' };
  }
  if (type === 'AddEffect') {
    if (!(EFFECT_TYPES as readonly string[]).includes(cmd.effect_type as string)) {
      return { ok: false, code: 'UnsupportedEffect', detail: 'effect_type is not in the versioned effect registry v1' };
    }
    const params = cmd.parameters;
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return { ok: false, code: 'InvalidPayload', detail: 'parameters must be an object' };
    }
    const obj = params as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (!PARAMETER_KEYS.has(k)) return { ok: false, code: 'UnknownProperty', detail: `Unknown effect parameter: ${k}` };
    }
    if (!('intensity' in obj) || !isFiniteNumber(obj.intensity, 0, 1)) {
      return { ok: false, code: 'InvalidPayload', detail: 'parameters.intensity is required and must be in 0..1' };
    }
    if ('preset' in obj && !(EFFECT_PRESETS as readonly string[]).includes(obj.preset as string)) {
      return { ok: false, code: 'InvalidPayload', detail: 'parameters.preset must be in the closed preset enum' };
    }
  }
  if (type === 'AddTransition') {
    if (!(TRANSITION_TYPES as readonly string[]).includes(cmd.transition_type as string)) {
      return { ok: false, code: 'UnsupportedTransition', detail: 'transition_type is not in the closed enum' };
    }
    if ((cmd.duration_ticks as number) <= 0) return { ok: false, code: 'InvalidRange', detail: 'duration_ticks must be positive' };
  }
  return { ok: true };
}

/** Consumer-side snapshot identity check: explicit revision, deterministic ordering,
 *  clip-to-revision/track binding and pinned page tokens. Not a native engine. */
export function assertSnapshotConsistency(snapshot: unknown, requestedRevision?: number): ContractCheckResult {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return { ok: false, code: 'InvalidPayload', detail: 'snapshot must be an object' };
  }
  const s = snapshot as Record<string, unknown>;
  if (s.schema_version !== TIMELINE_SCHEMA_VERSION) {
    return { ok: false, code: 'UnsupportedSnapshotSchemaVersion', detail: 'snapshot schema_version is unsupported' };
  }
  if (s.status === 'error') {
    const err = s.error as Record<string, unknown> | undefined;
    return { ok: false, code: typeof err?.code === 'string' ? err.code : 'RevisionUnavailable', detail: 'snapshot read returned an error' };
  }
  if (s.status !== 'ok') return { ok: false, code: 'InvalidPayload', detail: 'unknown snapshot status' };

  const seq = s.sequence as Record<string, unknown> | undefined;
  if (!seq || typeof seq !== 'object') return { ok: false, code: 'InvalidPayload', detail: 'missing sequence' };
  if (!isTick(seq.revision)) return { ok: false, code: 'InvalidRevision', detail: 'snapshot requires an explicit revision' };
  const revision = seq.revision as number;
  if (requestedRevision !== undefined && requestedRevision !== revision) {
    return { ok: false, code: 'RevisionUnavailable', detail: 'requested revision is unavailable; silent latest fallback is forbidden' };
  }
  const token = `${String(seq.sequence_id)}:r${revision}`;
  if (s.snapshot_token !== token) {
    return { ok: false, code: 'InvalidRevision', detail: 'snapshot_token does not match the pinned sequence revision' };
  }
  if (seq.schema_version !== TIMELINE_SCHEMA_VERSION) {
    return { ok: false, code: 'UnsupportedSnapshotSchemaVersion', detail: 'sequence schema_version mismatch' };
  }
  if (!isValidRationalFps(seq.fps_num, seq.fps_den)) {
    return { ok: false, code: 'InvalidRationalFps', detail: 'sequence rational FPS invalid' };
  }
  const tracks = s.tracks as Array<Record<string, unknown>> | undefined;
  const clips = s.clips as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(tracks) || !Array.isArray(clips)) {
    return { ok: false, code: 'InvalidPayload', detail: 'tracks and clips must be arrays' };
  }
  if (tracks.length > SNAPSHOT_LIMITS.maxTracks || clips.length > SNAPSHOT_LIMITS.maxClipsPerPage) {
    return { ok: false, code: 'SnapshotTooLarge', detail: 'one snapshot page exceeds per-page limits; pagination is mandatory' };
  }
  for (const key of ['texts', 'effects', 'transitions'] as const) {
    const items = s[key];
    if (!Array.isArray(items)) return { ok: false, code: 'InvalidPayload', detail: `${key} must be an array` };
    if (items.length > SNAPSHOT_LIMITS.maxItemsPerPage) {
      return { ok: false, code: 'SnapshotTooLarge', detail: `${key} page exceeds per-page limits; pagination is mandatory` };
    }
  }
  if ('pagination' in s && s.pagination !== undefined) {
    const pg = s.pagination as Record<string, unknown> | null;
    if (!pg || typeof pg !== 'object' || Array.isArray(pg)) {
      return { ok: false, code: 'InvalidPayload', detail: 'pagination must be an object keyed by collection' };
    }
    for (const collection of SNAPSHOT_COLLECTIONS) {
      const info = pg[collection] as Record<string, unknown> | undefined;
      if (!info || typeof info !== 'object') {
        return { ok: false, code: 'InvalidPayload', detail: `pagination.${collection} is required` };
      }
      if (typeof info.page_token !== 'string' || !assertPageTokenBinding(info.page_token, token, collection)) {
        return { ok: false, code: 'InvalidRevision', detail: `pagination.${collection}.page_token is not bound to the pinned snapshot and collection` };
      }
      if (info.has_more === true && (typeof info.next_page_token !== 'string'
        || !assertPageTokenBinding(info.next_page_token, token, collection))) {
        return { ok: false, code: 'InvalidRevision', detail: `pagination.${collection}.next_page_token is not bound to the pinned snapshot and collection` };
      }
      const pageItems = collection === 'clips' ? clips : (s[collection] as unknown[]);
      if (!isTick(info.total_items) || (info.total_items as number) < pageItems.length) {
        return { ok: false, code: 'InvalidPayload', detail: `pagination.${collection}.total_items is inconsistent with the page` };
      }
    }
  }
  let lastOrder = -1;
  const trackIds = new Set<string>();
  for (const track of tracks) {
    if (!isTick(track.order_index) || (track.order_index as number) <= lastOrder) {
      return { ok: false, code: 'InvalidPayload', detail: 'tracks must be ordered deterministically by order_index' };
    }
    lastOrder = track.order_index as number;
    trackIds.add(String(track.track_id));
  }
  let lastStart = -1;
  for (const clip of clips) {
    if (!trackIds.has(String(clip.track_id))) {
      return { ok: false, code: 'InvalidPayload', detail: 'clip references a track outside its sequence snapshot' };
    }
    // duration_ticks is canonical sequence ticks: converted source endpoints,
    // NOT the source-media tick difference (they differ across FPS).
    const clipSrc = { fps_num: clip.fps_num as number, fps_den: clip.fps_den as number };
    const seqFps = { fps_num: seq.fps_num as number, fps_den: seq.fps_den as number };
    if (!isTick(clip.timeline_start_tick) || !isTick(clip.source_in_tick) || !isTick(clip.source_out_tick)
      || !isValidRationalFps(clipSrc.fps_num, clipSrc.fps_den)
      || (clip.source_out_tick as number) <= (clip.source_in_tick as number)
      || (clip.source_in_tick as number) % clipSrc.fps_den !== 0
      || (clip.source_out_tick as number) % clipSrc.fps_den !== 0
      || clip.duration_ticks !== convertSourceTickToSequenceTick(clip.source_out_tick as number, clipSrc, seqFps)
        - convertSourceTickToSequenceTick(clip.source_in_tick as number, clipSrc, seqFps)) {
      return { ok: false, code: 'InvalidRange', detail: 'clip source range or canonical duration is inconsistent' };
    }
    if ((clip.timeline_start_tick as number) % (seq.fps_den as number) !== 0) {
      return { ok: false, code: 'UnalignedTick', detail: 'clip timeline_start_tick is not aligned to sequence frame boundary' };
    }
    if ((clip.timeline_start_tick as number) < lastStart) {
      return { ok: false, code: 'InvalidPayload', detail: 'clips must be ordered deterministically by timeline_start_tick' };
    }
    lastStart = clip.timeline_start_tick as number;
  }
  return { ok: true };
}

/** Page token format: "<snapshot_token>:<collection>:<cursor>" where
 *  snapshot_token is "<sequence_id>:r<revision>" and cursor is the decimal
 *  start offset inside that collection. A token is bound to exactly one
 *  sequence, revision and collection; cross-snapshot or cross-collection
 *  use is invalid. */
export function parsePageToken(
  pageToken: unknown,
  snapshotToken: string,
  collection: SnapshotCollection,
): { ok: true; cursor: number } | { ok: false; code: 'InvalidRevision'; detail: string } {
  const prefix = `${snapshotToken}:${collection}:`;
  if (typeof pageToken !== 'string' || !pageToken.startsWith(prefix)) {
    return { ok: false, code: 'InvalidRevision', detail: 'page token is not bound to this snapshot and collection' };
  }
  const cursorText = pageToken.slice(prefix.length);
  if (!/^(0|[1-9][0-9]*)$/.test(cursorText)) {
    return { ok: false, code: 'InvalidRevision', detail: 'page token cursor must be a non-negative decimal offset' };
  }
  const cursor = Number(cursorText);
  if (!Number.isSafeInteger(cursor) || cursor > CONTRACT_MAX_INTEGER) {
    return { ok: false, code: 'InvalidRevision', detail: 'page token cursor exceeds the shared integer ceiling' };
  }
  return { ok: true, cursor };
}

export function assertPageTokenBinding(
  pageToken: string,
  snapshotToken: string,
  collection: SnapshotCollection,
): boolean {
  return parsePageToken(pageToken, snapshotToken, collection).ok;
}

/** Calendar-valid ISO-8601 UTC microsecond timestamp check. The regex alone
 *  accepts impossible dates (2026-02-30, hour 24); components are round-tripped
 *  through Date.UTC so only real calendar values pass. Leap seconds rejected. */
export function isValidEventTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !EVENT_TIMESTAMP_PATTERN.test(value)) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{6})Z$/.exec(value);
  if (!m) return false;
  const [, y, mo, d, h, mi, s] = m.map(Number) as unknown as number[];
  const date = new Date(Date.UTC(y!, mo! - 1, d!, h!, mi!, s!));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo! - 1 && date.getUTCDate() === d
    && date.getUTCHours() === h && date.getUTCMinutes() === mi && date.getUTCSeconds() === s;
}

const UNSAFE_PATH = /(?:[A-Za-z]:\\|\\\\|file:\/\/|\/(?:home|Users|var|etc|tmp)\/|\.\.\/)/;

/** Structured contract error shape shared by command rejection, snapshot read
 *  and asset resolution: retryable is required on every structured error, and
 *  message must never leak an absolute filesystem path or secret. */
export interface StructuredContractError {
  code: string;
  message: string;
  retryable: boolean;
  correlation_id: string;
  asset_id?: string;
  sequence_id?: string;
  revision?: number;
}

export function validateStructuredError(error: unknown): ContractCheckResult {
  if (!error || typeof error !== 'object' || Array.isArray(error)) {
    return { ok: false, code: 'InvalidPayload', detail: 'error must be an object' };
  }
  const e = error as Record<string, unknown>;
  if (typeof e.code !== 'string' || e.code.length < 1 || e.code.length > 64) {
    return { ok: false, code: 'InvalidPayload', detail: 'error.code is required' };
  }
  if (typeof e.message !== 'string' || e.message.length < 1 || e.message.length > 240
    || UNSAFE_PATH.test(e.message)) {
    return { ok: false, code: 'InvalidPayload', detail: 'error.message must be safe and contain no filesystem path' };
  }
  if (typeof e.retryable !== 'boolean') {
    return { ok: false, code: 'InvalidPayload', detail: 'error.retryable is required on every structured error' };
  }
  if (typeof e.correlation_id !== 'string' || !CORR.test(e.correlation_id)) {
    return { ok: false, code: 'InvalidCorrelationId', detail: 'error.correlation_id is invalid' };
  }
  return { ok: true };
}

/** Consumer-side event invariant check: event is a hint carrying revision and range/scope.
 *  Scope/range mutual exclusion: invalidation_scope is "affected_ranges" if and only if
 *  affected_ranges is present and non-empty; every other scope forbids affected_ranges.
 *  timeline.command.rejected never creates a revision: revision === actual_revision,
 *  scope "none", affected_ids empty, no affected_ranges, no previous_revision. */
export function assertEventContract(event: unknown): ContractCheckResult {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return { ok: false, code: 'InvalidPayload', detail: 'event must be an object' };
  }
  const e = event as Record<string, unknown>;
  if (e.schema_version !== TIMELINE_SCHEMA_VERSION) {
    return { ok: false, code: 'InvalidSchemaVersion', detail: 'unsupported event schema_version' };
  }
  if (!(TIMELINE_EVENT_TYPES as readonly string[]).includes(e.event_type as string)) {
    return { ok: false, code: 'InvalidPayload', detail: 'unknown event_type' };
  }
  if (!isValidEventTimestamp(e.timestamp)) {
    return { ok: false, code: 'InvalidTimestamp', detail: 'timestamp must be a calendar-valid ISO-8601 UTC instant with 6 fractional digits' };
  }
  if (!isTick(e.revision)) return { ok: false, code: 'InvalidRevision', detail: 'event requires an explicit revision' };
  if (!Array.isArray(e.affected_ids) || e.affected_ids.length > SNAPSHOT_LIMITS.maxAffectedIds) {
    return { ok: false, code: 'InvalidPayload', detail: 'affected_ids must be a bounded array' };
  }
  if (!(INVALIDATION_SCOPES as readonly string[]).includes(e.invalidation_scope as string)) {
    return { ok: false, code: 'InvalidPayload', detail: 'unknown invalidation_scope' };
  }
  const hasRanges = 'affected_ranges' in e && e.affected_ranges !== undefined;
  if (hasRanges) {
    const ranges = e.affected_ranges;
    if (!Array.isArray(ranges) || ranges.length === 0) {
      return { ok: false, code: 'InvalidRange', detail: 'affected_ranges must be a non-empty array when present' };
    }
    for (const range of ranges as Array<Record<string, unknown>>) {
      if (!isTick(range.start_tick) || !isTick(range.end_tick) || (range.end_tick as number) <= (range.start_tick as number)) {
        return { ok: false, code: 'InvalidRange', detail: 'affected_ranges require start_tick inclusive < end_tick exclusive' };
      }
    }
  }
  if ((e.invalidation_scope === 'affected_ranges') !== hasRanges) {
    return { ok: false, code: 'InvalidPayload', detail: 'invalidation_scope affected_ranges requires ranges; other scopes forbid them' };
  }
  if (e.event_type === 'timeline.command.rejected') {
    if (e.invalidation_scope !== 'none' || hasRanges || (e.affected_ids as unknown[]).length !== 0
      || 'previous_revision' in e || e.revision !== e.actual_revision
      || !isTick(e.expected_revision) || !isTick(e.actual_revision)
      || typeof e.error_code !== 'string' || e.error_code.length === 0) {
      return { ok: false, code: 'InvalidPayload', detail: 'rejected event must carry the unchanged actual revision, scope none, empty affected_ids and no ranges' };
    }
    return { ok: true };
  }
  // Change events create exactly one new revision.
  if (!isTick(e.previous_revision) || (e.previous_revision as number) >= (e.revision as number)) {
    return { ok: false, code: 'InvalidRevision', detail: 'change event requires previous_revision below the new revision' };
  }
  return { ok: true };
}

/** Runtime-context contract (contract §5.10): the state a native command handler
 *  must load inside its transaction before applying context-dependent rules.
 *  These rules cannot be expressed by static JSON Schema or fixtures; the TS
 *  helper below is the consumer-side statement of the contract, and the Rust
 *  implementation must prove the same rules in integration tests. */
export interface RuntimeClipContext {
  clip_id: string;
  track_id: string;
  timeline_start_tick: number;
  duration_ticks: number;
  source_in_tick: number;
  source_out_tick: number;
  fps_num: number;
  fps_den: number;
  asset_source_duration_ticks: number;
}

export interface RuntimeContext {
  timebase: Timebase;
  tracks: Array<{ track_id: string; locked: boolean }>;
  clips: RuntimeClipContext[];
}

export type RuntimeConstraintResult = { ok: true } | { ok: false; code: string; detail: string };

function clipRange(clip: RuntimeClipContext): { start: number; end: number } {
  return { start: clip.timeline_start_tick, end: clip.timeline_start_tick + clip.duration_ticks };
}

function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

export function validateRuntimeConstraints(
  command: { type: string; [key: string]: unknown },
  context: RuntimeContext,
): RuntimeConstraintResult {
  const fail = (code: string, detail: string): RuntimeConstraintResult => ({ ok: false, code, detail });
  if (!isValidRationalFps(context.timebase.fps_num, context.timebase.fps_den)) {
    return fail('InvalidRationalFps', 'sequence timebase is not a valid rational FPS');
  }
  const trackOf = (id: unknown) => context.tracks.find((tr) => tr.track_id === id);
  const clipOf = (id: unknown) => context.clips.find((c) => c.clip_id === id);
  const locked = (trackId: unknown) => trackOf(trackId)?.locked === true;

  const checkPlacement = (trackId: unknown, range: { start: number; end: number }, excludeClipId?: string) => {
    if (locked(trackId)) return fail('TrackLocked', 'target track is locked');
    for (const other of context.clips) {
      if (other.track_id !== trackId || other.clip_id === excludeClipId) continue;
      if (overlaps(range, clipRange(other))) {
        return fail('ConstraintViolation', 'clip would overlap a neighbour on the same track');
      }
    }
    return { ok: true } as RuntimeConstraintResult;
  };

  switch (command.type) {
    case 'InsertClip': {
      const src = { fps_num: command.fps_num as number, fps_den: command.fps_den as number };
      if (!isValidRationalFps(src.fps_num, src.fps_den)) return fail('InvalidRationalFps', 'source FPS invalid');
      const duration = convertSourceTickToSequenceTick(command.source_out_tick as number, src, context.timebase)
        - convertSourceTickToSequenceTick(command.source_in_tick as number, src, context.timebase);
      if (duration <= 0) return fail('InvalidRange', 'source range converts to zero canonical frames');
      const start = command.timeline_start_tick as number;
      return checkPlacement(command.track_id, { start, end: start + duration });
    }
    case 'MoveClip': {
      const clip = clipOf(command.clip_id);
      if (!clip) return fail('ClipNotFound', 'clip does not exist');
      const start = command.timeline_start_tick as number;
      return checkPlacement(clip.track_id, { start, end: start + clip.duration_ticks }, clip.clip_id);
    }
    case 'TrimClip': {
      const clip = clipOf(command.clip_id);
      if (!clip) return fail('ClipNotFound', 'clip does not exist');
      const start = command.timeline_start_tick as number;
      const duration = command.duration_ticks as number;
      // Source handles: the trimmed canonical range must stay inside the asset's
      // converted canonical extent; handles are never extended beyond the asset.
      const src = { fps_num: clip.fps_num, fps_den: clip.fps_den };
      const assetCanonical = convertSourceTickToSequenceTick(clip.asset_source_duration_ticks, src, context.timebase);
      const headDelta = start - clip.timeline_start_tick;
      const newSourceInCanonical = convertSourceTickToSequenceTick(clip.source_in_tick, src, context.timebase) + headDelta;
      if (newSourceInCanonical < 0 || newSourceInCanonical + duration > assetCanonical) {
        return fail('ConstraintViolation', 'trim would exceed the asset source handles');
      }
      return checkPlacement(clip.track_id, { start, end: start + duration }, clip.clip_id);
    }
    case 'SplitClip': {
      const clip = clipOf(command.clip_id);
      if (!clip) return fail('ClipNotFound', 'clip does not exist');
      if (locked(clip.track_id)) return fail('TrackLocked', 'target track is locked');
      const at = command.at_tick as number;
      const range = clipRange(clip);
      if (at <= range.start || at >= range.end) {
        return fail('ConstraintViolation', 'split point must lie strictly inside the clip range');
      }
      return { ok: true };
    }
    case 'DeleteClip':
    case 'SetTransform':
    case 'SetVolume':
    case 'AddEffect': {
      const clip = clipOf(command.clip_id);
      if (!clip) return fail('ClipNotFound', 'clip does not exist');
      if (locked(clip.track_id)) return fail('TrackLocked', 'target track is locked');
      return { ok: true };
    }
    case 'AddText': {
      if (locked(command.track_id)) return fail('TrackLocked', 'target track is locked');
      return { ok: true };
    }
    case 'AddTransition': {
      const left = clipOf(command.left_clip_id);
      const right = clipOf(command.right_clip_id);
      if (!left || !right) return fail('ClipNotFound', 'transition clip does not exist');
      if (left.clip_id === right.clip_id || left.track_id !== right.track_id) {
        return fail('ConstraintViolation', 'transition clips must be distinct clips on the same track');
      }
      if (locked(left.track_id)) return fail('TrackLocked', 'target track is locked');
      const leftRange = clipRange(left);
      if (leftRange.end !== right.timeline_start_tick) {
        return fail('ConstraintViolation', 'transition clips must be adjacent (left end = right start)');
      }
      // Handles, in canonical ticks: left tail handle is the converted asset
      // extent beyond left.source_out; right head handle is the converted
      // source_in. Each must cover half the transition duration (ceil).
      const half = Math.ceil((command.duration_ticks as number) / 2);
      const leftSrc = { fps_num: left.fps_num, fps_den: left.fps_den };
      const rightSrc = { fps_num: right.fps_num, fps_den: right.fps_den };
      const leftHandle = convertSourceTickToSequenceTick(left.asset_source_duration_ticks, leftSrc, context.timebase)
        - convertSourceTickToSequenceTick(left.source_out_tick, leftSrc, context.timebase);
      const rightHandle = convertSourceTickToSequenceTick(right.source_in_tick, rightSrc, context.timebase);
      if (leftHandle < half || rightHandle < half) {
        return fail('ConstraintViolation', 'insufficient source handle for transition duration');
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

/** Invalidation range for a range-changing command: the union of the clip's old
 *  and new timeline ranges (merged when they overlap or touch). */
export function computeAffectedRanges(
  command: { type: string; [key: string]: unknown },
  context: RuntimeContext,
): Array<{ start_tick: number; end_tick: number }> {
  const clip = context.clips.find((c) => c.clip_id === command.clip_id);
  if (!clip) return [];
  const oldRange = clipRange(clip);
  let newRange = oldRange;
  if (command.type === 'MoveClip') {
    const start = command.timeline_start_tick as number;
    newRange = { start, end: start + clip.duration_ticks };
  } else if (command.type === 'TrimClip') {
    const start = command.timeline_start_tick as number;
    newRange = { start, end: start + (command.duration_ticks as number) };
  } else if (command.type === 'DeleteClip') {
    return [{ start_tick: oldRange.start, end_tick: oldRange.end }];
  }
  const start = Math.min(oldRange.start, newRange.start);
  const end = Math.max(oldRange.end, newRange.end);
  return [{ start_tick: start, end_tick: end }];
}
