import type {
  ActivityItem,
  ApplicationStatus,
  Batch,
  CompatBundle,
  Course,
  DatasetSummary,
  ElectiveAnalysis,
  ElectiveAnalysisSummary,
  NormalizeResult,
  ReportEntry,
  Room,
  Staff,
  Timetable,
  ValidationReport,
  WorkspaceItem,
  WorkspaceManifest,
} from "@/types/scheduler";
import type { SchedulerService, ServiceResult } from "@/services/scheduler/types";
import { pending } from "@/services/scheduler/types";
import {
  demoBatches,
  demoBundles,
  demoCourses,
  demoEnrollments,
  demoPairs,
  demoRooms,
  demoSections,
  demoStaff,
} from "./dataset";

const delay = <T,>(v: T): Promise<T> => new Promise((r) => setTimeout(() => r(v), 40));
const ok = <T,>(data: T): ServiceResult<T> => ({ status: "success", data, source: "demo" });

let demoActiveWorkspaceId = "default";
const demoWorkspacesList: WorkspaceItem[] = [
  {
    id: "default",
    name: "Existing Timetable",
    createdAt: "2026-10-21T00:00:00Z",
    updatedAt: "2026-10-22T10:46:00Z",
    path: "data",
    status: "ready",
    sourceFiles: {
      curriculumFile: "course_data_template.xlsx",
      electiveFiles: [
        "Business Analytics (1).xlsx",
        "Devops spreadsheetSegregated  (1).xlsx",
        "Digital Marketing (1).xlsx",
        "ImageProcessing (1).xlsx",
        "ResponsibleAI (1).xlsx",
        "SPM_Electives final spreadsheetSegregated  (1).xlsx",
      ],
    },
    stats: {
      coursesCount: 14,
      facultyCount: 27,
      batchesCount: 12,
      sectionsCount: 30,
      roomsCount: 9,
    },
    electiveAnalyzed: true,
    hasApprovedBundles: false,
    timetableGenerated: true,
  },
];

/** Demonstration adapter. Reads only bundled demo data; every operation that would require the C++ engine returns integration_pending. */
export const demoAdapter: SchedulerService = {
  getApplicationStatus: () =>
    delay(ok({
      mode: "demo" as const,
      connected: false,
      version: "0.1.0-browser-preview",
      activeWorkspace: demoActiveWorkspaceId,
      capabilities: [
        { key: "frontend_runtime", label: "Frontend runtime", available: false, note: "Web Browser Preview — run 'npm run desktop' for native Tauri shell" },
        { key: "native_bridge", label: "Native bridge", available: false, note: "Tauri IPC dispatcher unavailable in web browser" },
        { key: "scheduler_executable", label: "C++ scheduler executable", available: false, note: "timetable_cli binary requires native desktop runtime" },
        { key: "scheduler_dir", label: "Configured scheduler directory", available: false, note: "Local filesystem access requires desktop runtime" },
        { key: "dataset", label: "Normalized dataset", available: false, note: "Demo dataset loaded in browser preview" },
        { key: "serialization", label: "Timetable serialization", available: false, note: "JSON roundtrip serializer requires native bridge" },
        { key: "solve", label: "Solver invocation", available: false, note: "CSP solver (solver::solve) requires desktop runtime" },
        { key: "validate", label: "Validation operation", available: false, note: "Post-solve validator requires desktop runtime" },
        { key: "pdf", label: "PDF exporter", available: false, note: "PDFGen landscape exporter requires desktop runtime" },
        { key: "electives", label: "Elective analysis", available: false, note: "Elective overlap analyzer requires desktop runtime" },
        { key: "bundles", label: "Bundle persistence", available: false, note: "BundleStore requires desktop runtime" },
      ],
    })),
  getDatasetSummary: () => {
    if (!demoActiveWorkspaceId || demoWorkspacesList.length === 0) {
      return delay(ok({ courses: 0, faculty: 0, rooms: 0, batches: 0, sections: 0, empty: true } as any));
    }
    return delay(ok({ courses: demoCourses.length, faculty: demoStaff.length, rooms: demoRooms.length, batches: demoBatches.length, sections: demoSections.length }));
  },
  getCourses: () => {
    if (!demoActiveWorkspaceId || demoWorkspacesList.length === 0) return delay(ok([]));
    return delay(ok(demoCourses));
  },
  getFaculty: () => {
    if (!demoActiveWorkspaceId || demoWorkspacesList.length === 0) return delay(ok([]));
    return delay(ok(demoStaff));
  },
  getRooms: () => {
    if (!demoActiveWorkspaceId || demoWorkspacesList.length === 0) return delay(ok([]));
    return delay(ok(demoRooms));
  },
  getBatches: () => {
    if (!demoActiveWorkspaceId || demoWorkspacesList.length === 0) return delay(ok([]));
    return delay(ok(demoBatches));
  },
  getTimetable: () => {
    if (!demoActiveWorkspaceId || demoWorkspacesList.length === 0) {
      return delay(ok({ sections: [], validated: false, empty: true } as any));
    }
    return delay(ok({ sections: demoSections, validated: false }));
  },
  generateTimetable: async () => {
    if (typeof window !== "undefined") {
      const dispatch = (payload: any) =>
        window.dispatchEvent(new CustomEvent("reschedule:progress", { detail: payload }));
      dispatch({ stage: "preparing", title: "Preparing Workspace", description: "Verifying workspace documents and environment...", isSolverRunning: false, elapsedMs: 50 });
      await new Promise((r) => setTimeout(r, 150));
      dispatch({ stage: "loading_constraints", title: "Loading Constraints", description: "Verifying curriculum requirements and approved elective bundles...", isSolverRunning: false, elapsedMs: 200 });
      await new Promise((r) => setTimeout(r, 150));
      dispatch({ stage: "solving", title: "Running C++ CSP Backtracking Solver", description: "Searching conflict-free periods and classrooms...", isSolverRunning: true, elapsedMs: 400 });
      await new Promise((r) => setTimeout(r, 200));
    }
    return delay(pending("Generate timetable", "Generation requires the desktop runtime connected to the C++ solver."));
  },
  validateTimetable: () => delay(pending("Validate timetable", "Validation requires the desktop runtime connected to the C++ validator.")),
  getElectiveAnalysis: () => {
    const activeWs = demoWorkspacesList.find((w) => w.id === demoActiveWorkspaceId);
    if (!activeWs || !activeWs.electiveAnalyzed || !activeWs.sourceFiles.electiveFiles || activeWs.sourceFiles.electiveFiles.length === 0) {
      return delay({
        status: "failed",
        operation: "getElectiveAnalysis",
        message: "Failed to load elective analysis: Could not load course_enrollments.json. Run the elective analyzer first.",
      });
    }
    return delay(ok({ enrollments: demoEnrollments, pairs: demoPairs }));
  },
  getCompatibleBundles: () => {
    if (!demoActiveWorkspaceId || demoWorkspacesList.length === 0) return delay(ok([]));
    return delay(ok(demoBundles));
  },
  approveBundle: () => delay(pending("Approve bundle", "Bundle approval needs the BundleStore bridge in the desktop app.")),
  revokeBundle: () => delay(pending("Revoke bundle", "Bundle revocation needs the BundleStore bridge in the desktop app.")),
  getReports: () => {
    if (!demoActiveWorkspaceId || demoWorkspacesList.length === 0) return delay(ok([]));
    return delay(ok([
      { id: "summary", title: "Timetable summary", description: "Sections, slots and periods used", source: "demo" as const, status: "available" as const,
        rows: [{ label: "Sections", value: String(demoSections.length) }, { label: "Scheduled slots", value: String(demoSections.reduce((n, s) => n + s.slots.length, 0)) }, { label: "Validated", value: "No" }] },
      { id: "allocation", title: "Course & faculty allocation", description: "Sections per faculty member", source: "demo" as const, status: "available" as const,
        rows: demoStaff.map((st) => ({ label: st.name, value: `${demoSections.filter((s) => s.faculty.some((f) => f.staffId === st.id)).length} sections` })) },
      { id: "validation", title: "Validation report", description: "Collisions and constraint checks", source: "demo" as const, status: "integration_pending" as const },
      { id: "electives", title: "Elective compatibility report", description: "Candidate bundles and shared enrollment", source: "demo" as const, status: "available" as const,
        rows: [{ label: "Enrolled electives", value: String(demoEnrollments.length) }, { label: "Candidate bundles", value: String(demoBundles.length) }] },
    ]));
  },
  exportTimetablePdf: (_targetPath?: string) => delay(pending("Export timetable PDF", "PDF export requires the desktop runtime and C++ PDF generator.")),
  showSavePdfDialog: async () => null,
  showSaveExcelDialog: async () => null,
  showSaveReportDialog: async () => null,
  saveDiagnosticReport: async (_reportText: string, defaultFilename?: string) => {
    const fileName = defaultFilename || `TimetableScheduler_Diagnostic_Report_${new Date().toISOString().slice(0, 10)}.txt`;
    return delay(ok({
      path: `/mock/downloads/${fileName}`,
      fileName,
      cancelled: false,
    }));
  },
  downloadTemplate: async (templateType: "course" | "elective") => {
    const fileName =
      templateType === "course"
        ? "Timetable_Scheduler_Course_Template.xlsx"
        : "Timetable_Scheduler_Elective_Enrollment_Template.xlsx";
    const fileUrl = `/templates/${fileName}`;

    if (typeof window !== "undefined" && typeof document !== "undefined") {
      try {
        const anchor = document.createElement("a");
        anchor.href = fileUrl;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        return ok({ fileName });
      } catch (e) {
        return {
          status: "failed",
          operation: "downloadTemplate",
          message: String(e),
        };
      }
    }
    return ok({ fileName });
  },
  backupWorkspaces: async () => delay(pending("Back up workspaces", "Backups require the desktop app.")),
  restoreWorkspaces: async (_content: string) => delay(pending("Restore workspaces", "Restoring a backup requires the desktop app.")),
  revealInFinder: async () => {},
  validateCandidateTimetable: (_candidate: Timetable) =>
    delay(pending("Validate candidate timetable", "Interactive rescheduling requires desktop Tauri runtime with native C++ validator.")),
  saveTimetable: (_timetable: Timetable) =>
    delay(pending("Save timetable", "Timetable persistence requires desktop Tauri runtime.")),
  setApprovedBundles: (_bundles: string[][]) =>
    delay(ok({ success: true, count: _bundles.length })),
  getRecentActivity: () =>
    delay(ok([
      { id: "1", at: "Initial state", text: "Demonstration dataset loaded (browser preview)" },
    ])),

  // Workspace commands
  listWorkspaces: () =>
    delay(ok({ activeWorkspaceId: demoActiveWorkspaceId, workspaces: [...demoWorkspacesList] })),
  getActiveWorkspace: () => {
    if (!demoActiveWorkspaceId) {
      return delay(ok(null as any));
    }
    const ws = demoWorkspacesList.find((w) => w.id === demoActiveWorkspaceId) ?? null;
    return delay(ok(ws as any));
  },
  setActiveWorkspace: (workspaceId: string) => {
    const ws = demoWorkspacesList.find((w) => w.id === workspaceId);
    if (!ws) {
      return delay({ status: "failed", message: `Workspace '${workspaceId}' not found`, operation: "setActiveWorkspace" });
    }
    demoActiveWorkspaceId = workspaceId;
    return delay(ok(ws));
  },
  createWorkspace: (name: string) => {
    const id = `ws_${Date.now()}`;
    const newWs: WorkspaceItem = {
      id,
      name: name.trim() || "Untitled Workspace",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      path: `data/workspaces/${id}`,
      status: "pending_import",
      sourceFiles: { electiveFiles: [] },
      electiveAnalyzed: false,
      hasApprovedBundles: false,
      timetableGenerated: false,
    };
    demoWorkspacesList.push(newWs);
    return delay(ok(newWs));
  },
  deleteWorkspace: (workspaceId: string) => {
    const idx = demoWorkspacesList.findIndex((w) => w.id === workspaceId);
    if (idx === -1) {
      return delay({
        status: "failed",
        message: `Workspace '${workspaceId}' not found`,
        operation: "deleteWorkspace",
      });
    }
    demoWorkspacesList.splice(idx, 1);
    if (demoActiveWorkspaceId === workspaceId) {
      demoActiveWorkspaceId = "";
    }
    return delay(
      ok({
        success: true,
        deletedWorkspaceId: workspaceId,
        activeWorkspaceId: demoActiveWorkspaceId,
      })
    );
  },
  uploadWorkspaceFile: ({ workspaceId, role, fileName }) => {
    const ws = demoWorkspacesList.find((w) => w.id === workspaceId);
    if (ws) {
      if (role === "curriculum") {
        ws.sourceFiles.curriculumFile = fileName;
        ws.status = "curriculum_imported";
        ws.stats = null as any;
        ws.timetableGenerated = false;
      } else {
        ws.sourceFiles.electiveFiles = ws.sourceFiles.electiveFiles || [];
        if (!ws.sourceFiles.electiveFiles.includes(fileName)) {
          ws.sourceFiles.electiveFiles.push(fileName);
        }
        ws.electiveAnalyzed = false;
      }
    }
    return delay(ok({ fileName, path: `data/workspaces/${workspaceId}/raw/${fileName}`, size: 12450 }));
  },
  removeWorkspaceFile: ({ workspaceId, role, fileName }) => {
    const ws = demoWorkspacesList.find((w) => w.id === workspaceId);
    if (ws) {
      if (role === "elective" && ws.sourceFiles.electiveFiles) {
        ws.sourceFiles.electiveFiles = ws.sourceFiles.electiveFiles.filter((f) => f !== fileName);
        ws.electiveAnalyzed = false;
        if (ws.stats) {
          ws.stats.electiveCoursesCount = 0;
          ws.stats.electiveStudentCount = 0;
        }
      } else if (role === "curriculum") {
        delete ws.sourceFiles.curriculumFile;
        ws.status = "empty";
        ws.stats = null as any;
        ws.timetableGenerated = false;
      }
    }
    return delay(ok({ success: true, fileName }));
  },
  normalizeCurriculum: ({ workspaceId }) => {
    const ws = demoWorkspacesList.find((w) => w.id === workspaceId);
    if (ws) {
      ws.status = "ready";
      ws.stats = {
        coursesCount: 14,
        facultyCount: 27,
        batchesCount: 12,
        sectionsCount: 30,
        roomsCount: 9,
      };
    }
    const result: NormalizeResult = {
      success: true,
      courses: 14,
      staff: 27,
      batches: 12,
      offerings: 30,
      classroomCount: 5,
      warnings: ["3 rows skipped due to missing elective registrations"],
    };
    return delay(ok(result));
  },
  analyzeWorkspaceElectives: ({ workspaceId }) => {
    const ws = demoWorkspacesList.find((w) => w.id === workspaceId);
    if (ws) {
      ws.electiveAnalyzed = true;
      if (ws.stats) {
        ws.stats.electiveCoursesCount = 6;
        ws.stats.electiveStudentCount = 958;
      }
    }
    const result: ElectiveAnalysisSummary = {
      success: true,
      courses: 6,
      totalStudents: 958,
      safePairs: 35,
      conflictPairs: 31,
      unknownPairs: 0,
      candidateBundles: 7,
      qualityBreakdown: { good: 5, partial: 1, poor: 0 },
    };
    return delay(ok(result));
  },
  generateWorkspaceTimetable: async ({ workspaceId }) => {
    if (typeof window !== "undefined") {
      const dispatch = (payload: any) =>
        window.dispatchEvent(new CustomEvent("reschedule:progress", { detail: payload }));
      dispatch({ stage: "preparing", title: "Preparing scheduling data", description: "Verifying workspace documents and environment...", isSolverRunning: false, elapsedMs: 50 });
      await new Promise((r) => setTimeout(r, 120));
      dispatch({ stage: "loading_constraints", title: "Loading curriculum & approved bundles", description: "Verifying curriculum requirements and approved elective bundles...", isSolverRunning: false, elapsedMs: 180 });
      await new Promise((r) => setTimeout(r, 120));
      dispatch({ stage: "solving", title: "Running the scheduling engine", description: "Searching conflict-free periods and classrooms...", isSolverRunning: true, elapsedMs: 350 });
      await new Promise((r) => setTimeout(r, 200));
      dispatch({ stage: "validating", title: "Validating timetable constraints", description: "Verifying section assignments, room capacities, and elective compatibility...", isSolverRunning: false, elapsedMs: 450 });
      await new Promise((r) => setTimeout(r, 100));
      dispatch({ stage: "completed", title: "Finalizing timetable", description: "Timetable generated and verified successfully.", isSolverRunning: false, elapsedMs: 550 });
    }
    const ws = demoWorkspacesList.find((w) => w.id === workspaceId);
    if (ws) {
      ws.timetableGenerated = true;
    }
    return delay(ok({ sections: demoSections, validated: true }));
  },
  validateWorkspaceTimetable: () =>
    delay(ok({ valid: true, collisions: [], bundleViolations: [] })),
  exportWorkspacePdf: ({ workspaceId }) =>
    delay(ok({ path: `data/workspaces/${workspaceId}/timetable_export.pdf` })),
  getWorkspaceCompatibleBundles: () =>
    delay(ok(demoBundles)),
  approveWorkspaceBundle: ({ bundleId }) => {
    const b = demoBundles.find((x) => x.id === bundleId) || demoBundles[0]!;
    return delay(ok({ ...b, status: "approved" as const, approvedAt: new Date().toISOString() }));
  },
  revokeWorkspaceBundle: ({ bundleId }) => {
    const b = demoBundles.find((x) => x.id === bundleId) || demoBundles[0]!;
    return delay(ok({ ...b, status: "candidate" as const, approvedAt: undefined }));
  },
  updateRoomConfiguration: async ({ rooms, classroomCount, classroomCapacity }) => {
    if (rooms && rooms.length > 0) {
      demoRooms.length = 0;
      demoRooms.push(...rooms);
      return delay(ok({ success: true, rooms }));
    }
    const count = classroomCount ?? 5;
    const cap = classroomCapacity ?? 80;
    demoRooms.length = 0;
    for (let i = 0; i < count; i++) {
      demoRooms.push({ id: `Classroom ${i}`, kind: "classroom", capacity: cap, available: true, source: "default" });
    }
    demoRooms.push(
      { id: "Ground Lab", kind: "lab", labType: "Ground", capacity: 60, available: true, source: "source" },
      { id: "First Lab", kind: "lab", labType: "First", capacity: 36, available: true, source: "source" },
      { id: "Second Lab", kind: "lab", labType: "Second", capacity: 60, available: true, source: "source" },
      { id: "Third Lab", kind: "lab", labType: "Third", capacity: 60, available: true, source: "source" },
    );
    return delay(ok({ classroomCount: count, classroomCapacity: cap }));
  },
};
