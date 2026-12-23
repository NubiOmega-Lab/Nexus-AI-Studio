import type { Asset } from '../types/domain';
import { invokeNative } from './bridge';

export interface NativeAsset {
  id: string;
  project_id: string;
  original_filename: string;
  relative_path: string;
  original_path: string;
  media_type: string;
  import_mode: 'copy' | 'reference';
  processing_status: string;
  file_size: number;
  checksum: string | null;
  mime_type: string | null;
  container_format: string | null;
  video_codec: string | null;
  audio_codec: string | null;
  width: number | null;
  height: number | null;
  pix_fmt: string | null;
  fps_num: number | null;
  fps_den: number | null;
  sample_rate: number | null;
  channels: number | null;
  duration_ticks: number | null;
  metadata_json: string;
  created_at: string;
  thumbnail_path: string | null;
  proxy_path: string | null;
  waveform_path: string | null;
  error_code: string | null;
  missing: boolean;
}

export interface NativeMediaJob {
  id: string;
  project_id: string;
  asset_id: string;
  correlation_id: string;
  stage: string;
  state: string;
  progress: number;
  error_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface MediaMetadata {
  container_format: string | null;
  duration_sec: number;
  size_bytes: number;
  video_codec: string | null;
  audio_codec: string | null;
  width: number | null;
  height: number | null;
  pix_fmt: string | null;
  fps_num: number | null;
  fps_den: number | null;
  sample_rate: number | null;
  channels: number | null;
  stream_count: number;
}

export function mapNativeAsset(record: NativeAsset, fps = 30): Asset {
  const type = record.media_type === 'audio' ? 'audio' : record.media_type === 'image' ? 'image' : 'video';
  const fpsNum = record.fps_num && record.fps_den ? record.fps_num / record.fps_den : fps;
  const codec = record.video_codec
    ? record.video_codec.toUpperCase().replace('H264', 'H.264').replace('HEVC', 'H.265')
    : record.audio_codec?.toUpperCase() ?? record.container_format ?? undefined;
  return {
    id: record.id,
    projectId: record.project_id,
    name: record.original_filename,
    kind: type,
    durationTicks: record.duration_ticks ?? 0,
    sizeMb: record.file_size > 0 ? Math.max(0.01, Number((record.file_size / (1024 * 1024)).toFixed(2))) : 0,
    resolution: record.width && record.height ? `${record.width}×${record.height}` : undefined,
    codec,
    importedAt: record.created_at.replace('T', ' ').slice(0, 16),
    path: record.relative_path,
    fpsNum,
    sourceFpsNum: record.fps_num ?? undefined,
    sourceFpsDen: record.fps_den ?? undefined,
    durationSec: parseDurationSec(record.metadata_json),
    importMode: record.import_mode,
    processingStatus: record.processing_status,
    checksum: record.checksum ?? undefined,
    missing: record.missing,
    errorCode: record.error_code ?? undefined,
    originalPath: record.original_path,
  };
}

function parseDurationSec(metadataJson: string): number | undefined {
  try {
    const parsed = JSON.parse(metadataJson) as { duration_sec?: unknown };
    return typeof parsed.duration_sec === 'number' && Number.isFinite(parsed.duration_sec) && parsed.duration_sec > 0
      ? parsed.duration_sec
      : undefined;
  } catch {
    return undefined;
  }
}

/** Typed native media service boundary. Never called directly from UI modules. */
export const mediaService = {
  async importAssets(projectId: string, paths: string[], importMode: 'copy' | 'reference'): Promise<string[]> {
    return invokeNative<string[]>('media_import', { project_id: projectId, paths, import_mode: importMode });
  },
  async listAssets(projectId: string): Promise<NativeAsset[]> {
    return invokeNative<NativeAsset[]>('media_list', { project_id: projectId });
  },
  async listJobs(projectId: string): Promise<NativeMediaJob[]> {
    return invokeNative<NativeMediaJob[]>('media_jobs', { project_id: projectId });
  },
  async cancelJob(jobId: string): Promise<void> {
    await invokeNative('media_job_cancel', { job_id: jobId });
  },
  async retryJob(jobId: string): Promise<void> {
    await invokeNative('media_job_retry', { job_id: jobId });
  },
  async relinkAsset(assetId: string, newPath: string): Promise<NativeAsset> {
    return invokeNative<NativeAsset>('media_relink', { asset_id: assetId, new_path: newPath });
  },
  async removeAsset(assetId: string): Promise<void> {
    await invokeNative('media_remove', { asset_id: assetId });
  },
  async thumbnail(assetId: string): Promise<string | null> {
    return invokeNative<string | null>('media_thumbnail', { asset_id: assetId });
  },
  async waveform(assetId: string): Promise<number[] | null> {
    return invokeNative<number[] | null>('media_waveform', { asset_id: assetId });
  },
  async probe(path: string): Promise<MediaMetadata> {
    return invokeNative<MediaMetadata>('media_probe', { path });
  },
};
