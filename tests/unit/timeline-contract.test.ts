import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_COMMANDS,
  ASSET_RESOLUTION_ERRORS,
  CONTRACT_MAX_INTEGER,
  EFFECT_TYPES,
  INVALIDATION_SCOPES,
  M4_RENDER_BOUNDARY_ERRORS,
  MAX_FPS_DEN,
  MAX_FPS_NUM,
  MAX_TICK,
  SNAPSHOT_LIMITS,
  TIMELINE_EVENT_TYPES,
  TIMELINE_SCHEMA_VERSION,
  TRANSITION_TYPES,
  TRACK_KINDS,
  assertEventContract,
  assertPageTokenBinding,
  assertSnapshotConsistency,
  convertSourceTickToSequenceTick,
  frameToTick,
  sourceDurationTicks,
  tickToFrame,
  validateCommandEnvelope,
  type CommandEnvelope,
  type RationalFps,
  type Timebase,
} from '../../src/services/timelineContracts';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface SchemaNode {
  $ref?: string;
  type?: string;
  const?: Json;
  enum?: Json[];
  minimum?: number;
  exclusiveMinimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  required?: string[];
  properties?: Record<string, SchemaNode>;
  additionalProperties?: boolean;
  unevaluatedProperties?: boolean;
  oneOf?: SchemaNode[];
  items?: SchemaNode;
  minItems?: number;
  maxItems?: number;
}

type SchemaDoc = SchemaNode & { $defs?: Record<string, SchemaNode> };

function loadSchema(name: string): SchemaDoc {
  return JSON.parse(readFileSync(join(process.cwd(), 'schemas', name), 'utf8')) as SchemaDoc;
}

const commandSchema = loadSchema('timeline-command.schema.json');
const snapshotSchema = loadSchema('timeline-snapshot.schema.json');
const eventSchema = loadSchema('timeline-event.schema.json');
const contractDoc = readFileSync(join(process.cwd(), 'docs/TIMELINE_CONTRACT.md'), 'utf8');
const adrDoc = readFileSync(join(process.cwd(), 'docs/ADR/ADR-007-TIMELINE-COMMAND-CONTRACT.md'), 'utf8');
const fixtures = JSON.parse(
  readFileSync(join(process.cwd(), 'tests/fixtures/timeline-contract-fixtures.json'), 'utf8'),
) as {
  timebase: Timebase;
  valid: Json[];
  invalid: Array<{ expect: string; envelope_extra?: Record<string, Json>; schema_version?: string; correlation_id?: string; expected_revision?: number; asset_duration_ticks?: number; context_only?: boolean; command: Json }>;
};

/** Minimal draft 2020-12 evaluator for the schema subset used by the M3 contract files. */
function validateJsonSchema(value: Json, schema: SchemaNode, root: SchemaDoc, path = '$'): string[] {
  const errors: string[] = [];
  const node: SchemaNode = schema.$ref
    ? (() => {
        const ref = schema.$ref;
        if (!ref.startsWith('#/$defs/')) throw new Error(`Unsupported $ref: ${ref}`);
        const def = root.$defs?.[ref.slice('#/$defs/'.length)];
        if (!def) throw new Error(`Missing $defs entry: ${ref}`);
        return def;
      })()
    : schema;

  if (node.oneOf) {
    const matches = node.oneOf.map((variant) => validateJsonSchema(value, variant, root, path).length === 0);
    if (matches.filter(Boolean).length !== 1) errors.push(`${path}: must match exactly one oneOf branch`);
    return errors;
  }
  if (node.const !== undefined && value !== node.const) errors.push(`${path}: expected const ${JSON.stringify(node.const)}`);
  if (node.enum && !node.enum.some((option) => option === value)) errors.push(`${path}: not in enum`);
  if (node.type) {
    const ok =
      node.type === 'null'
        ? value === null
        : node.type === 'array'
          ? Array.isArray(value)
          : node.type === 'object'
            ? value !== null && typeof value === 'object' && !Array.isArray(value)
            : node.type === 'integer'
              ? typeof value === 'number' && Number.isSafeInteger(value)
              : typeof value === node.type;
    if (!ok) errors.push(`${path}: expected type ${node.type}`);
  }
  if (typeof value === 'number') {
    if (node.minimum !== undefined && value < node.minimum) errors.push(`${path}: below minimum ${node.minimum}`);
    if (node.exclusiveMinimum !== undefined && value <= node.exclusiveMinimum) errors.push(`${path}: at or below exclusiveMinimum ${node.exclusiveMinimum}`);
    if (node.maximum !== undefined && value > node.maximum) errors.push(`${path}: above maximum ${node.maximum}`);
  }
  if (typeof value === 'string') {
    const length = [...value].length;
    if (node.minLength !== undefined && length < node.minLength) errors.push(`${path}: shorter than ${node.minLength}`);
    if (node.maxLength !== undefined && length > node.maxLength) errors.push(`${path}: longer than ${node.maxLength}`);
    if (node.pattern && !new RegExp(node.pattern).test(value)) errors.push(`${path}: pattern mismatch`);
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, Json>;
    for (const key of node.required ?? []) {
      if (!(key in obj)) errors.push(`${path}: missing required ${key}`);
    }
    const properties = node.properties ?? {};
    for (const key of Object.keys(obj)) {
      if (node.additionalProperties === false && !(key in properties)) {
        errors.push(`${path}: additionalProperties rejects ${key}`);
      }
      if (key in properties) errors.push(...validateJsonSchema(obj[key]!, properties[key]!, root, `${path}.${key}`));
    }
  }
  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) errors.push(`${path}: too few items`);
    if (node.maxItems !== undefined && value.length > node.maxItems) errors.push(`${path}: too many items`);
    if (node.items) value.forEach((item, index) => errors.push(...validateJsonSchema(item, node.items!, root, `${path}[${index}]`)));
  }
  return errors;
}

const NTSC_23976: Timebase = { fps_num: 24000, fps_den: 1001 };
const NTSC_2997: Timebase = { fps_num: 30000, fps_den: 1001 };
const NTSC_5994: Timebase = { fps_num: 60000, fps_den: 1001 };

function envelope(command: Json): CommandEnvelope {
  return {
    schema_version: TIMELINE_SCHEMA_VERSION,
    correlation_id: 'corr-m3-001',
    expected_revision: 12,
    command: command as CommandEnvelope['command'],
  };
}

describe('M3 timeline contract — immutable snapshot per revision (Decision 1)', () => {
  const snapshot = {
    schema_version: '1.0',
    status: 'ok',
    snapshot_token: 'seq-0001:r17',
    sequence: {
      sequence_id: 'seq-0001',
      revision: 17,
      schema_version: '1.0',
      width: 1920,
      height: 1080,
      fps_num: 30000,
      fps_den: 1001,
      ticks_per_second: 30000,
      ticks_per_frame: 1001,
      timebase: 'rational_frame_ticks',
    },
    tracks: [
      { track_id: 'tr-v1', kind: 'video', name: 'V1', order_index: 0, muted: false, locked: false },
      { track_id: 'tr-a1', kind: 'audio', name: 'A1', order_index: 1, muted: false, locked: false },
    ],
    clips: [
      {
        clip_id: 'clip-0001',
        track_id: 'tr-v1',
        asset_id: 'ast-0001',
        timeline_start_tick: 0,
        duration_ticks: 4004,
        source_in_tick: 1001,
        source_out_tick: 5005,
        fps_num: 30000,
        fps_den: 1001,
        transform: { x: 0, y: 0, scale: 1, opacity: 1, rotation: 0 },
        volume: 1,
      },
      {
        clip_id: 'clip-0002',
        track_id: 'tr-v1',
        asset_id: 'ast-0002',
        timeline_start_tick: 4004,
        duration_ticks: 2002,
        source_in_tick: 0,
        source_out_tick: 2002,
        fps_num: 24000,
        fps_den: 1001,
        transform: { x: 0, y: 0, scale: 1, opacity: 1, rotation: 0 },
        volume: 1,
      },
    ],
    texts: [],
    effects: [],
    transitions: [],
  } as unknown as Json;

  it('publishes a closed snapshot schema with explicit revision, ordered tracks and pinned asset IDs', () => {
    expect(validateJsonSchema(snapshot, snapshotSchema, snapshotSchema)).toEqual([]);
    expect(snapshotSchema.additionalProperties).toBe(false);
    expect(snapshotSchema.oneOf?.length).toBe(2); // ok | error
    expect(contractDoc).toContain('timeline_get_snapshot(sequence_id, revision?)');
    expect(contractDoc).toContain('RevisionUnavailable');
    expect(contractDoc).toContain('SequenceNotFound');
    expect(contractDoc).toContain('UnsupportedSnapshotSchemaVersion');
    expect(contractDoc).toContain('SnapshotTooLarge');
    expect(contractDoc).toContain('render job');
    expect(contractDoc).toContain('snapshot_token');
  });

  it('enforces explicit revision, deterministic ordering and clip-to-revision binding', () => {
    expect(assertSnapshotConsistency(snapshot, 17).ok).toBe(true);
    const wrongRevision = assertSnapshotConsistency(snapshot, 18);
    expect(wrongRevision).toMatchObject({ ok: false, code: 'RevisionUnavailable' });
    const missingRevision = assertSnapshotConsistency(
      { ...(snapshot as Record<string, Json>), sequence: { ...((snapshot as Record<string, Json>).sequence as Record<string, Json>), revision: undefined } },
      undefined,
    );
    expect(missingRevision).toMatchObject({ ok: false, code: 'InvalidRevision' });
  });

  it('never silently replaces a requested unavailable revision with the latest revision', () => {
    const errorResponse = {
      schema_version: '1.0',
      status: 'error',
      error: {
        code: 'RevisionUnavailable',
        message: 'Requested revision is not available under the retention policy',
        retryable: false,
        correlation_id: 'corr-m3-001',
        sequence_id: 'seq-0001',
        revision: 3,
      },
    } as unknown as Json;
    expect(validateJsonSchema(errorResponse, snapshotSchema, snapshotSchema)).toEqual([]);
    expect(assertSnapshotConsistency(errorResponse, 3)).toMatchObject({ ok: false, code: 'RevisionUnavailable' });
    expect(contractDoc).toContain('Jangan diam-diam');
  });

  it('binds every pagination page to the same snapshot_token and revision', () => {
    expect(assertPageTokenBinding('seq-0001:r17:clip-0001', 'seq-0001:r17')).toBe(true);
    expect(assertPageTokenBinding('seq-0001:r18:clip-0001', 'seq-0001:r17')).toBe(false);
    expect(SNAPSHOT_LIMITS.maxClips).toBe(2000);
    expect(contractDoc).toContain('page_token');
  });
});

describe('M3 timeline contract — source FPS, source range and rational timebase (Decision 2)', () => {
  it('defines frame-accurate rational timebase: ticks_per_second = fps_num, ticks_per_frame = fps_den', () => {
    for (const tb of [NTSC_23976, NTSC_2997, NTSC_5994]) {
      expect(tb.ticks_per_second ?? tb.fps_num).toBe(tb.fps_num);
      expect(frameToTick(1, tb)).toBe(tb.fps_den);
      expect(tickToFrame(frameToTick(1, tb), tb)).toBe(1);
      expect(tickToFrame(frameToTick(1000, tb), tb)).toBe(1000);
    }
    expect(frameToTick(1, NTSC_23976)).toBe(1001);
    expect(frameToTick(1, NTSC_2997)).toBe(1001);
    expect(frameToTick(1, NTSC_5994)).toBe(1001);
  });

  it('proves a 1000 ticks/sec timebase cannot represent NTSC frame boundaries exactly', () => {
    for (const tb of [NTSC_23976, NTSC_2997, NTSC_5994]) {
      expect(Number.isInteger((1 * tb.fps_den * 1000) / tb.fps_num)).toBe(false);
    }
    expect(tickToFrame(1001, NTSC_23976)).toBe(1);
    expect(tickToFrame(1001, NTSC_2997)).toBe(1);
    expect(tickToFrame(1001, NTSC_5994)).toBe(1);
  });

  it('treats InsertClip fps_num/fps_den as source FPS; sequence FPS stays authoritative', () => {
    const command = {
      type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001',
      timeline_start_tick: 0, source_in_tick: 0, source_out_tick: 1001,
      fps_num: 30000, fps_den: 1001,
    };
    expect(validateCommandEnvelope(envelope(command), { timebase: NTSC_23976 }).ok).toBe(true);
    expect(validateCommandEnvelope(envelope(command), { timebase: NTSC_5994 }).ok).toBe(true);
    expect(contractDoc).toContain('FPS sumber');
    expect(contractDoc).toContain('tidak boleh mengganti timebase sequence');
  });

  it('converts 23.976/29.97, 29.97/23.976 and 59.94/29.97 by rational integer arithmetic', () => {
    const cases: Array<[Timebase, RationalFps, number, number]> = [
      [NTSC_23976, { fps_num: 30000, fps_den: 1001 }, 10, 8], // 10 * 24000/30000 = 8 frames
      [NTSC_2997, { fps_num: 24000, fps_den: 1001 }, 8, 10],  // 8 * 30000/24000 = 10 frames
      [NTSC_5994, { fps_num: 30000, fps_den: 1001 }, 10, 20], // 10 * 60000/30000 = 20 frames
    ];
    for (const [sequence, source, sourceFrame, expectedSeqFrame] of cases) {
      const srcTick = frameToTick(sourceFrame, { fps_num: source.fps_num, fps_den: source.fps_den });
      expect(convertSourceTickToSequenceTick(srcTick, source, sequence)).toBe(frameToTick(expectedSeqFrame, sequence));
    }
  });

  it('defines source_in_tick inclusive, source_out_tick end-exclusive and duration by subtraction', () => {
    expect(sourceDurationTicks(1001, 4004)).toBe(3003);
    expect(validateCommandEnvelope(envelope({
      type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001',
      timeline_start_tick: 0, source_in_tick: 1001, source_out_tick: 1001,
      fps_num: 30000, fps_den: 1001,
    }), { timebase: NTSC_2997 })).toMatchObject({ ok: false, code: 'InvalidRange' });
    expect(contractDoc).toContain('end-exclusive');
    expect(contractDoc).toContain('source_out_tick - source_in_tick');
  });

  it('truncates unaligned source timestamps to the preceding frame boundary and rejects unsafe overflow', () => {
    expect(convertSourceTickToSequenceTick(1002, { fps_num: 24000, fps_den: 1001 }, NTSC_2997)).toBe(1001);
    expect(() => convertSourceTickToSequenceTick(MAX_TICK, { fps_num: 24000, fps_den: 1001 }, NTSC_5994)).toThrow(/overflow|safe/i);
    expect(() => frameToTick(Number.MAX_SAFE_INTEGER, NTSC_2997)).toThrow(/overflow|safe/i);
    expect(() => tickToFrame(1002, NTSC_2997)).toThrow(/boundary/i);
    expect(CONTRACT_MAX_INTEGER).toBe(Number.MAX_SAFE_INTEGER);
    expect(CONTRACT_MAX_INTEGER).toBeLessThan(9223372036854775807); // Rust i64 / SQLite INTEGER
    expect(contractDoc).toContain('truncation');
  });
});

describe('M3 timeline contract — payload semantics and three-layer validation (Decision 3)', () => {
  it('publishes a closed 12-command allowlist with closed nested objects', () => {
    expect(commandSchema.properties?.schema_version?.const).toBe('1.0');
    expect(commandSchema.properties?.expected_revision?.maximum).toBe(CONTRACT_MAX_INTEGER);
    expect(commandSchema.properties?.command?.unevaluatedProperties).toBe(false);
    expect(commandSchema.properties?.command?.properties?.type?.enum).toEqual(ALLOWED_COMMANDS);
    expect(ALLOWED_COMMANDS).toHaveLength(12);
    const variants = commandSchema.properties?.command?.oneOf ?? [];
    expect(variants).toHaveLength(12);
    for (const variant of variants) {
      expect(variant.additionalProperties).toBe(false);
      expect(variant.unevaluatedProperties).toBe(false);
      expect(variant.required?.length).toBeGreaterThan(0);
    }
    const transform = variants.find((v) => v.properties?.type?.const === 'SetTransform')?.properties?.transform;
    expect(transform?.additionalProperties).toBe(false);
    expect(transform?.unevaluatedProperties).toBe(false);
    expect(transform?.properties?.rotation?.maximum).toBe(360);
    expect(transform?.properties?.opacity?.maximum).toBe(1);
    expect(transform?.properties?.scale?.exclusiveMinimum).toBe(0);
    expect(transform?.properties?.x?.maximum).toBe(1000000000);
    const effect = variants.find((v) => v.properties?.type?.const === 'AddEffect');
    expect(effect?.properties?.effect_type?.enum).toEqual(EFFECT_TYPES);
    expect(effect?.properties?.parameters?.additionalProperties).toBe(false);
    const transition = variants.find((v) => v.properties?.type?.const === 'AddTransition');
    expect(transition?.properties?.transition_type?.enum).toEqual(TRANSITION_TYPES);
    expect(MAX_FPS_NUM).toBe(240000);
    expect(MAX_FPS_DEN).toBe(100000);
  });

  it('accepts every shared valid fixture in both JSON Schema and TS validator', () => {
    for (const command of fixtures.valid) {
      const env = envelope(command);
      expect(validateJsonSchema(env as unknown as Json, commandSchema, commandSchema)).toEqual([]);
      expect(validateCommandEnvelope(env, { timebase: fixtures.timebase })).toEqual({ ok: true });
    }
  });

  it('rejects every shared invalid fixture with the same semantics in JSON Schema and TS validator', () => {
    for (const item of fixtures.invalid) {
      const env = {
        ...envelope(item.command),
        ...(item.envelope_extra ?? {}),
        ...(item.schema_version !== undefined ? { schema_version: item.schema_version } : {}),
        ...(item.correlation_id !== undefined ? { correlation_id: item.correlation_id } : {}),
        ...(item.expected_revision !== undefined ? { expected_revision: item.expected_revision } : {}),
      } as unknown as CommandEnvelope;
      const result = validateCommandEnvelope(env, {
        timebase: fixtures.timebase,
        assetDurationTicks: item.asset_duration_ticks,
      });
      expect(result, `TS validator should reject ${JSON.stringify(item.command)}`).toMatchObject({
        ok: false,
        code: item.expect,
      });
      if (!item.envelope_extra && !item.context_only) {
        expect(validateJsonSchema(env as unknown as Json, commandSchema, commandSchema).length,
          `JSON Schema should reject ${JSON.stringify(item.command)}`).toBeGreaterThan(0);
      }
    }
  });

  it('does not present DeleteTrack as an active command and keeps DeleteClip supported', () => {
    expect(ALLOWED_COMMANDS).not.toContain('DeleteTrack');
    expect(ALLOWED_COMMANDS).toContain('DeleteClip');
    expect(contractDoc).toContain('DeleteTrack belum didukung');
    expect(contractDoc).not.toContain('DeleteClip/DeleteTrack');
    expect(adrDoc).toContain('DeleteTrack');
  });

  it('states deferred payload features and explicit semantics for transform, volume, effect, text, transition, overlap and trim', () => {
    for (const term of [
      'linear', 'degrees', 'top-left', 'end-exclusive', 'crop', 'blend mode', 'keyframe',
      'pan', 'fade-in', 'fade-out', 'playback speed', 'linked audio', 'right (out) source handle',
      'ConstraintViolation', 'effect_registry_version',
    ]) {
      expect(contractDoc).toContain(term);
    }
    expect(TRACK_KINDS).toEqual(['video', 'audio', 'overlay', 'text']);
    expect(INVALIDATION_SCOPES).toContain('sequence_full');
  });
});

describe('M3 timeline contract — preview proxy vs render original resolution (Decision 4)', () => {
  it('defines asset ID references, safe path policy and checksum verification points', () => {
    expect(contractDoc).toContain('assets.id');
    expect(contractDoc).toContain('path_policy');
    expect(contractDoc).toContain('SHA-256');
    expect(contractDoc).toContain('path traversal');
    expect(contractDoc).toContain('tidak boleh menerima arbitrary path');
  });

  it('specifies structured M3 asset resolution errors and separates M4 render job errors', () => {
    expect(ASSET_RESOLUTION_ERRORS.map((e) => e.code)).toEqual([
      'AssetMissing', 'ProxyNotReady', 'MediaCorrupt', 'UnsupportedCodec',
    ]);
    expect(M4_RENDER_BOUNDARY_ERRORS.map((e) => e.code)).toEqual([
      'RenderCancelled', 'DiskFull', 'OutputExists',
    ]);
    for (const error of [...ASSET_RESOLUTION_ERRORS, ...M4_RENDER_BOUNDARY_ERRORS]) {
      expect(error.retryable).toBeTypeOf('boolean');
      expect(error.message.length).toBeGreaterThan(0);
    }
    expect(contractDoc).toContain('allow_original_fallback');
    expect(contractDoc).toContain('AssetNotFound');
  });
});

describe('M3 timeline contract — preview invalidation events (Decision 5)', () => {
  const validEvent = {
    event_id: 'evt-000001',
    schema_version: '1.0',
    event_type: 'timeline.command.applied',
    timestamp: '2026-12-23T12:34:56.000001Z',
    correlation_id: 'corr-m3-001',
    sequence_id: 'seq-0001',
    revision: 18,
    previous_revision: 17,
    command_type: 'InsertClip',
    affected_ids: ['clip-0003', 'ast-0001'],
    affected_ranges: [{ start_tick: 0, end_tick: 3003 }],
    invalidation_scope: 'affected_ranges',
  } as unknown as Json;

  it('publishes a closed event schema with revision, timestamp and affected ranges/scope', () => {
    expect(validateJsonSchema(validEvent, eventSchema, eventSchema)).toEqual([]);
    expect(eventSchema.additionalProperties).toBe(false);
    expect(eventSchema.oneOf).toHaveLength(TIMELINE_EVENT_TYPES.length);
    expect(assertEventContract(validEvent).ok).toBe(true);
    expect(assertEventContract({ ...(validEvent as Record<string, Json>), affected_ranges: [{ start_tick: 3003, end_tick: 1001 }] })).toMatchObject({
      ok: false,
      code: 'InvalidRange',
    });
    expect(assertEventContract({ ...(validEvent as Record<string, Json>), timestamp: '2026-12-23T12:34:56Z' })).toMatchObject({
      ok: false,
      code: 'InvalidTimestamp',
    });
  });

  it('declares events as hints and pinned snapshot as the source of truth', () => {
    expect(contractDoc).toContain('EVENT ADALAH HINT');
    expect(contractDoc).toContain('SUMBER KEBENARAN');
    expect(contractDoc).toContain('timeline.command.rejected');
    expect(contractDoc).toContain('timeline.undo.applied');
    expect(contractDoc).toContain('timeline.redo.applied');
    expect(contractDoc).toContain('end_tick exclusive');
  });
});

describe('M3 timeline contract — M3/M4 output boundary and versioning (Decision 6)', () => {
  it('keeps M4 output parameters out of timeline mutation commands', () => {
    for (const param of ['pixel_format', 'color_space', 'sample_rate', 'bitrate', 'overwrite_policy']) {
      expect(contractDoc).toContain(param);
      expect(JSON.stringify(commandSchema)).not.toContain(param);
    }
    expect(contractDoc).toContain('render in/out range');
    expect(contractDoc).toContain('encoder');
  });

  it('defines additive/minor vs major version rules, unknown fields, snapshot and history replay rules', () => {
    for (const term of [
      'minor', 'major', 'UnsupportedHistoryVersion', 'history_commands',
      'UnsupportedSnapshotSchemaVersion', 'command_history_version', 'migration',
    ]) {
      expect(contractDoc).toContain(term);
    }
    expect(adrDoc).toContain('versioning');
  });
});
