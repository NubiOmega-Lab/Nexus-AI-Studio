# NEXUS AI VIDEO STUDIO — Next Phases to Publish
**Release handoff v1.4 — 23 December 2026**

## 1. Current verified handoff state

This plan is based on the supplied `docs.zip`. Its implementation report records:

- The Windows workspace used by Codex: `F:\AI TOOLS\Nexus Video Editor AI`.
- Git branch: `feat/nexus-foundation`.
- A React 19 + TypeScript + Vite UI, with the v1.3 natural dark professional design system.
- Dashboard, Editor, Template Studio, AI Video Clipper, Voice Studio, Agent Office, Skills Hub, Render Center and Settings screens implemented.
- Reported verification: `npm run verify` — TypeScript check, 13 test files / 59 tests, Vite production build; `npx playwright test` — 22 E2E passed; one production test passed; axe WCAG 2 A/AA scans reported zero violations.
- Screenshots supplied for 9 modules and several viewport sizes.

**Important boundary:** the uploaded `docs.zip` contains documentation and screenshots only. It does not contain the application source tree, package manifests, Rust workspace or test logs. The results above are therefore reported by the supplied `IMPLEMENTATION_STATUS.md`, not independently rerun in this handoff environment. Codex must verify the actual repository before relying on them.

### The application is not ready to publish yet

The supplied status explicitly says this is currently a React/Vite desktop-style UI, not a packaged Tauri desktop application. Several visible workflows are typed UI states or fixtures rather than real implementations:

- No Tauri 2 shell / native Rust core / production installer yet.
- No confirmed SQLite project persistence, autosave or crash recovery.
- Media import has no production FFprobe metadata/proxy/thumbnail/waveform pipeline.
- Preview is a placeholder, not real decoded video playback.
- Render queue is simulated; no actual MP4 rendering and FFprobe output verification.
- Gemini TTS is gated/simulated; no confirmed live API call.
- Clipper analysis is based on fixtures; no actual transcription/scene analysis.
- Agent runtime and secure skill inspection/sandbox are not active.
- Provider integrations are not yet connected and verified.

Do not describe the current state as a functioning video editor or production-ready release.

## 2. Immediate next action for Codex

Continue in the existing Windows repository. Do not re-extract the starter ZIP over the project and do not overwrite the existing UI.

**Repository:** `F:\AI TOOLS\Nexus Video Editor AI`

1. Read `docs/IMPLEMENTATION_STATUS.md`, `docs/ENVIRONMENT_AUDIT.md`, `docs/ARCHITECTURE.md`, `docs/API_CONTRACTS.md`, `docs/DATABASE_SCHEMA.md`, `docs/IMPLEMENTATION_PLAN_TDD.md`, `docs/RELEASE_CHECKLIST.md` and `docs/UI_DESIGN_SYSTEM.md`.
2. Run `git status --short --branch`, `git log -5 --oneline` and inspect the complete source tree.
3. Verify that the source tree, lockfiles, tests and screenshots match the supplied report.
4. Run the current frontend checks before changing anything. The environment audit says PowerShell execution policy blocks `npm.ps1`; use `cmd /c npm ...` for npm commands where required.
5. Record exact command, exit code, stdout/stderr summary and date in `docs/IMPLEMENTATION_STATUS.md`.
6. Create a reviewed checkpoint commit/tag for the UI milestone only after checking `git diff` and preserving any user changes. Never reset, clean, force-push or overwrite uncommitted user work.
7. Start **Milestone 0 — Native Desktop Foundation** below. Do not begin by making more visual changes; the UI phase is reported as complete.

## 3. Release roadmap and exit gates

Work phase by phase. Each phase must follow: acceptance criteria → failing test → implementation → passing test → refactor → regression → security/review → documentation update. A phase is complete only with real evidence from the Windows app.

### Milestone 0 — Repository integrity and native desktop foundation
**Goal:** turn the existing React/Vite UI into a real Tauri 2 Windows desktop app without breaking the UI.

Tasks:
- Confirm and preserve the existing React app and route/component structure.
- Add Tauri 2 configuration and a Rust application core in the modular-monolith structure from `docs/ARCHITECTURE.md`.
- Add a typed IPC layer with request/response schemas, versioning, correlation IDs, normalized errors and event envelopes.
- Keep the current UI talking through `src/services/` interfaces. Replace mock implementations incrementally with Tauri commands; do not scatter Tauri calls throughout components.
- Use Tauri capabilities/permissions with least privilege. Do not expose broad filesystem access or an unauthenticated localhost HTTP server.
- Add Rust formatting, clippy, unit tests, structured logging with redaction and CI workflows.
- Confirm WebView2 detection/bootstrapper behavior against current official Tauri documentation.
- Preserve the v1.3 UI design system and all current test coverage.

Exit gate:
- Tauri desktop window builds and launches on Windows.
- Dashboard and Editor load inside Tauri, navigation and keyboard behavior work.
- Frontend tests and Rust checks pass.
- No broad filesystem permissions, embedded secrets or unauthenticated local server.
- A Windows smoke-test record and screenshots are saved.

### Milestone 1 — Project persistence and recovery
**Goal:** projects survive app restart and interrupted writes.

Tasks:
- Implement versioned SQLite migrations; enable foreign keys; use transactions; choose WAL only after concurrency/recovery tests.
- Implement project create/open/save/duplicate/rename and project manifest versioning.
- Add autosave (initial target: 10 seconds), checkpoints, recovery report and backup/restore.
- Store media as files, never as SQLite blobs; use project-relative paths and a safe relink workflow.
- Validate all project paths, reject traversal and unsafe symlink/path escapes.
- Keep secrets out of SQLite and project JSON.

Exit gate:
- Create project → close application → reopen → project and settings persist.
- Simulate interrupted save and recover without corrupting the last valid project.
- Test Unicode and paths containing spaces.
- Migrations are repeatable and tested from a clean database and prior schema version.

### Milestone 2 — Real media ingest and asset library
**Goal:** import actual user media safely.

Tasks:
- Connect file picker to the native media service.
- Implement FFprobe probing using process argument arrays (never shell interpolation), bounded output, timeout and cancellation.
- Copy or reference imported files according to an explicit user-visible policy; checksum and register metadata.
- Generate thumbnails, preview proxies and audio waveforms in background jobs.
- Show actual duration, dimensions, frame rate, codec, file size and import errors.
- Add relink and missing-media handling.
- Handle malformed media and very large files without loading entire files into UI memory.

Exit gate:
- Import real MP4, MOV, WAV, MP3, PNG and JPG files.
- Metadata and thumbnails match FFprobe output.
- Unsupported/corrupt inputs fail safely with useful errors.
- Test Unicode/space paths, duplicate files, large files, cancel, missing source and relink.

### Milestone 3 — Native timeline command engine
**Goal:** make the timeline editable and persistent, not just visually interactive.

Tasks:
- Use integer ticks and rational frame rates as canonical time; never use floating-point seconds as authoritative timeline state.
- Implement tracks, clips, source in/out, timeline position, playback speed and track state.
- Implement typed commands: InsertClip, SplitClip, TrimClip, MoveClip, DeleteClip, SetTransform, SetVolume, AddText and supported keyframe/effect commands.
- Every command validates IDs, ranges, track locks, permissions and `expected_revision`.
- Implement transactional undo/redo with inverse commands and revision history.
- Connect UI operations to typed service calls and render optimistic/pending/error states correctly.

Exit gate:
- Import real media, build a multi-track sequence, split/trim/move/delete clips, undo/redo, save and reopen with exact frame/tick positions.
- Boundary-frame, rational-FPS, stale-revision and invalid-command tests pass.

### Milestone 4 — Real preview and FFmpeg render pipeline
**Goal:** playback and export produce real media.

Tasks:
- Implement proxy-based preview for codecs/resolutions not reliably playable in WebView2; detect unsupported codecs and explain proxy generation.
- Build a deterministic render graph from the persisted timeline.
- Supervise FFmpeg processes with argument vectors, progress parsing, timeout, cancellation and retry.
- Render to a temporary path, then atomically move to the final path only after success.
- Implement MVP video/audio compositing, basic title/subtitle, audio gain/fades and transitions only where the render graph supports them.
- Verify outputs with FFprobe: streams, codec, dimensions, frame rate, duration and audio presence.
- Decide whether FFmpeg is bundled or user-configured. Inspect actual build configuration and licensing obligations before redistribution; add all required notices and source/license materials. Do not assume every FFmpeg build has the same license.

Exit gate:
- A real sample project exports a playable MP4 H.264/AAC at an agreed preset.
- FFprobe verification passes and the file opens in an independent player.
- Cancellation, failed render, retry, crash during render and disk-full behavior are tested.
- The UI reports verified output, not merely a simulated 100% progress value.

### Milestone 5 — Template engine
**Goal:** templates create editable timelines.

Tasks:
- Validate template packages against `schemas/template.schema.json`.
- Add template versioning, slot types/constraints, required-slot validation and license metadata.
- Instantiate a template as actual tracks/clips/titles/effects/transitions in the native timeline.
- Include the three documented starter templates: premium product commercial, affiliate/UGC and educational/social short.
- Allow user replacement of media/text/logo/VO/music slots and aspect-ratio adaptation with preview.
- Ensure output is editable after instantiation and can be rendered with the real renderer.

Exit gate:
- Instantiate at least one product-commercial and one social/educational template.
- Missing required slots are rejected with actionable messages.
- Editing and rendering the instantiated timeline works end-to-end.

### Milestone 6 — Voice Studio
**Goal:** uploaded voice works locally and Gemini TTS is a real optional provider.

Tasks:
- Implement upload/import of supported audio, waveform, trim, gain, basic normalization/fades and placement on timeline. Preserve original file.
- Separate Imported Audio from Gemini TTS in the UI.
- Verify Gemini TTS request schema, model IDs, voice names, languages and output format from current official Google documentation at implementation time. Do not invent or hardcode undocumented values.
- Store Gemini API key using Windows Credential Manager or DPAPI-backed secure storage; never put it in SQLite, project files, logs or frontend bundles.
- Implement timeout, rate limit, invalid-key, quota and provider-unavailable errors.
- Keep script, generated segments, settings and output file linked. Never silently replace an approved voice asset.
- Clearly state that an ordinary Gemini API key/TTS voice is not a voice-cloning feature.

Exit gate:
- Imported voice can be trimmed, aligned and rendered locally with no provider connection.
- A real Gemini TTS request succeeds when the user supplies a valid key and selects a currently documented supported voice/model.
- Provider errors are handled and credentials never appear in logs or app data.

### Milestone 7 — Provider Hub and AI editing
**Goal:** AI proposes structured changes; user approves; native timeline performs them.

Tasks:
- Implement provider adapter contract: health check, capability discovery, models, execute, poll, cancel, normalized errors, retry/rate limits and usage metadata.
- Start with GPT/OpenAI and Gemini only after reviewing current official API documentation and supported auth.
- Implement `editing-plan.schema.json` validation and typed operation allowlist.
- Show summary, operations, warnings and expected impact before approval.
- Re-check `expected_revision` immediately before apply.
- Apply only supported native timeline commands and record undo history.
- Require explicit approval for consequential operations; no automatic media upload. Clearly disclose when user text or selected media is sent externally.

Exit gate:
- Valid plan → review → approval → native edits → undo works.
- Malformed output, prompt injection, unsupported commands, stale revisions, provider timeout and denied permission are safely rejected.
- Local editing remains fully usable with providers disconnected.

### Milestone 8 — AI Video Clipper
**Goal:** analyze a real long video and export reviewable short clips.

Tasks:
- Reuse media ingest, proxy, transcript and render services.
- Implement transcription through a documented provider or a verified local model; make cloud upload opt-in and disclose it.
- Add scene/silence analysis, candidate windows, source timestamps and transcript excerpts.
- Score candidates with explainable criteria; label scores as editorial guidance, never as guaranteed virality.
- Let users adjust in/out boundaries, inspect context and reframe to 9:16.
- Generate captions only from supported transcript/alignment data; export SRT/VTT if applicable.
- Detect duplicates and prevent cuts that remove essential sentence context.

Exit gate:
- Analyze a real long video and produce several candidates with traceable source timecodes.
- User can refine boundaries, preview and export actual valid short MP4 clips.
- Timestamp, crop-boundary, context-integrity and duplicate-candidate tests pass.

### Milestone 9 — Agent runtime
**Goal:** agents orchestrate real app services through permissions, not direct unrestricted machine access.

Tasks:
- Implement task queue and lifecycle: queued → planning → awaiting_approval → executing → validating → completed/failed/cancelled.
- CEO → Production Manager → specialist delegation with input/output contracts.
- Agents call only typed, allowlisted native tools; no direct DB writes, arbitrary shell, unbounded file access or secrets access.
- Add approval queue, cancellation, progress events, correlation IDs, redacted audit logs and retry policy.
- Keep model/provider failures isolated from local editing.
- Use a supervised Python child process only if needed; prefer Tauri/Rust services for deterministic local operations. If Python is used, communicate via stdio or named pipe with schema, size, timeout and permission validation.

Exit gate:
- A real multi-step workflow uses real project/media/render services.
- Permission denial, cancellation, retry, app restart and concurrent task behavior pass tests.
- No agent can invoke shell or arbitrary filesystem access.

### Milestone 10 — GitHub Skills Hub
**Goal:** safely inspect and manage skills from GitHub.

Tasks:
- Parse SKILL.md and package metadata as untrusted data.
- Pin source to immutable commit SHA; record content hash, license, dependencies, compatibility and audit status.
- Inspect every file before enabling; permission manifests must be explicit.
- Default to declarative instruction-only skills. Disable arbitrary script execution by default.
- Do not claim a secure sandbox unless Windows isolation and filesystem/network restrictions have been technically implemented and tested.
- For v1 public release, allow inspection/register/disable and declarative use. Keep executable skill scripts disabled unless a separately reviewed sandbox passes security tests.

Exit gate:
- Can inspect/register a pinned skill, show license and security report, and disable/remove it.
- Malicious fixtures (prompt injection, path traversal, dependency confusion, unpinned source, permission escalation) are rejected.
- No unreviewed script can execute.

### Milestone 11 — Optional provider integrations
**Goal:** add Topview, Higgsfield and Muse only when supported by official API/auth capabilities.

Tasks:
- Audit official current docs, account requirements, API terms, pricing and available operations.
- Add capability matrix before writing each adapter.
- Mock provider tests may validate app behavior, but must be labeled mock and never presented as live integration.
- Implement job polling, progress, cancellation, auth errors and asset download only where documented.
- Do not automate consumer website UI or invent endpoints to fill an API gap.

Exit gate:
- Every advertised integration has a successful real account/API test and a documented permission/data-sharing statement.
- Unsupported features remain clearly marked as unavailable/planned.

### Milestone 12 — Release hardening and publication
**Goal:** produce a reproducible Windows installer and public release package.

Tasks:
- Build from a clean checkout using lockfiles. Add a Windows CI workflow for frontend tests, Rust tests, security checks and release builds.
- Test installer on clean Windows 10/11 machines/VMs that meet the declared support matrix; verify WebView2 prerequisites and the install flow.
- Test fresh install, launch, create project, import media, edit timeline, preview, render, verify output, save/reopen, upgrade and uninstall.
- Test Unicode paths, spaces, no-provider/offline mode, missing FFmpeg if user-configured, invalid provider key, low disk space, crash recovery, render cancellation and backup restore.
- Run `npm audit` (review production and development findings separately), `cargo audit`/equivalent Rust advisory scan, license scan, secret scan and generate an SBOM. Fix or document accepted risks; no unresolved critical/high vulnerabilities.
- Include privacy notice, terms/attribution, third-party notices, FFmpeg license/build details, user guide, provider setup, minimum requirements, known issues and support contact.
- Set product name, publisher, version, app icon, installer metadata and project-format compatibility.
- Produce NSIS/MSI installer according to current Tauri v2 docs and the chosen distribution channel. Verify installer and updater/signing steps against official docs at release time.
- Sign binaries/installer with an Authenticode certificate for public distribution when available. Never fabricate or embed signing credentials. If unsigned builds are distributed for preview, label them clearly as unsigned/test builds.
- Generate SHA-256 checksums for every release asset. Preserve build logs, test results, SBOM and source revision.
- Publish a Git tag and GitHub Release (or selected distribution destination) only after all release gates pass. Do not publish automatically from an unreviewed branch/tag.

Exit gate:
- Clean-checkout build succeeds reproducibly.
- Installer installs/launches/uninstalls on clean supported Windows.
- All critical end-to-end user flows pass with real files and real rendering.
- No critical/high security issue remains unresolved.
- User-facing docs, licenses, privacy disclosures, release notes and checksums are complete.
- Release artifact and source revision are traceable.

## 4. Release channels

Use staged releases, not one big unverified launch:

- **Internal Alpha 0.x:** Tauri shell, stable project persistence, real media ingest, real timeline editing and real render. Limited users; diagnostics and known gaps disclosed.
- **Public Beta 0.x:** templates, imported voice workflow, verified Gemini TTS adapter (optional), clipper and AI editing after their gates. Feature flags may remain for unfinished integrations.
- **v1.0 Public:** all features advertised on the download page pass their acceptance criteria, installer and security gates pass, license/privacy/support materials are published.
- **v1.1+ integrations:** Topview/Higgsfield/Muse and advanced skill execution only after real API feasibility/security validation.

Do not call the product “fully functional” while critical UI modules remain simulated.

## 5. Immediate Codex prompt — paste this now

Read the existing repository at `F:\AI TOOLS\Nexus Video Editor AI`. Follow `docs/NEXT_PHASES_TO_PUBLISH.md` and the existing docs; treat the supplied UI implementation report as a claim to verify, not as permission to skip tests.

First perform a non-destructive repository audit:
- `git status --short --branch`
- `git log -5 --oneline`
- inventory source, lockfiles, tests, Rust/Tauri files, database migrations and build scripts
- run the existing frontend verification and Playwright suite using `cmd /c npm ...` where PowerShell blocks npm
- compare actual test results/screenshots with `docs/IMPLEMENTATION_STATUS.md`

Do not reset, clean, overwrite, re-extract the starter pack, delete user files or discard uncommitted changes. Create a reviewed checkpoint only after examining `git diff`.

Then implement **Milestone 0 — Native Desktop Foundation** using TDD:
1. Integrate Tauri 2 and Rust core into the existing React/Vite UI.
2. Establish typed IPC commands/events and a thin frontend service boundary.
3. Apply least-privilege Tauri capabilities and safe path policy.
4. Add Rust tests, frontend regression tests, formatting/lint checks and Windows CI.
5. Build and launch the desktop app on Windows; save screenshots and exact command/exit-code evidence.
6. Update `docs/IMPLEMENTATION_STATUS.md`, `docs/ENVIRONMENT_AUDIT.md` and release notes.

Do not start Milestone 1 until the Tauri app launches and all checks pass. If blocked by an external credential, signing certificate, provider account or unavailable API capability, implement the safe offline/mock boundary, mark the exact blocker, and continue with independent local work. Never represent mocks as live providers. Do not claim success without verification.

## 6. Continuation prompt after each milestone

After a milestone passes, send Codex:

`Read docs/NEXT_PHASES_TO_PUBLISH.md and docs/IMPLEMENTATION_STATUS.md. Verify the previous milestone evidence and continue with the next incomplete milestone only. Use TDD, preserve user changes, keep local editing independent of cloud providers, run all regression/security tests, update status with exact commands and exit codes, and stop only when blocked by a concrete external dependency or when the v1.0 release gates pass. Never mark mocks as real implementations.`

## 7. Non-negotiable release rules

- Local editing must work when all AI providers are disconnected.
- No plaintext secrets in logs, SQLite, project files, source or frontend bundles.
- No unapproved media uploads or hidden data egress.
- No arbitrary shell/SQL/filesystem tools for AI agents.
- No executable third-party skill scripts by default.
- FFmpeg process invocation must use argument arrays, not shell strings.
- Timeline time must use integer ticks and rational FPS.
- Every render is verified with FFprobe before being marked complete.
- All project migrations and destructive actions must be recoverable or explicitly confirmed.
- Keep the approved natural dark professional v1.3 UI: charcoal/slate, restrained blue/teal, no neon/glow/cyberpunk.
- A feature is not done because a button exists; it is done when the real user workflow, error paths and tests pass.
