# NEXUS AI VIDEO STUDIO — UI Design System
Version: 1.3
Status: Approved visual direction for implementation
Applies to: Windows desktop UI, all modules

## 1. Visual direction

Use a restrained, natural, professional dark interface. The visual reference is the approved NEXUS professional mockup from 22 December 2026.

The interface should feel like a mature desktop creative application: practical, calm, readable, dense where editing requires density, and visually quiet enough for long sessions.

**Do not use:** neon colors, glowing borders, bloom, cyberpunk styling, saturated gradients, glassmorphism, excessive rounded cards, animated background decoration, or high-contrast accent fills on every control.

Use solid surfaces, subtle separators, restrained shadows, consistent spacing, and clear typographic hierarchy. Product imagery and video thumbnails may be colorful; chrome and controls remain neutral.

## 2. Design tokens

Implement tokens as CSS variables in one central theme file. These are initial targets; verify contrast in the running app and adjust only through documented design review.

```css
:root {
  color-scheme: dark;
  --nx-bg: #171B22;
  --nx-surface-1: #202630;
  --nx-surface-2: #252D38;
  --nx-surface-3: #2C3541;
  --nx-border: #394452;
  --nx-border-subtle: #303A46;
  --nx-text: #E7EBF0;
  --nx-text-secondary: #B2BBC6;
  --nx-text-muted: #8793A1;
  --nx-accent: #4D8FD8;
  --nx-accent-hover: #5B9BE2;
  --nx-accent-soft: #263D56;
  --nx-teal: #58A99D;
  --nx-success: #63A987;
  --nx-warning: #D0A45C;
  --nx-danger: #C96D70;
  --nx-focus: #8BB9EA;
  --nx-radius-sm: 5px;
  --nx-radius-md: 8px;
  --nx-radius-lg: 10px;
  --nx-space-1: 4px;
  --nx-space-2: 8px;
  --nx-space-3: 12px;
  --nx-space-4: 16px;
  --nx-space-5: 20px;
  --nx-space-6: 24px;
  --nx-control-height: 32px;
}
```

Rules:
- Blue is the primary action/selection color, not a decorative glow.
- Teal is a secondary semantic accent for audio/agent or positive states, used sparingly.
- Success, warning and danger are reserved for status and validation.
- Avoid pure black backgrounds and pure white text.
- Do not encode meaning by color alone; pair status colors with labels/icons.
- Keep all theme tokens centralized; no one-off hex colors in component styles.

## 3. Typography and iconography

- Use a legible system UI stack (Segoe UI Variable, Segoe UI, sans-serif).
- Page title: 20–24 px, semibold. Section title: 14–16 px, semibold. Body: 13–14 px. Dense metadata: 11–12 px, never below 11 px for essential information.
- Use tabular numerals for timecodes, frame counts, durations and file sizes.
- Use one consistent outline icon family, 16–20 px. Icons must have tooltips or visible labels when meaning is not obvious.
- Avoid decorative display fonts and all-caps labels except compact track labels or metadata.

## 4. Layout system

- Desktop-first responsive layout with minimum supported window size defined by engineering; target 1280×800 and above.
- Use a 4/8 px spacing rhythm.
- Use 1 px separators and modest 5–10 px corner radii.
- Keep panels aligned to a consistent grid. Avoid nested cards when a simple section divider is clearer.
- Support resizable/splittable panels where useful. Persist user panel sizes per workspace.
- Do not force the entire app into a fixed dashboard layout; the editor needs a dedicated workspace.

### Global shell
- Top app bar: brand, primary module navigation, notifications, settings, window controls.
- Left navigation rail/sidebar: workspace selector, new project, project navigation, module links.
- Main content area: module-specific workspace.
- Optional right inspector/assistant pane: collapsible and resizable.
- Show current project/workspace context in a stable location.

### Dashboard
- Left sidebar for workspace and navigation.
- Main region: compact welcome/project summary, primary actions, recent projects and template gallery.
- Right panel: AI Assistant and recent activity, collapsible on smaller windows.
- Avoid a large decorative hero that consumes useful workspace area. A modest project banner or recent project spotlight is acceptable.
- Cards should be functional entry points, not decorative tiles.

### Editor
- Dedicated editing workspace, not the dashboard layout.
- Top: project/sequence name, undo/redo, editing tools and export action.
- Left: Media / Effects / Transitions / Text / Audio tabs with searchable asset bins.
- Center: multitrack timeline with track headers, ruler, playhead, snapping, zoom and scroll.
- Right: preview monitor with aspect-ratio selector and playback controls; inspector may occupy a secondary tab/panel.
- Timeline gets the largest share of available width and height.
- Track types and waveforms use restrained semantic colors with sufficient contrast; avoid neon waveform colors.
- Make selected clips obvious through a subtle blue outline or muted selection surface, not glow.
- Keep timecode and frame-rate displays monospaced/tabular.

### Template Studio
- Filterable grid/list of template previews with duration, aspect ratio, category and editable-slot count.
- Template detail view shows scene/track structure, required assets and output presets.
- Primary actions: Preview, Use Template, Duplicate, Edit.
- Avoid oversized marketing cards.

### AI Video Clipper
- Source player and transcript/timestamp panel.
- Candidate list with explainable score breakdown and source in/out timecodes.
- Review workspace with editable boundaries and vertical crop preview.
- Distinguish AI suggestions from confirmed user edits.

### Voice Studio
- Clear separation between Uploaded Audio and Gemini TTS.
- Show script, voice/model, generation status, waveform, segment timing and preview.
- Clearly label generated vs imported audio and preserve original source asset.
- Never imply Gemini TTS is voice cloning.

### Agent Office and Skills Hub
- Use operational tables/lists, not a gamified neon “control room”.
- Show agent name, role, state, current task, permissions, last activity and logs.
- Skill entries show repository, pinned commit, license, audit status, permissions and enable/disable state.
- Untrusted or pending-review skills must be visibly marked and cannot execute.

### Render Center
- Queue with output name, preset, progress, elapsed time, estimated/actual size, status and actions.
- Show validation result after render; distinguish render completion from output verification.

## 5. Component behavior

- Buttons: primary (muted blue fill), secondary (surface fill + border), tertiary (quiet text); destructive actions use semantic danger styling.
- Inputs: solid surface, clear label, visible focus border, inline validation.
- Tabs: understated underline or surface selection; avoid glowing pills.
- Menus/popovers: solid surface, clear shadow, keyboard navigation, escape-to-close.
- Tables: compact but readable rows, subtle separators, sortable headers where useful.
- Dialogs: concise title, clear consequence, explicit cancel/confirm; destructive confirmation names the target.
- Toasts: neutral by default; semantic color only for success/warning/error. Do not rely on toasts for persistent job state.
- Loading: use restrained progress indicators and meaningful text; no decorative looping effects.
- Empty/error states: explain what happened and give one clear recovery action.

## 6. Interaction and accessibility

- Full keyboard navigation for primary workflows; visible focus ring using `--nx-focus`.
- Provide shortcuts for common editing actions and display them in menus/tooltips.
- Respect Windows text scaling and app zoom where supported.
- Maintain WCAG AA contrast for text and essential controls; verify with automated tests and manual review.
- Minimum practical hit target 28×28 px for dense editor controls; 32–40 px for general actions.
- Support reduced motion; no motion required to understand state.
- Do not use color alone for selection, warnings, clip types or job states.
- All icon-only actions require accessible names and tooltips.

## 7. Implementation rules

1. Before styling, inspect the existing component tree and identify current design tokens, routing and layout primitives.
2. Build the theme tokens and shared primitives first; avoid styling each page independently.
3. Create reusable components: `AppShell`, `Sidebar`, `TopBar`, `Panel`, `SectionHeader`, `Button`, `Tabs`, `DataTable`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `InspectorPanel`.
4. Keep module-specific components separate; do not turn the editor into a generic dashboard card grid.
5. Do not add a UI framework solely for appearance if existing dependencies are sufficient. Document any new dependency and its maintenance/security impact.
6. Preserve existing product functionality, routes, data contracts and keyboard behavior while changing presentation.
7. Use real app data or typed fixtures; do not leave invented sample project data in production builds.
8. Implement responsive behavior for 1280×800, 1440×900 and 1920×1080. At minimum, ensure no clipping or unreachable controls at the minimum supported size.
9. Add visual regression screenshots for Dashboard, Editor, Template Studio, Clipper, Voice Studio, Agent Office, Skills Hub and Render Center.
10. Update `docs/IMPLEMENTATION_STATUS.md` with changed screens, tests, screenshots, known issues and verification evidence.

## 8. TDD acceptance checklist

- [ ] Theme tokens exist in one shared source and no neon/glow styles remain.
- [ ] All modules use the same typography, spacing, borders, controls and semantic colors.
- [ ] Dashboard matches the approved natural dark professional direction.
- [ ] Editor preserves timeline density and prioritizes timeline/preview/media usability.
- [ ] Every module has loading, empty, error and success states where applicable.
- [ ] Keyboard focus is visible and all icon-only controls have accessible names.
- [ ] Contrast checks pass for text and essential controls.
- [ ] Layout is usable at 1280×800 and larger target sizes.
- [ ] No core workflow regressed; unit/component/E2E tests pass.
- [ ] Screenshots are captured and reviewed before marking the UI phase complete.

## 9. Codex execution instruction

Treat this document as the approved UI specification. Apply it to the actual repository in a dedicated, reviewable UI implementation phase after inspecting the existing app. Start with shared tokens and shell, then Dashboard, then Editor, then remaining modules. Use TDD and screenshot verification. Do not claim the design has been implemented until the app has been built, launched and visually checked on Windows.
