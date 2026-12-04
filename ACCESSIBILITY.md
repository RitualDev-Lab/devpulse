# Accessibility Statement (`ACCESSIBILITY.md`)

**DevPulse** (`https://devpulse.ritualdev.in`) is committed to meeting **Web Content Accessibility Guidelines (WCAG) 2.2 Level AA** across the Mission Control dashboard, analytics charts, modals, and public status/bug-report portals.

## Implemented Accessibility Practices

- **Keyboard Navigation, Landmarks & Shortcuts:**
  - Explicit **Skip to main content** link jumping to `<main id="main-content">` (`WorkspaceShell`).
  - Global Command Palette via `Cmd+K` / `Ctrl+K` with focus restoration on close.
  - Crash Issue Detail modal navigation via `j` / `k` (next/previous issue), `Escape` to close, and keyboard assignment without blocking dialogs.
  - All portal dialogs (`ModalShell`) trap keyboard Tab focus, expose `role="dialog"` / `aria-modal="true"`, restore prior focus on close, and close cleanly on `Escape`.
- **WCAG 2.2 SC 2.5.7 Dragging Movements & Zero-CLS Layout:**
  - Dashboard 2D widgets persist layout in HTTP cookie `dp_grid_v1` synced with Turso (`dashboard_widgets`) for zero-shift SSR rendering.
  - Every draggable/resizable widget provides single-pointer and keyboard alternatives (`Move earlier` / `Move later`, column/row preset buttons, `@dnd-kit` `KeyboardSensor`, and arrow-key resize handles) with `aria-live="polite"` coordinate announcements (`Column X, Row Y`).
  - Viewports `< 768px` enforce CSS single-column stacking from initial SSR paint alongside virtualized log streams (`VirtualizedLogList`) and SSR-safe `<RelativeTime>` boundaries.
- **Visual Contrast & Color Independence:**
  - High-contrast dark presets (`Obsidian`, `Tokyo Night`, `Nord`, `Dracula`) and light presets (`Minimal White`) maintain >= 4.5:1 text contrast.
  - Operational health, CVE severity, and Core Web Vitals ratings pair icons and text labels with colors (`0 CVEs`, `Good`, `Needs Improvement`, `Poor`) rather than relying on color alone.
- **Target Sizing & Sticky Header Safe Scrolling:**
  - Interactive icon buttons meet `>= 24x24` CSS pixel minimum hit areas.
  - Numeric KPI counters and tables use `tabular-nums` to prevent layout shift and reading jitter.
  - Dashboard routes use `scroll-padding-top: 4.5rem` (WCAG 2.4.11 Focus Not Obscured) and explicit `:focus-visible` outlines (WCAG 2.4.13).
- **Accessible Charts & Tables (`ChartTableToggle`):**
  - Core analytics and package velocity charts define lifted dark-mode `oklch` series tokens (`--chart-1..5`, >= 3:1 non-text graphical contrast per WCAG 1.4.11), provenance badges (`Source`, `Window`, `Estimated`), and keyboard-accessible **Show Chart / Show Table** toggles.

## VPAT Summary Status
- Automated CI checks via **Playwright + `@axe-core/playwright`** (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) run on `/`, `/dashboard?demo=1`, and `/dashboard/logs?demo=1` across Desktop (`1280x800`) and Mobile (`390x844`), asserting 0 critical/serious axe violations, `scrollWidth <= innerWidth`, `<RelativeTime>` hydration cleanliness, `dp_grid_v1` persistence, and SC 2.5.7 keyboard/click grid controls.

## Feedback & Support

If you encounter any keyboard barrier, contrast issue, or screen-reader compatibility bug, email **accessibility@ritualdev.in** or file a public report via `https://devpulse.ritualdev.in/report/ritual-core`.
