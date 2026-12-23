# Three-Agent Responsibilities

## GPT — CTO / Chrome Browser / GitHub reviewer
Owns roadmap, decomposition, ADRs, GitHub issues, PR review, contracts, security/privacy review, CI evidence, status and release gates. Uses Chrome/Browser for GitHub coordination. Browser access is not local shell/filesystem access. GPT must not edit application files concurrently with engineers, approve based only on narrative, or merge/publish without owner approval.

## OpenCode — primary software engineer
Lead: **M3 Timeline Engine, M5 Template Engine, M7 Provider Hub + AI Editing, M9 Agent Runtime, M10 GitHub Skills Hub**.
Proposed ownership after source bootstrap: `src-tauri/src/timeline/**`, timeline command registration, `src/services/timelineService.ts`, timeline domain model, Editor timeline command integration, editing/template schemas, relevant tests, shared timeline/IPC contracts and ADRs, agent/skills services. Publish M3 contract PR first; Muse cannot implement M4 against an unmerged contract.

## Muse AI — Windows integration / media-render / release engineer
Uses the owner's private authorized custom MCP over Tailscale to work on Windows.
Lead: source bootstrap; **M4 Preview + Render, M6 Voice Studio, M8 Clipper, M11 supported provider integrations, M12 Release hardening**.
Proposed ownership after bootstrap: `src-tauri/src/preview/**`, `render/**`, `voice/**`, `clipper/**`; related service files/modules/tests; Windows smoke scripts and release docs. Do not edit OpenCode-owned timeline/contract files. Inspect path and `git status` before writes. Never expose Tailscale/MCP secrets, local credentials or unrelated files.

## Handoff matrix
| Work | Lead | Gate |
|---|---|---|
| Source bootstrap | Muse | GPT review, owner merge |
| M3 Timeline engine | OpenCode | Merged source bootstrap |
| M4 Preview/render | Muse | M3 contract merged |
| M5 Templates | OpenCode | M3/M4 contracts stable |
| M6 Voice | Muse | media/timeline asset contract |
| M7 AI editing | OpenCode | M3 merged |
| M8 Clipper | Muse | M3/M4 merged contracts |
| M9 Agents | OpenCode | stable native service contracts |
| M10 Skills | OpenCode | permission model reviewed |
| M11 Integrations | Muse | API capability/security review |
| M12 Release | Muse | GPT release audit; owner publishes |

The repository owner controls collaborators, merge, external upload approval, provider credentials, signing certificate and final publication.
