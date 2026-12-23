import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  ALLOWED_COMMANDS,
  ASSET_RESOLUTION_ERRORS,
  CONTRACT_MAX_INTEGER,
  EFFECT_TYPES,
  EVENT_TIMESTAMP_FORMAT,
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
  computeAffectedRanges,
  isValidEventTimestamp,
  parsePageToken,
  validateRuntimeConstraints,
  validateStructuredError,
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
  invalid: Array<{ expect: string; envelope_extra?: Record<string, Json>; schema_version?: string; correlation_id?: string; expected_revision?: number; asset_source_duration_ticks?: number; context_only?: boolean; command: Json }>;
};

/** Standard JSON Schema Draft 2020-12 validation via ajv (devDependency).
 *  The TS runtime validator remains a separate layer; context_only fixtures are
 *  statically valid here and only fail with runtime context (see fixture tests). */
const ajv = new Ajv2020({ strict: false, allErrors: true });
// Register the contract's custom timestamp format assertion before compiling:
// calendar-valid UTC microseconds, identical to the TS validator. Without it
// ajv would accept impossible dates the pattern cannot exclude (2026-02-30).
ajv.addFormat(EVENT_TIMESTAMP_FORMAT, isValidEventTimestamp);
const validateCommandSchema = ajv.compile(commandSchema as object);
const validateSnapshotSchema = ajv.compile(snapshotSchema as object);
const validateEventSchema = ajv.compile(eventSchema as object);

function schemaErrors(validate: typeof validateCommandSchema, value: unknown): string[] {
  return validate(value) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message ?? e.keyword}`);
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
        duration_ticks: 6006,
        source_in_tick: 0,
        source_out_tick: 5005,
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
    expect(schemaErrors(validateSnapshotSchema, snapshot)).toEqual([]);
    expect(snapshotSchema.unevaluatedProperties).toBe(false);
    expect(snapshotSchema.oneOf?.length).toBe(2); // ok | error
    expect(contractDoc).toContain('timeline_get_snapshot(sequence_id, revision?, pages?)');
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
    expect(schemaErrors(validateSnapshotSchema, errorResponse)).toEqual([]);
    expect(assertSnapshotConsistency(errorResponse, 3)).toMatchObject({ ok: false, code: 'RevisionUnavailable' });
    expect(contractDoc).toContain('Jangan diam-diam');
  });

  it('binds every pagination page to the same snapshot_token and revision', () => {
    expect(assertPageTokenBinding('seq-0001:r17:clips:0', 'seq-0001:r17', 'clips')).toBe(true);
    expect(assertPageTokenBinding('seq-0001:r18:clips:0', 'seq-0001:r17', 'clips')).toBe(false);
    expect(SNAPSHOT_LIMITS.maxClipsPerPage).toBe(2000);
    expect(SNAPSHOT_LIMITS.maxPageBytes).toBe(4 * 1024 * 1024);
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
      timeline_start_tick: 0, source_in_tick: 0, source_out_tick: 10010,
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
      expect(schemaErrors(validateCommandSchema, env)).toEqual([]);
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
        assetSourceDurationTicks: item.asset_source_duration_ticks,
      });
      expect(result, `TS validator should reject ${JSON.stringify(item.command)}`).toMatchObject({
        ok: false,
        code: item.expect,
      });
      if (item.context_only) {
        // Statically valid: only runtime context (timebase/asset duration/FPS ratio)
        // rejects it, so a static schema cannot express the rule. TS/Rust integration
        // tests must close this context; Rust parity is not yet proven.
        expect(schemaErrors(validateCommandSchema, env)).toEqual([]);
      }
      if (!item.envelope_extra && !item.context_only) {
        expect(schemaErrors(validateCommandSchema, env).length,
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
    expect(schemaErrors(validateEventSchema, validEvent)).toEqual([]);
    expect(eventSchema.unevaluatedProperties).toBe(false);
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

describe('M3 round 2 — pagination request/response contract (GPT fix 2)', () => {
  const page = (revision: number, pageIndex: number, clipIds: string[], hasMore: boolean) => ({
    schema_version: '1.0',
    status: 'ok',
    snapshot_token: `seq-0001:r${revision}`,
    sequence: {
      sequence_id: 'seq-0001', revision, schema_version: '1.0', width: 1920, height: 1080,
      fps_num: 30000, fps_den: 1001, ticks_per_second: 30000, ticks_per_frame: 1001,
      timebase: 'rational_frame_ticks',
    },
    tracks: [{ track_id: 'tr-v1', kind: 'video', name: 'V1', order_index: 0, muted: false, locked: false }],
    clips: clipIds.map((clip_id, i) => ({
      clip_id, track_id: 'tr-v1', asset_id: 'ast-0001',
      timeline_start_tick: (pageIndex * 2 + i) * 1001, duration_ticks: 1001,
      source_in_tick: 0, source_out_tick: 1001, fps_num: 30000, fps_den: 1001,
      transform: { x: 0, y: 0, scale: 1, opacity: 1, rotation: 0 }, volume: 1,
    })),
    texts: [], effects: [], transitions: [],
    pagination: {
      clips: {
        page_index: pageIndex, page_size: 2, total_items: 5, total_pages: 3, has_more: hasMore,
        page_token: `seq-0001:r${revision}:clips:${pageIndex * 2}`,
        ...(hasMore ? { next_page_token: `seq-0001:r${revision}:clips:${pageIndex * 2 + 2}` } : {}),
      },
      texts: { page_index: 0, page_size: 5000, total_items: 0, total_pages: 1, has_more: false, page_token: `seq-0001:r${revision}:texts:0` },
      effects: { page_index: 0, page_size: 5000, total_items: 0, total_pages: 1, has_more: false, page_token: `seq-0001:r${revision}:effects:0` },
      transitions: { page_index: 0, page_size: 5000, total_items: 0, total_pages: 1, has_more: false, page_token: `seq-0001:r${revision}:transitions:0` },
    },
  });

  it('defines 4 MiB per page, mandatory pagination, and per-page vs total limits', () => {
    expect(SNAPSHOT_LIMITS.maxClipsPerPage).toBe(2000);
    expect(SNAPSHOT_LIMITS.maxItemsPerPage).toBe(5000);
    expect(SNAPSHOT_LIMITS.maxPageBytes).toBe(4 * 1024 * 1024);
    for (const term of ['per page', 'pagination is mandatory', 'SnapshotTooLarge', 'maxClipsPerPage', 'total_items']) {
      expect(contractDoc).toContain(term);
    }
  });

  it('serves multi-page snapshot pinned to one revision despite a mutation between pages', () => {
    const first = page(17, 0, ['clip-0001', 'clip-0002'], true);
    expect(schemaErrors(validateSnapshotSchema, first)).toEqual([]);
    expect(assertSnapshotConsistency(first, 17).ok).toBe(true);
    // A mutation creates revision 18 between page requests; the page-2 request
    // carries the revision-17 token and must still read revision 17.
    const second = page(17, 1, ['clip-0003', 'clip-0004'], true);
    expect(schemaErrors(validateSnapshotSchema, second)).toEqual([]);
    expect(assertSnapshotConsistency(second, 17).ok).toBe(true);
    expect(parsePageToken(second.pagination.clips.page_token, 'seq-0001:r17', 'clips'))
      .toEqual({ ok: true, cursor: 2 });
    // The same token presented against revision 18 (cross-snapshot) is invalid,
    // as is a token for another collection or another sequence.
    expect(parsePageToken(second.pagination.clips.page_token, 'seq-0001:r18', 'clips').ok).toBe(false);
    expect(parsePageToken(second.pagination.clips.page_token, 'seq-0001:r17', 'texts').ok).toBe(false);
    expect(parsePageToken('seq-9999:r17:clips:2', 'seq-0001:r17', 'clips').ok).toBe(false);
    expect(parsePageToken('seq-0001:r17:clips:-1', 'seq-0001:r17', 'clips').ok).toBe(false);
    expect(assertPageTokenBinding(second.pagination.clips.next_page_token!, 'seq-0001:r17', 'clips')).toBe(true);
    expect(assertPageTokenBinding(second.pagination.clips.next_page_token!, 'seq-0001:r17', 'texts')).toBe(false);
  });
});

describe('M3 round 2 — source-media ticks vs canonical sequence ticks (GPT fix 3)', () => {
  it('names the units and keeps client source ticks in source-media ticks', () => {
    for (const term of ['source-media ticks', 'canonical sequence ticks', 'assetSourceDurationTicks', 'FFprobe']) {
      expect(contractDoc).toContain(term);
    }
    // Source ticks align to the SOURCE fps_den, not the sequence fps_den:
    // sequence 25/1 (fps_den 1) with 29.97 source ticks aligned to 1001.
    const cmd = {
      type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001',
      timeline_start_tick: 0, source_in_tick: 5005, source_out_tick: 15015,
      fps_num: 30000, fps_den: 1001,
    };
    expect(validateCommandEnvelope(envelope(cmd), { timebase: { fps_num: 25, fps_den: 1 } }).ok).toBe(true);
    const unalignedSource = { ...cmd, source_in_tick: 5006 };
    expect(validateCommandEnvelope(envelope(unalignedSource), { timebase: { fps_num: 25, fps_den: 1 } }))
      .toMatchObject({ ok: false, code: 'UnalignedTick' });
  });

  it('worked cross-FPS example: duration_ticks is canonical and differs from source diff', () => {
    // Sequence 23.976, source 29.97, source range 5..15 source frames.
    const seq = NTSC_23976; const src = { fps_num: 30000, fps_den: 1001 };
    const inSeq = convertSourceTickToSequenceTick(5005, src, seq);
    const outSeq = convertSourceTickToSequenceTick(15015, src, seq);
    expect(inSeq).toBe(4004); // floor(5 * 24000/30000) = 4 sequence frames
    expect(outSeq).toBe(12012); // floor(15 * 24000/30000) = 12 sequence frames
    expect(outSeq - inSeq).toBe(8008); // duration_ticks, canonical
    expect(15015 - 5005).toBe(10010); // source-media diff, NOT duration_ticks
    expect(2002 + (outSeq - inSeq)).toBe(10010); // timeline end = start + duration
    expect(contractDoc).toContain('10010');
    expect(contractDoc).toContain('8008');
  });

  it('compares asset duration in source-media ticks before insert', () => {
    const cmd = {
      type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001',
      timeline_start_tick: 0, source_in_tick: 0, source_out_tick: 2002,
      fps_num: 30000, fps_den: 1001,
    };
    expect(validateCommandEnvelope(envelope(cmd), { timebase: NTSC_23976, assetSourceDurationTicks: 1001 }))
      .toMatchObject({ ok: false, code: 'InvalidRange' });
    expect(validateCommandEnvelope(envelope(cmd), { timebase: NTSC_23976, assetSourceDurationTicks: 2002 }).ok).toBe(true);
  });
});

describe('M3 round 2 — runtime context validation contract (GPT fix 4)', () => {
  it('validates the rational timebase before any tick alignment modulo', () => {
    const cmd = { type: 'SplitClip', clip_id: 'clip-0001', at_tick: 1002 };
    expect(validateCommandEnvelope(envelope(cmd), { timebase: { fps_num: 30000, fps_den: 0 } }))
      .toMatchObject({ ok: false, code: 'InvalidRationalFps' });
    expect(validateCommandEnvelope(envelope(cmd), { timebase: { fps_num: 0, fps_den: 1001 } }))
      .toMatchObject({ ok: false, code: 'InvalidRationalFps' });
  });

  const ctx = {
    timebase: NTSC_2997,
    tracks: [
      { track_id: 'tr-v1', locked: false },
      { track_id: 'tr-a1', locked: true },
    ],
    clips: [
      { clip_id: 'clip-0001', track_id: 'tr-v1', timeline_start_tick: 0, duration_ticks: 4004, source_in_tick: 1001, source_out_tick: 5005, fps_num: 30000, fps_den: 1001, asset_source_duration_ticks: 20020 },
      { clip_id: 'clip-0002', track_id: 'tr-v1', timeline_start_tick: 4004, duration_ticks: 4004, source_in_tick: 4004, source_out_tick: 8008, fps_num: 30000, fps_den: 1001, asset_source_duration_ticks: 20020 },
      { clip_id: 'clip-0003', track_id: 'tr-a1', timeline_start_tick: 0, duration_ticks: 4004, source_in_tick: 0, source_out_tick: 4004, fps_num: 30000, fps_den: 1001, asset_source_duration_ticks: 20020 },
    ],
  };

  it('rejects overlap, locked-track mutation and out-of-asset trim; allows gaps', () => {
    expect(validateRuntimeConstraints(
      { type: 'MoveClip', clip_id: 'clip-0002', timeline_start_tick: 2002 }, ctx,
    )).toMatchObject({ ok: false, code: 'ConstraintViolation' });
    expect(validateRuntimeConstraints(
      { type: 'MoveClip', clip_id: 'clip-0002', timeline_start_tick: 8008 }, ctx,
    ).ok).toBe(true); // gap after clip-0001 is allowed
    expect(validateRuntimeConstraints(
      { type: 'DeleteClip', clip_id: 'clip-0003' }, ctx,
    )).toMatchObject({ ok: false, code: 'TrackLocked' });
    expect(validateRuntimeConstraints(
      { type: 'TrimClip', clip_id: 'clip-0001', timeline_start_tick: 0, duration_ticks: 30030 }, ctx,
    )).toMatchObject({ ok: false, code: 'ConstraintViolation' });
  });

  it('validates AddTransition adjacency, same-track and source handles', () => {
    expect(validateRuntimeConstraints(
      { type: 'AddTransition', left_clip_id: 'clip-0001', right_clip_id: 'clip-0002', transition_type: 'cross_dissolve', duration_ticks: 2002 }, ctx,
    ).ok).toBe(true);
    expect(validateRuntimeConstraints(
      { type: 'AddTransition', left_clip_id: 'clip-0001', right_clip_id: 'clip-0003', transition_type: 'cross_dissolve', duration_ticks: 2002 }, ctx,
    )).toMatchObject({ ok: false, code: 'ConstraintViolation' }); // cross-track
    expect(validateRuntimeConstraints(
      { type: 'AddTransition', left_clip_id: 'clip-0002', right_clip_id: 'clip-0001', transition_type: 'cross_dissolve', duration_ticks: 2002 }, ctx,
    )).toMatchObject({ ok: false, code: 'ConstraintViolation' }); // not adjacent in order
    expect(validateRuntimeConstraints(
      { type: 'AddTransition', left_clip_id: 'clip-0001', right_clip_id: 'clip-0002', transition_type: 'cross_dissolve', duration_ticks: 40040 }, ctx,
    )).toMatchObject({ ok: false, code: 'ConstraintViolation' }); // handles insufficient
  });

  it('computes invalidation ranges as the union of old and new ranges', () => {
    expect(computeAffectedRanges(
      { type: 'MoveClip', clip_id: 'clip-0002', timeline_start_tick: 8008 }, ctx,
    )).toEqual([{ start_tick: 4004, end_tick: 12012 }]);
    expect(computeAffectedRanges(
      { type: 'TrimClip', clip_id: 'clip-0001', timeline_start_tick: 1001, duration_ticks: 2002 }, ctx,
    )).toEqual([{ start_tick: 0, end_tick: 4004 }]);
    expect(contractDoc).toContain('context_only');
    expect(contractDoc).toContain('integration');
  });
});

describe('M3 round 2 — standard schema parity (GPT fix 5)', () => {
  it('ajv Draft 2020-12 rejects unknown properties via unevaluatedProperties', () => {
    const env = envelope({ type: 'DeleteClip', clip_id: 'clip-0001', bogus: 1 });
    expect(schemaErrors(validateCommandSchema, env).length).toBeGreaterThan(0);
    const snap = { schema_version: '1.0', status: 'ok', bogus: 1 };
    expect(schemaErrors(validateSnapshotSchema, snap).length).toBeGreaterThan(0);
    expect(contractDoc).toContain('ajv');
    expect(contractDoc).toContain('Draft 2020-12');
  });
});

describe('M3 round 2 — event and error consistency (GPT fix 6)', () => {
  const base = {
    event_id: 'evt-000001', schema_version: '1.0', timestamp: '2026-12-23T12:34:56.000001Z',
    correlation_id: 'corr-m3-001', sequence_id: 'seq-0001',
  };

  it('rejected event carries unchanged revision, scope none, no ranges, empty affected_ids', () => {
    const rejected = {
      ...base, event_type: 'timeline.command.rejected', revision: 17,
      error_code: 'InvalidRevision', expected_revision: 12, actual_revision: 17,
      affected_ids: [], invalidation_scope: 'none',
    };
    expect(schemaErrors(validateEventSchema, rejected)).toEqual([]);
    expect(assertEventContract(rejected).ok).toBe(true);
    expect(assertEventContract({ ...rejected, revision: 18 }).ok).toBe(false);
    expect(assertEventContract({ ...rejected, affected_ranges: [{ start_tick: 0, end_tick: 1001 }] }).ok).toBe(false);
    expect(assertEventContract({ ...rejected, affected_ids: ['clip-0001'] }).ok).toBe(false);
  });

  it('revision.changed requires previous_revision and scope/range mutual exclusion', () => {
    const changed = {
      ...base, event_type: 'timeline.revision.changed', revision: 18, previous_revision: 17,
      source: 'command', command_type: 'MoveClip', affected_ids: ['clip-0002'],
      affected_ranges: [{ start_tick: 4004, end_tick: 12012 }], invalidation_scope: 'affected_ranges',
    };
    expect(schemaErrors(validateEventSchema, changed)).toEqual([]);
    expect(assertEventContract(changed).ok).toBe(true);
    expect(assertEventContract({ ...changed, invalidation_scope: 'sequence_full' }).ok).toBe(false);
    const noRanges = { ...changed, invalidation_scope: 'sequence_full' } as Record<string, unknown>;
    delete noRanges.affected_ranges;
    expect(assertEventContract(noRanges).ok).toBe(true);
    const missingRanges = { ...changed } as Record<string, unknown>;
    delete missingRanges.affected_ranges;
    expect(assertEventContract(missingRanges).ok).toBe(false);
    expect(assertEventContract({ ...changed, previous_revision: 18 }).ok).toBe(false);
  });

  it('validates timestamp calendar values, not only the regex', () => {
    const changed = {
      ...base, event_type: 'timeline.revision.changed', revision: 18, previous_revision: 17,
      source: 'command', affected_ids: [], invalidation_scope: 'sequence_full',
    };
    expect(assertEventContract({ ...changed, timestamp: '2026-02-30T12:00:00.000001Z' }))
      .toMatchObject({ ok: false, code: 'InvalidTimestamp' });
    expect(assertEventContract({ ...changed, timestamp: '2026-12-23T24:00:00.000001Z' }))
      .toMatchObject({ ok: false, code: 'InvalidTimestamp' });
    expect(assertEventContract({ ...changed, timestamp: '2024-02-29T23:59:59.999999Z' }).ok).toBe(true);
    // Ajv/schema parity: the registered nexus-utc-microsecond format assertion
    // must reject the same impossible calendar values as the TS validator.
    expect(schemaErrors(validateEventSchema, { ...changed, timestamp: '2026-02-30T12:00:00.000001Z' }).length).toBeGreaterThan(0);
    expect(schemaErrors(validateEventSchema, { ...changed, timestamp: '2026-12-23T24:00:00.000001Z' }).length).toBeGreaterThan(0);
    expect(schemaErrors(validateEventSchema, { ...changed, timestamp: '2024-02-29T23:59:59.999999Z' })).toEqual([]);
    expect(contractDoc).toContain('nexus-utc-microsecond');
  });

  it('structured errors require retryable and never leak filesystem paths', () => {
    expect(validateStructuredError({
      code: 'AssetMissing', message: 'Referenced asset is unavailable', retryable: false, correlation_id: 'corr-m3-001',
    }).ok).toBe(true);
    expect(validateStructuredError({
      code: 'AssetMissing', message: 'Missing at F:\\AI TOOLS\\secret\\clip.mp4', retryable: false, correlation_id: 'corr-m3-001',
    }).ok).toBe(false);
    expect(validateStructuredError({
      code: 'AssetMissing', message: 'unavailable', correlation_id: 'corr-m3-001',
    }).ok).toBe(false);
    expect(contractDoc).toContain('retryable is required');
  });
});
