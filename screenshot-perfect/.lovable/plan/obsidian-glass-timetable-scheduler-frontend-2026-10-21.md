# Obsidian Glass — Timetable Scheduler Frontend

Build the complete desktop-first UI from both briefs (the "Final Frontend Implementation" brief takes priority). Frontend only: no backend, database, web server, invented endpoints, or JS scheduling/compatibility/PDF logic. The browser preview runs entirely on a clearly labelled demo adapter; a Tauri adapter is prepared but returns "integration pending" until Antigravity implements the bridge.

## Visual system
- Dark by default, palette from the brief as semantic tokens in `src/styles.css`; system macOS font stack, tabular numerals for periods, counts, rooms, reports.
- Subtle ambient silver radial gradients. Glass only on the floating nav, menus, dialogs, popovers; tables, matrices and the timetable grid use opaque graphite surfaces.
- Status treatments (icon + label + restrained colour): compatible, conflict, needs review, unknown, loading, integration pending, failed, validated, unvalidated, plus bundle states candidate / approved / rejected / infeasible.
- Lecture / lab / tutorial tiles: subtle tint, left-edge rule, explicit label. No per-course colours.

## Navigation
- Compact floating glass capsule: Overview, Timetable, Elective Compatibility, Resources dropdown (Courses & Faculty, Rooms & Batches), Reports; right side: DEMO MODE / integration status pill and Settings button.
- Active highlighting, keyboard + focus states, Lucide icons, overflow menu at narrow widths so every page stays reachable. All destinations in `src/config/navigation.ts`.

## Pages
```text
/                          Overview
/timetable                 Timetable
/electives                 Elective Compatibility
/resources/courses-faculty Courses & Faculty (tabs)
/resources/rooms-batches   Rooms & Batches (tabs)
/reports                   Reports
/settings                  Settings
```
- Overview: header, 4 summary cards, integration + generation status, today's preview (demo-labelled), conflict/validation summary (shows "not validated"), quick actions, recent activity.
- Timetable: Mon–Fri x 8 periods (0–7) grid driven by a configurable day/period config (no Saturday). Tiles show course name/code, section/batch, faculty, classroom or lab room, session type and duration, conflict markers. Week prev/next/Today, search, batch/faculty/room/course filters, details side sheet, horizontal scroll when narrow. Generate / Validate / Export call the service and show an honest integration-pending notice — no fake schedule, no "all constraints satisfied", no fake download. Loading, empty, error states.
- Electives: course and section lists, pairwise overlap matrix (shared count, enrollments, overlap %), data-quality classification and warnings, pair detail with "why flagged" explanation, candidate and approved bundles with details, filters/search. Explicit note that enrollment compatibility is not scheduling feasibility. Approve / revoke buttons call the service and report pending unless truly connected.
- Courses & Faculty: Courses tab (code, name, type, theory/lab hours, required room, sections, faculty); Faculty tab (ID, name, sections, assignments; availability shown as unavailable unless present). Sortable, searchable, detail sheets; management actions show pending, never pretend to save.
- Rooms & Batches: Rooms tab (identifiers, classroom count, category/lab type, capacity only where provided, assignments only with real timetable); Batches tab (ID, label, semester, student count, parent and contributing batches, sections). Missing values shown as "not in source data".
- Reports: timetable summary, course/faculty allocation, classroom utilisation, collision and validation, elective compatibility, enrollment data quality, PDF export status. Each report shows its source (demo / file-based / solver) and status; PDF export is integration pending (no JS substitute).
- Settings: appearance, density, general prefs, integration status and capability list, demo vs connected mode, app info/version.
- Constraint panel (shared) lists separate statuses: student, faculty, classroom, batch/section, multi-period, elective bundle, room capacity/suitability, data quality, overall validation — all "not run" until real results arrive.

## Integration boundary
- `src/types/scheduler.ts`: Course, Slot, TimetableSection, Batch, Staff, CourseEnrollment, PairOverlap, CompatBundle, CollisionPair, ValidationReport, mirroring the audit's fields only; optional fields marked and flagged "verify against C++ source".
- `src/services/scheduler/`: `SchedulerService` interface (getApplicationStatus, getDatasetSummary, getCourses, getFaculty, getRooms, getBatches, getTimetable, generateTimetable, validateTimetable, getElectiveAnalysis, getCompatibleBundles, approveBundle, revokeBundle, getReports, exportTimetablePdf), a `ServiceResult` type (success / integration_pending / failed with source tag), and one place that picks the adapter.
- `src/integrations/demo/`: demo dataset + adapter; every result tagged `source: "demo"`; mutations return pending.
- `src/integrations/tauri/`: adapter plus a single `bridge-commands.ts` mapping methods to proposed (unimplemented) command names and proposed `timetable_cli` input/output schemas; all return pending.
- Integration status context drives the nav pill, Settings and per-page notices.
- `INTEGRATION.md`: structure, where nav/pages/adapters/contracts live, the audit baseline, known gaps (no headless CLI, no timetable JSON serializer, no headless validate/PDF, path resolution), controls still pending, and items Antigravity must verify.

## Technical details
- TanStack file routes (e.g. `resources.courses-faculty.tsx`), each with its own head() metadata; shell with nav, ambient background and Toaster in `__root.tsx`.
- Pages under `src/features/<area>/`, shared components in `src/components/`; data via TanStack Query through the service only — no fetch, file paths or Tauri APIs in components.
- shadcn primitives (dropdown, dialog, sheet, tabs, select, table, tooltip) and sonner added as needed.
- Record the adapter-boundary rule in AGENTS.md; add small tests asserting the demo adapter returns integration_pending for generate/validate/export/approve and that navigation config contains all seven destinations.
