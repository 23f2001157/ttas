import { invoke } from "@tauri-apps/api/core";
import type {
  ActivityItem,
  ApplicationStatus,
  Batch,
  CompatBundle,
  Course,
  DatasetSummary,
  ElectiveAnalysis,
  ReportEntry,
  Room,
  Staff,
  Timetable,
  ValidationReport,
} from "@/types/scheduler";
import type { DataSource, SchedulerService, ServiceResult } from "@/services/scheduler/types";
import { pending } from "@/services/scheduler/types";
import { bridgeCommands } from "./bridge-commands";

function hasTauri(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    (window as any).isTauri ||
    "__TAURI_INTERNALS__" in window ||
    "__TAURI__" in window
  );
}

async function callBridge<T>(
  methodName: keyof SchedulerService,
  args: Record<string, unknown> = {},
  source: DataSource = "solver",
): Promise<ServiceResult<T>> {
  const meta = bridgeCommands[methodName];
  if (!meta) {
    return { status: "failed", message: `Unknown bridge command for ${String(methodName)}`, operation: String(methodName) };
  }

  if (!hasTauri()) {
    return pending<T>(
      String(methodName),
      `Bridge command "${meta.command}" is not available outside the desktop runtime.`,
    );
  }

  try {
    const data = await invoke<T>(meta.command, args);
    return { status: "success", data, source };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[bridge-error] ${meta.command} failed:`, message);
    return { status: "failed", message, operation: String(methodName) };
  }
}

export const tauriAdapter: SchedulerService = {
  getApplicationStatus: () => callBridge<ApplicationStatus>("getApplicationStatus", {}, "solver"),
  getDatasetSummary: () => callBridge<DatasetSummary>("getDatasetSummary", {}, "file"),
  getCourses: () => callBridge<Course[]>("getCourses", {}, "file"),
  getFaculty: () => callBridge<Staff[]>("getFaculty", {}, "file"),
  getRooms: () => callBridge<Room[]>("getRooms", {}, "file"),
  getBatches: () => callBridge<Batch[]>("getBatches", {}, "file"),
  getTimetable: () => callBridge<Timetable>("getTimetable", {}, "solver"),
  generateTimetable: () => callBridge<Timetable>("generateTimetable", {}, "solver"),
  validateTimetable: () => callBridge<ValidationReport>("validateTimetable", {}, "solver"),
  getElectiveAnalysis: () => callBridge<ElectiveAnalysis>("getElectiveAnalysis", {}, "file"),
  getCompatibleBundles: () => callBridge<CompatBundle[]>("getCompatibleBundles", {}, "file"),
  approveBundle: (id: string) => callBridge<CompatBundle>("approveBundle", { id }, "file"),
  revokeBundle: (id: string) => callBridge<CompatBundle>("revokeBundle", { id }, "file"),
  getReports: () => callBridge<ReportEntry[]>("getReports", {}, "solver"),
  exportTimetablePdf: (targetPath?: string) => callBridge<{ path: string }>("exportTimetablePdf", { targetPath }, "solver"),
  showSavePdfDialog: async (defaultFilename?: string) => {
    if (!hasTauri()) return null;
    try {
      return await invoke<string | null>("show_save_pdf_dialog", { defaultFilename });
    } catch (e) {
      console.error("[bridge-error] show_save_pdf_dialog failed:", e);
      return null;
    }
  },
  showSaveExcelDialog: async (defaultFilename?: string) => {
    if (!hasTauri()) return null;
    try {
      return await invoke<string | null>("show_save_excel_dialog", { defaultFilename });
    } catch (e) {
      console.error("[bridge-error] show_save_excel_dialog failed:", e);
      return null;
    }
  },
  showSaveReportDialog: async (defaultFilename?: string) => {
    if (!hasTauri()) return null;
    try {
      return await invoke<string | null>("show_save_report_dialog", { defaultFilename });
    } catch (e) {
      console.error("[bridge-error] show_save_report_dialog failed:", e);
      return null;
    }
  },
  saveDiagnosticReport: async (reportText: string, defaultFilename?: string, targetPath?: string) => {
    if (!hasTauri()) {
      return pending("saveDiagnosticReport", "Tauri desktop runtime is not connected.");
    }
    const defaultName = defaultFilename || `TimetableScheduler_Diagnostic_Report_${new Date().toISOString().slice(0, 10)}.txt`;
    try {
      let dest = targetPath;
      if (!dest) {
        const chosen = await invoke<string | null>("show_save_report_dialog", { defaultFilename: defaultName });
        if (!chosen) {
          return {
            status: "success",
            source: "file",
            data: { fileName: defaultName, cancelled: true },
          };
        }
        dest = chosen;
      }
      await invoke<{ success: boolean; path: string }>("save_text_file", {
        targetPath: dest,
        content: reportText,
      });
      return {
        status: "success",
        source: "file",
        data: {
          path: dest,
          fileName: dest.split(/[/\\]/).pop() || defaultName,
          cancelled: false,
        },
      };
    } catch (e) {
      console.error("[bridge-error] saveDiagnosticReport failed:", e);
      return {
        status: "failed",
        operation: "saveDiagnosticReport",
        message: String(e),
      };
    }
  },
  backupWorkspaces: async () => {
    if (!hasTauri()) {
      return pending("backupWorkspaces", "Backups require the desktop app.");
    }
    const defaultName = `TimetableScheduler_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    try {
      const chosen = await invoke<string | null>("show_save_report_dialog", { defaultFilename: defaultName });
      if (!chosen) {
        return { status: "success", source: "file", data: { fileName: defaultName, cancelled: true } };
      }
      const res = await invoke<{ path: string; workspaceCount: number }>("workspaces_backup", { targetPath: chosen });
      return {
        status: "success",
        source: "file",
        data: {
          path: res.path,
          fileName: res.path.split(/[/\\]/).pop() || defaultName,
          workspaceCount: res.workspaceCount,
          cancelled: false,
        },
      };
    } catch (e) {
      console.error("[bridge-error] backupWorkspaces failed:", e);
      return { status: "failed", operation: "backupWorkspaces", message: String(e) };
    }
  },
  restoreWorkspaces: (content: string) => callBridge("restoreWorkspaces", { content }, "file"),
  downloadTemplate: async (templateType: "course" | "elective", targetPath?: string) => {
    if (!hasTauri()) {
      return pending("downloadTemplate", "Tauri desktop runtime is not connected.");
    }
    const defaultName = templateType === "course" ? "Timetable_Scheduler_Course_Template.xlsx" : "Timetable_Scheduler_Elective_Enrollment_Template.xlsx";
    try {
      let dest = targetPath;
      if (!dest) {
        const chosen = await invoke<string | null>("show_save_excel_dialog", { defaultFilename: defaultName });
        if (!chosen) {
          return {
            status: "success",
            source: "file",
            data: { fileName: defaultName },
          };
        }
        dest = chosen;
      }
      const res = await invoke<{ success: boolean; path: string; templateType: string }>("export_template", {
        templateType,
        targetPath: dest,
      });
      return {
        status: "success",
        source: "file",
        data: {
          path: res.path,
          fileName: dest.split(/[/\\]/).pop() || defaultName,
        },
      };
    } catch (e) {
      console.error("[bridge-error] downloadTemplate failed:", e);
      return {
        status: "failed",
        operation: "downloadTemplate",
        message: String(e),
      };
    }
  },
  revealInFinder: async (path: string) => {
    if (!hasTauri()) return;
    try {
      await invoke("reveal_in_finder", { path });
    } catch (e) {
      console.error("[bridge-error] reveal_in_finder failed:", e);
    }
  },
  getRecentActivity: () => callBridge<ActivityItem[]>("getRecentActivity", {}, "solver"),
  validateCandidateTimetable: (candidate: Timetable) =>
    callBridge<ValidationReport>("validateCandidateTimetable", { candidate }, "solver"),
  saveTimetable: (timetable: Timetable) =>
    callBridge<Timetable>("saveTimetable", { timetable }, "solver"),
  setApprovedBundles: (bundles: string[][]) =>
    callBridge<{ success: boolean; count: number }>("setApprovedBundles", { bundles }, "file"),

  // Workspace commands
  listWorkspaces: () => callBridge("listWorkspaces", {}, "file"),
  getActiveWorkspace: () => callBridge("getActiveWorkspace", {}, "file"),
  setActiveWorkspace: (workspaceId: string) => callBridge("setActiveWorkspace", { workspaceId }, "file"),
  createWorkspace: (name: string) => callBridge("createWorkspace", { name }, "file"),
  deleteWorkspace: (workspaceId: string) => callBridge("deleteWorkspace", { workspaceId }, "file"),
  uploadWorkspaceFile: (args) => callBridge("uploadWorkspaceFile", {
    workspaceId: args.workspaceId,
    role: args.role,
    fileName: args.fileName,
    bytes: args.bytes,
    sourcePath: args.sourcePath,
  }, "file"),
  removeWorkspaceFile: (args) => callBridge("removeWorkspaceFile", {
    workspaceId: args.workspaceId,
    role: args.role,
    fileName: args.fileName,
  }, "file"),
  normalizeCurriculum: (args) => callBridge("normalizeCurriculum", {
    workspaceId: args.workspaceId,
    curriculumFile: args.curriculumFile,
  }, "solver"),
  analyzeWorkspaceElectives: (args) => callBridge("analyzeWorkspaceElectives", {
    workspaceId: args.workspaceId,
  }, "solver"),
  generateWorkspaceTimetable: (args) => callBridge("generateWorkspaceTimetable", {
    workspaceId: args.workspaceId,
  }, "solver"),
  validateWorkspaceTimetable: (args) => callBridge("validateWorkspaceTimetable", {
    workspaceId: args.workspaceId,
  }, "solver"),
  exportWorkspacePdf: (args) => callBridge("exportWorkspacePdf", {
    workspaceId: args.workspaceId,
  }, "solver"),
  getWorkspaceCompatibleBundles: (args) => callBridge("getWorkspaceCompatibleBundles", {
    workspaceId: args.workspaceId,
  }, "file"),
  approveWorkspaceBundle: (args) => callBridge("approveWorkspaceBundle", {
    workspaceId: args.workspaceId,
    id: args.bundleId,
  }, "file"),
  revokeWorkspaceBundle: (args) => callBridge("revokeWorkspaceBundle", {
    workspaceId: args.workspaceId,
    id: args.bundleId,
  }, "file"),
  updateRoomConfiguration: (args) => callBridge("updateRoomConfiguration", {
    workspaceId: args.workspaceId ?? null,
    rooms: args.rooms ?? null,
    classroomCount: args.classroomCount ?? null,
    classroomCapacity: args.classroomCapacity ?? null,
  }, "file"),
};
