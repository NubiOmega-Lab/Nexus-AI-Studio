export type ModuleId = import('../config/navigation').ModuleId;

export interface Project {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  fps: number;
  width: number;
  height: number;
  durationTicks: number;
  clipCount: number;
  assetCount: number;
}

export interface Asset {
  id: string;
  projectId: string;
  name: string;
  kind: 'video' | 'audio' | 'image';
  durationTicks: number;
  sizeMb: number;
  resolution?: string;
  codec?: string;
  importedAt: string;
  path: string;
  fpsNum?: number;
  /** Exact rational source FPS from probe metadata, when known (M3 insert). */
  sourceFpsNum?: number;
  sourceFpsDen?: number;
  /** Probe duration in seconds (float; interim B3 bound source). */
  durationSec?: number;
  importMode?: 'copy' | 'reference';
  processingStatus?: string;
  checksum?: string;
  missing?: boolean;
  errorCode?: string | null;
  originalPath?: string;
  thumbnailData?: string | null;
  waveformPeaks?: number[] | null;
}

export type TrackKind = 'video' | 'audio' | 'text' | 'overlay';

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  muted: boolean;
  locked: boolean;
  height: number;
}

export interface Clip {
  id: string;
  trackId: string;
  assetId?: string;
  name: string;
  kind: TrackKind;
  startTick: number;
  durationTicks: number;
  sourceInTick: number;
  label?: string;
  volume?: number;
  transform?: { x: number; y: number; scale: number; opacity: number; rotation: number };
}

export interface TimelineState {
  sequenceId: string;
  projectId: string;
  fps: number;
  revision: number;
  tracks: Track[];
  clips: Clip[];
  playheadTick: number;
  zoom: number;
  snapping: boolean;
  selectedClipId: string | null;
  past: Array<{ clips: Clip[]; revision: number }>;
  future: Array<{ clips: Clip[]; revision: number }>;
  /** Rational sequence FPS when backed by the native M3 engine. */
  fpsNum?: number;
  fpsDen?: number;
  /** 'native' = snapshot-reconciled from the M3 gateway; 'local' = browser/demo state only. */
  syncState?: 'native' | 'local';
  syncError?: string | null;
  pending?: boolean;
}

export interface Template {
  id: string;
  name: string;
  category: string;
  durationSec: number;
  aspectRatio: string;
  slotCount: number;
  version: string;
  source: 'bundled' | 'third-party';
  license: string;
  description: string;
  scenes: string[];
  requiredSlots: string[];
  outputPresets: string[];
}

export interface ScoreSignal {
  label: string;
  value: string;
  detail: string;
}

export interface ClipCandidate {
  id: string;
  sourceAssetId: string;
  label: string;
  inTick: number;
  outTick: number;
  score: number;
  signals: ScoreSignal[];
  status: 'suggested' | 'confirmed';
  verticalCrop: { x: number; y: number; w: number; h: number };
  transcriptExcerpt: string;
  sourceTimecode: string;
}

export interface VoiceAsset {
  id: string;
  name: string;
  source: 'uploaded' | 'gemini-tts';
  durationTicks: number;
  sizeKb: number;
  createdAt: string;
  script?: string;
  model?: string;
  voice?: string;
  originalAssetId?: string;
}

export interface VoiceSegment {
  id: string;
  text: string;
  startTick: number;
  endTick: number;
  status: 'ready' | 'pending' | 'error';
}

export interface VoiceGeneration {
  id: string;
  script: string;
  model: string;
  voice: string;
  status: 'queued' | 'generating' | 'ready' | 'error';
  createdAt: string;
  segments: VoiceSegment[];
}

export type AgentState = 'idle' | 'running' | 'waiting-approval' | 'error';

export interface Agent {
  id: string;
  code: string;
  name: string;
  role: string;
  state: AgentState;
  currentTask: string;
  permissions: string[];
  lastActivity: string;
}

export interface AgentTask {
  id: string;
  agentId: string;
  title: string;
  state: 'queued' | 'running' | 'waiting-approval' | 'completed' | 'cancelled';
  createdAt: string;
  approvalRequired: boolean;
  planSummary?: string;
  operations?: string[];
}

export type SkillAudit = 'audited' | 'pending' | 'blocked';

export interface Skill {
  id: string;
  name: string;
  repository: string;
  pinnedCommit: string;
  license: string;
  audit: SkillAudit;
  permissions: string[];
  enabled: boolean;
  catalog: string;
}

export type RenderStatus = 'queued' | 'rendering' | 'verifying' | 'completed' | 'failed' | 'cancelled';

export interface RenderJob {
  id: string;
  name: string;
  preset: string;
  resolution: string;
  fps: number;
  progress: number;
  status: RenderStatus;
  elapsedSec: number;
  estimatedSizeMb: number;
  actualSizeMb?: number;
  validation?: 'passed' | 'failed';
  createdAt: string;
}

export interface ActivityItem {
  id: string;
  at: string;
  module: string;
  text: string;
  tone: 'neutral' | 'success' | 'warning' | 'danger';
}

export interface NotificationItem {
  id: string;
  text: string;
  read: boolean;
}

export interface AppSettings {
  workspace: string;
  localOnly: boolean;
  autosaveSec: number;
  openaiConfigured: boolean;
  geminiConfigured: boolean;
  explicitUploadConsent: boolean;
  showDemoBadge: boolean;
  uiZoom: number;
}

export interface Toast {
  id: string;
  text: string;
  tone: 'neutral' | 'success' | 'warning' | 'danger';
}

export interface AppState {
  activeModule: ModuleId;
  projects: Project[];
  activeProjectId: string | null;
  assets: Asset[];
  selectedAssetId: string | null;
  timeline: TimelineState;
  templates: Template[];
  selectedTemplateId: string | null;
  candidates: ClipCandidate[];
  selectedCandidateId: string | null;
  voiceAssets: VoiceAsset[];
  voiceGenerations: VoiceGeneration[];
  agents: Agent[];
  agentTasks: AgentTask[];
  skills: Skill[];
  renderJobs: RenderJob[];
  activity: ActivityItem[];
  notifications: NotificationItem[];
  settings: AppSettings;
  createProjectDialog: boolean;
  toasts: Toast[];
}
