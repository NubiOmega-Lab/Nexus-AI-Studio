import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_COMMANDS,
  TIMELINE_SCHEMA_VERSION,
  validateCommandEnvelope,
  type CommandEnvelope,
} from '../../src/services/timelineContracts';

interface SchemaNode {
  const?: string;
  enum?: string[];
  properties?: Record<string, SchemaNode>;
}
const schema = JSON.parse(readFileSync(join(process.cwd(), 'schemas/timeline-command.schema.json'), 'utf8')) as {
  properties: Record<string, SchemaNode>;
};

const validEnvelope: CommandEnvelope = {
  schema_version: TIMELINE_SCHEMA_VERSION,
  correlation_id: 'corr-m3-001',
  expected_revision: 12,
  command: {
    type: 'SplitClip',
    clip_id: 'clip-0001',
    at_tick: 270,
  },
};

describe('M3 timeline command contract (draft, contract-only)', () => {
  it('publishes the JSON schema with schema version, correlation ID, revision and allowlisted commands', () => {
    expect(schema.properties.schema_version?.const).toBe('1.0');
    expect(schema.properties.correlation_id).toBeDefined();
    expect(schema.properties.expected_revision).toBeDefined();
    expect(schema.properties.command?.properties?.type?.enum).toEqual(ALLOWED_COMMANDS);
  });

  it('accepts a valid integer-tick command envelope', () => {
    expect(validateCommandEnvelope(validEnvelope)).toEqual({ ok: true });
  });

  it('rejects unsupported commands, invalid revisions and float ticks', () => {
    expect(validateCommandEnvelope({ ...validEnvelope, expected_revision: -1 }).ok).toBe(false);
    expect(validateCommandEnvelope({ ...validEnvelope, expected_revision: 12.5 }).ok).toBe(false);
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: { type: 'RunShell', command_line: 'rm -rf /' },
    } as unknown as CommandEnvelope).ok).toBe(false);
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: { type: 'SplitClip', clip_id: 'clip-0001', at_tick: 9.5 },
    } as unknown as CommandEnvelope).ok).toBe(false);
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: { type: 'SplitClip', clip_id: 'clip-0001', at_tick: -1 },
    }).ok).toBe(false);
  });

  it('validates rational FPS and source in/out ranges', () => {
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: { type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001', timeline_start_tick: 0, source_in_tick: 0, source_out_tick: 300, fps_num: 30000, fps_den: 1001 },
    }).ok).toBe(true);
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: { type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001', timeline_start_tick: 0, source_in_tick: 300, source_out_tick: 100, fps_num: 30, fps_den: 1 },
    }).ok).toBe(false);
    expect(validateCommandEnvelope({
      ...validEnvelope,
      command: { type: 'InsertClip', track_id: 'tr-v1', asset_id: 'ast-0001', timeline_start_tick: 0, source_in_tick: 0, source_out_tick: 300, fps_num: 30, fps_den: 0 },
    }).ok).toBe(false);
  });

  it('defines validation error, event and undo/redo inverse representations', () => {
    expect(ALLOWED_COMMANDS).toContain('DeleteClip');
    const contractDoc = readFileSync(join(process.cwd(), 'docs/TIMELINE_CONTRACT.md'), 'utf8');
    expect(contractDoc).toContain('InvalidRevision');
    expect(contractDoc).toContain('timeline.command.applied');
    expect(contractDoc).toContain('inverse_command');
  });
});
