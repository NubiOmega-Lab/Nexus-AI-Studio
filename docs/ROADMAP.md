# Roadmap and Acceptance Gates

Status is based on the latest supplied `IMPLEMENTATION_STATUS.md` (23 Dec 2026); reproduce tests after source bootstrap.

## Passed
- UI v1.3 natural dark professional.
- M0 Tauri 2 + Rust shell, typed IPC, least privilege, Windows CI, unsigned preview installer.
- M1 SQLite persistence, autosave checkpoints, recovery.
- M2 real media ingest, FFprobe metadata, SHA-256, thumbnails, verified proxies, waveform, cancel/retry, relink/safe remove. Reported: 17 Rust, 68 TypeScript, 22 Playwright E2E, Windows import smoke.

## Remaining
**M3 — Timeline Engine (OpenCode):** persistent typed commands; integer ticks/rational FPS; tracks/clips; split/trim/move/delete; revision guards; transaction-safe undo/redo; close/reopen. Test rational FPS, boundary frames, stale revisions, rollback and corrupted state.

**M4 — Preview/Render (Muse; after M3 contract):** proxy playback; deterministic render graph; supervised FFmpeg process with args array, timeout/cancel/progress; atomic output; MVP H.264/AAC; FFprobe validation; independent player check; disk-full/failure tests.

**M5 — Templates (OpenCode):** validated packages, slots/version/license; instantiate editable timeline; product/affiliate/educational starter templates; save/reopen/render.

**M6 — Voice (Muse):** imported audio processing; Gemini TTS only against current official API/model/voice docs; Windows Credential Manager/DPAPI; no claim of voice cloning.

**M7 — Provider Hub + AI editing (OpenCode):** capability adapters, normalized errors, editing-plan schema, preview/approval/revision guard/undo; local editing remains independent.

**M8 — Clipper (Muse):** real transcript/timecodes, reviewable candidate ranges, explainable scoring, vertical crop, captions and actual export.

**M9 — Agent runtime (OpenCode):** CEO → Production Manager → specialists; typed allowlisted tools, approvals, cancellation, audit; no arbitrary shell/direct DB/unrestricted filesystem.

**M10 — Skills Hub (OpenCode):** SKILL.md inspection, immutable commit pinning, license/dependency audit, permissions; scripts disabled by default.

**M11 — Integrations (Muse):** verify official API/auth/terms/capabilities; only implement documented and real-tested capabilities.

**M12 — Release (Muse, GPT review):** clean Windows install/upgrade/uninstall; reproducible CI; security/license scan + SBOM; privacy/legal docs; checksum; Authenticode signing when valid cert exists; release evidence.

## Channels
Internal Alpha after M0–M4; Beta after M5–M8; v1.0 after M9–M12 pass. Do not call the product fully functional while core workflows are simulated.
