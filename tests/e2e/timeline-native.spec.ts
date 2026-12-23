import { expect, test } from '@playwright/test';

/**
 * M3.8 E2E: the browser harness has no Tauri runtime, so this spec injects
 * a clearly-labelled in-page IPC test double implementing the timeline_*
 * request/response shapes (revision guard, pinned snapshot, undo/redo) and
 * persisting to localStorage so reload exercises the recovery path. It
 * verifies the UI/service wiring; native gateway correctness is covered by
 * the Rust integration tests, not by this double.
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const KEY = 'nexus.e2e.native-timeline';
    const load = () => {
      try {
        const raw = window.localStorage.getItem(KEY);
        if (raw) return JSON.parse(raw);
      } catch { /* fresh state below */ }
      return {
        revision: 0, counter: 0, tracks: [], clips: [], texts: [],
        effects: [], transitions: [], undoStack: [], redoStack: [],
      };
    };
    const save = (state: unknown) => window.localStorage.setItem(KEY, JSON.stringify(state));
    const snapshot = (state: any) => {
      const token = `seq-e2e:r${state.revision}`;
      const pageInfo = (collection: string, total: number) => ({
        page_index: 0, page_size: 2000, total_items: total, total_pages: 1,
        has_more: false, page_token: `${token}:${collection}:0`,
      });
      return {
        schema_version: '1.0', status: 'ok', snapshot_token: token,
        sequence: {
          sequence_id: 'seq-e2e', revision: state.revision, schema_version: '1.0',
          width: 1920, height: 1080, fps_num: 30, fps_den: 1,
          ticks_per_second: 30, ticks_per_frame: 1, timebase: 'rational_frame_ticks',
        },
        tracks: state.tracks, clips: state.clips, texts: state.texts,
        effects: state.effects, transitions: state.transitions,
        pagination: {
          clips: pageInfo('clips', state.clips.length),
          texts: pageInfo('texts', state.texts.length),
          effects: pageInfo('effects', state.effects.length),
          transitions: pageInfo('transitions', state.transitions.length),
        },
      };
    };
    const core = (state: any) => JSON.parse(JSON.stringify({
      revision: state.revision, counter: state.counter, tracks: state.tracks,
      clips: state.clips, texts: state.texts, effects: state.effects,
      transitions: state.transitions,
    }));
    const applied = (state: any, commandType: string, generatedId?: string) => ({
      status: 'applied', sequence_id: 'seq-e2e', revision: state.revision,
      previous_revision: state.revision - 1, command_type: commandType,
      ...(generatedId ? { generated_id: generatedId } : {}),
      affected_ids: generatedId ? [generatedId] : [], events: [],
    });
    const stale = (state: any, correlationId: string) => ({
      status: 'rejected',
      error: {
        code: 'InvalidRevision', message: 'Stale revision', retryable: true,
        correlation_id: correlationId, sequence_id: 'seq-e2e', revision: state.revision,
      },
      events: [],
    });
    const project = {
      id: 'prj-e2e', name: 'E2E Native Cut', root_path: 'projects/prj-e2e',
      manifest_path: 'projects/prj-e2e/manifest.json', manifest_version: 1,
      settings_json: '{}', created_at: '2026-12-24T00:00:00Z', updated_at: '2026-12-24T00:00:00Z',
    };
    const sequenceRecord = {
      id: 'seq-e2e', project_id: 'prj-e2e', name: 'Main', width: 1920, height: 1080,
      fps_num: 30, fps_den: 1, timebase: 30, duration_ticks: 0,
    };
    const asset = {
      id: 'ast-e2e-1', project_id: 'prj-e2e', original_filename: 'hero_e2e.mp4',
      relative_path: 'media/hero_e2e.mp4', original_path: 'media/hero_e2e.mp4',
      media_type: 'video', import_mode: 'copy', processing_status: 'completed',
      file_size: 1048576, checksum: null, mime_type: 'video/mp4', container_format: 'mp4',
      video_codec: 'h264', audio_codec: null, width: 1920, height: 1080, pix_fmt: 'yuv420p',
      fps_num: 30, fps_den: 1, sample_rate: null, channels: null, duration_ticks: 360,
      metadata_json: JSON.stringify({ duration_sec: 12 }),
      created_at: '2026-12-24T00:00:00Z', thumbnail_path: null, proxy_path: null,
      waveform_path: null, error_code: null, missing: false,
    };

    (window as any).__TAURI_INTERNALS__ = {
      invoke: async (command: string, args: any) => {
        const state = load();
        switch (command) {
          case 'project_list': return [project];
          case 'settings_get': return {};
          case 'project_open':
            return { project, sequences: [sequenceRecord], recovery: { recovered: false, revision: state.revision, reason: '' } };
          case 'project_autosave_checkpoint': return null;
          case 'media_list': return [asset];
          case 'media_jobs': return [];
          case 'timeline_get_snapshot': {
            const request = args.request;
            if (typeof request.revision === 'number' && request.revision !== state.revision) {
              return {
                schema_version: '1.0', status: 'error',
                error: {
                  code: 'RevisionUnavailable', message: 'Requested revision is not retained',
                  retryable: false, correlation_id: request.correlation_id,
                  sequence_id: 'seq-e2e', revision: request.revision,
                },
              };
            }
            return snapshot(state);
          }
          case 'timeline_apply_command': {
            const envelope = args.request.envelope;
            if (envelope.expected_revision !== state.revision) return stale(state, envelope.correlation_id);
            state.undoStack.push(core(state));
            state.redoStack = [];
            const cmd = envelope.command;
            let generatedId: string | undefined;
            state.counter += 1;
            if (cmd.type === 'CreateTrack') {
              state.tracks.push({
                track_id: cmd.track_id, kind: cmd.track_type, name: cmd.name,
                order_index: state.tracks.length, muted: false, locked: false,
              });
              generatedId = cmd.track_id;
            } else if (cmd.type === 'UpdateTrack') {
              const track = state.tracks.find((t: any) => t.track_id === cmd.track_id);
              if (track && typeof cmd.muted === 'boolean') track.muted = cmd.muted;
            } else if (cmd.type === 'InsertClip') {
              generatedId = `clip-e2e-${state.counter}`;
              state.clips.push({
                clip_id: generatedId, track_id: cmd.track_id, asset_id: cmd.asset_id,
                timeline_start_tick: cmd.timeline_start_tick,
                duration_ticks: cmd.source_out_tick - cmd.source_in_tick,
                source_in_tick: cmd.source_in_tick, source_out_tick: cmd.source_out_tick,
                fps_num: cmd.fps_num, fps_den: cmd.fps_den,
                transform: { x: 0, y: 0, scale: 1, opacity: 1, rotation: 0 }, volume: 1,
              });
            } else if (cmd.type === 'SplitClip') {
              const clip = state.clips.find((c: any) => c.clip_id === cmd.clip_id);
              generatedId = `clip-e2e-${state.counter}`;
              const rightDuration = clip.timeline_start_tick + clip.duration_ticks - cmd.at_tick;
              const right = {
                ...clip, clip_id: generatedId, timeline_start_tick: cmd.at_tick,
                duration_ticks: rightDuration,
                source_in_tick: clip.source_in_tick + (cmd.at_tick - clip.timeline_start_tick),
              };
              clip.duration_ticks = cmd.at_tick - clip.timeline_start_tick;
              clip.source_out_tick = clip.source_in_tick + clip.duration_ticks;
              state.clips.push(right);
              state.clips.sort((a: any, b: any) => a.timeline_start_tick - b.timeline_start_tick);
            } else if (cmd.type === 'TrimClip') {
              const clip = state.clips.find((c: any) => c.clip_id === cmd.clip_id);
              clip.source_in_tick += cmd.timeline_start_tick - clip.timeline_start_tick;
              clip.timeline_start_tick = cmd.timeline_start_tick;
              clip.duration_ticks = cmd.duration_ticks;
              clip.source_out_tick = clip.source_in_tick + cmd.duration_ticks;
            } else if (cmd.type === 'MoveClip') {
              const clip = state.clips.find((c: any) => c.clip_id === cmd.clip_id);
              clip.timeline_start_tick = cmd.timeline_start_tick;
            } else if (cmd.type === 'DeleteClip') {
              state.clips = state.clips.filter((c: any) => c.clip_id !== cmd.clip_id);
            } else if (cmd.type === 'SetVolume') {
              state.clips.find((c: any) => c.clip_id === cmd.clip_id).volume = cmd.volume;
            } else if (cmd.type === 'SetTransform') {
              const clip = state.clips.find((c: any) => c.clip_id === cmd.clip_id);
              clip.transform = { ...clip.transform, ...cmd.transform };
            } else if (cmd.type === 'AddText') {
              generatedId = `text-e2e-${state.counter}`;
              state.texts.push({
                text_id: generatedId, track_id: cmd.track_id, clip_id: generatedId,
                text: cmd.text, timeline_start_tick: cmd.timeline_start_tick,
                duration_ticks: cmd.duration_ticks,
              });
            } else if (cmd.type === 'AddEffect') {
              generatedId = `eff-e2e-${state.counter}`;
              state.effects.push({
                effect_id: generatedId, clip_id: cmd.clip_id,
                effect_type: cmd.effect_type, parameters: cmd.parameters,
              });
            } else if (cmd.type === 'AddTransition') {
              generatedId = `trn-e2e-${state.counter}`;
              const left = state.clips.find((c: any) => c.clip_id === cmd.left_clip_id);
              state.transitions.push({
                transition_id: generatedId, track_id: left.track_id,
                left_clip_id: cmd.left_clip_id, right_clip_id: cmd.right_clip_id,
                transition_type: cmd.transition_type, duration_ticks: cmd.duration_ticks,
              });
            }
            state.revision += 1;
            save(state);
            return applied(state, cmd.type, generatedId);
          }
          case 'timeline_undo':
          case 'timeline_redo': {
            const request = args.request;
            if (request.expected_revision !== state.revision) return stale(state, request.correlation_id);
            const from = command === 'timeline_undo' ? state.undoStack : state.redoStack;
            const to = command === 'timeline_undo' ? state.redoStack : state.undoStack;
            if (from.length === 0) {
              return {
                status: 'rejected',
                error: {
                  code: 'ConstraintViolation', message: 'Nothing to undo or redo',
                  retryable: false, correlation_id: request.correlation_id, sequence_id: 'seq-e2e',
                },
                events: [],
              };
            }
            to.push(core(state));
            const restored = from.pop();
            const revision = state.revision + 1;
            Object.assign(state, restored, { revision });
            save(state);
            return applied(state, command === 'timeline_undo' ? 'Undo' : 'Redo');
          }
          default:
            throw new Error(`Unhandled IPC command in E2E double: ${command}`);
        }
      },
    };
  });
});

test('native timeline: create track, insert, title, split, undo/redo, stale error, reload recovery', async ({ page }) => {
  await page.goto('/#editor');
  await expect(page.getByTestId('timeline-sync-status')).toHaveText('Native timeline · saved');
  await expect(page.getByText('Timeline is empty')).toBeVisible();

  await page.getByRole('button', { name: 'Add track' }).click();
  await expect(page.getByText('V1 Video')).toBeVisible();
  await expect(page.getByText('Sequence rev 1')).toBeVisible();

  await page.getByRole('button', { name: 'Add hero_e2e.mp4 to timeline' }).click();
  await expect(page.getByRole('button', { name: 'Select clip hero_e2e.mp4' })).toBeVisible();
  await expect(page.getByText('Sequence rev 2')).toBeVisible();

  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByLabel('Title text').fill('Native Title');
  await page.getByRole('button', { name: 'Add title' }).click();
  await expect(page.getByRole('button', { name: 'Select clip Title: Native Title' })).toBeVisible();

  // Split the video clip at ~5s, then undo and redo through the gateway.
  await page.getByRole('button', { name: 'Select clip hero_e2e.mp4' }).click();
  await page.getByRole('slider', { name: 'Playhead position' }).click({ position: { x: 95, y: 10 } });
  await page.getByRole('button', { name: /Split at playhead/ }).click();
  await expect(page.getByRole('button', { name: 'Select clip hero_e2e.mp4' })).toHaveCount(2);

  await page.getByRole('button', { name: /Undo/ }).click();
  await expect(page.getByRole('button', { name: 'Select clip hero_e2e.mp4' })).toHaveCount(1);
  await page.getByRole('button', { name: /Redo/ }).click();
  await expect(page.getByRole('button', { name: 'Select clip hero_e2e.mp4' })).toHaveCount(2);

  // Another writer moves the revision: the next edit must surface a safe
  // stale error and reconcile, not silently overwrite.
  await page.evaluate(() => {
    const key = 'nexus.e2e.native-timeline';
    const state = JSON.parse(window.localStorage.getItem(key)!);
    state.revision += 5;
    window.localStorage.setItem(key, JSON.stringify(state));
  });
  await page.getByRole('button', { name: 'Select clip hero_e2e.mp4' }).first().click();
  await page.getByRole('complementary', { name: 'Clip inspector' })
    .getByRole('button', { name: 'Move +1s' })
    .click();
  await expect(page.getByText(/stale revision/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select clip hero_e2e.mp4' })).toHaveCount(2);

  // Reload: timeline is recovered from the native snapshot, not UI memory.
  await page.reload();
  await expect(page.getByTestId('timeline-sync-status')).toHaveText('Native timeline · saved');
  await expect(page.getByRole('button', { name: 'Select clip hero_e2e.mp4' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Select clip Title: Native Title' })).toBeVisible();
});
