# Replace Top Navigation with a Liquid Glass Sidebar

Replace the floating top capsule with one collapsible left sidebar. Pages, data, settings and integration behaviour stay as they are.

## Sidebar
- Anchored left, full height, slightly inset with rounded inner corners, using the existing `glass` material, so the Glass Translucency and blur sliders change it live. Text and icons never fade.
- **Collapsed (about 76px):** app mark, icon for each destination, tooltips (glass, short delay, kept on screen), Settings pinned at the bottom, expand button.
- **Expanded (about 252px):** app name, labels beside the same icons (icons never move), Resources as an expandable group with indented children, collapse button.
- Both states come from `src/config/navigation.ts` and render through one item component, so there is only one navigation.
- Resources: in the expanded state it opens and closes independently and opens automatically when a child page is active. In the collapsed state, clicking it opens a glass popover to the right with both child pages, positioned so it is not clipped.
- Active page: soft silver-graphite background, inner highlight, narrow silver edge bar that slides between items. Resources is highlighted when one of its children is active; Settings is highlighted at the bottom.
- Icons follow the suggestions: LayoutDashboard, CalendarDays, GitCompareArrows, Folder, BookOpen, Building2, FileChartColumn, Settings, PanelLeftClose/PanelLeftOpen.

## Expand / collapse motion
- Only the explicit button toggles (no auto-expand on hover). The state is saved locally and survives refresh and page changes.
- Width animates over about 280ms with a smooth ease-in-out. On expand, labels fade in and slide 4px into place after a short delay. On collapse, they fade out first. Rapid toggling just reverses the transition.
- The workspace shifts over in step with the sidebar (no overlap). The timetable keeps its own minimum width and horizontal scroll, so cells do not reflow or jitter.
- Reduced motion: instant width change, no label slide.

## Header utility area
- A slim strip at the top of the workspace keeps the Demo mode / integration status pill (links to Settings). No navigation lives there.

## Narrow windows
- Below about 1024px wide, the sidebar is locked to the icon rail. The expand button opens the full panel as a dismissible overlay with a dim backdrop (closes on Escape, backdrop click or navigation). All destinations stay reachable.

## Accessibility
- `aria-label` on icon buttons, `aria-expanded` on the toggle and Resources, `aria-current="page"` on the active link, full keyboard use including the Resources popover, and visible focus rings.

## Technical details
- New `src/components/app/GlassSidebar.tsx` (with `SidebarNavItem` and `ResourcesGroup` in the same file) built on the existing Tooltip, Popover and Collapsible primitives. No shadcn Sidebar and no new dependencies.
- `navigation.ts`: update the icons; keep the routes and structure.
- `preferences.tsx`: add `sidebarExpanded` (boolean, validated, default collapsed), plus a small test.
- `AppShell`: flex layout with sidebar and workspace, a width CSS variable (`--sidebar-w`) with a transition, header strip, and the existing `PageTransition` kept around the content only. Sidebar state lives in the shell, so it never remounts on navigation.
- Delete `FloatingTopNavigation.tsx`; reuse `IntegrationStatusPill`. Add sidebar width and easing tokens to `src/styles.css`.
- Verify in a browser: toggle repeatedly, check that the state persists after refresh, open every page from both states, use the Resources popover while collapsed, watch the slider change the sidebar, check the timetable stays stable during the toggle, and confirm there are no console errors.
