# ADR-007 — Native Timeline Command Contract

Status: Draft (OpenCode M3 contract PR; awaiting GPT review and owner merge)
Date: 2026-12-23
Owners: OpenCode (contract and implementation), Muse (consumer after merge)

## Context
The current UI timeline (`src/state/store.tsx`) uses integer ticks and an in-memory revision with undo/redo for interactive preview, but state is not persisted as a native timeline and has no revision guard against concurrent or stale AI edits. Milestone 4 (Muse preview/render) and Milestone 7 (AI editing plans) both depend on a stable native timeline contract before implementation.

## Decision
1. **Canonical time:** integer ticks (`i64 >= 0`) plus rational FPS (`fps_num/fps_den` positive integers). No float seconds as authoritative serialized timeline state.
2. **Single command gateway:** versioned `Envelope<Command>` with `schema_version`, `correlation_id`, `expected_revision` and a closed allowlist of typed commands (`schemas/timeline-command.schema.json`).
3. **Optimistic concurrency:** `expected_revision` is verified atomically in the same SQLite transaction that applies the command; stale or malformed commands fail with normalized error codes and emit `timeline.command.rejected`.
4. **Transactional history:** successful commands increment `sequence.revision` and record `command_json` + `inverse_command` in `history_commands`. Undo/redo applies validated inverse commands under a fresh revision guard; no unvalidated snapshot restore.
5. **Service boundary:** UI consumes `src/services/timelineService.ts`; native core owns IDs, validation, revision and persistence. Untrusted AI output maps only to allowlisted commands after approval.

## Alternatives considered
- **Float-second timeline:** rejected — rounding drift across rational frame rates (e.g. 30000/1001) breaks frame-exact split/trim and render determinism.
- **Direct DB writes from UI/agents:** rejected — bypasses validation, revision guards and audit history.
- **Snapshot-only undo:** rejected — larger storage and unsafe replay after concurrent edits; inverse commands preserve intent and revision traceability.

## Consequences
- Muse can design M4 render graph against immutable integer-tick clip bounds once this ADR/contract is merged.
- AI plans (M7) require schema validation and user approval before command dispatch.
- Adds migration `0004` in the M3 implementation PR (reserved by OpenCode per `AGENTS.md`); no migration allocated in this contract PR.
- Contract-only PR contains documentation, JSON schema, typed validator and contract tests; no runtime behavior changes.
