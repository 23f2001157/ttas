# Premium Liquid Glass and Motion Refinement

A focused visual and interaction upgrade. No pages, routes, data, service contracts, demo labels or integration notices change.

## 1. Dock-inspired glass material
- Rebuild the shared `glass` style as a layered material: dark graphite translucent base, backdrop blur + saturation, fine low-contrast silver border, soft top-edge inner highlight, faint curved reflection (top gradient sheen via pseudo-element), lower-edge shading, and a very soft ambient halo.
- Applied to: floating nav, Resources dropdown, overflow menu, select menus, popovers, dialogs, alert dialogs, side sheets, toasts, the status pill and settings button.
- Timetable grid, tables, matrix and data cards stay opaque.
- Slightly richer static ambient lighting behind the workspace so the glass has something to reveal (monochrome only, no animation).

## 2. Glass Translucency setting (Settings page)
- New "Glass Translucency" slider 0–100 with live % value, short explanation, Reset to default (60%), and a live preview capsule that uses the exact same `glass` class.
- Optional separate "Glass blur" slider (default 60) in the same panel.
- Dragging updates the whole app instantly by writing CSS variables on the document root.
- One value drives a coherent set of tokens: surface alpha (clamped so 100 still stays readable, roughly 0.88 down to 0.38), highlight/reflection strength, border strength, saturation. Blur slider drives blur radius.
- Saved locally with the existing preferences; stored values are validated and fall back to defaults. Existing ambient, density and period-time settings remain.

## 3. Hover and interaction feedback
- Timetable tiles: transform-only `scale(1.02)`, soft elevation shadow, stronger edge highlight, slight brighten, raised z-index; grid layout never shifts. Keyboard focus gets the same lift.
- Clickable cards (Overview quick actions, bundle cards, report list items): subtle 1.01 lift + silver edge. Static summary cards get no clickable look.
- Table and list rows: background transition, thin left selection cue, pointer cursor; no row scaling.
- Nav: smooth sliding active indicator, hover brightness, pressed feedback on triggers and settings icon.
- Buttons, filters, tabs, dropdown triggers, dialog actions: consistent hover, pressed (slight scale-down), focus ring.

## 4. Page transitions
- Small shared wrapper around route content keyed on pathname: fade + 8px rise, ~200ms ease-out. Nav and shell do not remount; filter changes do not replay it.

## 5. Panel motion
- Unified timing tokens. Dropdowns/selects fade + small slide, dialogs fade + slight scale, sheets slide, tab indicator transitions, toasts enter/leave smoothly. No idle animation.

## 6. Reduced motion and accessibility
- `prefers-reduced-motion`: disable scale and slide, keep instant colour/state changes.
- Text never fades with the material; contrast checked at 0 and 100.

## Verification
- Browser check: slider changes nav live, value persists after refresh, legibility at 0/60/100, tile hover does not move the grid, all seven routes transition, menus/sheets/dialogs animate, no console errors. Existing tests still pass; add a test for translucency value validation (clamp to 0–100, default 60).

## Technical details
- Tokens in `src/styles.css`: `--glass-translucency`, `--glass-blur-amount`, derived `--glass-background`, `--glass-border`, `--glass-highlight`, `--glass-sheen`, `--glass-blur`, `--glass-shadow` via `calc()`/`color-mix`; motion tokens `--ease-out`, `--dur-fast`, `--dur-base`. Utilities: `glass`, `lift`, `row-interactive`, `page-enter`. No new dependency (CSS + tw-animate-css already present).
- `preferences.tsx` gains `glassTranslucency` and `glassBlur` with a pure `normalizeGlass()` helper (tested) and an effect that sets the root CSS variables.
- Add `glass` class to shadcn dialog, alert-dialog, sheet, select, popover, dropdown content and sonner toasts; uses existing tokens only.
- New `PageTransition` component used inside `AppShell` around `<Outlet />`.
