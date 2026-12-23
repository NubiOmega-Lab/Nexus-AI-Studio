import { describe, expect, it, vi } from 'vitest';
import {
  TimelineService,
  TimelineServiceError,
  mapSnapshotToUiTimeline,
  type TimelineSnapshot,
  type TimelineTransport,
} from '../../src/services/timelineService';

function snapshot(revision: number, overrides: Partial<TimelineSnapshot> = {}): TimelineSnapshot {
  const token = `seq-test:r${revision}`;
  const page = (collection: string, total: number) => ({
    page_index: 0,
    page_size: 2000,
    total_items: total,
    total_pages: 1,
    has_more: false,
    page_token: `${token}:${collection}:0`,
  });
  return {
    schema_version: '1.0',
    status: 'ok',
    snapshot_token: token,
    sequence: {
      sequence_id: 'seq-test',
      revision,
      schema_version: '1.0',
      width: 1920,
      height: 1080,
      fps_num: 30,
      fps_den: 1,
      ticks_per_second: 30,
      ticks_per_frame: 1,
      timebase: 'rational_frame_ticks',
    },
    tracks: [{ track_id: 'trk-v1', kind: 'video', name: 'V1 Video', order_index: 0, muted: false, locked: false }],
    clips: [],
    texts: [],
    effects: [],
    transitions: [],
    pagination: { clips: page('clips', 0), texts: page('texts', 0), effects: page('effects', 0), transitions: page('transitions', 0) },
    ...overrides,
  };
}

function applied(revision: number, generatedId?: string) {
  return {
    status: 'applied',
    sequence_id: 'seq-test',
    revision,
    previous_revision: revision - 1,
    command_type: 'CreateTrack',
    ...(generatedId ? { generated_id: generatedId } : {}),
    affected_ids: generatedId ? [generatedId] : [],
    events: [],
  };
}

describe('TimelineService typed IPC boundary', () => {
  it('opens a sequence from the pinned snapshot and tracks its revision', async () => {
    const transport = vi.fn<TimelineTransport>(async (command, request) => {
      expect(command).toBe('timeline_get_snapshot');
      expect(request.sequence_id).toBe('seq-test');
      expect(typeof request.correlation_id).toBe('string');
      return snapshot(3);
    });
    const service = new TimelineService(transport);
    const snap = await service.openSequence('seq-test');
    expect(snap.sequence.revision).toBe(3);
    expect(service.revision).toBe(3);
    expect(service.sequenceId).toBe('seq-test');
  });

  it('builds a closed envelope with expected_revision and correlation, then reconciles from snapshot', async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const transport: TimelineTransport = async (command, request) => {
      calls.push([command, request]);
      if (command === 'timeline_get_snapshot') {
        const revision = typeof request.revision === 'number' ? request.revision : 3;
        return snapshot(revision);
      }
      return applied(4, 'trk-a1');
    };
    const service = new TimelineService(transport);
    await service.openSequence('seq-test');
    const outcome = await service.apply({
      type: 'CreateTrack',
      track_id: 'trk-a1',
      name: 'A1 Narration',
      track_type: 'audio',
    });
    expect(outcome.revision).toBe(4);
    expect(outcome.generatedId).toBe('trk-a1');
    expect(outcome.snapshot?.sequence.revision).toBe(4);
    expect(service.revision).toBe(4);
    const applyCall = calls.find(([c]) => c === 'timeline_apply_command')!;
    expect(applyCall[1].sequence_id).toBe('seq-test');
    const envelope = applyCall[1].envelope as Record<string, unknown>;
    expect(envelope.schema_version).toBe('1.0');
    expect(envelope.expected_revision).toBe(3);
    expect(typeof envelope.correlation_id).toBe('string');
    expect((envelope.correlation_id as string).length).toBeGreaterThanOrEqual(4);
    expect(envelope.command).toEqual({
      type: 'CreateTrack',
      track_id: 'trk-a1',
      name: 'A1 Narration',
      track_type: 'audio',
    });
    // Reconciliation reads the pinned new revision, not latest.
    const reconcile = calls.filter(([c]) => c === 'timeline_get_snapshot').at(-1)!;
    expect(reconcile[1].revision).toBe(4);
  });

  it('rejects a locally invalid command without touching IPC', async () => {
    const transport = vi.fn<TimelineTransport>(async () => snapshot(0));
    const service = new TimelineService(transport);
    await service.openSequence('seq-test');
    transport.mockClear();
    await expect(
      service.apply({ type: 'SetVolume', clip_id: 'clip-1', volume: 99 } as never),
    ).rejects.toMatchObject({ code: 'InvalidPayload' });
    expect(transport).not.toHaveBeenCalled();
  });

  it('refuses to apply before a snapshot establishes the revision', async () => {
    const transport = vi.fn<TimelineTransport>(async () => applied(1));
    const service = new TimelineService(transport);
    await expect(service.apply({ type: 'DeleteClip', clip_id: 'clip-1' })).rejects.toMatchObject({
      code: 'RevisionUnknown',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('on stale revision refreshes the snapshot and throws a safe stale error', async () => {
    let snapshotCalls = 0;
    const transport: TimelineTransport = async (command) => {
      if (command === 'timeline_get_snapshot') {
        snapshotCalls += 1;
        return snapshot(snapshotCalls === 1 ? 3 : 7);
      }
      return {
        status: 'rejected',
        error: {
          code: 'InvalidRevision',
          message: 'Stale revision',
          retryable: true,
          correlation_id: 'corr-stale-1',
          sequence_id: 'seq-test',
          revision: 7,
        },
        events: [],
      };
    };
    const service = new TimelineService(transport);
    await service.openSequence('seq-test');
    const error = await service
      .apply({ type: 'DeleteClip', clip_id: 'clip-1' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TimelineServiceError);
    expect(error).toMatchObject({ code: 'InvalidRevision', stale: true, actualRevision: 7 });
    // Snapshot was refreshed so the UI can reconcile instead of guessing.
    expect(service.revision).toBe(7);
    expect(service.snapshot?.sequence.revision).toBe(7);
  });

  it('maps structured rejections and strips absolute paths from messages', async () => {
    const transport: TimelineTransport = async (command) => {
      if (command === 'timeline_get_snapshot') return snapshot(1);
      return {
        status: 'rejected',
        error: {
          code: 'AssetNotFound',
          message: 'Asset missing at C:\\Users\\secret\\media\\clip.mp4 (sk-abcdefghijklmnop)',
          retryable: false,
          correlation_id: 'corr-asset-1',
          asset_id: 'ast-missing',
        },
        events: [],
      };
    };
    const service = new TimelineService(transport);
    await service.openSequence('seq-test');
    const error = (await service
      .apply({
        type: 'InsertClip',
        track_id: 'trk-v1',
        asset_id: 'ast-missing',
        timeline_start_tick: 0,
        source_in_tick: 0,
        source_out_tick: 30,
        fps_num: 30,
        fps_den: 1,
      })
      .catch((e: unknown) => e)) as TimelineServiceError;
    expect(error.code).toBe('AssetNotFound');
    expect(error.message).not.toContain('C:\\');
    expect(error.message).not.toContain('sk-');
    expect(service.revision).toBe(1);
  });

  it('undo and redo send expected_revision and reconcile', async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    let revision = 5;
    const transport: TimelineTransport = async (command, request) => {
      calls.push([command, request]);
      if (command === 'timeline_get_snapshot') return snapshot(revision);
      revision = command === 'timeline_undo' ? 6 : 7;
      return applied(revision);
    };
    const service = new TimelineService(transport);
    await service.openSequence('seq-test');
    await service.undo();
    await service.redo();
    const undoCall = calls.find(([c]) => c === 'timeline_undo')!;
    expect(undoCall[1]).toMatchObject({ sequence_id: 'seq-test', expected_revision: 5 });
    const redoCall = calls.find(([c]) => c === 'timeline_redo')!;
    expect(redoCall[1]).toMatchObject({ sequence_id: 'seq-test', expected_revision: 6 });
    expect(service.revision).toBe(7);
  });

  it('follows pinned pagination tokens until every collection is complete', async () => {
    const clip = (id: string, start: number) => ({
      clip_id: id,
      track_id: 'trk-v1',
      asset_id: 'ast-1',
      timeline_start_tick: start,
      duration_ticks: 30,
      source_in_tick: 0,
      source_out_tick: 30,
      fps_num: 30,
      fps_den: 1,
      transform: { x: 0, y: 0, scale: 1, opacity: 1, rotation: 0 },
      volume: 1,
    });
    const transport: TimelineTransport = async (_command, request) => {
      const pages = request.pages as Record<string, string> | undefined;
      if (!pages?.clips) {
        const first = snapshot(2, { clips: [clip('clip-1', 0)] });
        first.pagination.clips = {
          page_index: 0, page_size: 1, total_items: 2, total_pages: 2, has_more: true,
          page_token: 'seq-test:r2:clips:0', next_page_token: 'seq-test:r2:clips:1',
        };
        return first;
      }
      expect(pages.clips).toBe('seq-test:r2:clips:1');
      expect(request.revision).toBe(2);
      const second = snapshot(2, { clips: [clip('clip-2', 30)] });
      second.pagination.clips = {
        page_index: 1, page_size: 1, total_items: 2, total_pages: 2, has_more: false,
        page_token: 'seq-test:r2:clips:1',
      };
      return second;
    };
    const service = new TimelineService(transport);
    const snap = await service.openSequence('seq-test');
    expect(snap.clips.map((c) => c.clip_id)).toEqual(['clip-1', 'clip-2']);
  });

  it('creates a sequence through IPC and loads its revision-0 snapshot', async () => {
    const transport: TimelineTransport = async (command, request) => {
      if (command === 'timeline_create_sequence') {
        expect(request).toMatchObject({ project_id: 'prj-1', name: 'Main', fps_num: 30, fps_den: 1 });
        return { status: 'ok', sequence: snapshot(0).sequence };
      }
      return snapshot(0);
    };
    const service = new TimelineService(transport);
    const created = await service.createSequence({
      projectId: 'prj-1', name: 'Main', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1,
    });
    expect(created.sequence.sequence_id).toBe('seq-test');
    expect(service.revision).toBe(0);
  });

  it('reports native unavailable honestly when no transport is injected outside Tauri', async () => {
    const service = new TimelineService();
    await expect(service.openSequence('seq-test')).rejects.toMatchObject({ code: 'NativeUnavailable' });
  });

  it('maps a native snapshot to UI timeline state in frame ticks', () => {
    const snap = snapshot(9, {
      clips: [{
        clip_id: 'clip-1', track_id: 'trk-v1', asset_id: 'ast-1',
        timeline_start_tick: 30, duration_ticks: 60, source_in_tick: 15, source_out_tick: 75,
        fps_num: 30, fps_den: 1,
        transform: { x: 0, y: 0, scale: 1, opacity: 0.5, rotation: 0 }, volume: 0.8,
      }],
      texts: [{
        text_id: 'text-1', track_id: 'trk-v1', clip_id: 'text-1', text: 'Hello',
        timeline_start_tick: 0, duration_ticks: 90,
      }],
    });
    const ui = mapSnapshotToUiTimeline(snap, {
      projectId: 'prj-1',
      assetNames: new Map([['ast-1', 'hero.mp4']]),
      playheadTick: 12,
      zoom: 18,
      snapping: true,
      selectedClipId: 'clip-1',
    });
    expect(ui.revision).toBe(9);
    expect(ui.sequenceId).toBe('seq-test');
    expect(ui.syncState).toBe('native');
    expect(ui.tracks).toHaveLength(1);
    expect(ui.clips.find((c) => c.id === 'clip-1')).toMatchObject({
      name: 'hero.mp4', startTick: 30, durationTicks: 60, sourceInTick: 15, volume: 0.8,
    });
    expect(ui.clips.find((c) => c.id === 'text-1')).toMatchObject({ kind: 'text', label: 'Hello' });
    expect(ui.past).toEqual([]);
    expect(ui.future).toEqual([]);
  });
});
