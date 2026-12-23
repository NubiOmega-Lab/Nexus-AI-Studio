# Bootstrap Existing M2 Source

The GitHub repository was empty when inspected. The existing Windows project contains reported M0–M2 work. The bootstrap script copies that source snapshot without copying the source `.git` history.

## Safety
- Preserve old workspace unchanged.
- Use a separate GitHub clone.
- Exclude `.git`, `node_modules`, `target`, `dist`, `coverage`, `.vite`, Playwright output, `docs.zip`, local DBs, private media, secrets, API keys, certificates and local credential files.
- Preserve collaboration `AGENTS.md`, README, `.gitignore`, PR template and role/workflow/roadmap docs.
- Public repository: inspect every staged file.

Run `bootstrap/Publish-InitialRepo.ps1` with explicit source and destination paths. It initializes governance `main` only if remote `main` is absent, then imports source to `chore/bootstrap-local-m2-source`, runs tests/security scan, asks for explicit PUSH confirmation and opens a draft PR using `gh` if authenticated.

After PR merge: GPT reviews; owner merges; both agents clone latest main. OpenCode starts M3. Muse waits for M3 contract before M4.

## 2026-12-23 reconciliation (actual repository state)

The verified Windows M0–M2 source was pushed directly to `NubiOmega-Lab/Nexus-AI-Studio` `main` at `5580bb5` before this kit was applied. To avoid rewriting shared history, this alignment is **non-destructive**: collaboration governance (`AGENTS.md`, `AGENT_ROLES.md`, `WORKFLOW.md`, `ROADMAP.md`, PR template) is added via a separate feature branch/PR without force push or reset; `Publish-InitialRepo.ps1` is **not** run because `main` is already populated. All prior commits (`ae6a58a`, `da921a1`, `a2fd587`, `5580bb5`) remain intact. OpenCode proceeds with the M3 contract PR on an isolated branch; owner/GPT review and merge remaining PRs.
