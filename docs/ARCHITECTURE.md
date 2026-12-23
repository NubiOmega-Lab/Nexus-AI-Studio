# Architecture Specification

## Logical architecture
Desktop UI (React) → Tauri IPC gateway → Rust application core → SQLite/filesystem/FFmpeg workers.
Optional Python agent runtime communicates through a versioned local protocol and is not allowed direct database writes or unrestricted filesystem access.

## Modules
- app-shell: navigation, settings, lifecycle.
- project-core: project manifest, sequences and persistence.
- media-core: import, metadata, proxy, thumbnails and waveform.
- timeline-core: rational timebase, tracks, clips and commands.
- preview-core: proxy playback and decoder fallback.
- render-core: deterministic render graph and FFmpeg process management.
- template-core: template schema, slot binding and instantiation.
- voice-core: uploaded audio and provider-neutral voice jobs.
- provider-hub: provider/model registry and adapters.
- agent-runtime: task orchestration and planning.
- skills-hub: package inspection and skill lifecycle.
- security-core: credentials, permissions, path policy and audit.
- event-bus: typed progress and lifecycle events.

## Key decisions
1. Modular monolith first.
2. No direct database writes from AI agents.
3. All timeline changes through commands.
4. Project time is integer ticks with rational frame rate.
5. FFmpeg invoked as a child process with argument vector, never shell string.
6. Media is local unless an explicit provider task requires upload and user consents.
7. External integrations are optional and isolated.
8. Python runtime is isolated and replaceable.

## Local process boundary
Prefer Tauri commands for UI → Rust. For Python, use a supervised child process with a local named pipe or stdio JSON-RPC protocol; avoid exposing an unauthenticated TCP listener. Validate message size, schema, request ID, timeout and caller permissions.

## Media processing
- FFprobe metadata inspection.
- Proxy generation for editing preview.
- Render graph generated from normalized timeline.
- Use temporary output then atomic rename.
- Verify output streams and duration with FFprobe.
- Track FFmpeg version/build configuration and licensing notices.

## Project storage
Project manifest includes format version, project ID, sequences, media references and settings. SQLite stores normalized entities and history. Project-relative asset paths are preferred. External paths require relink workflow. Backups/checkpoints are versioned.

## Performance
Do not load full media into UI memory. Use virtualized timeline tracks, thumbnail caches, waveform caches, proxy playback and background workers. Benchmark on documented reference hardware.
