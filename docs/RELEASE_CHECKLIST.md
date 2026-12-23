# Windows Release Checklist

## Build
- [ ] Clean install dependencies from lockfiles.
- [ ] Build release binary on supported Windows version.
- [ ] Installer installs and launches.
- [ ] Upgrade and uninstall tested.
- [ ] FFmpeg licensing notices and bundled binary notices included.
- [ ] App version and project schema version recorded.

## Functional
- [ ] Create/open/save/recover project.
- [ ] Import video/audio/image.
- [ ] Timeline edit and undo/redo.
- [ ] Preview playback.
- [ ] Render MP4 and verify with FFprobe.
- [ ] Template instantiate/edit/render.
- [ ] Uploaded voice workflow.
- [ ] Gemini TTS with configured valid credentials.
- [ ] Clipper candidate generation and export.
- [ ] AI editing plan review/approval/undo.
- [ ] Skills inspection and safe permission defaults.

## Security
- [ ] No plaintext secrets.
- [ ] No unapproved media egress.
- [ ] Path traversal tests pass.
- [ ] Skill scripts disabled by default.
- [ ] Provider output validation.
- [ ] Dependency audit and SBOM.
- [ ] Audit logs redact sensitive values.

## Quality
- [ ] Unit/integration/E2E tests pass.
- [ ] Windows Unicode and space paths pass.
- [ ] Crash recovery tested.
- [ ] Render cancellation tested.
- [ ] No critical/high security findings unresolved.
- [ ] User and developer docs complete.
