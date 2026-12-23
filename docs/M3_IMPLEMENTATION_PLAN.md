# M3 Native Timeline Engine — Implementation Plan (M3.0 audit)

Status: slice 1 (M3.0–M3.2) and slice 2 (M3.3–M3.7) implemented on
`agent/opencode/m3-native-timeline-engine`,
base `main` = `17479ad` (PR #2 contract merged, CI green; PR #3 closed as
superseded). Contract owner remains OpenCode; Muse is the temporary
implementation executor (OpenCode rate limit) under owner + GPT authorization.
Normative contract: `docs/TIMELINE_CONTRACT.md`, ADR-007,
`schemas/timeline-{command,snapshot,event}.schema.json`,
`src/services/timelineContracts.ts`, shared fixtures. This plan does not change
the contract; ambiguities found during implementation are listed in §9 for GPT
review instead of being silently decided.

## 1. Audit of M0–M2 (verified at base 17479ad)

### 1.1 Rust core layout

- `src-tauri/src/lib.rs` registers 23 Tauri commands from `commands.rs`
  (`app_info`, `app_health`, `project_*`, `settings_*`, `media_*`) via
  `tauri::generate_handler!`, opens `Database` in app-data dir, runs
  `db.migrate()`, manages `AppState { db: Arc<Mutex<Database>>, media }`.
  No timeline command is registered yet; `timeline_apply_command` /
  `timeline_get_snapshot` arrive in the gateway/snapshot slices (M3.3/M3.6),
  not in slice 1.
- `src-tauri/src/ipc.rs`: generic `Envelope<T> { schema_version: "1.0",
  correlation_id, payload }`, `RpcError { code, message }` with path/secret
  redaction, `validate_envelope` (schema version + correlation id 1..=128
  chars). Note: the timeline command envelope is a *different* shape
  (`{schema_version, correlation_id, expected_revision, command}`, correlation
  pattern `^[A-Za-z0-9][A-Za-z0-9_.:-]{3,127}$`); the gateway slice must not
  conflate the two. Timeline errors need the §8.1 structured shape
  (`retryable` required), which `RpcError` cannot express — slice 1 adds a
  typed `TimelineError` and a mapping to `RpcError` for IPC surfaces that
  cannot carry the structured shape yet.
- `src-tauri/src/db.rs`: `Database { conn, base }`, WAL, `foreign_keys = ON`,
  `busy_timeout = 5000`. Migrations are an embedded ordered list
  `MIGRATIONS: [(&str, &str); 3]` (`include_str!` from `migrations/`),
  tracked in `schema_migrations(version TEXT PK, applied_at)`. Each pending
  migration runs in one transaction together with its `schema_migrations`
  insert; already-applied versions are skipped (repeat-safe). A failing
  migration rolls back its transaction and leaves `schema_migrations`
  untouched, so the next start retries it. There is no down-migration
  mechanism.
- Existing migrations: `0001_initial_schema.sql` (projects, sequences,
  assets, tracks, clips, ai_tasks, render_jobs), `0002_recovery.sql`
  (app_settings, project_checkpoints), `0003_media_assets.sql` (asset probe
  columns + media_jobs). ADR-007 reserves **`0004`** for M3; slice 1 takes
  `0004_timeline_engine.sql`. Migration numbering owner: OpenCode
  (`AGENTS.md`); this allocation follows the ADR reservation.
- `src-tauri/src/media.rs` (M2): import/probe/thumbnail/proxy/waveform jobs.
  Asset ids are `ast-<uuid-simple>` (36 chars, matches contract ID pattern).
  `assets` carries probe columns (`fps_num`, `fps_den`, codecs, checksum,
  `proxy_path`, …) and `duration_ticks`. **Caution:** `assets.duration_ticks`
  is `round(duration_sec * sequence_fps)` — frames at the *sequence* rate
  derived from float seconds, **not** source-media ticks. It must not be used
  as `assetSourceDurationTicks` (contract §3.3); see §9 blocker B3.
  `metadata_json` currently stores the raw probe summary without rational
  `duration_ts`/`time_base`.
- `src-tauri/src/models.rs`: project/sequence/checkpoint records.
  `SequenceRecord` mirrors the legacy `sequences` row (incl. integer
  `timebase`, 1000 for the default sequence created with each project at
  30/1). No revision column exists yet.
- Legacy `tracks`/`clips` tables (0001) are **not read or written by any Rust
  code**; `tracks.track_type` check excludes `'text'`, `clips` has
  `playback_rate_*` + `transform_json` and no duration/fps/volume columns.
  They cannot represent the contract model as-is (see §3).
- Rust tests at base: 6 unit tests (`ipc`, `path_policy`, `commands`) +
  integration `src-tauri/tests/{persistence,media_pipeline,ipc_contract}.rs`.
  `persistence.rs` asserts the exact applied-migration list, so adding 0004
  requires updating that assertion (justified, not a weakened test).

### 1.2 TypeScript side

- `src/services/timelineContracts.ts` (843 lines): normative types + pure
  validators (`validateCommandEnvelope`, `validateRuntimeConstraints`,
  `computeAffectedRanges`, snapshot/event/error checks, conversion helpers).
  Slice 1 mirrors its accept/reject semantics and error codes in Rust,
  including validation *order* where it determines which code is returned.
- `src/services/timelineService.ts` **does not exist yet** (contract §12 says
  it is added in the implementation PR). UI integration slice (M3.8) creates
  it; slice 1 does not touch TS.
- `src/state/store.tsx`: in-memory timeline (30 fps ticks, local undo/redo
  stacks, `commitTimeline` revision counter). It is not a source of truth;
  M3.8 migrates mutations to the native gateway and reconciles from pinned
  snapshots. Slice 1 leaves it untouched.
- TS tests: `tests/unit/timeline-contract.test.ts` proves ajv Draft 2020-12 +
  TS fixture parity (15 valid, 33 invalid of which 4 `context_only`).
  Rust parity is slice 1's job (M3.1).

## 2. Dependency map

```
schemas/*.schema.json ─┐
timelineContracts.ts ──┼─► timeline.rs (domain model + validator + runtime rules)
fixtures.json ─────────┘        │
                                ├─► timeline_store.rs (SQLite persistence)
migrations/0004 ────────────────┤        │
db.rs (Database/migrate) ───────┘        ▼
                              M3.3 gateway ─► M3.5 history/undo ─► M3.6 snapshot
                                     │                                   │
                              M3.7 events/IPC ─► M3.8 timelineService.ts + store.tsx
```

- New code is additive: `src-tauri/src/timeline.rs` (pure domain/validation,
  no I/O), `src-tauri/src/timeline_store.rs` (persistence over the existing
  `Database` connection), `migrations/0004_timeline_engine.sql`, registration
  in `db.rs` migration list + `lib.rs` module list. No new crates
  (`serde`, `serde_json`, `rusqlite`, `uuid` already present).
- `timeline.rs` must not depend on Tauri, the filesystem, or SQL, so fixture
  parity tests run without a database or app handle.

## 3. Migration plan — 0004_timeline_engine.sql

Existing tables are evolved, not dropped:

- `sequences`: `ADD COLUMN revision INTEGER NOT NULL DEFAULT 0`
  (check `0..=9007199254740991`), `ADD COLUMN schema_version TEXT NOT NULL
  DEFAULT '1.0'`. Legacy `timebase`/`duration_ticks` columns stay for
  `SequenceRecord` compatibility; canonical ticks-per-second is `fps_num`
  and ticks-per-frame is `fps_den` per contract §1 — new sequences written by
  the timeline store set legacy `timebase = fps_num`. Existing default
  sequences (30/1, timebase 1000) keep their row; their canonical timebase
  is still derivable from fps, and revision starts at 0.
- `tracks`: rebuilt (create-new/copy/drop/rename, legacy `clips` rebuilt the
  same way so its FK survives and no legacy clip row is cascade-deleted) to
  add `'text'` to the `track_type` check, `muted/locked IN (0,1)` checks,
  `order_index >= 0`, `UNIQUE(sequence_id, order_index)` and
  `UNIQUE(id, sequence_id)` (enables composite FKs that bind a clip/text/
  transition to a track *of the same sequence*). Copy normalizes
  `order_index` to `0..n-1` per sequence preserving relative order
  (`ROW_NUMBER()`), and coerces legacy muted/locked to 0/1, so pre-existing
  rows cannot fail the new constraints. Relative track order is preserved;
  absolute legacy `order_index` values are not (no code writes tracks today).
- New tables:
  - `timeline_clips` (contract clip model; legacy `clips` is left untouched
    for compatibility and is not used by the engine):
    `id` PK, `sequence_id` FK→sequences CASCADE, composite
    `(track_id, sequence_id)` FK→tracks CASCADE, `asset_id` FK→assets
    RESTRICT (a referenced asset row cannot be deleted under a clip; no
    arbitrary path is stored), canonical `timeline_start_tick`/
    `duration_ticks`, source-media `source_in_tick`/`source_out_tick`
    (end-exclusive, check `out > in`), source `fps_num`/`fps_den` (contract
    bounds as checks), materialized transform columns
    (`transform_x/y/scale/opacity/rotation` with contract range checks),
    `volume` check `0..4`, tick ceiling checks
    (`<= 9007199254740991`). Indexes: `(sequence_id, timeline_start_tick,
    track_id, id)` for snapshot ordering, `(track_id, timeline_start_tick)`
    for overlap checks.
  - `text_items`: `id` PK, composite track FK, `clip_id TEXT NOT NULL`
    (no FK — see blocker B1), `text`, canonical start/duration.
  - `effects`: `id` PK, `sequence_id` FK, `clip_id` FK→timeline_clips
    CASCADE, `effect_type` closed-enum check, `intensity` check `0..1`,
    `preset` nullable closed-enum check, `effect_registry_version`
    default `'1'`.
  - `transitions`: `id` PK, composite track FK, `left_clip_id`/
    `right_clip_id` FK→timeline_clips CASCADE, `CHECK(left <> right)`,
    closed `transition_type` check, positive canonical `duration_ticks`.
  - `history_commands`: `id` PK, `sequence_id` FK CASCADE,
    `correlation_id`, `command_type`, `command_json`,
    `inverse_command_json`, `command_history_version`, `pre_revision`,
    `post_revision` with `CHECK(post_revision = pre_revision + 1)`,
    `status IN ('applied','undone')` for the undo/redo stack (M3.5),
    `created_at`, `UNIQUE(sequence_id, post_revision)`.
  - `timeline_snapshot_revisions`: `(sequence_id, revision)` PK,
    `snapshot_json`, `created_at`. Rationale: pinned-revision snapshot
    pagination (contract §7.1) cannot be served from current-state tables
    after a later mutation; the gateway slice will materialize the snapshot
    JSON inside the same transaction as each accepted command (and at
    sequence creation, revision 0), and the snapshot slice reads/prunes
    these rows under the retention policy. Slice 1 only creates the table
    and store accessors; it does not yet write snapshots on mutation
    (no gateway exists yet).
- All SQL in the store layer is parameterized; multi-row writes use
  transactions; `foreign_keys` stays ON (set at `Database::open`).
- Repeat-safety/rollback follow the existing mechanism: version row in
  `schema_migrations`, one transaction per migration. The migration itself
  uses plain `CREATE TABLE` (not `IF NOT EXISTS`) for new tables so a
  partially-applied state fails loudly and rolls back instead of silently
  diverging; it is only ever executed once per database because of the
  version gate. Tests prove: fresh apply, repeat `migrate()` is a no-op,
  pre-0004 database with legacy rows upgrades preserving data, and a
  forced-failure migration leaves schema + version table unchanged.

## 4. Command-to-table mapping (for M3.3 gateway; slice 1 builds the tables)

| Command | Reads | Writes (one tx, revision +1, history row) |
|---|---|---|
| CreateTrack | sequences | tracks |
| UpdateTrack | tracks | tracks |
| InsertClip | tracks, assets, timeline_clips (overlap) | timeline_clips (generated clip_id, computed duration_ticks) |
| SplitClip | timeline_clips | timeline_clips (update + new row) |
| TrimClip | timeline_clips, asset bound | timeline_clips |
| MoveClip | timeline_clips (overlap) | timeline_clips |
| DeleteClip | timeline_clips | timeline_clips (+ cascade effects/transitions) |
| SetTransform | timeline_clips | timeline_clips transform columns |
| SetVolume | timeline_clips | timeline_clips.volume |
| AddText | tracks | text_items (generated ids, see B1) |
| AddEffect | timeline_clips | effects (generated effect_id) |
| AddTransition | timeline_clips (adjacency/handles) | transitions (generated transition_id) |
| Undo/Redo (M3.5) | history_commands | inverse command writes + history status |
| Snapshot read (M3.6) | timeline_snapshot_revisions / current tables in one read tx | — |

Every accepted command also appends `history_commands` and (from M3.3)
materializes `timeline_snapshot_revisions` for the new revision, atomically.

## 5. Event lifecycle (M3.7; types/validation land in slice 1)

- Accepted command → `timeline.command.applied` then
  `timeline.revision.changed` (source `command`), after commit only.
- Rejected command → `timeline.command.rejected` (scope `none`, empty
  affected_ids, `revision == actual_revision`, no ranges, no
  previous_revision); no revision is created.
- Undo/redo → `timeline.undo.applied` / `timeline.redo.applied` +
  `timeline.revision.changed` (source `undo`/`redo`).
- Scope/range mutual exclusion and per-command range rules per contract §8;
  `compute_affected_ranges` (union of old/new range) is ported in slice 1.
- Events are hints; pinned snapshot is truth. Slice 1 provides the typed
  `TimelineEvent`, calendar-valid timestamp check, and a validator mirroring
  TS `assertEventContract`; emission/IPC is M3.7.

## 6. Error mapping

- `TimelineError { code, message, retryable, correlation_id?, sequence_id?,
  asset_id?, revision? }` implements contract §8.1. `retryable` is fixed per
  code: `InvalidRevision`, `TrackLocked`, `ProxyNotReady`, `RenderCancelled`,
  `DiskFull` → true; validation/constraint/not-found codes → false
  (contract §8.1/§9; snapshot codes §7: `RevisionUnavailable`,
  `SequenceNotFound`, `UnsupportedSnapshotSchemaVersion`, `SnapshotTooLarge`,
  `PermissionDenied` → false unless a later slice documents otherwise).
- Messages are static safe strings (no paths/secrets/ids interpolated),
  ≤240 chars. `TimelineError::to_rpc_error()` maps to legacy `RpcError`
  (code preserved) for existing IPC surfaces.
- Validation error codes and precedence mirror
  `validateCommandEnvelope` in TS exactly (unknown-property before required,
  id before tick, timebase validated before any alignment modulo, source
  alignment guarded by source-FPS validity, etc.) so fixture parity holds
  code-for-code, not just accept/reject.

## 7. UI integration plan (M3.8, not slice 1)

- Create `src/services/timelineService.ts` as the only UI→native timeline
  boundary (typed envelope build, correlation ids, structured-error
  surfacing, snapshot fetch/reconcile, optimistic apply with rollback on
  rejection, stale-revision re-read).
- `store.tsx` timeline actions dispatch through the service; local state
  becomes a projection of the pinned snapshot (30 fps UI ticks convert via
  exact frame indices to canonical sequence ticks).
- No preview decoding/render UI in M3 (M4 boundary).

## 8. Slice inventory

Slice 1 (this work): `docs/M3_IMPLEMENTATION_PLAN.md`,
`src-tauri/src/timeline.rs`, `src-tauri/src/timeline_store.rs`,
`migrations/0004_timeline_engine.sql`, `src-tauri/src/db.rs` (migration
registration + store accessor), `src-tauri/src/lib.rs` (module registration),
`src-tauri/tests/timeline_contract.rs`, `src-tauri/tests/timeline_persistence.rs`,
`src-tauri/tests/persistence.rs` (migration list assertion).

Later slices (expected files): M3.3/M3.4 `timeline_gateway.rs` (+ tests),
M3.5 history in gateway/store, M3.6 snapshot read + pagination, M3.7
`commands.rs`/`lib.rs` IPC registration + event emission, M3.8
`src/services/timelineService.ts`, `src/state/store.tsx`, Editor module,
M3.9 hardening/E2E. Contract files (`docs/TIMELINE_CONTRACT.md`, ADR-007,
schemas, `timelineContracts.ts`, fixtures) are not modified by any slice
without GPT review.

## 9. Ambiguities / blockers for GPT review (not silently decided)

- **B1 — AddText vs snapshot `clip_id`.** `AddText` carries no `clip_id`, but
  snapshot `text_item` requires `clip_id`. Slice 1 stores `clip_id` as
  `NOT NULL` text without an FK and the domain type requires it; the gateway
  slice needs a ruling: generated `clip_id == text_id`, a real
  `timeline_clips` row for text, or a contract revision making it optional.
- **B2 — CreateTrack `track_id`.** Contract §2 says track/clip ids are
  generated by the native core and clients must not invent ids, yet
  `CreateTrack` requires a client-supplied `track_id` (fixtures included),
  while `InsertClip`/`AddText`/`AddEffect`/`AddTransition` carry no new-id
  field. Slice 1 validates the payload as written; gateway needs a ruling
  on whether the supplied `track_id` is honored, checked for collision, or
  replaced.
- **B3 — Asset duration bound source.** Contract §3.3 requires deriving
  `assetSourceDurationTicks` from rational probe data; M2 stores only float
  `duration_sec` (inside `metadata_json`) and sequence-rate
  `assets.duration_ticks`. Gateway slice needs either a probe/metadata
  extension (rational duration) or a ruling on an interim derivation.
  Slice 1 does not invent one.
- **B4 — Missing-track error code.** Contract §5.10 lists
  `ClipNotFound`/`AssetNotFound` for missing references but no
  `TrackNotFound`; TS runtime validator silently accepts commands against
  nonexistent tracks (Create/Update/AddText/Insert placement). Slice 1
  mirrors TS runtime behavior for parity; gateway existence checks need a
  code ruling.
- **B5 — Snapshot `pagination` optionality.** Prose (§7) says pagination is
  present on every ok response; the schema does not require it. Slice 1's
  domain `Snapshot` always carries pagination (prose wins for producers).
- **B6 — Conversion overflow code.** TS `validateCommandEnvelope` throws
  (uncaught `RangeError`) when an InsertClip source range converts beyond
  the shared ceiling; Rust returns structured `InvalidRange` instead.
  Accept/reject parity holds; code parity is undefined in TS for this case.

## 10. Slice 2 (M3.3–M3.7) interim decisions — pending GPT ruling

Implemented in `src-tauri/src/timeline_gateway.rs` (+ IPC handlers and Tauri
registration in `commands.rs`/`lib.rs`, tests in
`src-tauri/tests/timeline_gateway.rs`). No contract/schema/fixture/TS change,
no new migration, no new dependency. The decisions below are the gateway
behaviors chosen where §9 blockers or contract silence forced a choice;
each is reversible by a GPT ruling without a schema change unless noted.

- **B1 (AddText `clip_id`)**: generated `text_id` is stored as `clip_id`
  (`clip_id == text_id` in the snapshot); no `timeline_clips` row is
  invented. Text must be on a `text` track (§5.5); clips are rejected on
  text tracks. Text overlap on a track is allowed (not specified).
- **B2 (CreateTrack `track_id`)**: the client-supplied `track_id` the
  command requires is honored as written; a duplicate id (this or any
  sequence — `tracks.id` is a global PK) is `ConstraintViolation`.
  `order_index` omitted appends at max+1; a colliding `order_index`
  (create or update) is `ConstraintViolation`, never a silent swap.
  All other new ids (clip/text/effect/transition/event/history/sequence)
  are native-generated (`clip-…`, `text-…`, `eff-…`, `trn-…`).
- **B3 (asset duration bound)**: derived only from probe `duration_sec`
  in `assets.metadata_json` as `floor(duration_sec * fps_num_src)`
  aligned down to `fps_den_src` (§3.3 formula, but float seconds, so it
  may be off by a frame versus rational probe data — not claimed exact).
  `assets.duration_ticks` (sequence-rate frames) is never used as
  source-media ticks. With no usable probe duration the tail handle is
  unknown: insert is accepted unbounded, trim may not extend past the
  current `source_out_tick`, and `AddTransition` is rejected for
  insufficient (unknown) left handle. Exact rational derivation still
  needs the M2 probe/metadata extension.
- **B4 (missing track)**: gateway existence checks reject a missing
  track with structured `ConstraintViolation` ("Referenced track does
  not exist"); missing clip/asset keep `ClipNotFound`/`AssetNotFound`.
  This differs from the TS runtime validator, which accepts missing-track
  commands; static parity fixtures are unchanged. A dedicated
  `TrackNotFound` code remains the clean fix if GPT revises the contract.
- **B5 (snapshot pagination)**: always present on ok responses (prose).
  `page_size` is one optional request-wide limit; above
  `maxClipsPerPage = 2000` it is `InvalidPayload` even when only other
  collections are paged. `page_index`/`total_pages` are computed from the
  item limit; 4 MiB byte-shrinking can add further pages, followed via
  `has_more`/`next_page_token`. Retention in M3.6 keeps every
  materialized revision (no pruning yet); a missing/future revision is
  `RevisionUnavailable`, never a silent latest fallback. A corrupt
  materialized snapshot also surfaces as `RevisionUnavailable` on the
  snapshot surface (its error-code enum has no Internal).
- **B6 (conversion overflow)**: unchanged from slice 1 — structured
  `InvalidRange` where TS throws.
- **B7 (new, conversion denominators)**: the §3.2 conversion formula
  multiplies by `fps_den_src / fps_den_seq`, which equals frame-index
  conversion only when the denominators match (all contract examples use
  `1001`). Gateway trim/split invert the formula exactly as written and
  as implemented in TS/Rust; no behavior change, flagged for GPT because
  unequal denominators (e.g. sequence 30/1, source 30000/1001) produce
  durations far from physical seconds.
- **History representation**: the allowlist cannot express every inverse
  (no DeleteTrack, no un-delete), so `history_commands.command_json`
  stores `{kind:"command", envelope, resolved}` and
  `inverse_command_json` stores a resolved internal operation; redo
  replays the resolved operation so generated ids are stable. Undo/redo
  append their own history rows (`command_type` Undo/Redo, target id)
  and flip the target row status; a new command after undo clears the
  redo branch. Undo/redo/recovery validate the whole chain (versions,
  JSON, revision continuity, targets, status) before applying; corrupt
  history is structured `Internal`, unsupported major is
  `UnsupportedHistoryVersion`, and nothing is partially applied. Client
  apply also validates the chain before appending. Locked tracks guard
  client clip commands, not history reversal. Nothing-to-undo/redo is
  `ConstraintViolation`. Undo/redo events carry the original command
  type in `inverse_command_type` (the internal inverse has no contract
  command name).
- **Split/trim exactness**: split boundary is the first source frame at
  or after `at_tick`, so cross-FPS the right half may start less than
  one sequence frame after `at_tick`; both halves must keep ≥1 canonical
  frame. Trim follows §5.7 inverse truncation; the stored duration may
  be shorter than requested. Moving/trimming a clip so a transition
  loses adjacency is rejected; a second transition on the same clip pair
  is rejected. Split re-points a following transition to the right half.
- **IPC shapes (M3.7, for M3.8)**: Tauri commands
  `timeline_apply_command` (`{sequence_id, envelope}` — the contract
  envelope carries no sequence id), `timeline_get_snapshot`
  (`{sequence_id, correlation_id, revision?, pages?, page_size?}`),
  `timeline_undo` / `timeline_redo`
  (`{sequence_id, correlation_id, expected_revision}`) and
  `timeline_create_sequence`
  (`{project_id, name, width, height, fps_num, fps_den}`, revision 0
  snapshot materialized atomically; added because the UI slice needs a
  native sequence to edit). Requests are closed objects. Apply/undo/redo
  respond `{status:"applied", revision, previous_revision,
  command_type, generated_id?, affected_ids, events}` or
  `{status:"rejected", error, events}`; snapshot responds with the
  contract ok/error shapes. Events are also emitted as Tauri
  `timeline-event` hints after commit. A rejected event is emitted only
  when the request carried a valid correlation id and expected revision
  and the sequence exists; otherwise the structured error alone is
  returned (with a server-generated correlation id when the client's was
  invalid). Errors never contain absolute paths or secrets.

## 11. Slice 3 (M3.8 UI integration + M3.9 hardening)

Implemented in `src/services/timelineService.ts` (typed boundary),
`src/state/store.tsx` (native dispatch, optimistic state, rollback,
serialized mutation queue, snapshot reconciliation, project bind/recovery),
`src/modules/Editor.tsx` (sync status, add track, inspector
volume/transform/effect/transition controls), `src/services/bridge.ts`
(`invokeNativeRequest` for closed-`request` IPC + message sanitizer) and
hardening bounds in `src-tauri/src/timeline_gateway.rs`. No contract,
schema, fixture, `timelineContracts.ts`, migration or dependency change.

- **Service**: envelope construction (schema version, correlation id,
  expected revision from the reconciled snapshot), local contract
  validation before IPC, revision tracking, pinned snapshot reads with
  pagination-token following (bounded page count, progress and revision
  checks), undo/redo, sequence creation, and structured error mapping
  that re-sanitizes messages (no absolute paths or credential-like
  tokens reach the UI). Applied commands reconcile from the pinned
  snapshot at the new revision; if that read fails the commit is still
  reported as applied with a separate `snapshotError`, never as a
  failure the UI would roll back. `InvalidRevision` refreshes the
  snapshot first, then throws a stale error carrying the actual
  revision. Outside Tauri the service throws `NativeUnavailable`; the
  browser UI keeps a clearly labelled local timeline and never claims
  native persistence.
- **UI migration**: in the native runtime every timeline mutation the UI
  offers (create track, insert asset, split, trim, move, delete, title
  text, track mute, volume, transform opacity, effect, transition,
  undo/redo) goes through the gateway; UI ticks are sequence frames and
  convert by `fps_den`. Optimistic state rolls back on rejection; stale
  revisions reconcile from the refreshed snapshot with a safe message.
  Mutations are serialized so revisions cannot race. Opening/creating/
  duplicating a project binds (or creates) its native sequence; app
  start re-opens the first project and reconciles from the pinned
  snapshot (reload/recovery). Insert places a clip at the playhead, or
  appends after the track end when the playhead range would overlap.
  Text items cannot be edited/deleted directly (contract v1 has no such
  command); the UI says so and Undo remains the removal path. Export and
  decoded preview stay inactive in M3 (labelled M4).
- **M3.9 audit**: command allowlist is closed (unknown commands and
  unknown properties, including path fields, are rejected before any
  SQL/filesystem use); asset/track/clip ids are pattern-validated, so
  path-like ids never reach a path; all timeline SQL is parameterized
  (the only `execute_raw` helper is test-fixture code, unreachable from
  IPC); no shell execution, logging or credential handling exists in
  the timeline path; structured errors contain no absolute paths and
  the TS boundary re-sanitizes regardless; snapshot pages stay within
  the contract item/byte bounds. Stored-JSON bounds were added: history
  command/inverse JSON is capped at 1 MiB per column in SQL, history
  replay fetches at most `revision + 2` rows, materialized snapshot
  JSON is capped at 32 MiB and asset metadata at 256 KiB before
  parsing; oversized rows surface as structured corruption /
  `RevisionUnavailable`, never partial state. Remaining known limits:
  snapshot retention still keeps every materialized revision (pruning
  policy pending GPT), full-state load per command is O(sequence size),
  and the B1–B7 interim decisions in §10 still await GPT rulings.
