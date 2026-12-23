# NEXUS AI VIDEO STUDIO — Master Product & Technical Specification
Version: 1.2 consolidated
Status: Approved product direction; implementation pending

## 1. Product vision
NEXUS is a Windows-first, local-first desktop video editor combining conventional multi-track editing with AI agents, reusable production templates, long-to-short clipping, voice-over production and extensible agent skills.

## 2. Locked decisions
- Balanced: professional-feeling manual editor + AI-assisted workflows.
- Windows desktop.
- Local-first: project data, media, editing and rendering run locally.
- Cloud AI is optional and invoked only through configured providers and explicit permissions.
- Modular monolith, plugin/provider adapters.
- Tauri 2 + React/TypeScript + Rust core; Python runtime for AI orchestration where justified.
- SQLite local database; project media stored as files.
- FFmpeg/FFprobe for media processing and rendering.
- All AI timeline modifications are plans first, validated, approval-gated and undoable.

## 2.1 Approved UI direction (v1.3)
- The approved UI visual system is `docs/UI_DESIGN_SYSTEM.md`.
- Use a natural dark professional palette: charcoal/slate surfaces, muted blue actions and restrained teal semantics.
- No neon, glow, cyberpunk styling, saturated gradients or excessive glass/card decoration.
- Shared design tokens and reusable components must be implemented consistently across all modules.
- Dashboard and Editor have distinct layouts; the Editor prioritizes timeline, preview and media usability.

## 3. Target users
Content creators, editors, affiliate/e-commerce creators, podcasters, educators, marketers and small AI production teams.

## 4. Core modules
1. Dashboard and project management.
2. Media library and asset manager.
3. Multi-track timeline editor.
4. Preview/playback.
5. Effects, transitions, text, subtitles, audio and color controls.
6. Render/export center.
7. Template Studio.
8. AI Video Clipper.
9. Voice Studio.
10. AI Provider Hub.
11. Agent Office and orchestration.
12. GitHub Agent Skills Hub.
13. Settings, privacy and security.

## 5. Functional requirements

### FR-01 Project management
Create/open/save/duplicate projects; autosave; recovery; versioned project format; missing-media relink; sequence settings; project packaging.

### FR-02 Media management
Import video, audio, images and supported animated formats; inspect metadata; thumbnails; waveform; proxy files; tags/search; checksums; duplicate detection. Do not load entire large files into memory.

### FR-03 Timeline
Multiple video/audio/overlay tracks; add/move/split/trim/ripple delete; snapping; playhead; zoom/scroll; transform; opacity; volume; fades; keyframes for supported properties; text/captions; transitions; effects; undo/redo. Use integer ticks and rational frame rates as source of truth.

### FR-04 Preview
Responsive playback with explicit supported codec handling and fallback. Do not assume browser WebCodecs supports every format. Generate proxies for difficult codecs/resolutions.

### FR-05 Render
Local MP4 H.264 baseline; optional H.265 when available; configurable resolution, aspect ratio, frame rate, bitrate and audio; render queue; progress; cancellation; retry; atomic output and FFprobe verification.

### FR-06 AI editing
Natural-language instruction → project inspection → structured editing plan → validation → user approval → native timeline commands → undoable history. Reject stale project revisions and unsupported commands.

### FR-07 Template Studio
Ready-made templates for product ads, premium product commercials, affiliate/UGC, reviews, problem-solution, comparison, cinematic storytelling, explainer, podcast clips and educational shorts. Templates define scene/track/slot/timing/effect/transition structure, not only visual presets. Support replaceable text, image, video, audio, logo and CTA slots. Allow aspect-ratio adaptation with user review. Templates must be versioned and locally editable. Clearly label third-party templates and license restrictions.

### FR-08 AI Video Clipper
Import long local videos; generate transcript; detect scenes/speakers where feasible; identify self-contained moments; rank candidates with explainable heuristic/AI signals; user selects candidates; set in/out points; create vertical reframes; add captions and optional title/music; batch export. Avoid misleading context cuts. Scores are editorial estimates, not virality predictions. Preserve source references and timestamps.

### FR-09 Voice Studio
Two primary sources:
A. Uploaded voice: import user-owned audio; segment, trim, normalize, denoise (if supported), align to timeline, preserve original.
B. Gemini TTS: configure Gemini API key; list/select documented supported TTS models and voice presets; generate preview and segments; save generation metadata; retry selected segment.
Optional future C. Custom voice/voice cloning through a provider that explicitly supports it and only with documented owner consent. Gemini API key alone must not be represented as voice-cloning capability.
Approved VO audio duration is the timing source for narration-led storyboard and shot planning. Keep script, audio, model/voice settings and timing metadata linked. Do not silently overwrite approved audio.
Support subtitle generation/alignment and export of WAV/MP3 as supported by processing pipeline.

### FR-10 Subtitle Studio
Transcription, editable captions, SRT/VTT import/export, styling and timing correction. Word-level timestamps only when provider output supports them or alignment is run locally.

### FR-11 Provider Hub
Provider adapter contract with health check, capability discovery, model list, execute, poll, cancel, normalized errors, retry, usage/cost metadata. Initial providers: OpenAI/GPT and Google Gemini. Optional integrations: Muse.ai, Topview and Higgsfield after official API/auth feasibility audit. Provider outage must not prevent local editing.

### FR-12 Agent Office
CEO agent, production manager and specialist agents. Agents can inspect project and propose actions. Tools are typed, allowlisted and permission-gated. Task queue, run history, approval queue, logs and cancellation.

### FR-13 GitHub Skills Hub
Discover/add a repository or skill package; inspect SKILL.md; pin commit/tag; license and dependency audit; hash; compatibility check; permission manifest; install/disable/update/uninstall. Treat all external skill content as untrusted. Never automatically execute arbitrary scripts. Skills should run in a restricted process with explicit filesystem/network/tool permissions. Prefer declarative skills and native tools.

### FR-14 Privacy
Local-only mode; per-provider consent; per-task media-sharing disclosure; redacted logs; credential manager; cache deletion; export/delete project data.

## 6. Agent registry
- AG-001 CEO Agent: interpret user goal, delegate, summarize.
- AG-002 Production Manager: dependencies, scheduling, task lifecycle.
- AG-003 Research Agent: research claims/sources where web access is enabled.
- AG-004 Script Agent: scripts, hooks, narration.
- AG-005 Storyboard Agent: shot list, visual continuity, timing.
- AG-006 Visual Generation Agent: submit supported image/video jobs through adapters.
- AG-007 Audio/Voice Agent: uploaded audio and TTS orchestration.
- AG-008 Editing Agent: inspect timeline and propose typed commands.
- AG-009 Subtitle Agent: transcription and caption workflows.
- AG-010 QC Agent: media integrity, continuity heuristics, audio/video checks.
- AG-011 Export Agent: render configuration and export.
- AG-012 Asset Manager Agent: organize assets and metadata.
- AG-013 Template Agent: instantiate and customize template blueprints.
- AG-014 Clipper Agent: detect and prepare short-form candidates.
- AG-015 Skills Manager Agent: inspect and manage skills, never bypass security policy.

## 7. Skills and provider principles
A skill describes task instructions and may refer to tools. A provider adapter performs API integration. A native tool performs deterministic local operations. These are distinct concepts and must not be conflated. GitHub skill packages are not automatically trusted or necessarily executable skills. Audit every candidate repository for actual content, license, dependencies, Windows compatibility, maintenance and security. Do not copy code without license review.

## 8. Data model
Core entities: projects, sequences, assets, tracks, clips, keyframes, effects, transitions, render_jobs, providers, models, agents, ai_tasks, agent_runs, agent_events, history_commands, project_versions, templates, template_versions, template_slots, clip_projects, clip_candidates, clip_exports, voice_profiles, voice_assets, voice_generations, voice_segments, voice_alignments, skills, skill_versions, skill_sources, skill_permissions, skill_installations, skill_execution_logs, audit_logs, app_settings.

Use SQLite migrations, FK enforcement, WAL where suitable, transactions, indexes and schema versioning. Media files are not stored as database blobs. Use project-relative paths and checksums. Secrets never enter SQLite.

## 9. Project structure
A project directory contains manifest, SQLite project DB or project state, media/, proxies/, thumbnails/, waveforms/, generated/, renders/, checkpoints/ and README. Define a versioned manifest and migration strategy. Do not rely on one database file as the only recovery source.

## 10. Non-functional requirements
- Local editing works without AI provider connectivity.
- UI remains responsive during imports and renders.
- Autosave target configurable, initial default 10 seconds.
- No unapproved media upload.
- Recoverable render jobs and atomic output.
- Strict input validation at IPC/API boundaries.
- Structured, redacted logs.
- Unicode and Windows paths with spaces supported.
- Reproducible dependency locks.
- Performance targets measured on a declared reference PC before claims.

## 11. MVP acceptance
1. Create/open/save project.
2. Import common MP4, MOV, WAV, MP3, PNG, JPG assets.
3. Build multi-track timeline.
4. Split/trim/move clips.
5. Undo/redo.
6. Preview using proxy/fallback where required.
7. Add title/subtitle and audio.
8. Render valid MP4 and verify with FFprobe.
9. Save/reopen without loss.
10. Import and use uploaded voice-over.
11. Generate Gemini TTS when valid key/model is configured; otherwise clear setup guidance.
12. Instantiate at least one bundled product promo template and one general social template.
13. Analyze a long video and produce reviewable clip candidates; user can create short clips.
14. AI provider can generate a typed editing plan; approval applies supported commands.
15. GitHub Skills Hub can inspect and register a skill safely; execution remains disabled until audited/approved.
16. App works for local editing when all providers are disconnected.

## 12. Explicit non-goals
Not a full replacement for every feature of DaVinci Resolve/CapCut at first release; no proprietary model training; no cloud collaboration in MVP; no automatic publishing without explicit future scope and authorization; no unsupported voice cloning; no blind execution of GitHub scripts.
