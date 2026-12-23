import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_COMMANDS,
  TIMELINE_SCHEMA_VERSION,
  frameToTick,
  tickToFrame,
  validateCommandEnvelope,
  type CommandEnvelope,
  type Timebase,
} from '../../src/services/timelineContracts';

interface SchemaNode {
  const?: string;
  enum?: string[];
  additionalProperties?: boolean;
  unevaluatedProperties?: boolean;
  required?: string[];
  properties?: Record<string, SchemaNode>;
  oneOf?: SchemaNode[];
}
const schema = JSON.parse(readFileSync(join(process.cwd(), 'schemas/timeline-command.schema.json'), 'utf8')) as {
  additionalProperties?: boolean;
  unevaluatedProperties?: boolean;
  properties: Record<string, SchemaNode>;
};

const NTSC_23976: Timebase = { fps_num: 24000, fps_den: 1001 };
const NTSC_2997: Timebase = { fps_num: 30000, fps_den: 1001 };
const NTSC_5994: Timebase = { fps_num: 60000, fps_den: 1001 };

const validEnvelope: CommandEnvelope = {
  schema_version: TIMELINE_SCHEMA_VERSION,
  correlation_id: 'corr-m3-001',
  expected_revision: 12,
  command: { type: 'SplitClip', clip_id: 'clip-0001', at_tick: 1001 },
};

describe('M3 timeline command contract — frame-accurate timebase', () => {
  it('defines rational frame-accurate timebase: ticks_per_second = fps_num, ticks_per_frame = fps_den', () => {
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
      const tickAtFrame1In1000 = (1 * tb.fps_den * 1000) / tb.fps_num;
      expect(Number.isInteger(tickAtFrame1In1000)).toBe(false);
    }
    expect(tickToFrame(1001, NTSC_23976)).toBe(1);
    expect(tickToFrame(1001, NTSC_2997)).toBe(1);
    expect(tickToFrame(1001, NTSC_5994)).toBe(1);
  });

  it('accepts exact boundary frames for 23.976, 29.97 and 59.94 and rejects unaligned ticks', () => {
    for (const tb of [NTSC_23976, NTSC_2997, NTSC_5994]) {
      const boundary = frameToTick(100, tb);
      expect(validateCommandEnvelope({ ...validEnvelope, command: { type: 'SplitClip', clip_id: 'clip-0001', at_tick: boundary } }, { timebase: tb }).ok).toBe(true);
      const unaligned = validateCommandEnvelope({ ...validEnvelope, command: { type: 'SplitClip', clip_id: 'clip-0001', at_tick: boundary + 1 } }, { timebase: tb });
      expect(unaligned).toMatchObject({ ok: false, code: 'UnalignedTick' });
    }
  });
});

describe('M3 timeline command contract — strict payloads and allowlist', () => {
  it('publishes strict JSON Schema with closed envelope and command payloads', () => {
    expect(schema.additionalProperties).toBe(false);
    expect(schema.unevaluatedProperties).toBe(false);
    expect(schema.properties.schema_version?.const).toBe('1.0');
    expect(schema.properties.correlation_id).toBeDefined();
    expect(schema.properties.expected_revision).toBeDefined();
    expect(schema.properties.command?.unevaluatedProperties).toBe(false);
    const commandType = schema.properties.command?.properties?.type;
    expect(commandType?.enum).toEqual(ALLOWED_COMMANDS);
    expect(ALLOWED_COMMANDS).toHaveLength(12);
    const variants = schema.properties.command?.oneOf ?? [];
    expect(variants).toHaveLength(ALLOWED_COMMANDS.length);
    for (const variant of variants) {
      expect(variant.additionalProperties).toBe(false);
      expect(variant.unevaluatedProperties).toBe(false);
      expect(variant.required?.length).toBeGreaterThan(0);
    }
  });

  it('accepts valid envelopes with per-command strict payloads', () => {
    expect(validateCommandEnvelope(validEnvelope, { timebase: NTSC_2997 })).toEqual({ ok: true });
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: {
        type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001',
        timeline_start_tick: 0, source_in_tick: 0, source_out_tick: 3003,
        fps_num: 30000, fps_den: 1001,
      },
    }, { timebase: NTSC_2997 }).ok).toBe(true);
  });

  it('rejects unknown properties at envelope and command level', () => {
    expect(validateCommandEnvelope({ ...validEnvelope, extra_field: 'bad' } as unknown as CommandEnvelope)).toMatchObject({ ok: false, code: 'UnknownProperty' });
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: { type: 'SplitClip', clip_id: 'clip-0001', at_tick: 1001, shell: 'rm -rf /' },
    } as unknown as CommandEnvelope)).toMatchObject({ ok: false, code: 'UnknownProperty' });
  });

  it('rejects invalid payloads, float ticks, negative ticks, invalid ranges and invalid FPS', () => {
    expect(validateCommandEnvelope({ ...validEnvelope, command: { type: 'SplitClip', clip_id: 'clip-0001' } })).toMatchObject({ ok: false, code: 'InvalidPayload' });
    expect(validateCommandEnvelope({ ...validEnvelope, command: { type: 'SplitClip', clip_id: 'clip-0001', at_tick: 9.5 } } as unknown as CommandEnvelope)).toMatchObject({ ok: false, code: 'InvalidTick' });
    expect(validateCommandEnvelope({ ...validEnvelope, command: { type: 'SplitClip', clip_id: 'clip-0001', at_tick: -1 } })).toMatchObject({ ok: false, code: 'InvalidTick' });
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: { type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001', timeline_start_tick: 0, source_in_tick: 1001, source_out_tick: 0, fps_num: 24000, fps_den: 1001 },
    })).toMatchObject({ ok: false, code: 'InvalidRange' });
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: { type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001', timeline_start_tick: 0, source_in_tick: 0, source_out_tick: 1001, fps_num: 30, fps_den: 0 },
    })).toMatchObject({ ok: false, code: 'InvalidRationalFps' });
  });

  it('rejects stale revisions when current revision context is supplied', () => {
    expect(validateCommandEnvelope({ ...validEnvelope, expected_revision: 11 }, { current_revision: 12 })).toMatchObject({ ok: false, code: 'InvalidRevision' });
    expect(validateCommandEnvelope(validEnvelope, { current_revision: 12 })).toEqual({ ok: true });
    expect(validateCommandEnvelope({ ...validEnvelope, expected_revision: -1 })).toMatchObject({ ok: false, code: 'InvalidRevision' });
  });

  it('enforces the closed command allowlist', () => {
    for (const type of ALLOWED_COMMANDS) {
      expect(ALLOWED_COMMANDS).toContain(type);
    }
    for (const bad of ['RunShell', 'SqlQuery', 'WriteFile', 'ExecuteSkill']) {
      expect(validateCommandEnvelope({ ...validEnvelope, command: { type: bad } } as unknown as CommandEnvelope)).toMatchObject({ ok: false, code: 'UnsupportedCommand' });
    }
  });

  it('defines validation errors, events and inverse_command undo representation in the contract doc', () => {
    const contractDoc = readFileSync(join(process.cwd(), 'docs/TIMELINE_CONTRACT.md'), 'utf8');
    expect(contractDoc).toContain('InvalidRevision');
    expect(contractDoc).toContain('UnalignedTick');
    expect(contractDoc).toContain('UnknownProperty');
    expect(contractDoc).toContain('timeline.command.applied');
    expect(contractDoc).toContain('inverse_command');
  });
});
