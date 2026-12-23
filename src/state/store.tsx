import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type Dispatch, type ReactNode } from 'react';
import { createDemoState, createEmptyState, initialState } from '../data/fixtures';
import type { ModuleId } from '../config/navigation';
import { isTauriRuntime, normalizeNativeError } from '../services/bridge';
import { mapNativeProject, projectService } from '../services/projectService';
import {
  TimelineServiceError,
  mapSnapshotToUiTimeline,
  timelineService,
  type EffectType,
  type TimelineApplyOutcome,
  type TransitionType,
} from '../services/timelineService';
import type { AppState, Asset, Clip, Project, RenderJob, Toast, TimelineState, TrackKind } from '../types/domain';

export type Action =
  | { type: 'nav/select'; module: ModuleId }
  | { type: 'project/create'; name?: string }
  | { type: 'project/open'; projectId: string }
  | { type: 'project/duplicate'; projectId: string; newName: string }
  | { type: 'project/delete'; projectId: string }
  | { type: 'media/import'; files: Array<{ name: string; kind: Asset['kind']; sizeMb: number; durationTicks: number }> }
  | { type: 'media/select'; assetId: string }
  | { type: 'timeline/selectClip'; clipId: string | null }
  | { type: 'timeline/setPlayhead'; tick: number }
  | { type: 'timeline/setZoom'; zoom: number }
  | { type: 'timeline/toggleSnap' }
  | { type: 'timeline/toggleMute'; trackId: string }
  | { type: 'timeline/split'; clipId: string; atTick: number }
  | { type: 'timeline/trim'; clipId: string; deltaStart: number; deltaEnd: number }
  | { type: 'timeline/move'; clipId: string; deltaTicks: number }
  | { type: 'timeline/delete'; clipId: string }
  | { type: 'timeline/addText'; text: string; startTick: number }
  | { type: 'timeline/addAsset'; assetId: string }
  | { type: 'timeline/undo' }
  | { type: 'timeline/redo' }
  | { type: 'timeline/createTrack'; kind: TrackKind; name?: string }
  | { type: 'timeline/setVolume'; clipId: string; volume: number }
  | { type: 'timeline/setTransform'; clipId: string; transform: Clip['transform'] }
  | { type: 'timeline/addEffect'; clipId: string; effectType: EffectType; intensity?: number }
  | { type: 'timeline/addTransition'; leftClipId: string; rightClipId: string; transitionType: TransitionType; durationTicks: number }
  | { type: 'timeline/nativeSnapshot'; timeline: TimelineState }
  | { type: 'timeline/nativePending'; pending: boolean }
  | { type: 'timeline/nativeRollback'; timeline: TimelineState; message: string }
  | { type: 'templates/select'; templateId: string }
  | { type: 'templates/use'; templateId: string }
  | { type: 'templates/duplicate'; templateId: string }
  | { type: 'templates/saveEdit'; templateId: string; headline: string; cta: string }
  | { type: 'clipper/select'; candidateId: string }
  | { type: 'clipper/updateBounds'; candidateId: string; inTick: number; outTick: number }
  | { type: 'clipper/confirm'; candidateId: string }
  | { type: 'clipper/export'; candidateId: string }
  | { type: 'voice/import'; name: string; sizeKb: number; durationTicks: number }
  | { type: 'voice/generate'; script: string; model: string; voice: string }
  | { type: 'agents/createTask'; title: string; agentId: string }
  | { type: 'agents/approve'; taskId: string }
  | { type: 'agents/cancel'; taskId: string }
  | { type: 'skills/inspect'; name: string; repository: string }
  | { type: 'skills/approve'; skillId: string }
  | { type: 'skills/toggle'; skillId: string }
  | { type: 'skills/uninstall'; skillId: string }
  | { type: 'render/start'; name: string; preset?: string }
  | { type: 'render/progress'; jobId: string; progress: number }
  | { type: 'render/cancel'; jobId: string }
  | { type: 'render/finish'; jobId: string; validation: 'passed' | 'failed'; actualSizeMb?: number }
  | { type: 'settings/update'; patch: Partial<AppState['settings']> }
  | { type: 'notifications/clear' }
  | { type: 'native/hydrate'; projects: Project[]; activeProjectId: string | null }
  | { type: 'native/projectUpsert'; project: Project; select?: boolean }
  | { type: 'native/projectDelete'; projectId: string }
  | { type: 'native/settings'; settings: Partial<AppState['settings']> }
  | { type: 'native/error'; message: string }
  | { type: 'native/assets'; assets: Asset[] }
  | { type: 'dialogs/openCreateProject' }
  | { type: 'dialogs/closeCreateProject' }
  | { type: 'toast/dismiss'; id: string };

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

function now(): string {
  return new Date().toISOString().slice(0, 16).replace('T', ' ');
}

function toast(state: AppState, text: string, tone: Toast['tone'] = 'neutral'): Toast[] {
  return [...state.toasts, { id: nextId('toast'), text, tone }].slice(-4);
}

function log(state: AppState, module: string, text: string, tone: 'neutral' | 'success' | 'warning' | 'danger' = 'neutral') {
  return [{ id: nextId('act'), at: now().slice(11, 16), module, text, tone }, ...state.activity].slice(0, 20);
}

function commitTimeline(state: AppState, clips: Clip[], selectedClipId: string | null = state.timeline.selectedClipId): TimelineState {
  return {
    ...state.timeline,
    clips,
    selectedClipId,
    revision: state.timeline.revision + 1,
    past: [...state.timeline.past, { clips: state.timeline.clips, revision: state.timeline.revision }].slice(-50),
    future: [],
  };
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'nav/select':
      return { ...state, activeModule: action.module };
    case 'project/create': {
      const name = action.name?.trim() || `Untitled Project ${state.projects.length + 1}`;
      const id = nextId('prj');
      const project = { id, name, createdAt: now().slice(0, 10), updatedAt: now(), fps: 30, width: 1920, height: 1080, durationTicks: 0, clipCount: 0, assetCount: 0 };
      return {
        ...state,
        projects: [project, ...state.projects],
        activeProjectId: id,
        assets: [],
        selectedAssetId: null,
        timeline: { ...createDemoState().timeline, projectId: id, clips: [], revision: 1, playheadTick: 0, selectedClipId: null, past: [], future: [] },
        activity: log(state, 'Dashboard', `Created project '${name}'`, 'success'),
        toasts: toast(state, `Project '${name}' created`, 'success'),
      };
    }
    case 'project/open': {
      const project = state.projects.find((p) => p.id === action.projectId);
      if (!project) return state;
      return {
        ...state,
        activeProjectId: project.id,
        activity: log(state, 'Dashboard', `Opened '${project.name}'`),
      };
    }
    case 'project/duplicate': {
      const source = state.projects.find((p) => p.id === action.projectId);
      if (!source) return state;
      const copy = { ...source, id: nextId('prj'), name: action.newName.trim() || `${source.name} (copy)`, createdAt: now().slice(0, 10), updatedAt: now() };
      return {
        ...state,
        projects: [copy, ...state.projects],
        activeProjectId: copy.id,
        activity: log(state, 'Dashboard', `Duplicated '${source.name}' as '${copy.name}'`, 'success'),
      };
    }
    case 'project/delete': {
      const target = state.projects.find((p) => p.id === action.projectId);
      if (!target) return state;
      const remaining = state.projects.filter((p) => p.id !== action.projectId);
      return {
        ...state,
        projects: remaining,
        activeProjectId: state.activeProjectId === action.projectId ? (remaining[0]?.id ?? null) : state.activeProjectId,
        activity: log(state, 'Dashboard', `Deleted '${target.name}'`, 'warning'),
        toasts: toast(state, `Deleted '${target.name}'`, 'warning'),
      };
    }
    case 'media/import': {
      const projectId = state.activeProjectId;
      if (!projectId) return state;
      const imported: Asset[] = action.files.map((f) => ({
        id: nextId('ast'), projectId, name: f.name, kind: f.kind, sizeMb: f.sizeMb, durationTicks: f.durationTicks,
        importedAt: now(), path: `media/${f.name}`,
      }));
      return {
        ...state,
        assets: [...imported, ...state.assets],
        selectedAssetId: imported[0]?.id ?? state.selectedAssetId,
        activity: log(state, 'Editor', `Imported ${imported.length} asset(s)`, 'success'),
        toasts: toast(state, `Imported ${imported.length} asset(s)`, 'success'),
      };
    }
    case 'media/select':
      return { ...state, selectedAssetId: action.assetId };
    case 'timeline/selectClip':
      return { ...state, timeline: { ...state.timeline, selectedClipId: action.clipId } };
    case 'timeline/setPlayhead':
      return { ...state, timeline: { ...state.timeline, playheadTick: Math.max(0, Math.round(action.tick)) } };
    case 'timeline/setZoom':
      return { ...state, timeline: { ...state.timeline, zoom: Math.min(60, Math.max(6, action.zoom)) } };
    case 'timeline/toggleSnap':
      return { ...state, timeline: { ...state.timeline, snapping: !state.timeline.snapping } };
    case 'timeline/toggleMute':
      return { ...state, timeline: { ...state.timeline, tracks: state.timeline.tracks.map((t) => t.id === action.trackId ? { ...t, muted: !t.muted } : t) } };
    case 'timeline/split': {
      const clip = state.timeline.clips.find((c) => c.id === action.clipId);
      if (!clip || action.atTick <= clip.startTick || action.atTick >= clip.startTick + clip.durationTicks) return state;
      const left: Clip = { ...clip, durationTicks: action.atTick - clip.startTick };
      const right: Clip = {
        ...clip, id: nextId('clip'), startTick: action.atTick,
        durationTicks: clip.startTick + clip.durationTicks - action.atTick,
        sourceInTick: clip.sourceInTick + left.durationTicks,
      };
      const clips = state.timeline.clips.flatMap((c) => c.id === clip.id ? [left, right] : [c]);
      return { ...state, timeline: commitTimeline(state, clips, right.id), activity: log(state, 'Editor', `Split '${clip.name}'`), toasts: toast(state, 'Clip split at playhead') };
    }
    case 'timeline/trim': {
      const clip = state.timeline.clips.find((c) => c.id === action.clipId);
      if (!clip) return state;
      const minDuration = state.timeline.fps;
      const duration = Math.max(minDuration, clip.durationTicks - action.deltaStart - action.deltaEnd);
      const startTick = clip.startTick + action.deltaStart;
      const clips = state.timeline.clips.map((c) => c.id === clip.id ? { ...c, startTick, durationTicks: duration, sourceInTick: c.sourceInTick + action.deltaStart } : c);
      return { ...state, timeline: commitTimeline(state, clips), activity: log(state, 'Editor', `Trimmed '${clip.name}'`) };
    }
    case 'timeline/move': {
      const clip = state.timeline.clips.find((c) => c.id === action.clipId);
      if (!clip || action.deltaTicks === 0) return state;
      const clips = state.timeline.clips.map((c) => c.id === clip.id ? { ...c, startTick: Math.max(0, c.startTick + action.deltaTicks) } : c);
      return { ...state, timeline: commitTimeline(state, clips), activity: log(state, 'Editor', `Moved '${clip.name}'`) };
    }
    case 'timeline/delete': {
      const clip = state.timeline.clips.find((c) => c.id === action.clipId);
      if (!clip) return state;
      const clips = state.timeline.clips.filter((c) => c.id !== action.clipId);
      return { ...state, timeline: commitTimeline(state, clips, null), activity: log(state, 'Editor', `Deleted clip '${clip.name}'`, 'warning') };
    }
    case 'timeline/addText': {
      const text = action.text.trim();
      if (!text) return state;
      const textTrack = state.timeline.tracks.find((t) => t.kind === 'text');
      const clip: Clip = { id: nextId('clip'), trackId: textTrack?.id ?? 'tr-t1', name: `Title: ${text}`, kind: 'text', startTick: Math.max(0, action.startTick), durationTicks: 5 * state.timeline.fps, sourceInTick: 0, label: text };
      return { ...state, timeline: commitTimeline(state, [...state.timeline.clips, clip], clip.id), activity: log(state, 'Editor', `Added title '${text}'`, 'success') };
    }
    case 'timeline/addAsset': {
      const asset = state.assets.find((a) => a.id === action.assetId);
      if (!asset) return state;
      const wantedKind = asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'overlay' : 'video';
      const trackId = state.timeline.tracks.find((t) => t.kind === wantedKind)?.id
        ?? (asset.kind === 'audio' ? 'tr-a1' : asset.kind === 'image' ? 'tr-v2' : 'tr-v1');
      const duration = Math.min(asset.durationTicks, 10 * state.timeline.fps);
      const clip: Clip = { id: nextId('clip'), trackId, assetId: asset.id, name: asset.name, kind: asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'overlay' : 'video', startTick: state.timeline.playheadTick, durationTicks: Math.max(state.timeline.fps, duration), sourceInTick: 0 };
      return { ...state, timeline: commitTimeline(state, [...state.timeline.clips, clip], clip.id), activity: log(state, 'Editor', `Added '${asset.name}' to timeline`, 'success') };
    }
    case 'timeline/undo': {
      const prev = state.timeline.past[state.timeline.past.length - 1];
      if (!prev) return state;
      return {
        ...state,
        timeline: {
          ...state.timeline,
          clips: prev.clips,
          revision: prev.revision,
          past: state.timeline.past.slice(0, -1),
          future: [{ clips: state.timeline.clips, revision: state.timeline.revision }, ...state.timeline.future].slice(0, 50),
        },
      };
    }
    case 'timeline/redo': {
      const next = state.timeline.future[0];
      if (!next) return state;
      return {
        ...state,
        timeline: {
          ...state.timeline,
          clips: next.clips,
          revision: next.revision,
          past: [...state.timeline.past, { clips: state.timeline.clips, revision: state.timeline.revision }].slice(-50),
          future: state.timeline.future.slice(1),
        },
      };
    }
    case 'timeline/createTrack': {
      const count = state.timeline.tracks.filter((t) => t.kind === action.kind).length + 1;
      const label = { video: 'V', audio: 'A', text: 'T', overlay: 'OV' }[action.kind];
      const track = {
        id: nextId('trk'),
        name: action.name?.trim() || `${label}${count} ${action.kind[0]!.toUpperCase()}${action.kind.slice(1)}`,
        kind: action.kind,
        muted: false,
        locked: false,
        height: action.kind === 'video' ? 64 : action.kind === 'audio' ? 56 : 48,
      };
      return {
        ...state,
        timeline: { ...state.timeline, tracks: [...state.timeline.tracks, track], revision: state.timeline.revision + 1 },
        activity: log(state, 'Editor', `Created track '${track.name}'`),
      };
    }
    case 'timeline/setVolume': {
      const clip = state.timeline.clips.find((c) => c.id === action.clipId);
      if (!clip) return state;
      const volume = Math.min(4, Math.max(0, action.volume));
      const clips = state.timeline.clips.map((c) => (c.id === clip.id ? { ...c, volume } : c));
      return { ...state, timeline: commitTimeline(state, clips), activity: log(state, 'Editor', `Set volume of '${clip.name}' to ${volume.toFixed(2)}`) };
    }
    case 'timeline/setTransform': {
      const clip = state.timeline.clips.find((c) => c.id === action.clipId);
      if (!clip || !action.transform) return state;
      const clips = state.timeline.clips.map((c) => (c.id === clip.id ? { ...c, transform: action.transform } : c));
      return { ...state, timeline: commitTimeline(state, clips), activity: log(state, 'Editor', `Set transform of '${clip.name}'`) };
    }
    case 'timeline/addEffect': {
      const clip = state.timeline.clips.find((c) => c.id === action.clipId);
      if (!clip) return state;
      return {
        ...state,
        timeline: commitTimeline(state, state.timeline.clips),
        activity: log(state, 'Editor', `Added ${action.effectType} effect to '${clip.name}'`),
        toasts: toast(state, `Effect '${action.effectType}' added`),
      };
    }
    case 'timeline/addTransition': {
      const left = state.timeline.clips.find((c) => c.id === action.leftClipId);
      if (!left) return state;
      return {
        ...state,
        timeline: commitTimeline(state, state.timeline.clips),
        activity: log(state, 'Editor', `Added ${action.transitionType} transition after '${left.name}'`),
        toasts: toast(state, `Transition '${action.transitionType}' added`),
      };
    }
    case 'timeline/nativeSnapshot':
      return { ...state, timeline: action.timeline };
    case 'timeline/nativePending':
      return { ...state, timeline: { ...state.timeline, pending: action.pending } };
    case 'timeline/nativeRollback':
      return {
        ...state,
        timeline: { ...action.timeline, pending: false, syncError: action.message },
        toasts: toast(state, action.message, 'warning'),
        activity: log(state, 'Editor', action.message, 'warning'),
      };
    case 'templates/select':
      return { ...state, selectedTemplateId: action.templateId };
    case 'templates/use': {
      const template = state.templates.find((t) => t.id === action.templateId);
      if (!template) return state;
      const clip: Clip = { id: nextId('clip'), trackId: 'tr-t1', name: `${template.name} — intro`, kind: 'text', startTick: state.timeline.playheadTick, durationTicks: 5 * state.timeline.fps, sourceInTick: 0, label: template.name };
      return {
        ...state,
        activeModule: 'editor',
        timeline: commitTimeline(state, [...state.timeline.clips, clip], clip.id),
        activity: log(state, 'Template Studio', `Instantiated '${template.name}' (${template.requiredSlots.length} required slots)`, 'success'),
        toasts: toast(state, `Template '${template.name}' added to timeline`, 'success'),
      };
    }
    case 'templates/duplicate': {
      const source = state.templates.find((t) => t.id === action.templateId);
      if (!source) return state;
      const copy = { ...source, id: nextId('tpl'), name: `${source.name} (Custom copy)`, source: 'bundled' as const, version: `${source.version}-custom` };
      return { ...state, templates: [copy, ...state.templates], selectedTemplateId: copy.id, activity: log(state, 'Template Studio', `Duplicated '${source.name}' as local editable copy`, 'success') };
    }
    case 'templates/saveEdit': {
      const target = state.templates.find((t) => t.id === action.templateId);
      if (!target) return state;
      return {
        ...state,
        templates: state.templates.map((t) => t.id === action.templateId ? { ...t, description: `${t.description} Edited slots: headline='${action.headline}', cta='${action.cta}'.` } : t),
        activity: log(state, 'Template Studio', `Saved slot bindings for '${target.name}'`, 'success'),
        toasts: toast(state, 'Template slot bindings saved', 'success'),
      };
    }
    case 'clipper/select':
      return { ...state, selectedCandidateId: action.candidateId };
    case 'clipper/updateBounds': {
      const inTick = Math.max(0, Math.round(action.inTick));
      const outTick = Math.max(inTick + state.timeline.fps, Math.round(action.outTick));
      return { ...state, candidates: state.candidates.map((c) => c.id === action.candidateId ? { ...c, inTick, outTick, status: 'confirmed' } : c), activity: log(state, 'AI Video Clipper', 'Adjusted clip boundaries (confirmed edit)') };
    }
    case 'clipper/confirm':
      return { ...state, candidates: state.candidates.map((c) => c.id === action.candidateId ? { ...c, status: 'confirmed' } : c), toasts: toast(state, 'Candidate confirmed', 'success') };
    case 'clipper/export': {
      const candidate = state.candidates.find((c) => c.id === action.candidateId);
      if (!candidate) return state;
      const job: RenderJob = { id: nextId('rnd'), name: `${candidate.label}.mp4`, preset: 'Vertical 1080×1920 H.264', resolution: '1080×1920', fps: 30, progress: 0, status: 'queued', elapsedSec: 0, estimatedSizeMb: 12, createdAt: now().slice(11, 16) };
      return { ...state, renderJobs: [job, ...state.renderJobs], activeModule: 'render', activity: log(state, 'AI Video Clipper', `Queued export '${candidate.label}'`, 'success'), toasts: toast(state, 'Clip queued for render', 'success') };
    }
    case 'voice/import': {
      const asset = { id: nextId('va'), name: action.name, source: 'uploaded' as const, durationTicks: action.durationTicks, sizeKb: action.sizeKb, createdAt: now() };
      return { ...state, voiceAssets: [asset, ...state.voiceAssets], activity: log(state, 'Voice Studio', `Imported uploaded audio '${action.name}' (original preserved)`, 'success'), toasts: toast(state, `Imported '${action.name}'`, 'success') };
    }
    case 'voice/generate': {
      if (!state.settings.geminiConfigured) {
        return { ...state, activity: log(state, 'Voice Studio', 'Gemini TTS request blocked: no API key configured', 'warning'), toasts: toast(state, 'Configure a Gemini API key in Settings before generating TTS', 'warning') };
      }
      const words = action.script.trim().split(/\s+/).filter(Boolean);
      const half = Math.ceil(words.length / 2);
      const seg1 = words.slice(0, half).join(' ');
      const seg2 = words.slice(half).join(' ');
      const segments = [seg1, seg2].filter(Boolean).map((text, i) => ({ id: nextId('seg'), text, startTick: i * 5 * state.timeline.fps, endTick: (i * 5 + 5) * state.timeline.fps, status: 'ready' as const }));
      const generation = { id: nextId('vg'), script: action.script, model: action.model, voice: action.voice, status: 'ready' as const, createdAt: now(), segments };
      const voiceAsset = { id: nextId('va'), name: `${action.voice}_tts_${generation.id.slice(-4)}.wav`, source: 'gemini-tts' as const, durationTicks: segments.length * 5 * state.timeline.fps, sizeKb: segments.length * 880, createdAt: now(), script: action.script, model: action.model, voice: action.voice };
      return { ...state, voiceGenerations: [generation, ...state.voiceGenerations], voiceAssets: [voiceAsset, ...state.voiceAssets], activity: log(state, 'Voice Studio', `Generated Gemini TTS preview (${segments.length} segments)`, 'success'), toasts: toast(state, 'TTS preview generated', 'success') };
    }
    case 'agents/createTask': {
      const task = { id: nextId('task'), agentId: action.agentId, title: action.title.trim() || 'Inspect project', state: 'queued' as const, createdAt: now().slice(11, 16), approvalRequired: true };
      return { ...state, agentTasks: [task, ...state.agentTasks], activity: log(state, 'Agent Office', `Task queued: ${task.title}`) };
    }
    case 'agents/approve': {
      const task = state.agentTasks.find((t) => t.id === action.taskId);
      if (!task) return state;
      return {
        ...state,
        agentTasks: state.agentTasks.map((t) => t.id === action.taskId ? { ...t, state: 'completed' } : t),
        agents: state.agents.map((a) => a.id === task.agentId ? { ...a, state: 'idle', currentTask: 'None', lastActivity: `${now().slice(11, 16)} — Plan approved and applied` } : a),
        activity: log(state, 'Agent Office', `Approved typed plan for '${task.title}'`, 'success'),
        toasts: toast(state, 'Approved plan applied as undoable command', 'success'),
      };
    }
    case 'agents/cancel':
      return { ...state, agentTasks: state.agentTasks.map((t) => t.id === action.taskId ? { ...t, state: 'cancelled' } : t), activity: log(state, 'Agent Office', 'Task cancelled', 'warning') };
    case 'skills/inspect': {
      const skill = { id: nextId('sk'), name: action.name, repository: action.repository, pinnedCommit: 'unpinned', license: 'Unknown', audit: 'pending' as const, permissions: [], enabled: false, catalog: 'Untrusted' };
      return { ...state, skills: [skill, ...state.skills], activity: log(state, 'Skills Hub', `Inspected '${action.name}' — pending review, execution disabled`, 'warning'), toasts: toast(state, 'Skill registered as pending review; execution disabled', 'warning') };
    }
    case 'skills/approve':
      return { ...state, skills: state.skills.map((s) => s.id === action.skillId ? { ...s, audit: 'audited', enabled: true, pinnedCommit: s.pinnedCommit === 'unpinned' ? 'verified-commit' : s.pinnedCommit, catalog: 'Declarative' } : s), activity: log(state, 'Skills Hub', 'Skill audited and approved', 'success') };
    case 'skills/toggle': {
      const skill = state.skills.find((s) => s.id === action.skillId);
      if (!skill || skill.audit !== 'audited') return state;
      return { ...state, skills: state.skills.map((s) => s.id === action.skillId ? { ...s, enabled: !s.enabled } : s), activity: log(state, 'Skills Hub', `${skill.enabled ? 'Disabled' : 'Enabled'} '${skill.name}'`) };
    }
    case 'skills/uninstall': {
      const skill = state.skills.find((s) => s.id === action.skillId);
      if (!skill) return state;
      return { ...state, skills: state.skills.filter((s) => s.id !== action.skillId), activity: log(state, 'Skills Hub', `Uninstalled '${skill.name}'`, 'warning') };
    }
    case 'render/start': {
      const job: RenderJob = { id: nextId('rnd'), name: action.name, preset: action.preset ?? 'H.264 1080p · 12 Mbps', resolution: '1920×1080', fps: 30, progress: 0, status: 'queued', elapsedSec: 0, estimatedSizeMb: 42, createdAt: now().slice(11, 16) };
      return { ...state, renderJobs: [job, ...state.renderJobs], activity: log(state, 'Render Center', `Queued '${job.name}'`), toasts: toast(state, 'Render job queued') };
    }
    case 'render/progress': {
      const progress = Math.min(100, Math.max(0, Math.round(action.progress)));
      return { ...state, renderJobs: state.renderJobs.map((j) => j.id === action.jobId ? { ...j, progress, status: progress >= 100 ? 'verifying' : 'rendering', elapsedSec: Math.max(1, Math.round(progress / 3)) } : j) };
    }
    case 'render/cancel':
      return { ...state, renderJobs: state.renderJobs.map((j) => j.id === action.jobId ? { ...j, status: 'cancelled' } : j), activity: log(state, 'Render Center', 'Render cancelled', 'warning') };
    case 'render/finish':
      return { ...state, renderJobs: state.renderJobs.map((j) => j.id === action.jobId ? { ...j, progress: 100, status: 'completed', validation: action.validation, actualSizeMb: action.actualSizeMb, elapsedSec: Math.max(j.elapsedSec, 12) } : j), activity: log(state, 'Render Center', `Render complete; FFprobe verification ${action.validation}`, action.validation === 'passed' ? 'success' : 'danger') };
    case 'settings/update':
      return { ...state, settings: { ...state.settings, ...action.patch }, activity: log(state, 'Settings', 'Settings updated') };
    case 'notifications/clear':
      return { ...state, notifications: state.notifications.map((n) => ({ ...n, read: true })) };
    case 'native/hydrate':
      return {
        ...state,
        projects: action.projects,
        activeProjectId: action.activeProjectId,
        assets: [],
        selectedAssetId: null,
        timeline: { ...state.timeline, clips: [], playheadTick: 0, selectedClipId: null, past: [], future: [], revision: 1 },
      };
    case 'native/projectUpsert': {
      const others = state.projects.filter((p) => p.id !== action.project.id);
      return {
        ...state,
        projects: [action.project, ...others],
        activeProjectId: action.select ? action.project.id : state.activeProjectId,
        timeline: action.select ? { ...state.timeline, clips: [], playheadTick: 0, selectedClipId: null, past: [], future: [], revision: 1 } : state.timeline,
        activity: log(state, 'Dashboard', `Persisted project '${action.project.name}'`, 'success'),
      };
    }
    case 'native/projectDelete': {
      const remaining = state.projects.filter((p) => p.id !== action.projectId);
      return { ...state, projects: remaining, activeProjectId: state.activeProjectId === action.projectId ? (remaining[0]?.id ?? null) : state.activeProjectId };
    }
    case 'native/settings':
      return { ...state, settings: { ...state.settings, ...action.settings } };
    case 'native/error':
      return { ...state, toasts: toast(state, action.message, 'warning') };
    case 'native/assets':
      return { ...state, assets: action.assets };
    case 'dialogs/openCreateProject':
      return { ...state, createProjectDialog: true };
    case 'dialogs/closeCreateProject':
      return { ...state, createProjectDialog: false };
    case 'toast/dismiss':
      return { ...state, toasts: state.toasts.filter((t) => t.id !== action.id) };
    default:
      return state;
  }
}

export { initialState };

const StoreContext = createContext<{ state: AppState; dispatch: Dispatch<Action> } | null>(null);
const STORAGE_KEY = 'nexus.ui.state.v1';

function isDemoMode(): boolean {
  return import.meta.env.DEV || new URLSearchParams(window.location.search).has('demo');
}

const NATIVE_SETTING_KEYS = new Set(['local_only', 'autosave_sec', 'ui_zoom', 'explicit_upload_consent', 'show_demo_badge', 'workspace']);

export function StoreProvider({ children, seedState }: { children: ReactNode; seedState?: AppState }) {
  const [state, baseDispatch] = useReducer(reducer, seedState ?? (isDemoMode() ? initialState : createEmptyState()), (seed) => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as AppState;
        if (parsed && Array.isArray(parsed.projects) && parsed.timeline) return parsed;
      }
    } catch { /* fall back to typed fixtures */ }
    return seed;
  });
  const native = isTauriRuntime();
  const projectCount = state.projects.length;
  const stateRef = useRef(state);
  stateRef.current = state;
  /** Serializes native timeline mutations so revisions never race. */
  const timelineQueue = useRef<Promise<void>>(Promise.resolve());
  const bindToken = useRef(0);

  const applySnapshotToUi = useCallback((selectedClipId?: string | null) => {
    const snapshot = timelineService.snapshot;
    const current = stateRef.current;
    if (!snapshot || !current.activeProjectId) return;
    baseDispatch({
      type: 'timeline/nativeSnapshot',
      timeline: mapSnapshotToUiTimeline(snapshot, {
        projectId: current.activeProjectId,
        assetNames: new Map(current.assets.map((a) => [a.id, a.name])),
        playheadTick: current.timeline.playheadTick,
        zoom: current.timeline.zoom,
        snapping: current.timeline.snapping,
        selectedClipId: selectedClipId ?? current.timeline.selectedClipId,
      }),
    });
  }, []);

  /** Bind the native timeline service to a project's sequence (recovery path). */
  const bindNativeTimeline = useCallback(async (projectId: string, sequenceId?: string) => {
    const token = ++bindToken.current;
    timelineService.reset();
    try {
      if (sequenceId) {
        await timelineService.openSequence(sequenceId);
      } else {
        await timelineService.createSequence({
          projectId, name: 'Main', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1,
        });
      }
      if (token !== bindToken.current) return;
      applySnapshotToUi(null);
    } catch (error) {
      if (token !== bindToken.current) return;
      const message = error instanceof TimelineServiceError
        ? error.message
        : 'Native timeline could not be loaded; timeline edits are paused until it recovers.';
      baseDispatch({
        type: 'timeline/nativeRollback',
        timeline: { ...stateRef.current.timeline, syncState: 'native' },
        message,
      });
    }
  }, [applySnapshotToUi]);

  const runNativeTimelineAction = useCallback(async (action: Action) => {
    const before = stateRef.current;
    const tl = before.timeline;
    if (tl.syncState !== 'native' || !timelineService.sequenceId) {
      baseDispatch({
        type: 'native/error',
        message: 'Native timeline is still loading; wait for it before editing.',
      });
      return;
    }
    const fpsDen = tl.fpsDen ?? 1;
    const toTick = (frame: number) => Math.round(frame) * fpsDen;
    const optimistic = action.type !== 'timeline/undo' && action.type !== 'timeline/redo';
    if (optimistic) baseDispatch(action);
    baseDispatch({ type: 'timeline/nativePending', pending: true });

    const ensureTrack = async (kind: TrackKind): Promise<string> => {
      const existing = timelineService.snapshot?.tracks.find((t) => t.kind === kind);
      if (existing) return existing.track_id;
      const count = (timelineService.snapshot?.tracks.filter((t) => t.kind === kind).length ?? 0) + 1;
      const label = { video: 'V', audio: 'A', text: 'T', overlay: 'OV' }[kind];
      const outcome = await timelineService.createTrack(
        `${label}${count} ${kind[0]!.toUpperCase()}${kind.slice(1)}`,
        kind,
      );
      const created = timelineService.snapshot?.tracks.find((t) => t.kind === kind);
      if (!created) throw new Error(outcome.snapshotError ?? 'Track could not be created');
      return created.track_id;
    };

    const clipOrThrow = (clipId: string): Clip => {
      const clip = tl.clips.find((c) => c.id === clipId);
      if (!clip) throw new Error('Selected clip no longer exists on the timeline');
      if (clip.kind === 'text') {
        throw new Error('Text items cannot be edited or deleted directly in contract v1; use Undo to remove a title.');
      }
      return clip;
    };

    try {
      let outcome: TimelineApplyOutcome;
      switch (action.type) {
        case 'timeline/createTrack': {
          const count = (timelineService.snapshot?.tracks.filter((t) => t.kind === action.kind).length ?? 0) + 1;
          const label = { video: 'V', audio: 'A', text: 'T', overlay: 'OV' }[action.kind];
          outcome = await timelineService.createTrack(
            action.name?.trim() || `${label}${count} ${action.kind[0]!.toUpperCase()}${action.kind.slice(1)}`,
            action.kind,
          );
          break;
        }
          break;
        case 'timeline/toggleMute': {
          const track = tl.tracks.find((t) => t.id === action.trackId);
          if (!track) throw new Error('Track no longer exists');
          outcome = await timelineService.updateTrack(track.id, { muted: !track.muted });
          break;
        }
        case 'timeline/split':
          clipOrThrow(action.clipId);
          outcome = await timelineService.splitClip(action.clipId, toTick(action.atTick));
          break;
        case 'timeline/trim': {
          const clip = clipOrThrow(action.clipId);
          const start = clip.startTick + action.deltaStart;
          const duration = Math.max(tl.fps, clip.durationTicks - action.deltaStart - action.deltaEnd);
          outcome = await timelineService.trimClip(clip.id, toTick(start), toTick(duration));
          break;
        }
        case 'timeline/move': {
          const clip = clipOrThrow(action.clipId);
          outcome = await timelineService.moveClip(clip.id, toTick(Math.max(0, clip.startTick + action.deltaTicks)));
          break;
        }
        case 'timeline/delete':
          clipOrThrow(action.clipId);
          outcome = await timelineService.deleteClip(action.clipId);
          break;
        case 'timeline/addText': {
          const trackId = await ensureTrack('text');
          outcome = await timelineService.addText(
            trackId,
            action.text.trim() || 'New title',
            toTick(Math.max(0, action.startTick)),
            toTick(5 * tl.fps),
          );
          break;
        }
        case 'timeline/addAsset': {
          const asset = before.assets.find((a) => a.id === action.assetId);
          if (!asset) throw new Error('Asset is no longer in the media bin');
          const kind: TrackKind = asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'overlay' : 'video';
          const trackId = await ensureTrack(kind);
          const fpsNumSrc = asset.sourceFpsNum ?? tl.fpsNum ?? 30;
          const fpsDenSrc = asset.sourceFpsDen ?? fpsDen;
          const durationSec = asset.kind === 'image' ? 5 : Math.min(asset.durationSec ?? asset.durationTicks / tl.fps, 10);
          const sourceOut = Math.max(
            fpsDenSrc,
            Math.floor((durationSec * fpsNumSrc) / fpsDenSrc) * fpsDenSrc,
          );
          const durationFrames = Math.max(tl.fps, Math.round(durationSec * tl.fps));
          let startFrame = tl.playheadTick;
          const trackClips = tl.clips.filter((c) => c.trackId === trackId);
          if (trackClips.some((c) => startFrame < c.startTick + c.durationTicks && c.startTick < startFrame + durationFrames)) {
            startFrame = trackClips.reduce((max, c) => Math.max(max, c.startTick + c.durationTicks), 0);
          }
          outcome = await timelineService.insertClip({
            track_id: trackId,
            asset_id: asset.id,
            timeline_start_tick: toTick(startFrame),
            source_in_tick: 0,
            source_out_tick: sourceOut,
            fps_num: fpsNumSrc,
            fps_den: fpsDenSrc,
          });
          break;
        }
        case 'timeline/setVolume':
          clipOrThrow(action.clipId);
          outcome = await timelineService.setVolume(action.clipId, action.volume);
          break;
        case 'timeline/setTransform': {
          const clip = clipOrThrow(action.clipId);
          outcome = await timelineService.setTransform(action.clipId, action.transform ?? clip.transform ?? {});
          break;
        }
        case 'timeline/addEffect':
          clipOrThrow(action.clipId);
          outcome = await timelineService.addEffect(action.clipId, action.effectType, action.intensity ?? 0.5);
          break;
        case 'timeline/addTransition':
          clipOrThrow(action.leftClipId);
          clipOrThrow(action.rightClipId);
          outcome = await timelineService.addTransition(
            action.leftClipId,
            action.rightClipId,
            action.transitionType,
            toTick(action.durationTicks),
          );
          break;
        case 'timeline/undo':
          outcome = await timelineService.undo();
          break;
        case 'timeline/redo':
          outcome = await timelineService.redo();
          break;
        default:
          return;
      }
      if (outcome.snapshot) {
        applySnapshotToUi(outcome.generatedId ?? tl.selectedClipId);
      } else {
        baseDispatch({ type: 'timeline/nativePending', pending: false });
        baseDispatch({
          type: 'native/error',
          message: `Edit applied at revision ${outcome.revision}, but the timeline could not refresh: ${outcome.snapshotError ?? 'unknown error'}`,
        });
      }
    } catch (error) {
      const message = error instanceof TimelineServiceError || error instanceof Error
        ? error.message
        : 'Timeline edit failed';
      if (error instanceof TimelineServiceError && error.stale && timelineService.snapshot) {
        // Reconcile from the refreshed snapshot instead of rolling back to
        // a state another writer has already moved past.
        applySnapshotToUi(tl.selectedClipId);
        baseDispatch({ type: 'native/error', message });
      } else {
        baseDispatch({ type: 'timeline/nativeRollback', timeline: tl, message });
      }
    }
  }, [applySnapshotToUi]);

  const dispatch = useCallback<Dispatch<Action>>((action) => {
    if (!native) {
      baseDispatch(action);
      return;
    }
    const fail = (error: unknown) => baseDispatch({ type: 'native/error', message: normalizeNativeError(error).message });
    switch (action.type) {
      case 'project/create':
        projectService.createProject(action.name?.trim() || `Untitled Project ${projectCount + 1}`)
          .then(async (rec) => {
            baseDispatch({ type: 'native/projectUpsert', project: mapNativeProject(rec), select: true });
            await bindNativeTimeline(rec.id);
          })
          .catch(fail);
        return;
      case 'project/open':
        projectService.openProject(action.projectId)
          .then(async (bundle) => {
            baseDispatch({ type: 'native/projectUpsert', project: mapNativeProject(bundle.project, bundle.sequences[0]), select: true });
            await bindNativeTimeline(bundle.project.id, bundle.sequences[0]?.id);
          })
          .catch(fail);
        return;
      case 'project/duplicate':
        projectService.duplicateProject(action.projectId, action.newName)
          .then(async (rec) => {
            baseDispatch({ type: 'native/projectUpsert', project: mapNativeProject(rec), select: true });
            const bundle = await projectService.openProject(rec.id).catch(() => null);
            await bindNativeTimeline(rec.id, bundle?.sequences[0]?.id);
          })
          .catch(fail);
        return;
      case 'project/delete':
        projectService.deleteProject(action.projectId)
          .then(() => {
            timelineService.reset();
            baseDispatch({ type: 'native/projectDelete', projectId: action.projectId });
          })
          .catch(fail);
        return;
      case 'timeline/split':
      case 'timeline/trim':
      case 'timeline/move':
      case 'timeline/delete':
      case 'timeline/addText':
      case 'timeline/addAsset':
      case 'timeline/toggleMute':
      case 'timeline/createTrack':
      case 'timeline/setVolume':
      case 'timeline/setTransform':
      case 'timeline/addEffect':
      case 'timeline/addTransition':
      case 'timeline/undo':
      case 'timeline/redo':
        timelineQueue.current = timelineQueue.current
          .then(() => runNativeTimelineAction(action))
          .catch(() => { /* runNativeTimelineAction reports its own errors */ });
        return;
      case 'settings/update':
        baseDispatch(action);
        for (const [key, value] of Object.entries(action.patch)) {
          if (NATIVE_SETTING_KEYS.has(key)) {
            projectService.setSetting(key, JSON.stringify(value)).catch(fail);
          }
        }
        return;
      default:
        baseDispatch(action);
    }
  }, [native, projectCount, bindNativeTimeline, runNativeTimelineAction]);

  useEffect(() => {
    if (!native) return;
    projectService.listProjects()
      .then(async (rows) => {
        const projects = rows.map((row) => mapNativeProject(row));
        baseDispatch({ type: 'native/hydrate', projects, activeProjectId: projects[0]?.id ?? null });
        const first = projects[0];
        if (first) {
          // Reload/recovery: re-open the project and reconcile the timeline
          // from the native pinned snapshot, not from UI memory.
          const bundle = await projectService.openProject(first.id).catch(() => null);
          await bindNativeTimeline(first.id, bundle?.sequences[0]?.id);
        }
      })
      .catch(() => { /* keep current state if native load fails */ });
    projectService.getSettings()
      .then((raw) => {
        const patch: Partial<AppState['settings']> = {};
        for (const key of Object.keys(raw)) {
          if (NATIVE_SETTING_KEYS.has(key)) {
            (patch as Record<string, unknown>)[key] = raw[key];
          }
        }
        if (Object.keys(patch).length) baseDispatch({ type: 'native/settings', settings: patch });
      })
      .catch(() => { /* defaults remain */ });
  }, [native, bindNativeTimeline]);

  useEffect(() => {
    if (!native || !state.activeProjectId) return;
    const intervalMs = Math.max(5, state.settings.autosaveSec) * 1000;
    const timer = window.setInterval(() => {
      projectService.autosaveCheckpoint(
        state.activeProjectId!,
        state.timeline.revision,
        JSON.stringify({ timeline: state.timeline, settings: state.settings }),
      ).catch(() => { /* retry on next autosave tick */ });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [native, state.activeProjectId, state.settings.autosaveSec, state.settings, state.timeline]);

  useEffect(() => {
    if (native) return; // SQLite is authoritative in the native desktop app.
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
  }, [state, native]);

  const value = useMemo(() => ({ state, dispatch }), [state, dispatch]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
