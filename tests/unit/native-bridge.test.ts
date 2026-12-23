import { describe, expect, it } from 'vitest';
import { isTauriRuntime, normalizeNativeError } from '../../src/services/bridge';
import { IPC_SCHEMA_VERSION, type RpcEnvelope } from '../../src/services/contracts';

describe('typed native service boundary', () => {
  it('defines a versioned IPC envelope contract', () => {
    const env: RpcEnvelope<{ ping: string }> = {
      schema_version: IPC_SCHEMA_VERSION,
      correlation_id: 'corr-1',
      payload: { ping: 'ok' },
    };
    expect(env.schema_version).toBe('1.0');
    expect(env.correlation_id).toBe('corr-1');
  });

  it('normalizes unknown runtime errors without leaking paths or secrets', () => {
    const err = normalizeNativeError(new Error('API key sk-12345 at F:\\secret\\file.db'));
    expect(err.code).toBe('Internal');
    expect(err.message).not.toContain('sk-12345');
    expect(err.message).not.toContain('F:\\');
  });

  it('detects non-Tauri browser runtime safely', () => {
    expect(isTauriRuntime()).toBe(false);
  });
});
