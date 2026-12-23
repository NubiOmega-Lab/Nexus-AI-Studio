/** M3 Timeline Command Contract (review-ready; contract-only, no native engine yet). */
export const TIMELINE_SCHEMA_VERSION = '1.0' as const;

export const ALLOWED_COMMANDS = [
  'CreateTrack',
  'UpdateTrack',
  'InsertClip',
  'SplitClip',
  'TrimClip',
  'MoveClip',
  'DeleteClip',
  'SetTransform',
  'SetVolume',
  'AddText',
  'AddEffect',
  'AddTransition',
] as const;

export type TimelineCommandType = (typeof ALLOWED_COMMANDS)[number];

/** Frame-accurate rational timebase: ticks_per_second = fps_num, ticks_per_frame = fps_den.
 *  For 24000/1001, 30000/1001 and 60000/1001 every frame boundary is an exact integer tick. */
export interface Timebase {
  fps_num: number;
  fps_den: number;
  ticks_per_second?: number; // equal to fps_num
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
  | 'InvalidPayload';

export type ContractValidationResult = { ok: true } | { ok: false; code: ContractValidationError; detail: string };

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

export function ticksPerSecond(tb: Timebase): number {
  return tb.fps_num;
}

export function ticksPerFrame(tb: Timebase): number {
  return tb.fps_den;
}

export function frameToTick(frame: number, tb: Timebase): number {
  if (!Number.isSafeInteger(frame) || frame < 0) throw new Error('frame must be a non-negative integer');
  return frame * tb.fps_den;
}

export function tickToFrame(tick: number, tb: Timebase): number {
  if (!Number.isSafeInteger(tick) || tick < 0 || tick % tb.fps_den !== 0) {
    throw new Error('tick is not on a frame boundary');
  }
  return tick / tb.fps_den;
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function isTick(value: unknown): value is number {
  return isInt(value) && value >= 0;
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
    return { ok: false, code: 'InvalidRevision', detail: 'expected_revision must be a non-negative integer' };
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
  const payloadSpec = COMMAND_PAYLOADS[cmd.type as TimelineCommandType];
  for (const key of Object.keys(cmd)) {
    if (!(payloadSpec.allowed as readonly string[]).includes(key)) {
      return { ok: false, code: 'UnknownProperty', detail: `Unknown ${cmd.type} property: ${key}` };
    }
  }
  for (const key of payloadSpec.required) {
    if (!(key in cmd) || cmd[key] === undefined || cmd[key] === null) {
      return { ok: false, code: 'InvalidPayload', detail: `${cmd.type} requires ${key}` };
    }
  }
  for (const key of ID_FIELDS) {
    if (key in cmd && (typeof cmd[key] !== 'string' || !ID.test(cmd[key] as string))) {
      return { ok: false, code: 'InvalidId', detail: `Invalid ${key}` };
    }
  }
  for (const key of TICK_FIELDS) {
    if (key in cmd) {
      if (!isTick(cmd[key])) return { ok: false, code: 'InvalidTick', detail: `${key} must be a non-negative integer tick` };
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
    if (!isInt(cmd.fps_num) || !isInt(cmd.fps_den) || (cmd.fps_num as number) <= 0 || (cmd.fps_den as number) <= 0) {
      return { ok: false, code: 'InvalidRationalFps', detail: 'fps_num and fps_den must be positive integers' };
    }
  }
  if (cmd.type === 'InsertClip' && (cmd.source_out_tick as number) <= (cmd.source_in_tick as number)) {
    return { ok: false, code: 'InvalidRange', detail: 'source_out_tick must exceed source_in_tick' };
  }
  if (cmd.type === 'TrimClip' && (cmd.duration_ticks as number) <= 0) {
    return { ok: false, code: 'InvalidRange', detail: 'duration_ticks must be positive' };
  }
  if (cmd.type === 'SetVolume' && (typeof cmd.volume !== 'number' || cmd.volume < 0 || cmd.volume > 4)) {
    return { ok: false, code: 'InvalidPayload', detail: 'volume must be between 0 and 4' };
  }
  if (cmd.type === 'SetTransform') {
    const t = cmd.transform;
    if (!t || typeof t !== 'object' || Array.isArray(t)) {
      return { ok: false, code: 'InvalidPayload', detail: 'transform must be an object' };
    }
    for (const k of Object.keys(t as Record<string, unknown>)) {
      if (!['x', 'y', 'scale', 'opacity', 'rotation'].includes(k)) {
        return { ok: false, code: 'UnknownProperty', detail: `Unknown transform property: ${k}` };
      }
    }
  }
  if (cmd.type === 'AddText' && (typeof cmd.text !== 'string' || cmd.text.length === 0 || cmd.text.length > 500)) {
    return { ok: false, code: 'InvalidPayload', detail: 'text must be 1..500 characters' };
  }
  return { ok: true };
}
