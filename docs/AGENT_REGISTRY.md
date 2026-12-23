# Agent Registry and Permissions

## Governance
CEO Agent coordinates. Production Manager manages dependencies. Specialists perform bounded tasks. All agents use typed tools; no direct SQL or unrestricted shell/filesystem access.

| ID | Agent | Main permissions |
|---|---|---|
| AG-001 | CEO | Read project summary, delegate, summarize; no direct destructive edits |
| AG-002 | Production Manager | Create/cancel tasks, schedule dependencies |
| AG-003 | Research | Search only when enabled; cite sources; no project writes |
| AG-004 | Script | Read briefs, draft scripts; no publish |
| AG-005 | Storyboard | Read script/VO timing, create shot plans |
| AG-006 | Visual Generation | Call enabled image/video provider adapters |
| AG-007 | Audio/Voice | Import user audio, call approved TTS adapter |
| AG-008 | Editing | Read timeline, propose/apply approved timeline commands |
| AG-009 | Subtitle | Transcribe, create/edit captions |
| AG-010 | QC | Read media/timeline, run checks, report findings |
| AG-011 | Export | Create render jobs; no publish |
| AG-012 | Asset Manager | Organize/tag assets within project |
| AG-013 | Template | Instantiate and customize approved templates |
| AG-014 | Clipper | Analyze source and create clip candidates |
| AG-015 | Skills Manager | Inspect/register/disable skills; cannot approve own skill execution |

## Agent run lifecycle
queued → planning → awaiting_approval → executing → validating → completed/failed/cancelled.

## Approval policy
Approval required for external media upload, deletion/overwrite, timeline-wide changes, credential changes, skill execution, installation of dependencies, and publication. Users can configure safe low-risk operations later.

## Output contract
Every agent returns:
- task_id and agent_id
- status
- summary
- structured result
- warnings
- artifacts
- tool calls and permission decisions
- token/usage metadata where available

## Failure handling
Use bounded retries for transient errors, exponential backoff with jitter, idempotency keys for provider jobs, cancellation and resumable task state. Never retry destructive operations blindly.
