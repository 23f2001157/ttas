/**
 * Verified Tauri desktop bridge command mapping connecting to timetable_cli.
 * All commands are verified against timetable-scheduler/src/cli/main_cli.cpp.
 */
import type { SchedulerService } from "@/services/scheduler/types";

export interface BridgeCommand {
  command: string;
  cliOperation?: string;
  implemented: boolean;
  notes: string;
}

export const bridgeCommands: Record<keyof SchedulerService, BridgeCommand> = {
  getApplicationStatus: { command: "app_status", cliOperation: "status", implemented: true, notes: "Reports desktop bridge + CLI connection and engine capabilities." },
  getDatasetSummary: { command: "dataset_summary", cliOperation: "summary", implemented: true, notes: "Real entity counts backed by io::loadDataset()." },
  getCourses: { command: "dataset_courses", cliOperation: "courses", implemented: true, notes: "Real courses from normalized dataset.json." },
  getFaculty: { command: "dataset_staff", cliOperation: "faculty", implemented: true, notes: "Real faculty from normalized dataset.json." },
  getRooms: { command: "dataset_rooms", cliOperation: "rooms", implemented: true, notes: "Classroom 0..4 (cap 80) + 4 specialized lab facilities." },
  getBatches: { command: "dataset_batches", cliOperation: "batches", implemented: true, notes: "Real batch records and composite elective batches." },
  getTimetable: { command: "timetable_load", cliOperation: "timetable-load", implemented: true, notes: "Loads serialized timetable JSON populated into dataset." },
  generateTimetable: { command: "timetable_solve", cliOperation: "solve", implemented: true, notes: "Headless solver::solve() with same-slot bundle constraints." },
  validateTimetable: { command: "timetable_validate", cliOperation: "validate", implemented: true, notes: "Independent post-solve validator::validateTimetable()." },
  getElectiveAnalysis: { command: "electives_analysis", cliOperation: "electives-analysis", implemented: true, notes: "Course enrollments and pairwise overlap analysis." },
  getCompatibleBundles: { command: "electives_bundles", cliOperation: "electives-bundles", implemented: true, notes: "Candidate maximal cliques and approved bundles via BundleStore." },
  approveBundle: { command: "bundle_approve", cliOperation: "bundle-approve", implemented: true, notes: "Persists approved bundle via BundleStore." },
  revokeBundle: { command: "bundle_revoke", cliOperation: "bundle-revoke", implemented: true, notes: "Revokes bundle approval via BundleStore." },
  getReports: { command: "reports_list", cliOperation: "reports-list", implemented: true, notes: "Lists CSV and PDF reports with solver summaries." },
  exportTimetablePdf: { command: "timetable_export_pdf", cliOperation: "export-pdf", implemented: true, notes: "Official landscape department timetable via io::exportTimetablePdf()." },
  showSavePdfDialog: { command: "show_save_pdf_dialog", implemented: true, notes: "Native macOS NSSavePanel for choosing PDF destination." },
  showSaveExcelDialog: { command: "show_save_excel_dialog", implemented: true, notes: "Native macOS NSSavePanel for choosing Excel template destination." },
  showSaveReportDialog: { command: "show_save_report_dialog", implemented: true, notes: "Native macOS NSSavePanel for choosing Diagnostic Report destination." },
  saveDiagnosticReport: { command: "save_text_file", implemented: true, notes: "Saves generated system diagnostic report to selected path." },
  backupWorkspaces: { command: "workspaces_backup", implemented: true, notes: "Writes all workspaces into one backup file chosen by the user." },
  restoreWorkspaces: { command: "workspaces_restore", implemented: true, notes: "Restores workspaces from a backup file as new workspaces (no overwrite)." },
  downloadTemplate: { command: "export_template", implemented: true, notes: "Downloads/exports genuine Excel template for courses or electives." },
  revealInFinder: { command: "reveal_in_finder", implemented: true, notes: "Reveals file in Finder via open -R." },
  getRecentActivity: { command: "activity_log", implemented: true, notes: "Bridge activity log." },
  validateCandidateTimetable: { command: "timetable_validate_candidate", cliOperation: "validate", implemented: true, notes: "Validates a candidate timetable JSON independently via validator::validateTimetable()." },
  saveTimetable: { command: "timetable_save", implemented: true, notes: "Persists validated timetable JSON to active workspace timetable.json." },
  setApprovedBundles: { command: "set_approved_bundles", implemented: true, notes: "Persists user-selected same-slot bundle groups to approved_course_bundles.json." },

  // Workspace commands
  listWorkspaces: { command: "workspace_list", implemented: true, notes: "Enumerates saved workspaces and active workspace ID." },
  getActiveWorkspace: { command: "workspace_get_active", implemented: true, notes: "Fetches active workspace metadata." },
  setActiveWorkspace: { command: "workspace_set_active", implemented: true, notes: "Switches active workspace reference safely." },
  createWorkspace: { command: "workspace_create", implemented: true, notes: "Initializes new isolated workspace staging directory." },
  deleteWorkspace: { command: "workspace_delete", implemented: true, notes: "Safely removes workspace directory, updates manifest, and falls back active workspace." },
  uploadWorkspaceFile: { command: "workspace_upload_file", implemented: true, notes: "Uploads raw workbook to workspace directory." },
  removeWorkspaceFile: { command: "workspace_remove_file", implemented: true, notes: "Removes a source file from workspace directory and invalidates stale analysis." },
  normalizeCurriculum: { command: "workspace_normalize", implemented: true, notes: "Runs normalize.py on workspace workbook producing dataset.json." },
  analyzeWorkspaceElectives: { command: "workspace_analyze_electives", implemented: true, notes: "Runs elective_analyzer.py on workspace raw files." },
  generateWorkspaceTimetable: { command: "workspace_solve", cliOperation: "solve", implemented: true, notes: "Runs CSP solver with workspace dataset and bundles." },
  validateWorkspaceTimetable: { command: "workspace_validate", cliOperation: "validate", implemented: true, notes: "Runs validator on workspace timetable." },
  exportWorkspacePdf: { command: "workspace_export_pdf", cliOperation: "export-pdf", implemented: true, notes: "Exports PDF timetable for workspace." },
  getWorkspaceCompatibleBundles: { command: "workspace_bundles", cliOperation: "electives-bundles", implemented: true, notes: "Fetches candidate bundles for workspace." },
  approveWorkspaceBundle: { command: "workspace_bundle_approve", cliOperation: "bundle-approve", implemented: true, notes: "Approves bundle for workspace." },
  revokeWorkspaceBundle: { command: "workspace_bundle_revoke", cliOperation: "bundle-revoke", implemented: true, notes: "Revokes bundle for workspace." },
  updateRoomConfiguration: { command: "workspace_update_room_config", implemented: true, notes: "Updates classroom capacity and count in dataset.json." },
};

/** Proposed timetable_cli I/O shapes (structured file exchange). UNVERIFIED drafts. */
export interface ProposedSolveInput { datasetPath: string; bundlesPath?: string; outputPath: string }
export interface ProposedSolveOutput { ok: boolean; timetablePath?: string; error?: string }
export interface ProposedValidateInput { datasetPath: string; timetablePath: string }
export interface ProposedExportInput { timetablePath: string; outputPdfPath: string }
