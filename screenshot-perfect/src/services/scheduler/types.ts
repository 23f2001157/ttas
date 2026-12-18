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

export type DataSource = "demo" | "file" | "solver";

export type ServiceResult<T> =
  | { status: "success"; data: T; source: DataSource }
  | { status: "integration_pending"; message: string; operation: string }
  | { status: "failed"; message: string; operation: string };

/**
 * Frontend-facing scheduler contract. These are proposed method names, not
 * claims that matching Tauri commands or C++ CLI operations exist.
 */
export interface SchedulerService {
  getApplicationStatus(): Promise<ServiceResult<ApplicationStatus>>;
  getDatasetSummary(): Promise<ServiceResult<DatasetSummary>>;
  getCourses(): Promise<ServiceResult<Course[]>>;
  getFaculty(): Promise<ServiceResult<Staff[]>>;
  getRooms(): Promise<ServiceResult<Room[]>>;
  getBatches(): Promise<ServiceResult<Batch[]>>;
  getTimetable(): Promise<ServiceResult<Timetable>>;
  generateTimetable(): Promise<ServiceResult<Timetable>>;
  validateTimetable(): Promise<ServiceResult<ValidationReport>>;
  getElectiveAnalysis(): Promise<ServiceResult<ElectiveAnalysis>>;
  getCompatibleBundles(): Promise<ServiceResult<CompatBundle[]>>;
  approveBundle(id: string): Promise<ServiceResult<CompatBundle>>;
  revokeBundle(id: string): Promise<ServiceResult<CompatBundle>>;
  getReports(): Promise<ServiceResult<ReportEntry[]>>;
  exportTimetablePdf(targetPath?: string): Promise<ServiceResult<{ path: string }>>;
  showSavePdfDialog?(defaultFilename?: string): Promise<string | null>;
  showSaveExcelDialog?(defaultFilename?: string): Promise<string | null>;
  showSaveReportDialog?(defaultFilename?: string): Promise<string | null>;
  saveDiagnosticReport?(
    reportText: string,
    defaultFilename?: string,
    targetPath?: string
  ): Promise<ServiceResult<{ path?: string; fileName: string; cancelled?: boolean }>>;
  downloadTemplate?(
    templateType: "course" | "elective",
    targetPath?: string
  ): Promise<ServiceResult<{ path?: string; fileName: string }>>;
  /** Saves every workspace (sources, datasets, timetables) into one portable backup file. */
  backupWorkspaces?(): Promise<ServiceResult<{ path?: string; fileName: string; workspaceCount?: number; cancelled?: boolean }>>;
  /** Restores workspaces from backup file text as new workspaces; never overwrites existing ones. */
  restoreWorkspaces?(content: string): Promise<ServiceResult<{ restoredCount: number; names: string[] }>>;
  revealInFinder?(path: string): Promise<void>;
  getRecentActivity(): Promise<ServiceResult<ActivityItem[]>>;
  validateCandidateTimetable(candidate: Timetable): Promise<ServiceResult<ValidationReport>>;
  saveTimetable(timetable: Timetable): Promise<ServiceResult<Timetable>>;
  setApprovedBundles(bundles: string[][]): Promise<ServiceResult<{ success: boolean; count: number }>>;
  updateRoomConfiguration(args: {
    workspaceId?: string;
    rooms?: Room[];
    classroomCount?: number;
    classroomCapacity?: number;
  }): Promise<ServiceResult<{ success?: boolean; rooms?: Room[]; classroomCount?: number; classroomCapacity?: number }>>;

  // Workspace & Wizard Operations
  listWorkspaces(): Promise<ServiceResult<WorkspaceManifest>>;
  getActiveWorkspace(): Promise<ServiceResult<WorkspaceItem | null>>;
  setActiveWorkspace(workspaceId: string): Promise<ServiceResult<WorkspaceItem>>;
  createWorkspace(name: string): Promise<ServiceResult<WorkspaceItem>>;
  deleteWorkspace(workspaceId: string): Promise<ServiceResult<{ success: boolean; deletedWorkspaceId: string; activeWorkspaceId: string }>>;
  uploadWorkspaceFile(args: {
    workspaceId: string;
    role: "curriculum" | "elective";
    fileName: string;
    bytes?: number[];
    sourcePath?: string;
  }): Promise<ServiceResult<{ fileName: string; path: string; size: number }>>;
  removeWorkspaceFile(args: {
    workspaceId: string;
    role: "curriculum" | "elective";
    fileName: string;
  }): Promise<ServiceResult<{ success: boolean; fileName: string }>>;
  normalizeCurriculum(args: {
    workspaceId: string;
    curriculumFile: string;
  }): Promise<ServiceResult<NormalizeResult>>;
  analyzeWorkspaceElectives(args: {
    workspaceId: string;
  }): Promise<ServiceResult<ElectiveAnalysisSummary>>;
  generateWorkspaceTimetable(args: {
    workspaceId: string;
  }): Promise<ServiceResult<Timetable>>;
  validateWorkspaceTimetable(args: {
    workspaceId: string;
  }): Promise<ServiceResult<ValidationReport>>;
  exportWorkspacePdf(args: {
    workspaceId: string;
  }): Promise<ServiceResult<{ path: string }>>;
  getWorkspaceCompatibleBundles(args: {
    workspaceId: string;
  }): Promise<ServiceResult<CompatBundle[]>>;
  approveWorkspaceBundle(args: {
    workspaceId: string;
    bundleId: string;
  }): Promise<ServiceResult<CompatBundle>>;
  revokeWorkspaceBundle(args: {
    workspaceId: string;
    bundleId: string;
  }): Promise<ServiceResult<CompatBundle>>;
}

export function pending<T>(operation: string, message?: string): ServiceResult<T> {
  return {
    status: "integration_pending",
    operation,
    message:
      message ??
      `"${operation}" requires the local C++ scheduler bridge, which is not connected yet. Nothing was run or saved.`,
  };
}
