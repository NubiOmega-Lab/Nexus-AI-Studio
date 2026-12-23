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

export const SNAPSHOT_LIMITS = {
  maxTracks: 64,
  maxClips: 2000,
  maxItems: 5000,
  maxBytes: 4 * 1024 * 1024,
  maxAffectedIds: MAX_AFFECTED_IDS,
} as const;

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
  /** Canonical sequence ticks of the referenced asset, used to bound source_out_tick. */
  assetDurationTicks?: number;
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

/** source_in_tick is inclusive, source_out_tick is end-exclusive. */
export function sourceDurationTicks(sourceInTick: number, sourceOutTick: number): number {
  if (!isTick(sourceInTick) || !isTick(sourceOutTick) || sourceOutTick <= sourceInTick) {
    throw new RangeError('source_out_tick must exceed source_in_tick');
  }
  return sourceOutTick - sourceInTick;
}

/** Deterministic rational conversion from source canonical ticks to sequence canonical ticks.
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
  for (const key of TICK_FIELDS) {
    if (key in cmd) {
      if (!isTick(cmd[key])) return { ok: false, code: 'InvalidTick', detail: `${key} must be a non-negative safe integer tick <= ${MAX_TICK}` };
      if (context.timebase && (cmd[key] as number) % context.timebase.fps_den !== 0) {
        return { ok: false, code: 'UnalignedTick', detail: `${key} is not on a frame boundary for ${context.timebase.fps_num}/${context.timebase.fps_den}` };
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
    if (context.assetDurationTicks !== undefined
      && (cmd.source_out_tick as number) > context.assetDurationTicks) {
      return { ok: false, code: 'InvalidRange', detail: 'source_out_tick exceeds asset duration in canonical sequence ticks' };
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
  if (tracks.length > SNAPSHOT_LIMITS.maxTracks || clips.length > SNAPSHOT_LIMITS.maxClips) {
    return { ok: false, code: 'SnapshotTooLarge', detail: 'snapshot exceeds contract limits; pagination is required' };
  }
  for (const key of ['texts', 'effects', 'transitions'] as const) {
    const items = s[key];
    if (!Array.isArray(items)) return { ok: false, code: 'InvalidPayload', detail: `${key} must be an array` };
    if (items.length > SNAPSHOT_LIMITS.maxItems) {
      return { ok: false, code: 'SnapshotTooLarge', detail: `${key} exceeds contract limits; pagination is required` };
    }
  }
  if ('pagination' in s && s.pagination !== undefined) {
    const pg = s.pagination as Record<string, unknown> | null;
    if (!pg || typeof pg !== 'object' || typeof pg.page_token !== 'string'
      || !assertPageTokenBinding(pg.page_token, token)) {
      return { ok: false, code: 'InvalidRevision', detail: 'pagination page_token is not bound to the pinned snapshot_token' };
    }
    if (pg.has_more === true && (typeof pg.next_page_token !== 'string'
      || !assertPageTokenBinding(pg.next_page_token, token))) {
      return { ok: false, code: 'InvalidRevision', detail: 'next_page_token is not bound to the pinned snapshot_token' };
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
    if (!isTick(clip.timeline_start_tick) || !isTick(clip.source_in_tick) || !isTick(clip.source_out_tick)
      || (clip.source_out_tick as number) <= (clip.source_in_tick as number)
      || clip.duration_ticks !== (clip.source_out_tick as number) - (clip.source_in_tick as number)) {
      return { ok: false, code: 'InvalidRange', detail: 'clip tick range or duration is inconsistent' };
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

/** Pagination pages must carry the exact snapshot_token of the pinned revision. */
export function assertPageTokenBinding(pageToken: string, snapshotToken: string): boolean {
  return typeof pageToken === 'string' && pageToken.startsWith(`${snapshotToken}:`);
}

/** Consumer-side event invariant check: event is a hint carrying revision and range/scope. */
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
  if (typeof e.timestamp !== 'string' || !EVENT_TIMESTAMP_PATTERN.test(e.timestamp)) {
    return { ok: false, code: 'InvalidTimestamp', detail: 'timestamp must be ISO-8601 UTC with 6 fractional digits' };
  }
  if (!isTick(e.revision)) return { ok: false, code: 'InvalidRevision', detail: 'event requires an explicit new revision' };
  if (!Array.isArray(e.affected_ids) || e.affected_ids.length > SNAPSHOT_LIMITS.maxAffectedIds) {
    return { ok: false, code: 'InvalidPayload', detail: 'affected_ids must be a bounded array' };
  }
  if ('invalidation_scope' in e && !(INVALIDATION_SCOPES as readonly string[]).includes(e.invalidation_scope as string)) {
    return { ok: false, code: 'InvalidPayload', detail: 'unknown invalidation_scope' };
  }
  if ('affected_ranges' in e) {
    const ranges = e.affected_ranges;
    if (!Array.isArray(ranges)) return { ok: false, code: 'InvalidPayload', detail: 'affected_ranges must be an array' };
    for (const range of ranges as Array<Record<string, unknown>>) {
      if (!isTick(range.start_tick) || !isTick(range.end_tick) || (range.end_tick as number) <= (range.start_tick as number)) {
        return { ok: false, code: 'InvalidRange', detail: 'affected_ranges require start_tick inclusive < end_tick exclusive' };
      }
    }
  }
  if (!('affected_ranges' in e) && !('invalidation_scope' in e)) {
    return { ok: false, code: 'InvalidPayload', detail: 'event must declare affected_ranges or invalidation_scope' };
  }
  return { ok: true };
}
