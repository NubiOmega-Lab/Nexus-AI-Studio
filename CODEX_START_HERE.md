# Codex Execution Brief — NEXUS AI VIDEO STUDIO

You are the lead engineering agent responsible for delivering NEXUS AI VIDEO STUDIO from an empty or existing repository to a usable Windows desktop application.

## Mission
Implement the product described in `docs/MASTER_SPEC.md`, using the staged plan in `docs/IMPLEMENTATION_PLAN_TDD.md`. Work incrementally, keep the app runnable at every milestone, and verify every meaningful change.

## First actions — mandatory
1. Inspect the current directory, Git status, existing files, available disk space and Windows environment.
2. Inspect installed versions of Git, Rust/Cargo, Node/npm, Python, Tauri prerequisites, FFmpeg/FFprobe, WebView2 and available build tools.
3. Do not overwrite an existing project or user data. If the repository is not empty, map it and propose a safe integration plan.
4. Create `docs/ENVIRONMENT_AUDIT.md` with observed facts, command outputs summarized, blockers and recommendations.
5. Create or update `docs/IMPLEMENTATION_STATUS.md` with phase, tasks, tests, blockers and next action.
6. Create a Git branch `feat/nexus-foundation` unless the user/repository workflow specifies another branch.
7. Present a concise architecture and execution plan before broad implementation. Then proceed autonomously within the approved product decisions.

## Approved UI direction — v1.3
Before implementing or restyling screens, read `docs/UI_DESIGN_SYSTEM.md` in full. This is the approved visual direction: natural dark professional, charcoal/slate surfaces, muted blue primary actions, restrained teal semantics, solid panels and subtle borders. Neon, glow, cyberpunk styling and saturated gradients are explicitly prohibited. Implement shared tokens and shell first, then Dashboard and Editor, then remaining modules. Use TDD and visual screenshot verification; do not claim completion until the Windows app has been launched and reviewed.

## Engineering methodology
Use strict test-driven development:
- Define acceptance criteria.
- Write a failing test first (RED).
- Implement the smallest correct change (GREEN).
- Refactor without changing behavior.
- Run relevant tests and regression suite.
- Review diff, security implications and documentation.
- Record evidence in `docs/IMPLEMENTATION_STATUS.md`.

Do not write large amounts of untested code. Do not claim a feature works unless it has been run and verified on the target Windows environment.

## Architecture constraints
- Windows desktop shell: Tauri 2.
- UI: React + TypeScript.
- Native/core services: Rust.
- Agent runtime: Python, isolated behind a typed local interface. Do not make Python a mandatory dependency for basic editing if a Rust implementation is feasible.
- Database: SQLite with migrations and foreign keys enabled.
- Media: FFmpeg/FFprobe as subprocesses invoked safely with argument arrays; never interpolate user data into shell commands.
- AI providers: adapter interfaces; keys stored with Windows Credential Manager/DPAPI, never plaintext in DB, project files or logs.
- Local-first: project, assets, cache, timeline and rendering are local. Network calls must be explicit and provider-scoped.
- AI edits must produce a typed plan, validate it against the current project revision, require approval by default, execute via native commands, and support undo/redo.
- GitHub skills are untrusted until inspected, pinned, validated and approved. Never auto-run arbitrary scripts from a repository.
- Use a modular monolith. Do not introduce microservices without a documented ADR and compelling measured need.

## Scope delivery order
1. Foundation and runnable shell.
2. Project/database and media import.
3. Timeline editing and undo/redo.
4. Preview and render/export.
5. Template engine.
6. Voice Studio: uploaded audio first, Gemini TTS adapter second.
7. AI provider hub and safe AI editing plans.
8. Long-to-short clipper.
9. Skills Hub and agent runtime.
10. Optional integrations (Muse.ai, Topview, Higgsfield) only after official API/auth feasibility is verified.
11. Packaging, security hardening, QA and release.

The ordering may be adjusted only when a dependency requires it. Keep a minimal working app at all times.

## Product truth and provider limitations
- Gemini API key does not imply voice cloning. Implement Gemini TTS only for supported documented models and voices.
- Uploaded voice-over means importing and editing user-provided audio. Voice cloning is a separate optional feature and requires an explicitly authorized provider and voice-owner consent.
- Muse.ai, Topview and Higgsfield capabilities must be verified against current official docs and actual credentials. Do not fabricate endpoints or promise unsupported operations.
- A GitHub repository described as an Agent Skill may be an app, workflow or script collection. Audit its actual structure, license, dependencies, Windows support and security before adoption.

## Required outputs
- A runnable Windows development build.
- A packaged Windows installer when release prerequisites are met.
- Tests: unit, integration, end-to-end, media output validation and security tests.
- `docs/ENVIRONMENT_AUDIT.md`
- `docs/IMPLEMENTATION_STATUS.md`
- `docs/USER_GUIDE.md`
- `docs/DEVELOPER_GUIDE.md`
- `docs/SECURITY.md`
- `docs/PROVIDER_SETUP.md`
- `docs/RELEASE_CHECKLIST.md`
- Updated architecture decision records (ADRs).

## Definition of usable
A user can install/launch the app, create/open/save a project, import video/audio/images, edit a multi-track timeline, preview, undo/redo, add subtitles/audio, render a valid MP4 locally, use at least one configured AI provider to generate an editing plan, review/approve it, and safely apply it. Template, clipper, and voice workflows must be implemented and tested to the MVP level described in the master spec. Do not label the product production-ready until all release checklist gates pass.

## Working protocol
- Work one phase at a time.
- At each phase end: run tests, launch the app, inspect logs, summarize files changed, tests executed, results, known limitations and next phase.
- If blocked by credentials, hardware or external API access, finish local/mock functionality and provide exact setup instructions; do not stall unrelated work.
- Ask the user only for decisions that materially block implementation. Make reasonable reversible engineering choices and document them.
