import { IPC_SCHEMA_VERSION, type RpcEnvelope, type RpcError } from './contracts';

let counter = 0;

export function nextCorrelationId(): string {
  counter += 1;
  return `nx-${Date.now().toString(36)}-${counter}`;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Strip credential-like tokens and absolute Windows/Unix paths from error text. */
function redact(message: string): string {
  return message
    .replace(/(sk-[A-Za-z0-9_-]+|AIza[0-9A-Za-z_-]{10,})/g, '[redacted]')
    .replace(/[A-Za-z]:\\[^\s"']+/g, '[path]')
    .replace(/(?<=\s)\/[^\s"']+/g, '[path]')
    .slice(0, 240);
}

export function normalizeNativeError(error: unknown): RpcError {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Native command failed';
  return { code: 'Internal', message: redact(raw) || 'Native command failed' };
}

export function wrapEnvelope<T>(payload: T): RpcEnvelope<T> {
  return { schema_version: IPC_SCHEMA_VERSION, correlation_id: nextCorrelationId(), payload };
}

/** Single typed bridge to Tauri IPC; never called directly from UI components. */
export async function invokeNative<T>(command: string, payload: unknown = {}): Promise<T> {
  if (!isTauriRuntime()) throw normalizeNativeError('Native runtime unavailable');
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<T>(command, { envelope: wrapEnvelope(payload) });
  } catch (error) {
    throw normalizeNativeError(error);
  }
}
