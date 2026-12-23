# Dependency notes — UI implementation phase

Per `docs/UI_DESIGN_SYSTEM.md` §7.5, no UI framework was added solely for appearance. React (required by `docs/ARCHITECTURE.md`) plus plain CSS tokens are used.

## Runtime dependencies

| Package | Version | Purpose | License / maintenance & security |
|---|---|---|---|
| `react`, `react-dom` | 19.0.0 | Required UI runtime per architecture | MIT; pinned exact versions, lockfile committed |
| `lucide-react` | 0.468.0 | One consistent 16–20 px outline icon family for all modules | ISC; pinned exact version, tree-shakeable SVG-only icons (no remote assets, no dynamic code) |
| `@tauri-apps/api` | 2.13.0 | Typed IPC bridge loaded dynamically only in Tauri runtime | MIT/Apache-2.0; pinned exact version, matches Rust `tauri = 2.13.1` |

## Development / verification dependencies

| Package | Version | Purpose |
|---|---|---|
| `typescript` | 5.7.3 | Strict mode typechecking (`strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`) |
| `vite`, `@vitejs/plugin-react`, `@types/node` | 6.1.0 / 4.3.4 / 22.13.10 | Dev server, production bundle, Node typings for static token tests |
| `vitest`, `jsdom`, `@testing-library/*` | 3.0.5 / 26.0.0 / 16.3.0 etc. | Unit and component TDD suite (59 tests) |
| `@playwright/test`, `@axe-core/playwright` | 1.55.0 / 4.10.1 | Windows browser E2E, responsive screenshots and automated WCAG AA checks |
| `@tauri-apps/cli` | 2.13.1 | Tauri 2 dev/build CLI | MIT/Apache-2.0; pinned exact version |

## Rust dependencies (`src-tauri/Cargo.toml`)

| Crate | Version | Purpose | License |
|---|---|---|---|
| `tauri` | `=2.13.1` | Windows WebView2 desktop shell and IPC runtime | MIT / Apache-2.0 |
| `tauri-build` | `=2.8.1` | Build-time Tauri config/context generation | MIT / Apache-2.0 |
| `serde`, `serde_json` | 1.0.219 / 1.0.140 | Typed IPC envelope serialization | MIT / Apache-2.0 |
| `rusqlite` (bundled) | `=0.44.0` | Local SQLite persistence with bundled SQLite C library (no system SQLite dependency) | MIT |
| `uuid` (v4) | `=1.30.0` | Collision-resistant project/checkpoint IDs | Apache-2.0 / MIT |

Cargo.lock is generated and committed for reproducible Windows builds. Tauri capabilities grant only `core:default` (least privilege; no filesystem, shell or HTTP plugin).

`package-lock.json` pins the full dependency tree. `npm audit` is not treated as a release gate in this UI phase; release hardening (Phase 12) must run dependency scanning.

## Known type compatibility note

`@axe-core/playwright@4.10.1` bundles an older `playwright-core` type definition than `@playwright/test@1.55.0`; the E2E helper casts `page` at the AxeBuilder call site only. Runtime behavior is unaffected. Upgrading `@axe-core/playwright` is a follow-up maintenance item.
