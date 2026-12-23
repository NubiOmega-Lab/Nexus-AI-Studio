/**
 * M3.8 typed service boundary to the native timeline engine.
 *
 * The native gateway (Tauri IPC `timeline_*`) is the source of truth; this
 * service owns envelope construction, expected-revision tracking, pinned
 * snapshot reconciliation (including pagination) and safe error mapping.
 * UI state is a projection of the last reconciled snapshot, never the only
 * copy of timeline truth. Outside Tauri there is no native engine: calls
 * fail with `NativeUnavailable` instead of silently mocking success, and
 * the UI keeps its clearly-labelled local/demo timeline.
 */
import { invokeNativeRequest, isTauriRuntime, nextCorrelationId, sanitizeNativeMessage } from './bridge';
import {
  TIMELINE_SCHEMA_VERSION,
  assertSnapshotConsistency,
  validateCommandEnvelope,
  validateStructuredError,
  EFFECT_TYPES,
  TRACK_KINDS,
  TRANSITION_TYPES,
  type CommandEnvelope,
  type SnapshotCollection,
  type TimelineCommandType,
  type Transform,
} from './timelineContracts';

export type EffectType = (typeof EFFECT_TYPES)[number];
export type TransitionType = (typeof TRANSITION_TYPES)[number];
type ContractTrackKind = (typeof TRACK_KINDS)[number];
import type { Clip, TimelineState, Track } from '../types/domain';

/** Closed command payloads, mirroring docs/TIMELINE_CONTRACT.md §5. */
export type TimelineCommandInput =
  | { type: 'CreateTrack'; track_id: string; name: string; track_type: ContractTrackKind; muted?: boolean; locked?: boolean; order_index?: number }
  | { type: 'UpdateTrack'; track_id: string; name?: string; muted?: boolean; locked?: boolean; order_index?: number }
  | { type: 'InsertClip'; track_id: string; asset_id: string; timeline_start_tick: number; source_in_tick: number; source_out_tick: number; fps_num: number; fps_den: number }
  | { type: 'SplitClip'; clip_id: string; at_tick: number }
  | { type: 'TrimClip'; clip_id: string; timeline_start_tick: number; duration_ticks: number }
  | { type: 'MoveClip'; clip_id: string; timeline_start_tick: number }
  | { type: 'DeleteClip'; clip_id: string }
  | { type: 'SetTransform'; clip_id: string; transform: Transform }
  | { type: 'SetVolume'; clip_id: string; volume: number }
  | { type: 'AddText'; track_id: string; text: string; timeline_start_tick: number; duration_ticks: number }
  | { type: 'AddEffect'; clip_id: string; effect_type: EffectType; parameters: { intensity: number; preset?: 'default' | 'soft' | 'strong' } }
  | { type: 'AddTransition'; left_clip_id: string; right_clip_id: string; transition_type: TransitionType; duration_ticks: number };

export interface SnapshotSequence {
  sequence_id: string;
  revision: number;
  schema_version: string;
  width: number;
  height: number;
  fps_num: number;
  fps_den: number;
  ticks_per_second: number;
  ticks_per_frame: number;
  timebase: string;
}

export interface SnapshotTrack {
  track_id: string;
  kind: ContractTrackKind;
  name: string;
  order_index: number;
  muted: boolean;
  locked: boolean;
}

export interface SnapshotClip {
  clip_id: string;
  track_id: string;
  asset_id: string;
  timeline_start_tick: number;
  duration_ticks: number;
  source_in_tick: number;
  source_out_tick: number;
  fps_num: number;
  fps_den: number;
  transform: Required<Transform>;
  volume: number;
}

export interface SnapshotText {
  text_id: string;
  track_id: string;
  clip_id: string;
  text: string;
  timeline_start_tick: number;
  duration_ticks: number;
}

export interface SnapshotEffect {
  effect_id: string;
  clip_id: string;
  effect_type: EffectType;
  parameters: { intensity: number; preset?: string };
}

export interface SnapshotTransition {
  transition_id: string;
  track_id: string;
  left_clip_id: string;
  right_clip_id: string;
  transition_type: TransitionType;
  duration_ticks: number;
}

export interface SnapshotPageInfo {
  page_index: number;
  page_size: number;
  total_items: number;
  total_pages: number;
  has_more: boolean;
  page_token: string;
  next_page_token?: string;
}

export interface TimelineSnapshot {
  schema_version: string;
  status: 'ok';
  snapshot_token: string;
  sequence: SnapshotSequence;
  tracks: SnapshotTrack[];
  clips: SnapshotClip[];
  texts: SnapshotText[];
  effects: SnapshotEffect[];
  transitions: SnapshotTransition[];
  pagination: Record<SnapshotCollection, SnapshotPageInfo>;
}

export interface TimelineApplyOutcome {
  commandType: string;
  revision: number;
  previousRevision: number;
  generatedId?: string;
  affectedIds: string[];
  /** Reconciled pinned snapshot at the new revision, when readable. */
  snapshot: TimelineSnapshot | null;
  /** Safe message when the command applied but snapshot reconcile failed. */
  snapshotError?: string;
}

export class TimelineServiceError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly correlationId: string;
  readonly actualRevision?: number;
  readonly stale: boolean;

  constructor(init: {
    code: string;
    message: string;
    retryable?: boolean;
    correlationId?: string;
    actualRevision?: number;
    stale?: boolean;
  }) {
    super(sanitizeNativeMessage(init.message));
    this.name = 'TimelineServiceError';
    this.code = init.code;
    this.retryable = init.retryable ?? false;
    this.correlationId = init.correlationId ?? nextCorrelationId();
    this.actualRevision = init.actualRevision;
    this.stale = init.stale ?? false;
  }
}

/** IPC transport seam: real Tauri invoke by default, mockable in tests. */
export type TimelineTransport = (
  command: string,
  request: Record<string, unknown>,
) => Promise<unknown>;

const defaultTransport: TimelineTransport = async (command, request) => {
  if (!isTauriRuntime()) {
    throw new TimelineServiceError({
      code: 'NativeUnavailable',
      message: 'Native timeline engine is unavailable in browser preview; edits stay local to this preview.',
      retryable: false,
    });
  }
  return invokeNativeRequest(command, request);
};

const COLLECTIONS: SnapshotCollection[] = ['clips', 'texts', 'effects', 'transitions'];
/** Hard bound on pagination following so a bad peer cannot loop the UI. */
const MAX_SNAPSHOT_PAGES = 1000;

let trackCounter = 0;
export function nextTrackId(): string {
  trackCounter += 1;
  return `trk-${Date.now().toString(36)}-${trackCounter}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class TimelineService {
  private readonly transport: TimelineTransport;
  private currentSequenceId: string | null = null;
  private currentRevision: number | null = null;
  private currentSnapshot: TimelineSnapshot | null = null;

  constructor(transport: TimelineTransport = defaultTransport) {
    this.transport = transport;
  }

  get sequenceId(): string | null {
    return this.currentSequenceId;
  }

  get revision(): number | null {
    return this.currentRevision;
  }

  get snapshot(): TimelineSnapshot | null {
    return this.currentSnapshot;
  }

  /** Forget the bound sequence (project switch); next open re-establishes truth. */
  reset(): void {
    this.currentSequenceId = null;
    this.currentRevision = null;
    this.currentSnapshot = null;
  }

  async createSequence(input: {
    projectId: string;
    name: string;
    width: number;
    height: number;
    fpsNum: number;
    fpsDen: number;
  }): Promise<{ sequence: SnapshotSequence; snapshot: TimelineSnapshot }> {
    const response = await this.call('timeline_create_sequence', {
      project_id: input.projectId,
      name: input.name,
      width: input.width,
      height: input.height,
      fps_num: input.fpsNum,
      fps_den: input.fpsDen,
    });
    if (!isRecord(response) || response.status !== 'ok' || !isRecord(response.sequence)) {
      throw this.mapRejection(response, 'Sequence could not be created');
    }
    const sequence = response.sequence as unknown as SnapshotSequence;
    const snapshot = await this.openSequence(sequence.sequence_id);
    return { sequence, snapshot };
  }

  /** Bind to a sequence and reconcile from its latest pinned snapshot. */
  async openSequence(sequenceId: string): Promise<TimelineSnapshot> {
    this.currentSequenceId = sequenceId;
    this.currentRevision = null;
    this.currentSnapshot = null;
    return this.refresh();
  }

  /**
   * Read a pinned snapshot (latest when revision is omitted) and make it
   * the reconciled state. Pagination tokens are followed at the same
   * revision until every collection is complete.
   */
  async refresh(revision?: number): Promise<TimelineSnapshot> {
    const sequenceId = this.requireSequence();
    let merged: TimelineSnapshot | null = null;
    let pages: Record<string, string> | undefined;
    for (let page = 0; page < MAX_SNAPSHOT_PAGES; page += 1) {
      const request: Record<string, unknown> = {
        sequence_id: sequenceId,
        correlation_id: nextCorrelationId(),
      };
      const pinned = revision ?? merged?.sequence.revision;
      if (pinned !== undefined) request.revision = pinned;
      if (pages) request.pages = pages;
      const response = await this.call('timeline_get_snapshot', request);
      const snapshotPage = this.parseSnapshotPage(response, pinned);
      if (!merged) {
        merged = snapshotPage;
      } else {
        if (snapshotPage.sequence.revision !== merged.sequence.revision) {
          throw new TimelineServiceError({
            code: 'InvalidRevision',
            message: 'Snapshot page revision changed during pagination; refresh the timeline.',
            retryable: true,
          });
        }
        for (const collection of COLLECTIONS) {
          const before = (merged[collection] as unknown[]).length;
          (merged[collection] as unknown[]).push(...(snapshotPage[collection] as unknown[]));
          merged.pagination[collection] = snapshotPage.pagination[collection];
          if ((merged[collection] as unknown[]).length === before && snapshotPage.pagination[collection].has_more) {
            throw new TimelineServiceError({
              code: 'InvalidPayload',
              message: 'Snapshot pagination made no progress; refresh the timeline.',
              retryable: true,
            });
          }
        }
      }
      const next: Record<string, string> = {};
      for (const collection of COLLECTIONS) {
        const info = merged.pagination[collection];
        if (info.has_more) {
          if (!info.next_page_token) {
            throw new TimelineServiceError({
              code: 'InvalidPayload',
              message: 'Snapshot pagination is missing its next page token.',
              retryable: true,
            });
          }
          next[collection] = info.next_page_token;
        }
      }
      if (Object.keys(next).length === 0) {
        this.currentSnapshot = merged;
        this.currentRevision = merged.sequence.revision;
        return merged;
      }
      pages = next;
    }
    throw new TimelineServiceError({
      code: 'SnapshotTooLarge',
      message: 'Snapshot pagination exceeded the safe page bound.',
      retryable: false,
    });
  }

  /** Apply one allowlisted command through the native gateway. */
  async apply(command: TimelineCommandInput): Promise<TimelineApplyOutcome> {
    const sequenceId = this.requireSequence();
    const expectedRevision = this.requireRevision();
    const envelope: CommandEnvelope = {
      schema_version: TIMELINE_SCHEMA_VERSION,
      correlation_id: nextCorrelationId(),
      expected_revision: expectedRevision,
      command: command as CommandEnvelope['command'],
    };
    const timebase = this.currentSnapshot
      ? { fps_num: this.currentSnapshot.sequence.fps_num, fps_den: this.currentSnapshot.sequence.fps_den }
      : undefined;
    let validation;
    try {
      validation = validateCommandEnvelope(envelope, { timebase, current_revision: expectedRevision });
    } catch {
      // Contract B6: TS conversion overflow throws; surface it structured.
      validation = { ok: false as const, code: 'InvalidRange' as const, detail: 'command range overflow' };
    }
    if (!validation.ok) {
      throw new TimelineServiceError({
        code: validation.code,
        message: `Timeline command rejected locally: ${validation.detail}`,
        correlationId: envelope.correlation_id,
      });
    }
    const response = await this.call('timeline_apply_command', {
      sequence_id: sequenceId,
      envelope: envelope as unknown as Record<string, unknown>,
    });
    return this.handleOutcome(response, envelope.correlation_id);
  }

  async undo(): Promise<TimelineApplyOutcome> {
    return this.undoRedo('timeline_undo');
  }

  async redo(): Promise<TimelineApplyOutcome> {
    return this.undoRedo('timeline_redo');
  }

  // -- Typed convenience builders (all funnel through apply) -------------

  createTrack(name: string, trackType: ContractTrackKind, trackId: string = nextTrackId()): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'CreateTrack', track_id: trackId, name, track_type: trackType });
  }

  updateTrack(trackId: string, patch: { name?: string; muted?: boolean; locked?: boolean; order_index?: number }): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'UpdateTrack', track_id: trackId, ...patch });
  }

  insertClip(input: Omit<Extract<TimelineCommandInput, { type: 'InsertClip' }>, 'type'>): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'InsertClip', ...input });
  }

  splitClip(clipId: string, atTick: number): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'SplitClip', clip_id: clipId, at_tick: atTick });
  }

  trimClip(clipId: string, timelineStartTick: number, durationTicks: number): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'TrimClip', clip_id: clipId, timeline_start_tick: timelineStartTick, duration_ticks: durationTicks });
  }

  moveClip(clipId: string, timelineStartTick: number): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'MoveClip', clip_id: clipId, timeline_start_tick: timelineStartTick });
  }

  deleteClip(clipId: string): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'DeleteClip', clip_id: clipId });
  }

  setTransform(clipId: string, transform: Transform): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'SetTransform', clip_id: clipId, transform });
  }

  setVolume(clipId: string, volume: number): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'SetVolume', clip_id: clipId, volume });
  }

  addText(trackId: string, text: string, timelineStartTick: number, durationTicks: number): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'AddText', track_id: trackId, text, timeline_start_tick: timelineStartTick, duration_ticks: durationTicks });
  }

  addEffect(clipId: string, effectType: EffectType, intensity = 0.5): Promise<TimelineApplyOutcome> {
    return this.apply({ type: 'AddEffect', clip_id: clipId, effect_type: effectType, parameters: { intensity } });
  }

  addTransition(leftClipId: string, rightClipId: string, transitionType: TransitionType, durationTicks: number): Promise<TimelineApplyOutcome> {
    return this.apply({
      type: 'AddTransition',
      left_clip_id: leftClipId,
      right_clip_id: rightClipId,
      transition_type: transitionType,
      duration_ticks: durationTicks,
    });
  }

  // -- Internals ----------------------------------------------------------

  private requireSequence(): string {
    if (!this.currentSequenceId) {
      throw new TimelineServiceError({
        code: 'RevisionUnknown',
        message: 'No native sequence is open yet; open a project before editing the timeline.',
        retryable: true,
      });
    }
    return this.currentSequenceId;
  }

  private requireRevision(): number {
    if (this.currentRevision === null) {
      throw new TimelineServiceError({
        code: 'RevisionUnknown',
        message: 'Timeline revision is unknown; refresh the snapshot before editing.',
        retryable: true,
      });
    }
    return this.currentRevision;
  }

  private async call(command: string, request: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.transport(command, request);
    } catch (error) {
      if (error instanceof TimelineServiceError) throw error;
      if (isRecord(error) && typeof error.code === 'string' && typeof error.message === 'string') {
        throw new TimelineServiceError({ code: error.code, message: error.message, retryable: true });
      }
      throw new TimelineServiceError({
        code: 'Internal',
        message: error instanceof Error ? error.message : 'Native timeline command failed',
        retryable: true,
      });
    }
  }

  private parseSnapshotPage(response: unknown, requestedRevision?: number): TimelineSnapshot {
    if (isRecord(response) && response.status === 'error') {
      throw this.mapStructuredError(response.error, 'Snapshot read failed');
    }
    const check = assertSnapshotConsistency(response, requestedRevision);
    if (!check.ok) {
      throw new TimelineServiceError({
        code: check.code,
        message: `Native snapshot failed consistency check: ${check.detail}`,
        retryable: true,
      });
    }
    return response as TimelineSnapshot;
  }

  private async undoRedo(command: 'timeline_undo' | 'timeline_redo'): Promise<TimelineApplyOutcome> {
    const sequenceId = this.requireSequence();
    const expectedRevision = this.requireRevision();
    const correlationId = nextCorrelationId();
    const response = await this.call(command, {
      sequence_id: sequenceId,
      correlation_id: correlationId,
      expected_revision: expectedRevision,
    });
    return this.handleOutcome(response, correlationId);
  }

  private async handleOutcome(response: unknown, correlationId: string): Promise<TimelineApplyOutcome> {
    if (isRecord(response) && response.status === 'applied' && typeof response.revision === 'number') {
      const revision = response.revision;
      this.currentRevision = revision;
      let snapshot: TimelineSnapshot | null = null;
      let snapshotError: string | undefined;
      try {
        snapshot = await this.refresh(revision);
      } catch (error) {
        // The mutation committed; never report it as failed (the UI would
        // roll back a change that actually happened). Surface the
        // reconcile problem separately and keep the new revision.
        snapshotError = error instanceof Error ? sanitizeNativeMessage(error.message) : 'Snapshot refresh failed';
        this.currentRevision = revision;
      }
      return {
        commandType: typeof response.command_type === 'string' ? response.command_type : 'Unknown',
        revision,
        previousRevision: typeof response.previous_revision === 'number' ? response.previous_revision : revision - 1,
        generatedId: typeof response.generated_id === 'string' ? response.generated_id : undefined,
        affectedIds: Array.isArray(response.affected_ids)
          ? response.affected_ids.filter((id): id is string => typeof id === 'string').slice(0, 5000)
          : [],
        snapshot,
        snapshotError,
      };
    }
    const error = this.mapRejection(response, 'Timeline command was rejected', correlationId);
    if (error.code === 'InvalidRevision') {
      // Stale writer: refresh to the actual revision so the UI reconciles
      // from truth, then report the conflict with a safe message.
      let actualRevision = error.actualRevision;
      try {
        const refreshed = await this.refresh();
        actualRevision = refreshed.sequence.revision;
      } catch {
        /* keep the gateway-reported revision */
      }
      throw new TimelineServiceError({
        code: 'InvalidRevision',
        message: 'Timeline changed elsewhere (stale revision). Your edit was not applied; the latest timeline has been loaded.',
        retryable: true,
        correlationId: error.correlationId,
        actualRevision,
        stale: true,
      });
    }
    throw error;
  }

  private mapRejection(response: unknown, fallback: string, correlationId?: string): TimelineServiceError {
    if (isRecord(response) && isRecord(response.error)) {
      return this.mapStructuredError(response.error, fallback, correlationId);
    }
    return new TimelineServiceError({ code: 'Internal', message: fallback, retryable: true, correlationId });
  }

  private mapStructuredError(raw: unknown, fallback: string, correlationId?: string): TimelineServiceError {
    if (isRecord(raw) && typeof raw.code === 'string') {
      const valid = validateStructuredError(raw).ok;
      return new TimelineServiceError({
        code: raw.code,
        // Even a contract-valid message is re-sanitized before display.
        message: valid && typeof raw.message === 'string' ? raw.message : fallback,
        retryable: raw.retryable === true,
        correlationId: typeof raw.correlation_id === 'string' ? raw.correlation_id : correlationId,
        actualRevision: typeof raw.revision === 'number' ? raw.revision : undefined,
      });
    }
    return new TimelineServiceError({ code: 'Internal', message: fallback, retryable: true, correlationId });
  }
}

/** Shared instance bound to the real Tauri IPC transport. */
export const timelineService = new TimelineService();

const TRACK_HEIGHTS: Record<ContractTrackKind, number> = { video: 64, overlay: 52, text: 48, audio: 56 };

/**
 * Project a reconciled native snapshot into UI timeline state. UI ticks are
 * sequence frames (canonical tick / fps_den); commands convert back with
 * the same factor, so frame accuracy is preserved for rational timebases.
 */
export function mapSnapshotToUiTimeline(
  snapshot: TimelineSnapshot,
  options: {
    projectId: string;
    assetNames?: Map<string, string>;
    playheadTick: number;
    zoom: number;
    snapping: boolean;
    selectedClipId: string | null;
  },
): TimelineState {
  const fpsDen = snapshot.sequence.fps_den;
  const fps = Math.max(1, Math.round(snapshot.sequence.fps_num / snapshot.sequence.fps_den));
  const toFrame = (tick: number) => Math.round(tick / fpsDen);
  const tracks: Track[] = snapshot.tracks.map((track) => ({
    id: track.track_id,
    name: track.name,
    kind: track.kind,
    muted: track.muted,
    locked: track.locked,
    height: TRACK_HEIGHTS[track.kind] ?? 56,
  }));
  const trackKind = new Map(tracks.map((t) => [t.id, t.kind]));
  const clips: Clip[] = snapshot.clips.map((clip) => ({
    id: clip.clip_id,
    trackId: clip.track_id,
    assetId: clip.asset_id,
    name: options.assetNames?.get(clip.asset_id) ?? clip.asset_id,
    kind: trackKind.get(clip.track_id) ?? 'video',
    startTick: toFrame(clip.timeline_start_tick),
    durationTicks: Math.max(1, toFrame(clip.duration_ticks)),
    sourceInTick: toFrame(clip.source_in_tick),
    volume: clip.volume,
    transform: { ...clip.transform },
  }));
  for (const text of snapshot.texts) {
    clips.push({
      id: text.text_id,
      trackId: text.track_id,
      name: `Title: ${text.text}`,
      kind: 'text',
      startTick: toFrame(text.timeline_start_tick),
      durationTicks: Math.max(1, toFrame(text.duration_ticks)),
      sourceInTick: 0,
      label: text.text,
    });
  }
  clips.sort((a, b) => a.startTick - b.startTick || a.id.localeCompare(b.id));
  return {
    sequenceId: snapshot.sequence.sequence_id,
    projectId: options.projectId,
    fps,
    fpsNum: snapshot.sequence.fps_num,
    fpsDen: snapshot.sequence.fps_den,
    revision: snapshot.sequence.revision,
    tracks,
    clips,
    playheadTick: options.playheadTick,
    zoom: options.zoom,
    snapping: options.snapping,
    selectedClipId:
      options.selectedClipId && clips.some((c) => c.id === options.selectedClipId)
        ? options.selectedClipId
        : null,
    past: [],
    future: [],
    syncState: 'native',
    syncError: null,
    pending: false,
  };
}

export type { TimelineCommandType };
