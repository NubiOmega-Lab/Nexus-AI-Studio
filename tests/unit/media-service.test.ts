import { describe, expect, it } from 'vitest';
import { mapNativeAsset, mediaService } from '../../src/services/mediaService';

describe('native media service boundary', () => {
  it('maps native asset metadata into UI asset DTO', () => {
    const asset = mapNativeAsset({
      id: 'ast-1', project_id: 'prj-1', original_filename: 'clip 1.mp4',
      relative_path: 'media/ast-1_clip 1.mp4', original_path: 'C:\\media\\clip 1.mp4',
      media_type: 'video', import_mode: 'copy', processing_status: 'completed',
      file_size: 1024, checksum: 'a'.repeat(64), mime_type: 'video/mp4', container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
      video_codec: 'h264', audio_codec: 'aac', width: 1920, height: 1080,
      pix_fmt: 'yuv420p', fps_num: 30, fps_den: 1, sample_rate: 48000, channels: 2,
      duration_ticks: 900, metadata_json: '{}', created_at: '2026-12-23T10:00:00Z',
      thumbnail_path: null, proxy_path: null, waveform_path: null, error_code: null, missing: false,
    }, 30);
    expect(asset.name).toBe('clip 1.mp4');
    expect(asset.kind).toBe('video');
    expect(asset.resolution).toBe('1920×1080');
    expect(asset.codec).toBe('H.264');
    expect(asset.sizeMb).toBeGreaterThan(0);
    expect(asset.path).toBe('media/ast-1_clip 1.mp4');
  });

  it('returns normalized unavailable error in browser preview mode', async () => {
    await expect(mediaService.listAssets('prj-1')).rejects.toMatchObject({ code: 'Internal' });
  });
});
