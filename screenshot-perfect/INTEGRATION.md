# Integration Guide — Timetable Scheduler Desktop Frontend ↔ C++ Engine

## 1. Architectural Overview

The Timetable Scheduler desktop frontend connects to the C++ Timetable Scheduler through a local headless Tauri desktop bridge:

```
┌─────────────────────────────────────────────────────────────┐
│ Obsidian Glass React 19 + TypeScript UI                     │
│ (TanStack Router, React Query, Obsidian Dark Glass Design)  │
└──────────────────────────────┬──────────────────────────────┘
                               │ IPC invoke()
┌──────────────────────────────▼──────────────────────────────┐
│ Tauri Desktop Bridge (src-tauri / Rust)                      │
│ - Argument vector validation (no shell string execution)    │
│ - Path resolution (TIMETABLE_PROJECT_PATH / relative fallback)│
└──────────────────────────────┬──────────────────────────────┘
                               │ std::process::Command
┌──────────────────────────────▼──────────────────────────────┐
│ Headless C++ CLI (`timetable_cli`)                           │
│ - Independent build target (no SDL3 or Dear ImGui)          │
│ - Links core scheduler, CSP solver, validator, & BundleStore│
└──────────────────────────────┬──────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────┐
│ Local Filesystem Data (100% Local, No Cloud APIs)           │
│ - data/normalized/dataset.json                              │
│ - data/elective/ (enrollments, bundles, approved bundles)   │
│ - data/timetable.json & timetable_export.pdf                │
└─────────────────────────────────────────────────────────────┘
```

---

## 2. Dual-Mode Operation (Browser Demo vs. Native Desktop)

- **Browser Preview (Lovable / Web Dev Server)**:
  When `window.__TAURI_INTERNALS__` is absent, the frontend automatically selects `demoAdapter`. Every result is tagged with `source: "demo"`, explicit "Demo data" badges appear on pages, and sensitive operations return `integration_pending` with an explanatory notification.
- **Desktop Application (Tauri Runtime)**:
  When running inside the native Tauri shell, `tauriAdapter` is selected. It invokes the desktop bridge commands, calling `timetable_cli` with strict argument vectors and streaming typed JSON back into React Query.

---

## 3. Verified Domain Schemas

The frontend domain types in `src/types/scheduler.ts` mirror the actual C++ domain structures:

### `Course`
- `id`: Unique integer ID (stringified for frontend).
- `code`: Course code (e.g., `"CS6304"`).
- `name`: Course title (e.g., `"Software Engineering"`).
- `type`: Course type (`"Theory"`, `"TheoryIntLab"`, `"Lab"`).
- `theoryHours`: Weekly theory periods.
- `labHours`: Weekly lab periods.
- `requiredRoom`: Facility requirement (`"Classroom"` or `"Ground Lab"`, `"First Lab"`, etc.).

### `Batch`
- `id`: Unique integer batch ID.
- `label`: Section/batch label (e.g., `"N"`, `"P"`, `"Q"`, or composite `"CS6001 - Data Mining"`).
- `semester`: Academic semester number (or `-1` for cross-semester synthetic bundles).
- `studentCount`: Enrolled student count.
- `parentId`: Optional parent batch ID for sub-batches.
- `contributingBatchIds`: Home batch IDs contributing to a synthetic elective batch.

### `Staff`
- `id`: Faculty ID.
- `name`: Faculty name (e.g., `"Dr. Faculty 1"`).

### `Room`
- Classrooms: Index 0 to 4 (Capacity: 60 students).
- Labs: 4 specialized laboratory facilities:
  - Ground Lab (Capacity: 60)
  - First Lab (Capacity: 36)
  - Second Lab (Capacity: 60)
  - Third Lab (Capacity: 60)

### `Slot` & `TimetableSection`
- `day`: 0..4 (Mon..Fri).
- `period`: 0..7.
- `classroom`: Classroom identifier (0..4) when assigned.
- `labRoom`: Laboratory identifier (`"Ground"`, `"First"`, `"Second"`, `"Third"`) when assigned.
- `faculty`: Array of `{ staffId, role }` covering primary, lab faculty, and lab assistant assignments.

### `ValidationReport`
- `valid`: Boolean.
- `collisions`: Array of `CollisionPair` with mapped reason:
  - `"faculty"`: Faculty double-booking across concurrent sessions.
  - `"classroom"`: Room collision across concurrent sessions.
  - `"batch_section"`: Batch concurrent collision.
  - `"multi_period"`: Multi-period block boundary/break violation.
  - `"elective_bundle"`: Concurrent same-slot bundle constraint violation.
  - `"room_suitability"`: Classroom capacity or stability violation.
  - `"student"`: Cross-course student enrollment collision.

---

## 4. Headless CLI Specification (`timetable_cli`)

Located in `timetable-scheduler/src/cli/main_cli.cpp`, built via CMake target `timetable_cli`:

| Command | Arguments | Description | Output Schema |
|---|---|---|---|
| `status` | `[--json]` | Application capabilities & status | `{ mode, connected, version, capabilities: [...] }` |
| `summary` | `--dataset <path>` | Counts of courses, faculty, rooms, batches, sections | `{ courses, faculty, rooms, batches, sections }` |
| `courses` | `--dataset <path>` | List of all course records | `Course[]` |
| `faculty` | `--dataset <path>` | List of all faculty records | `Staff[]` |
| `rooms` | `--dataset <path>` | List of all room facilities | `Room[]` |
| `batches` | `--dataset <path>` | List of all batch records | `Batch[]` |
| `solve` | `--dataset <path> [--data-dir <path>] [--output <path>]` | Runs CSP solver with same-slot bundle constraints | Serialized `Timetable` JSON (exit code 0 on solve, 2 on infeasible) |
| `validate` | `--dataset <path> --timetable <path> [--data-dir <path>]` | Runs independent post-solve validator | `ValidationReport` JSON |
| `export-pdf` | `--dataset <path> --timetable <path> --output <path>` | Generates landscape department PDF | `{ success: true, path: "..." }` |
| `electives-analysis` | `[--data-dir <path>]` | Reads enrollments and computes pairwise overlap | `{ enrollments: [...], pairs: [...] }` |
| `electives-bundles` | `[--data-dir <path>]` | Reads candidate cliques & approved bundles | `CompatBundle[]` |
| `bundle-approve` | `--id <id> [--data-dir <path>]` | Approves bundle and persists state via BundleStore | `CompatBundle` |
| `bundle-revoke` | `--id <id> [--data-dir <path>]` | Revokes bundle and persists state via BundleStore | `CompatBundle` |
| `timetable-load` | `--dataset <path> --timetable <path>` | Loads serialized timetable JSON | `Timetable` JSON |
| `reports-list` | `[--dataset <path>] [--data-dir <path>]` | Available system reports | `ReportEntry[]` |

---

## 5. Verification Checklist

1. **C++ Constraint Suite**: `tests/test_constraints` passes 23/23 tests.
2. **C++ Elective Suite**: `tests/test_elective_analyzer` passes 102/102 tests.
3. **Python Ingest Suite**: `elective_analyzer.py --run-tests` passes 57/57 tests.
4. **Headless Execution**: `timetable_cli` executes without opening SDL3 windows or initializing graphics contexts.
5. **Timetable JSON Roundtrip**: Generates timetable via solver, serializes to JSON, reloads into dataset, validates assignments without data loss.
6. **PDF Generation**: Headless PDF exporter generates multi-batch landscape timetable matching official department specifications.
7. **Frontend Build & Test**: `npm test` passes 28/28 tests; `npm run build` generates SSR and client bundles cleanly.
8. **Tauri Desktop Build**: Native Rust binary compiles cleanly with zero warnings (`src-tauri/target/debug/app`).

---

## 6. Cadence Batch-Focused Timetable Landing View

The timetable interface provides a readable, batch-focused landing view while preserving full access to the institutional overview:

1. **Default Landing State**:
   - Automatically computes the earliest regular academic semester (e.g., `Semester 2`, sorting regular semesters numerically `2, 4, 6`).
   - Selects the first valid batch within that semester naturally sorted (e.g., `Batch N`).
   - Excludes composite cohorts (`semester: -1`) from default initial regular semester selection unless no regular batches exist.

2. **Preferences & State Persistence**:
   - User's explicit selections (`timetableMode`: `"batch"` | `"all"`, `lastSemester`, `lastBatchId`, `includeElectivesInBatch`) are persisted in `localStorage` under `obsidian-glass-preferences`.
   - Clean fallback to earliest regular semester and first batch if saved preference becomes invalid or deleted.

3. **Spacious Multi-Line Card Grid**:
   - Batch View grid allocates `minmax(180px, 1fr)` per day column across 8 periods.
   - Course cards render full course name without truncation, course code, type badge, period length pill, assigned faculty with icon, assigned classroom/lab with map pin, elective cohort badge, and collision badges.
   - Free periods render clean, subtle indicators (`—`) rather than placeholder clutter.

4. **Composite Elective Cohort Integration**:
   - For regular batches, composite elective sessions are dynamically displayed if the selected batch is listed in `contributingBatchIds`.
   - An optional switch (`Include electives (X)`) allows users to toggle composite cohort sessions on/off.
   - Composite cohorts can also be inspected directly in the batch selector under `Elective Cohorts (Cross-Semester)`.

5. **Truthful Validation Partitioning**:
   - Real C++ validator output (`timetable_cli validate`) is partitioned into active batch collisions vs external institutional collisions.
   - Global validation status and total collision count remain prominent in both modes, ensuring zero hidden collisions.

---

## 7. Cross-Platform Desktop Deployment (macOS, Windows, Linux)

1. **Build & stage the `timetable_cli` sidecar** for the target platform:
   - macOS / Linux: `./timetable-scheduler/scripts/prepare_sidecar.sh`
   - Windows (PowerShell): `.\timetable-scheduler\scripts\prepare_sidecar.ps1`
   This compiles `timetable_cli` in Release mode and copies it to `screenshot-perfect/src-tauri/binaries/timetable_cli-<target-triple>[.exe]`.
2. **Build the SPA frontend**:
   - `cd screenshot-perfect && npm run build` emits a static SPA bundle with `index.html` into `dist/client` (configured in `tauri.conf.json` `build.frontendDist`).
3. **Package the desktop installer**:
   - `cd screenshot-perfect && npm run desktop:build` bundles the SPA frontend, `timetable_cli` sidecar (`bundle.externalBin`), Python ingest scripts (`ingest/*.py`), and Excel templates (`templates/*.xlsx`).
4. **Runtime Data Directory**:
   - In dev mode, workspaces live under `timetable-scheduler/data/`.
   - In packaged builds, workspaces live in the OS app data directory (`app_data_dir()`) so installed binaries in `/Applications`, `Program Files`, or `/usr` never require write access to the install directory.
   - End-user machines running Excel ingestion (`normalize.py`, `elective_analyzer.py`) require Python 3 with `openpyxl` (`pip install -r ingest/requirements.txt`) or `TIMETABLE_PYTHON_PATH` set.
