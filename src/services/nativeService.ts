import { invokeNative, isTauriRuntime } from './bridge';
import { IPC_SCHEMA_VERSION, type HealthResult, type RuntimeInfo } from './contracts';

/** Thin frontend service boundary. Components use this, not Tauri APIs directly. */
export const nativeService = {
  runtimeInfo(): RuntimeInfo {
    return {
      app_name: 'NEXUS AI Video Studio',
      app_version: '1.3.0-ui',
      schema_version: IPC_SCHEMA_VERSION,
      runtime: isTauriRuntime() ? 'tauri' : 'web',
      capabilities: isTauriRuntime() ? ['core:default', 'app:info', 'app:health'] : ['web:preview'],
    };
  },

  async healthCheck(): Promise<HealthResult> {
    if (!isTauriRuntime()) {
      return { status: 'ok', app_name: 'NEXUS AI Video Studio', schema_version: IPC_SCHEMA_VERSION, ffmpeg_available: false };
    }
    return invokeNative<HealthResult>('app_health', {});
  },
};
