export const IPC_SCHEMA_VERSION = '1.0' as const;

export type RpcErrorCode = 'InvalidInput' | 'NotFound' | 'PermissionDenied' | 'Unsupported' | 'Internal';

export interface RpcEnvelope<T> {
  schema_version: typeof IPC_SCHEMA_VERSION;
  correlation_id: string;
  payload: T;
}

export interface RpcError {
  code: RpcErrorCode;
  message: string;
}

export interface RuntimeInfo {
  app_name: string;
  app_version: string;
  schema_version: string;
  runtime: 'tauri' | 'web';
  capabilities: string[];
}

export interface HealthResult {
  status: 'ok';
  app_name: string;
  schema_version: string;
  ffmpeg_available: boolean;
}
