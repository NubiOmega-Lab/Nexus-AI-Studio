# Threat Model — STRIDE

## Assets
User media, projects, API credentials, voice recordings, voice consent records, skill packages, generated outputs, local database and render outputs.

## Trust boundaries
1. Desktop UI ↔ native core.
2. Native core ↔ Python agent runtime.
3. App ↔ local filesystem and FFmpeg.
4. App ↔ external AI providers.
5. Skills Hub ↔ untrusted GitHub repositories/scripts.

## Threats and controls
- Spoofing: validate IPC caller context; do not expose unauthenticated local server.
- Tampering: DB transactions, checksums, project revision, signed/pinned skill commits where possible.
- Repudiation: append-only audit events for sensitive actions.
- Information disclosure: OS credential store, log redaction, explicit media upload consent.
- Denial of service: media size limits, worker timeouts, cancellation, queue limits.
- Elevation of privilege: allowlisted tools, capability-based permissions, no arbitrary shell or SQL from models.

## Specific controls
- Canonical path validation; reject traversal and symlink escapes.
- FFmpeg called with argument arrays; validate input/output paths.
- Run media workers with least privilege.
- Treat transcripts, captions, filenames, metadata and skill files as untrusted prompt content.
- Validate provider outputs against strict schemas.
- Use per-provider consent and egress policy.
- Keep secrets out of logs, crash dumps, telemetry and project files.
- Sandbox skill scripts; default disabled.
- Use dependency lockfiles, vulnerability scanning and SBOM.
- Back up before migrations and use atomic project saves.
