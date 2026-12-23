/** M3 Timeline Command Contract (draft for review; no native engine implementation yet). */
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

export interface RationalFps {
  fps_num: number; // positive integer numerator
  fps_den: number; // positive integer denominator
}

export interface CommandEnvelope {
  schema_version: typeof TIMELINE_SCHEMA_VERSION;
  correlation_id: string;
  expected_revision: number; // non-negative integer; checked atomically before apply
  command: {
    type: TimelineCommandType;
    [key: string]: unknown;
  };
}

export type ContractValidationError =
  | 'InvalidSchemaVersion'
  | 'InvalidCorrelationId'
  | 'InvalidRevision'
  | 'UnsupportedCommand'
  | 'InvalidId'
  | 'InvalidTick'
  | 'InvalidRationalFps'
  | 'InvalidRange'
  | 'InvalidPayload';

export type ContractValidationResult = { ok: true } | { ok: false; code: ContractValidationError; detail: string };

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;
const CORR = /^[A-Za-z0-9][A-Za-z0-9_.:-]{3,127}$/;

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function isTick(value: unknown): value is number {
  return isInt(value) && value >= 0;
}

export function validateCommandEnvelope(envelope: CommandEnvelope): ContractValidationResult {
  if (!envelope || typeof envelope !== 'object') return { ok: false, code: 'InvalidPayload', detail: 'Envelope must be an object' };
  if (envelope.schema_version !== TIMELINE_SCHEMA_VERSION) return { ok: false, code: 'InvalidSchemaVersion', detail: 'Unsupported schema version' };
  if (typeof envelope.correlation_id !== 'string' || !CORR.test(envelope.correlation_id)) {
    return { ok: false, code: 'InvalidCorrelationId', detail: 'Invalid correlation_id' };
  }
  if (!isInt(envelope.expected_revision) || envelope.expected_revision < 0) {
    return { ok: false, code: 'InvalidRevision', detail: 'expected_revision must be a non-negative integer' };
  }
  const cmd = envelope.command;
  if (!cmd || typeof cmd !== 'object' || !(ALLOWED_COMMANDS as readonly string[]).includes(cmd.type)) {
    return { ok: false, code: 'UnsupportedCommand', detail: 'Command type not in allowlist' };
  }
  const idFields = ['clip_id', 'track_id', 'asset_id', 'left_clip_id', 'right_clip_id'];
  for (const key of idFields) {
    if (key in cmd && (typeof cmd[key] !== 'string' || !ID.test(cmd[key] as string))) {
      return { ok: false, code: 'InvalidId', detail: `Invalid ${key}` };
    }
  }
  const tickFields = ['at_tick', 'timeline_start_tick', 'source_in_tick', 'source_out_tick', 'duration_ticks', 'delta_start', 'delta_end'];
  for (const key of tickFields) {
    if (key in cmd && !isTick(cmd[key])) {
      return { ok: false, code: 'InvalidTick', detail: `${key} must be a non-negative integer tick` };
    }
  }
  if (cmd.type === 'InsertClip') {
    if (!('fps_num' in cmd) || !('fps_den' in cmd) || !isInt(cmd.fps_num) || !isInt(cmd.fps_den) || (cmd.fps_num as number) <= 0 || (cmd.fps_den as number) <= 0) {
      return { ok: false, code: 'InvalidRationalFps', detail: 'fps_num and fps_den must be positive integers' };
    }
    if (!isTick(cmd.source_in_tick) || !isTick(cmd.source_out_tick) || cmd.source_out_tick <= cmd.source_in_tick) {
      return { ok: false, code: 'InvalidRange', detail: 'source_out_tick must exceed source_in_tick' };
    }
  }
  if (cmd.type === 'TrimClip' && !isTick(cmd.duration_ticks)) {
    return { ok: false, code: 'InvalidRange', detail: 'TrimClip requires non-negative duration_ticks' };
  }
  return { ok: true };
}
