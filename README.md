# NEXUS AI VIDEO STUDIO — Codex Starter Pack

Product specification and implementation handoff for a Windows-first, local-first AI video editor.

## Product decisions (locked)
- Product scope: Balanced editor + AI-assisted/autonomous workflows.
- Platform: Windows desktop.
- Deployment: Local-first. Project data, media processing, database and rendering remain local.
- Cloud AI: Optional provider calls (GPT, Gemini, and other adapters) only when configured and permitted.
- Architecture: Modular monolith with provider/plugin adapters.
- Core editing: Native timeline model + FFmpeg processing/rendering.
- Agent governance: CEO → Production Manager → specialist agents.
- Required workflows: manual editing, AI editing, templates, long-to-short clipper, uploaded voice-over, Gemini TTS, GitHub Agent Skills Hub.

## Start here
1. Read `CODEX_START_HERE.md`.
2. Read `AGENTS.md`.
3. Read `docs/MASTER_SPEC.md`.
4. Follow `docs/IMPLEMENTATION_PLAN_TDD.md` strictly phase by phase.
5. Do not skip discovery, tests, security review, or Windows verification.

## Important
This pack is a specification and engineering plan, not a claim that the application has already been implemented. Codex must inspect the actual machine, repository, toolchain and installed dependencies before making changes. Do not assume API access or undocumented capabilities for third-party providers.


## UI design direction v1.3
The approved natural dark professional UI specification is in `docs/UI_DESIGN_SYSTEM.md`. Codex must follow it for all screens; neon/glow styling is prohibited.
