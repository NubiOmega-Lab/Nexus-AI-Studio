import { describe, expect, it } from 'vitest';
import { initialState, reducer } from '../../src/state/store';
import { formatTimecode, ticksFromSeconds } from '../../src/utils/time';

describe('typed application state and timebase', () => {
  it('uses integer ticks with rational fps for timecode display', () => {
    expect(ticksFromSeconds(1.5, 30)).toBe(45);
    expect(formatTimecode(45, 30)).toBe('00:00:01:15');
    expect(formatTimecode(0, 24)).toBe('00:00:00:00');
  });

  it('creates, opens, duplicates and deletes projects', () => {
    let state = initialState;
    state = reducer(state, { type: 'project/create', name: 'Product Cut' });
    expect(state.projects).toHaveLength(initialState.projects.length + 1);
    const created = state.projects.find((p) => p.name === 'Product Cut')!;
    expect(state.activeProjectId).toBe(created.id);
    state = reducer(state, { type: 'project/duplicate', projectId: created.id, newName: 'Product Cut v2' });
    expect(state.projects.some((p) => p.name === 'Product Cut v2')).toBe(true);
    state = reducer(state, { type: 'project/delete', projectId: created.id });
    expect(state.projects.some((p) => p.id === created.id)).toBe(false);
  });

  it('splits, trims, moves, deletes clips and supports undo/redo with revision', () => {
    const start = initialState;
    const before = start.timeline;
    expect(before.clips.length).toBeGreaterThan(0);
    const target = before.clips[0]!;
    const splitTick = target.startTick + Math.floor(target.durationTicks / 2);
    let state = reducer(start, { type: 'timeline/split', clipId: target.id, atTick: splitTick });
    expect(state.timeline.clips).toHaveLength(before.clips.length + 1);
    expect(state.timeline.revision).toBe(before.revision + 1);
    state = reducer(state, { type: 'timeline/undo' });
    expect(state.timeline.clips).toHaveLength(before.clips.length);
    expect(state.timeline.revision).toBe(before.revision);
    state = reducer(state, { type: 'timeline/redo' });
    expect(state.timeline.clips).toHaveLength(before.clips.length + 1);
    state = reducer(state, { type: 'timeline/delete', clipId: target.id });
    expect(state.timeline.clips.some((c) => c.id === target.id)).toBe(false);
  });

  it('marks clipper candidates as confirmed only on user action', () => {
    const candidate = initialState.candidates[0]!;
    expect(candidate.status).toBe('suggested');
    const state = reducer(initialState, { type: 'clipper/confirm', candidateId: candidate.id });
    expect(state.candidates.find((c) => c.id === candidate.id)?.status).toBe('confirmed');
  });

  it('never enables untrusted skills without an explicit audit approval', () => {
    const pending = initialState.skills.find((s) => s.audit !== 'audited')!;
    expect(pending.enabled).toBe(false);
    const blocked = reducer(initialState, { type: 'skills/toggle', skillId: pending.id });
    expect(blocked.skills.find((s) => s.id === pending.id)?.enabled).toBe(false);
    const approved = reducer(initialState, { type: 'skills/approve', skillId: pending.id });
    expect(approved.skills.find((s) => s.id === pending.id)?.enabled).toBe(true);
  });

  it('records render jobs and separates completion from output validation', () => {
    const state = reducer(initialState, { type: 'render/start', name: 'Launch Cut MP4', preset: 'H.264 1080p' });
    const job = state.renderJobs[0]!;
    expect(job.status).toBe('queued');
    expect(job.validation).toBeUndefined();
    const done = reducer(state, { type: 'render/finish', jobId: job.id, validation: 'passed', actualSizeMb: 18.4 });
    expect(done.renderJobs[0]?.status).toBe('completed');
    expect(done.renderJobs[0]?.validation).toBe('passed');
  });
});

describe('native timeline reconciliation state', () => {
  it('rolls back an optimistic edit and records a safe sync error', () => {
    const before = initialState.timeline;
    const optimistic = reducer(initialState, { type: 'timeline/delete', clipId: before.clips[0]!.id });
    expect(optimistic.timeline.clips).toHaveLength(before.clips.length - 1);
    const rolledBack = reducer(optimistic, {
      type: 'timeline/nativeRollback',
      timeline: before,
      message: 'Timeline changed elsewhere (stale revision).',
    });
    expect(rolledBack.timeline.clips).toHaveLength(before.clips.length);
    expect(rolledBack.timeline.revision).toBe(before.revision);
    expect(rolledBack.timeline.syncError).toContain('stale revision');
    expect(rolledBack.timeline.pending).toBe(false);
  });

  it('replaces UI timeline wholesale from a reconciled native snapshot', () => {
    const nativeTimeline = {
      ...initialState.timeline,
      sequenceId: 'seq-native',
      revision: 42,
      clips: [],
      tracks: [],
      past: [],
      future: [],
      syncState: 'native' as const,
    };
    const state = reducer(initialState, { type: 'timeline/nativeSnapshot', timeline: nativeTimeline });
    expect(state.timeline.sequenceId).toBe('seq-native');
    expect(state.timeline.revision).toBe(42);
    expect(state.timeline.syncState).toBe('native');
  });

  it('creates tracks and sets clip volume in local preview state', () => {
    let state = reducer(initialState, { type: 'timeline/createTrack', kind: 'audio' });
    expect(state.timeline.tracks.some((t) => t.kind === 'audio' && t.name.includes('Audio'))).toBe(true);
    const clip = state.timeline.clips[0]!;
    state = reducer(state, { type: 'timeline/setVolume', clipId: clip.id, volume: 0.5 });
    expect(state.timeline.clips.find((c) => c.id === clip.id)?.volume).toBe(0.5);
  });
});
