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

/**
 * Typed request bridge for commands whose Tauri handler takes a closed
 * `request` object instead of the generic RPC envelope (M3 timeline IPC).
 * Still the single place UI-adjacent code reaches Tauri invoke.
 */
export async function invokeNativeRequest<T>(command: string, request: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) throw normalizeNativeError('Native runtime unavailable');
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<T>(command, { request });
  } catch (error) {
    throw normalizeNativeError(error);
  }
}

/** Redact credential-like tokens and absolute paths from user-facing text. */
export function sanitizeNativeMessage(message: string): string {
  return redact(message) || 'Native command failed';
}
