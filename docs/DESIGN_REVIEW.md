# Design Review Log — UI Design System v1.3

## 2026-12-22 — Token contrast adjustment

`docs/UI_DESIGN_SYSTEM.md` §2 states that initial token values are targets to be verified in the running app and adjusted only through documented design review.

**Finding (automated contrast test, `tests/unit/tokens.test.ts`):** `--nx-text-muted` (`#8793A1`) measured 3.97:1 on `--nx-surface-3` (`#2C3541`) and 4.45:1 on `--nx-surface-2` (`#252D38`), below the WCAG AA 4.5:1 threshold required by §6.

**Decision:** Raise `--nx-text-muted` to `#929EAC` (4.55:1 on `--nx-surface-3`, 5.09:1 on `--nx-surface-2`, 6.32:1 on `--nx-bg`). Neutral hue and family are unchanged; no other tokens modified.

**Verification:** `tests/unit/tokens.test.ts` passes all text/surface contrast pairs at >= 4.5:1.

## 2026-12-22 — Semantic status label contrast (axe WCAG AA E2E)

**Finding:** Axe WCAG AA scans on the running Windows app flagged status badge text using base semantic tokens (`--nx-accent`, `--nx-danger`, `--nx-teal`, `--nx-success`, `--nx-warning`) on `--nx-accent-soft` (3.13–4.02:1) and `--nx-surface-2` (3.91–4.12:1).

**Decision:** Keep the approved base semantic tokens unchanged for fills, icons and buttons. Add documented derived text tokens in `src/theme/tokens.css` used only for small semantic text on dark surfaces: `--nx-accent-text: #79B4EE`, `--nx-teal-text: #6DC0B3`, `--nx-success-text: #78C49B`, `--nx-warning-text: #E0B975`, `--nx-danger-text: #E89295`. Status meaning remains paired with label text and an icon (never color alone).

**Verification:** `tests/unit/tokens.test.ts` asserts >= 4.5:1 for all derived text tokens on surfaces 1–3 and `--nx-accent-soft`; Playwright axe scans assert zero WCAG 2 A/AA violations across all modules.

**Additional E2E fixes:** removed prohibited `aria-label` on a generic `aria-live` container (`role="status"` added), removed dangling `aria-controls` pointing to absent tabpanels, and unified Dashboard/Sidebar "New project" into one accessible `CreateProjectDialog`.

## 2026-12-23 — Measured palette adoption from v1.2 reference mockup

User approved **measured adoption while keeping v1.3** (no neon, glow, cyberpunk or loud gradients). From the supplied reference mockup we adopted only semantic color cues, desaturated for long-session readability:

| Token | Before | After | Reason / contrast |
|---|---|---|---|
| `--nx-accent` | `#4D8FD8` | `#4289DA` | Slightly more saturated blue primary closer to reference; dark label contrast 4.79:1 (>= 4.5) |
| `--nx-accent-hover` | `#5B9BE2` | `#4E94E6` | Matching hover; dark label contrast 5.51:1 |
| `--nx-waveform-narration` | (teal `--nx-teal`) | `#5EB08E` | Restrained green narration waveform (reference A1); 6.64:1 on `--nx-bg`, 4.29:1 on `--nx-accent-soft` |
| `--nx-waveform-music` | (same as narration) | `#6AA8D8` | Restrained blue music/bed waveform (reference A2); 6.75:1 on `--nx-bg`, 4.35:1 on `--nx-accent-soft` |
| `--nx-clip-text-bg` | `--nx-surface-2` | `#33314B` | Muted violet-slate for title/text clips (reference purple clips); 10.43:1 with `--nx-text` |
| `--nx-clip-text-border` | `--nx-border` | `#7B76B0` | Muted violet border; 3.01:1 on `--nx-clip-text-bg`, 4.16:1 on `--nx-bg` |

Chrome, surfaces, borders, typography, spacing and the hero-less Dashboard layout remain v1.3. No gradients, glow or bloom were added.

**Verification:** `tests/unit/tokens.test.ts` asserts exact values and contrast ratios; `npm run verify` (59 tests, build) and `npx playwright test` (22 E2E, 9 module axe WCAG AA scans = 0 violations) pass; `docs/screenshots/editor-1440x900.png` and `docs/screenshots/dashboard-1440x900.png` reviewed after the change.
