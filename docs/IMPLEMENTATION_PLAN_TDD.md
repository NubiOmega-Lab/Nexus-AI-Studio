# Implementation Plan — TDD and Release Roadmap

## Operating rule
Do not attempt a one-shot implementation. Deliver a working vertical slice at each phase. For each ticket: acceptance criteria → failing tests → implementation → passing tests → refactor → regression → review → status update.

## Phase 0 — Environment and foundation
- Audit Windows environment, repo and build prerequisites.
- Scaffold Tauri 2 + React + TypeScript app.
- Scaffold Rust workspace and Python runtime boundary.
- Add formatting, lint, typecheck, unit tests and CI.
- Add app logging with secret redaction.
- Build and launch on Windows.
Tests: app startup smoke test; Rust/TS/Python test harness; CI clean build.
Exit: desktop shell launches and all checks pass.

## Phase 1 — Project and persistence
- SQLite migrations and repository layer.
- Project create/open/save/duplicate.
- Project manifest and path policy.
- Autosave and recovery checkpoint.
Tests: migration, CRUD, Unicode paths, path traversal rejection, interrupted save recovery.
Exit: create/save/reopen project on Windows.

## Phase 2 — Media import and asset library
- Safe file picker and import.
- FFprobe metadata extraction.
- Thumbnail/proxy/waveform jobs.
- Asset listing/search and relink.
Tests: valid/invalid/malformed media, large file behavior, Unicode/space paths, missing media.
Exit: imported assets appear with metadata and thumbnails.

## Phase 3 — Timeline core
- Rational timebase and integer ticks.
- Tracks, clips and typed editing commands.
- Split/trim/move/delete and snapping.
- Undo/redo command history.
- Timeline UI.
Tests: boundary frame splits, invalid ranges, fps rationality, undo/redo invariance, stale revision.
Exit: edit multi-track timeline and persist it.

## Phase 4 — Preview and render
- Preview proxy strategy and playback.
- Render graph from timeline.
- FFmpeg process manager with safe args, cancellation and progress.
- Audio mixing, title/subtitle and transitions supported by MVP.
- Atomic output and FFprobe verification.
Tests: golden media fixtures, audio/video stream checks, duration tolerance, cancellation, crash/retry.
Exit: export valid MP4 locally.

## Phase 5 — Template engine
- Template schema, versioning and slot validation.
- Bundled templates: product commercial 30s, affiliate/UGC, educational/social short.
- Instantiate template into timeline.
- Replace slots and adapt aspect ratio.
Tests: schema validation, missing required slot, duration constraints, deterministic instantiation, adaptation.
Exit: user creates and edits video from a template.

## Phase 6 — Voice Studio
- Uploaded voice import and asset linking.
- Waveform, trim, gain, fade, basic normalization.
- Provider credential storage.
- Gemini TTS adapter based on current official API docs.
- Preview, segment generation, metadata and approved-voice lock.
- Alignment/transcript integration.
Tests: upload formats, no overwrite of source, provider mock, invalid key, timeout, output decoding, segment retry, consent gates.
Exit: uploaded voice works locally; Gemini TTS works with configured credentials and supported model.

## Phase 7 — AI provider hub and safe editing plans
- Provider contracts and GPT/Gemini adapters.
- Capability discovery and model registry.
- AI task lifecycle.
- Typed plan schema and validation.
- Approval UI and command gateway.
Tests: malformed model output, prompt injection, timeout, retry, stale revision, forbidden command, undo AI edits.
Exit: AI can propose and apply approved supported edits.

## Phase 8 — AI Video Clipper
- Long-video ingest and proxy.
- Transcription adapter/local option.
- Scene and silence detection.
- Candidate moment extraction with source timestamps.
- Explainable ranking; no viral guarantees.
- Vertical reframing, captions and clip export.
Tests: timestamp bounds, sentence boundaries, source traceability, duplicate candidate suppression, crop bounds, context preservation.
Exit: create several reviewable short clips from a long video.

## Phase 9 — Agent runtime
- Agent registry, task queue, event stream.
- CEO/manager/specialist orchestration.
- Typed native tools and permissions.
- Approval, cancellation, audit trail.
Tests: delegation, retries, cancellation, permission denial, concurrent tasks, recovery.
Exit: agents execute safe multi-step workflows.

## Phase 10 — GitHub Skills Hub
- Skill package discovery and SKILL.md parser.
- Repository metadata and immutable commit pinning.
- License/dependency/security checks.
- Permission manifest and approval UI.
- Sandboxed execution only for approved scripts; default scripts disabled.
Tests: malicious skill fixtures, traversal, dependency mismatch, license unknown, unpinned source, permission escalation.
Exit: safely register and manage skills; audited skills can be explicitly enabled.

## Phase 11 — Optional provider integrations
- Audit official docs and authentication for Muse.ai, Topview, Higgsfield.
- Implement only documented supported capabilities.
- Normalize async jobs and asset downloads.
Tests: provider mocks, auth failure, rate limit, job polling, cancellation, missing API capability.
Exit: each enabled integration passes provider-specific verification.

## Phase 12 — Release hardening
- Installer, update strategy, logs and diagnostics.
- Security review and dependency scan.
- Performance profiling on reference PC.
- User guide and provider setup docs.
- Full E2E suite and release checklist.
Exit: signed/reproducible package where signing credentials exist; install/launch/uninstall verified.

## Release gates
Never mark a phase complete based only on code generation. Record actual commands, exit codes and evidence. Block release for data loss, arbitrary command execution, plaintext secrets, unapproved media egress, invalid renders or critical security findings.
