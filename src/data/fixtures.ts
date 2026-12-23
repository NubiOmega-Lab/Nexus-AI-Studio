import type { AppState } from '../types/domain';
import { ticksFromSeconds } from '../utils/time';

const FPS = 30;
const now = '2026-12-22T10:00:00Z';

/** Typed fixtures for UI verification and demo mode only.
 *  Production builds with a native core replace these via typed service adapters. */
export function createDemoState(): AppState {
  return {
    activeModule: 'dashboard',
    activeProjectId: 'prj-launch-cut',
    projects: [
      { id: 'prj-launch-cut', name: 'Launch Cut — Product Promo', createdAt: '2026-12-18', updatedAt: '2026-12-22 09:42', fps: FPS, width: 1920, height: 1080, durationTicks: ticksFromSeconds(38, FPS), clipCount: 7, assetCount: 8 },
      { id: 'prj-podcast-42', name: 'Podcast Ep. 42 Highlights', createdAt: '2026-12-12', updatedAt: '2026-12-20 16:15', fps: 30, width: 1080, height: 1920, durationTicks: ticksFromSeconds(96, FPS), clipCount: 12, assetCount: 6 },
      { id: 'prj-tutorial', name: 'Onboarding Explainer', createdAt: '2026-12-02', updatedAt: '2026-12-16 11:08', fps: 24, width: 1920, height: 1080, durationTicks: ticksFromSeconds(124, FPS), clipCount: 9, assetCount: 11 },
    ],
    assets: [
      { id: 'ast-01', projectId: 'prj-launch-cut', name: 'hero_product_a.mp4', kind: 'video', durationTicks: ticksFromSeconds(16, FPS), sizeMb: 84.2, resolution: '1920×1080', codec: 'H.264', importedAt: '2026-12-22 09:10', path: 'media/hero_product_a.mp4' },
      { id: 'ast-02', projectId: 'prj-launch-cut', name: 'studio_broll.mp4', kind: 'video', durationTicks: ticksFromSeconds(22, FPS), sizeMb: 112.6, resolution: '1920×1080', codec: 'H.264', importedAt: '2026-12-22 09:11', path: 'media/studio_broll.mp4' },
      { id: 'ast-03', projectId: 'prj-launch-cut', name: 'voiceover_master.wav', kind: 'audio', durationTicks: ticksFromSeconds(38, FPS), sizeMb: 6.5, codec: 'PCM 48 kHz', importedAt: '2026-12-22 09:12', path: 'media/voiceover_master.wav' },
      { id: 'ast-04', projectId: 'prj-launch-cut', name: 'brand_logo.png', kind: 'image', durationTicks: ticksFromSeconds(5, FPS), sizeMb: 0.4, resolution: '1024×1024', importedAt: '2026-12-22 09:12', path: 'media/brand_logo.png' },
      { id: 'ast-05', projectId: 'prj-launch-cut', name: 'ambient_bed.mp3', kind: 'audio', durationTicks: ticksFromSeconds(60, FPS), sizeMb: 2.1, codec: 'MP3 192 kbps', importedAt: '2026-12-22 09:13', path: 'media/ambient_bed.mp3' },
    ],
    selectedAssetId: 'ast-01',
    timeline: {
      sequenceId: 'seq-main',
      projectId: 'prj-launch-cut',
      fps: FPS,
      revision: 12,
      tracks: [
        { id: 'tr-v2', name: 'V2 Overlay', kind: 'overlay', muted: false, locked: false, height: 52 },
        { id: 'tr-v1', name: 'V1 Video', kind: 'video', muted: false, locked: false, height: 64 },
        { id: 'tr-t1', name: 'T1 Titles', kind: 'text', muted: false, locked: false, height: 48 },
        { id: 'tr-a1', name: 'A1 Narration', kind: 'audio', muted: false, locked: false, height: 56 },
        { id: 'tr-a2', name: 'A2 Music', kind: 'audio', muted: true, locked: false, height: 48 },
      ],
      clips: [
        { id: 'clip-01', trackId: 'tr-v1', assetId: 'ast-01', name: 'hero_product_a.mp4', kind: 'video', startTick: 0, durationTicks: ticksFromSeconds(14, FPS), sourceInTick: 0 },
        { id: 'clip-02', trackId: 'tr-v1', assetId: 'ast-02', name: 'studio_broll.mp4', kind: 'video', startTick: ticksFromSeconds(14, FPS), durationTicks: ticksFromSeconds(16, FPS), sourceInTick: ticksFromSeconds(3, FPS) },
        { id: 'clip-03', trackId: 'tr-v1', assetId: 'ast-01', name: 'hero_product_a.mp4', kind: 'video', startTick: ticksFromSeconds(30, FPS), durationTicks: ticksFromSeconds(8, FPS), sourceInTick: ticksFromSeconds(8, FPS) },
        { id: 'clip-04', trackId: 'tr-v2', assetId: 'ast-04', name: 'brand_logo.png', kind: 'overlay', startTick: ticksFromSeconds(2, FPS), durationTicks: ticksFromSeconds(6, FPS), sourceInTick: 0 },
        { id: 'clip-05', trackId: 'tr-t1', name: 'Title: Built for focus', kind: 'text', startTick: ticksFromSeconds(1, FPS), durationTicks: ticksFromSeconds(5, FPS), sourceInTick: 0, label: 'Built for focus' },
        { id: 'clip-06', trackId: 'tr-a1', assetId: 'ast-03', name: 'voiceover_master.wav', kind: 'audio', startTick: 0, durationTicks: ticksFromSeconds(38, FPS), sourceInTick: 0 },
        { id: 'clip-07', trackId: 'tr-a2', assetId: 'ast-05', name: 'ambient_bed.mp3', kind: 'audio', startTick: 0, durationTicks: ticksFromSeconds(38, FPS), sourceInTick: 0 },
      ],
      playheadTick: ticksFromSeconds(9, FPS),
      zoom: 18,
      snapping: true,
      selectedClipId: 'clip-01',
      past: [],
      future: [],
    },
    templates: [
      { id: 'tpl-product-commercial', name: 'Product Commercial — 30s', category: 'Product ads', durationSec: 30, aspectRatio: '16:9', slotCount: 6, version: '1.2.0', source: 'bundled', license: 'NEXUS bundled', description: 'Hero shot, feature beats, spec callout and end card with 6 replaceable slots.', scenes: ['Hook / hero', 'Problem', 'Feature beats', 'Spec callout', 'End card + CTA'], requiredSlots: ['hero_video', 'logo', 'headline', 'cta', 'feature_1', 'feature_2'], outputPresets: ['1080p H.264', '720p H.264', 'Vertical 9:16 adaptation'] },
      { id: 'tpl-affiliate-ugc', name: 'Affiliate / UGC Review', category: 'Affiliate', durationSec: 45, aspectRatio: '9:16', slotCount: 8, version: '1.0.3', source: 'bundled', license: 'NEXUS bundled', description: 'Talking-head first with cutaway product proof and comparison slots.', scenes: ['Hook', 'Personal context', 'Product proof', 'Comparison', 'Verdict + CTA'], requiredSlots: ['talking_head', 'product_clip', 'caption', 'logo', 'cta', 'price', 'proof_1', 'proof_2'], outputPresets: ['Vertical 1080×1920', 'Square 1080×1080'] },
      { id: 'tpl-explainer', name: 'Educational Explainer', category: 'Education', durationSec: 60, aspectRatio: '16:9', slotCount: 5, version: '2.0.1', source: 'bundled', license: 'NEXUS bundled', description: 'Narration-led storyboard with clean title cards and chapter markers.', scenes: ['Introduction', 'Concept 1', 'Concept 2', 'Example', 'Summary'], requiredSlots: ['narration', 'title', 'diagram', 'example_video', 'summary'], outputPresets: ['1080p H.264', '720p H.264'] },
      { id: 'tpl-thirdparty-pack', name: 'Minimal Launch Kit', category: 'Community', durationSec: 25, aspectRatio: '9:16', slotCount: 4, version: '0.9.0', source: 'third-party', license: 'CC-BY 4.0 (attribution required)', description: 'Community-contributed template. License attribution required on export.', scenes: ['Open', 'Showcase', 'Detail', 'CTA'], requiredSlots: ['opening', 'showcase', 'text', 'cta'], outputPresets: ['Vertical 1080×1920'] },
    ],
    selectedTemplateId: 'tpl-product-commercial',
    candidates: [
      { id: 'cand-01', sourceAssetId: 'ast-02', label: 'Unboxing first impression', inTick: ticksFromSeconds(12, FPS), outTick: ticksFromSeconds(38, FPS), score: 86, signals: [{ label: 'Speech completeness', value: '92%', detail: 'Complete sentence boundaries' }, { label: 'Visual activity', value: 'High', detail: 'Scene change at 0:14 and 0:29' }, { label: 'Silence ratio', value: '6%', detail: 'No dead air inside cut' }], status: 'suggested', verticalCrop: { x: 0.25, y: 0, w: 0.5, h: 1 }, transcriptExcerpt: '…the first thing you notice is how quiet the mechanism is…', sourceTimecode: '00:00:12:00 – 00:00:38:00' },
      { id: 'cand-02', sourceAssetId: 'ast-02', label: 'Side-by-side feature demo', inTick: ticksFromSeconds(64, FPS), outTick: ticksFromSeconds(92, FPS), score: 79, signals: [{ label: 'Speech completeness', value: '88%', detail: 'Complete sentence boundaries' }, { label: 'Visual activity', value: 'Medium', detail: 'Stable framing for vertical crop' }, { label: 'Silence ratio', value: '11%', detail: 'Short pause at 1:18' }], status: 'suggested', verticalCrop: { x: 0.2, y: 0, w: 0.6, h: 1 }, transcriptExcerpt: '…compared to the older model, this cuts setup time in half…', sourceTimecode: '00:01:04:00 – 00:01:32:00' },
      { id: 'cand-03', sourceAssetId: 'ast-01', label: 'Closing recommendation', inTick: ticksFromSeconds(150, FPS), outTick: ticksFromSeconds(174, FPS), score: 71, signals: [{ label: 'Speech completeness', value: '94%', detail: 'Ends on a complete thought' }, { label: 'Visual activity', value: 'Low', detail: 'Static hero shot' }, { label: 'Silence ratio', value: '9%', detail: 'Trailing pause trimmed' }], status: 'suggested', verticalCrop: { x: 0.3, y: 0, w: 0.4, h: 1 }, transcriptExcerpt: '…if you want something reliable every day, this is the one I would pick…', sourceTimecode: '00:02:30:00 – 00:02:54:00' },
    ],
    selectedCandidateId: 'cand-01',
    voiceAssets: [
      { id: 'va-01', name: 'voiceover_master.wav', source: 'uploaded', durationTicks: ticksFromSeconds(38, FPS), sizeKb: 6656, createdAt: '2026-12-22 09:12', originalAssetId: 'ast-03' },
      { id: 'va-02', name: 'intro_tts_take_01.wav', source: 'gemini-tts', durationTicks: ticksFromSeconds(11, FPS), sizeKb: 1936, createdAt: '2026-12-22 10:05', script: 'Meet the new standard in quiet precision.', model: 'gemini-2.5-flash-preview-tts', voice: 'Kore' },
    ],
    voiceGenerations: [
      { id: 'vg-01', script: 'Meet the new standard in quiet precision. Built for focus, made to last.', model: 'gemini-2.5-flash-preview-tts', voice: 'Kore', status: 'ready', createdAt: '2026-12-22 10:05', segments: [{ id: 'seg-1', text: 'Meet the new standard in quiet precision.', startTick: 0, endTick: ticksFromSeconds(5, FPS), status: 'ready' }, { id: 'seg-2', text: 'Built for focus, made to last.', startTick: ticksFromSeconds(5, FPS), endTick: ticksFromSeconds(11, FPS), status: 'ready' }] },
    ],
    agents: [
      { id: 'ag-001', code: 'AG-001', name: 'CEO Agent', role: 'Goal interpretation and delegation', state: 'idle', currentTask: 'None', permissions: ['project:read', 'task:delegate'], lastActivity: '10:02 — Summarized launch cut goals' },
      { id: 'ag-002', code: 'AG-002', name: 'Production Manager', role: 'Dependencies and scheduling', state: 'running', currentTask: 'Preparing export checklist', permissions: ['project:read', 'render:enqueue'], lastActivity: '10:14 — Queued validation step' },
      { id: 'ag-008', code: 'AG-008', name: 'Editing Agent', role: 'Timeline inspection and typed plans', state: 'waiting-approval', currentTask: 'Trim 0:14 silence on V1', permissions: ['project:read', 'timeline:plan'], lastActivity: '10:16 — Plan pending approval' },
      { id: 'ag-010', code: 'AG-010', name: 'QC Agent', role: 'Media integrity and continuity checks', state: 'idle', currentTask: 'None', permissions: ['project:read', 'media:probe'], lastActivity: '09:58 — Audio levels checked' },
      { id: 'ag-015', code: 'AG-015', name: 'Skills Manager', role: 'Skill inspection and policy', state: 'idle', currentTask: 'None', permissions: ['skills:read', 'skills:audit'], lastActivity: '09:40 — Rejected unpinned source' },
    ],
    agentTasks: [
      { id: 'task-01', agentId: 'ag-008', title: 'Trim 0:14 silence on V1', state: 'waiting-approval', createdAt: '10:16', approvalRequired: true, planSummary: 'One SplitClip + one DeleteClip on V1, revision 12', operations: ['SplitClip(clip-02, 420)', 'DeleteClip(clip-trimmed)'] },
      { id: 'task-02', agentId: 'ag-002', title: 'Prepare 1080p H.264 export', state: 'running', createdAt: '10:14', approvalRequired: false },
      { id: 'task-03', agentId: 'ag-010', title: 'Verify audio peaks under -1 dBFS', state: 'completed', createdAt: '09:58', approvalRequired: false },
    ],
    skills: [
      { id: 'sk-01', name: 'nexus-timeline-helpers', repository: 'github.com/nexus-local/timeline-helpers', pinnedCommit: 'a91f4c2', license: 'MIT', audit: 'audited', permissions: ['project:read', 'timeline:plan'], enabled: true, catalog: 'Declarative' },
      { id: 'sk-02', name: 'community-caption-pack', repository: 'github.com/community/caption-pack', pinnedCommit: '7bd30e1', license: 'Apache-2.0', audit: 'audited', permissions: ['subtitle:read', 'subtitle:write'], enabled: false, catalog: 'Declarative' },
      { id: 'sk-03', name: 'unreviewed-auto-exporter', repository: 'github.com/unknown/auto-exporter', pinnedCommit: 'unpinned', license: 'Unknown', audit: 'pending', permissions: ['shell:exec', 'network:outbound'], enabled: false, catalog: 'Untrusted' },
      { id: 'sk-04', name: 'legacy-shell-hook', repository: 'github.com/legacy/shell-hook', pinnedCommit: 'c1029ff', license: 'Unlicense', audit: 'blocked', permissions: ['shell:exec'], enabled: false, catalog: 'Blocked' },
    ],
    renderJobs: [
      { id: 'rnd-01', name: 'Launch Cut — Product Promo.mp4', preset: 'H.264 1080p · 12 Mbps', resolution: '1920×1080', fps: 30, progress: 100, status: 'completed', elapsedSec: 94, estimatedSizeMb: 42, actualSizeMb: 40.8, validation: 'passed', createdAt: '09:45' },
      { id: 'rnd-02', name: 'Podcast Ep. 42 — Highlight A.mp4', preset: 'H.264 Vertical 1080×1920', resolution: '1080×1920', fps: 30, progress: 64, status: 'rendering', elapsedSec: 38, estimatedSizeMb: 28, createdAt: '10:12' },
      { id: 'rnd-03', name: 'Onboarding Explainer.mp4', preset: 'H.264 720p · 6 Mbps', resolution: '1280×720', fps: 24, progress: 0, status: 'queued', elapsedSec: 0, estimatedSizeMb: 16, createdAt: '10:15' },
    ],
    activity: [
      { id: 'act-01', at: '10:16', module: 'Agent Office', text: 'Editing Agent submitted a plan awaiting approval', tone: 'warning' },
      { id: 'act-02', at: '10:12', module: 'Render Center', text: 'Vertical highlight render started', tone: 'neutral' },
      { id: 'act-03', at: '10:05', module: 'Voice Studio', text: 'Gemini TTS preview generated (2 segments)', tone: 'success' },
      { id: 'act-04', at: '09:45', module: 'Render Center', text: 'Launch Cut MP4 passed FFprobe verification', tone: 'success' },
    ],
    notifications: [
      { id: 'nt-01', text: 'Editing Agent plan is waiting for approval', read: false },
      { id: 'nt-02', text: '1 skill is pending security review and cannot execute', read: false },
    ],
    settings: {
      workspace: 'Local Studio',
      localOnly: true,
      autosaveSec: 10,
      openaiConfigured: false,
      geminiConfigured: false,
      explicitUploadConsent: false,
      showDemoBadge: true,
      uiZoom: 100,
    },
    createProjectDialog: false,
    toasts: [],
  };
}

/** Clean state for production builds (no invented sample data). */
export function createEmptyState(): AppState {
  const demo = createDemoState();
  return {
    ...demo,
    activeProjectId: null,
    projects: [],
    assets: [],
    selectedAssetId: null,
    timeline: { ...demo.timeline, clips: [], playheadTick: 0, selectedClipId: null, past: [], future: [], revision: 1 },
    templates: [],
    selectedTemplateId: null,
    candidates: [],
    selectedCandidateId: null,
    voiceAssets: [],
    voiceGenerations: [],
    agentTasks: [],
    skills: [],
    renderJobs: [],
    activity: [],
    notifications: [],
    createProjectDialog: false,
    toasts: [],
    settings: { ...demo.settings, showDemoBadge: false },
  };
}

export const initialState: AppState = createDemoState();

export const DEMO_CREATED_AT = now;
