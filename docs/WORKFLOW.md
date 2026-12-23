# GitHub Workflow

Repository: `NubiOmega-Lab/Nexus-AI-Studio`

## Branches and isolation
- `main`: stable reviewed integration branch.
- `agent/opencode/<issue>-<slug>`: OpenCode work.
- `agent/muse/<issue>-<slug>`: Muse work.
- `agent/gpt/<issue>-<slug>`: documentation-only work if necessary.

Separate Windows clones, e.g. `F:\AI TOOLS\Nexus-AI-Studio-opencode` and `F:\AI TOOLS\Nexus-AI-Studio-muse`. Keep existing M2 workspace intact until source-bootstrap PR is merged and reproduced.

Start each task by reading rules/docs, fetching latest `main`, checking clean status, reading issue/dependencies, creating branch, and commenting intended files/contracts before coding.

## Contract coordination
OpenCode owns timeline/domain/IPC contracts and migration sequencing. Muse must wait for merged contract before dependent M4 work. Muse proposes DB needs in an issue/PR; do not independently allocate migration IDs. Shared file ownership changes only by explicit issue handoff.

## Pull request requirements
PR title `[OpenCode][M3] ...` or `[Muse][M4] ...`; link issue; explain changes/migrations/compatibility; list changed files; include tests written first, exact commands/results/exit codes; Windows evidence; security/privacy/data-egress/dependency/license impact; mocks identified; limitations and recovery notes.

## Review
CI passes → GPT reviews diff/contracts/evidence/security → owner approves/merges → both agents pull `main`. No self-merge or failing checks merged.

## Tailscale/custom MCP
Muse's MCP is a privileged local control plane. Use only approved workspace; keep credentials/config private. Do not expose arbitrary remote shell/filesystem to other agents. GitHub issues, commits, PRs and CI are the shared record. Muse pushes feature branches; OpenCode clones/pulls independently.

## Write access
Public read access does not grant push. Add each agent's actual GitHub identity as collaborator with Write permission if it needs to push/open PRs. Never share the owner's PAT/token.
