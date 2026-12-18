/**
 * Frontend mirrors of the C++ scheduler data model, as described by the
 * Antigravity repository audit. Fields marked "VERIFY" must be checked against
 * the actual C++ / JSON source before relying on them. Do not add invented fields.
 */

export type Day = 0 | 1 | 2 | 3 | 4; // Mon..Fri (audit baseline)
export type Period = number; // 0..7 (audit baseline)

export type CourseType = "lecture" | "lab" | "theory" | "TheoryIntLab" | string;

export interface Course {
  id: string;
  code: string;
  name: string;
  type: CourseType;
  theoryHours: number;
  labHours: number;
  requiredRoom?: string; // VERIFY: room type identifier vs specific room
}

export interface Slot {
  day: Day;
  period: Period;
  labRoom?: string | undefined;
  classroom?: string | undefined;
  isLab?: boolean | undefined;
  blockIndex?: number | undefined;
  periodOffset?: number | undefined;
  lengthInPeriods?: number | undefined;
}

export interface FacultyAssignment {
  staffId: string;
  name?: string;
  role?: string;
}

export interface TimetableSection {
  id: string;
  sectionId?: number;
  courseId: string;
  courseCode?: string;
  courseName?: string;
  courseType?: string;
  theoryHours?: number;
  labHours?: number;
  requiredRoom?: string;
  batchId: string;
  batchLabel?: string;
  semester?: number | undefined;
  faculty: FacultyAssignment[];
  slots: Slot[];
  contributingBatchIds?: string[];
}

export interface Batch {
  id: string;
  label: string;
  semester: number;
  studentCount: number;
  parentId?: string;
  contributingBatchIds?: string[];
}

export interface Staff {
  id: string;
  name: string;
}

/** Rooms are not a first-class C++ type in the audit; classroom/lab identifiers appear on Slot. VERIFY. */
export interface Room {
  id: string;
  name?: string;
  kind: "classroom" | "lab";
  labType?: string;
  capacity?: number;
  available?: boolean;
  source?: "source" | "default" | "custom" | string;
}

export type DataQuality = "ok" | "partial" | "missing" | "unverified";

export interface CourseEnrollment {
  courseId: string;
  courseName: string;
  source: string;
  enrollmentCount: number;
  dataQuality: DataQuality;
  warnings: string[];
  studentIds: string[];
}

export type PairStatus = "compatible" | "conflict" | "needs_review" | "unknown";

export type SchedulingFeasibility =
  | "feasible"
  | "student_conflict"
  | "faculty_collision"
  | "same_course"
  | "room_collision"
  | "needs_review"
  | "unknown"
  | "infeasible";

export interface SemesterImpactItem {
  semester: number;
  baseline_occupied_slots: number;
  bundled_occupied_slots: number;
  slots_saved: number;
  slot_reduction_pct: number;
}

export interface PairOverlap {
  courseA: string;
  courseB: string;
  nameA: string;
  nameB: string;
  sectionA?: string;
  sectionB?: string;
  semA?: number;
  semB?: number;
  facultyA?: string;
  facultyB?: string;
  enrollmentA: number;
  enrollmentB: number;
  sharedCount: number;
  overlapPct: number;
  status: PairStatus;
  studentStatus?: string;
  facultyStatus?: string;
  schedulingFeasibility?: SchedulingFeasibility;
  schedulingGroupA?: string;
  schedulingGroupB?: string;
  schedulingGroupCompatible?: boolean;
  baselineOccupiedSlots?: number;
  bundledOccupiedSlots?: number;
  slotsSaved?: number;
  slotReductionPercentage?: number;
  slotSavingEligible?: boolean;
  slotSavingVerified?: boolean;
  exclusionReason?: string;
  cohortTypeA?: string;
  cohortTypeB?: string;
  semestersPresentA?: number[];
  semestersPresentB?: number[];
  commonSemesters?: number[];
  affectedSemesters?: number[];
  totalUniqueSlotsSaved?: number;
  semesterImpact?: Record<string, SemesterImpactItem>;
  warnings: string[];
}

export type BundleStatus = "candidate" | "approved" | "rejected" | "needs_review" | "infeasible";

export interface CompatBundle {
  id: string;
  courseNames: string[];
  courseIds: string[];
  status: BundleStatus;
  approvedAt?: string | undefined;
  notes?: string[] | undefined;
  bundleSlotsSaved?: number;
  baselineOccupiedSlots?: number;
  bundledOccupiedSlots?: number;
  slotReductionPct?: number;
}

export type CollisionReason =
  | "student"
  | "faculty"
  | "classroom"
  | "batch_section"
  | "multi_period"
  | "elective_bundle"
  | "room_suitability"
  | "data_quality";

export interface CollisionPair {
  sectionA: string;
  sectionB: string;
  reason: CollisionReason;
  detail?: string;
  day?: number;
  period?: number;
  batchId?: string;
  staffId?: string;
  roomId?: number;
}

export interface ValidationReport {
  valid: boolean;
  collisions: CollisionPair[];
  bundleViolations: string[];
}

export interface Timetable {
  version?: number;
  classroomCount?: number;
  generatedAt?: string;
  sections: TimetableSection[];
  validated: boolean;
}

export interface DatasetSummary {
  courses: number;
  faculty: number;
  rooms: number;
  batches: number;
  sections: number;
}

export interface ElectiveAnalysis {
  enrollments: CourseEnrollment[];
  pairs: PairOverlap[];
}

export type ReportSource = "demo" | "file" | "solver";

export interface ReportEntry {
  id: string;
  title: string;
  description: string;
  source: ReportSource;
  status: "available" | "integration_pending" | "unavailable";
  rows?: { label: string; value: string }[];
}

export type ConnectionMode = "demo" | "tauri";

export interface Capability {
  key: string;
  label: string;
  available: boolean;
  note: string;
}

export interface ApplicationStatus {
  mode: ConnectionMode;
  connected: boolean;
  version: string;
  schedulerPath?: string;
  datasetPath?: string;
  activeWorkspace?: string;
  capabilities: Capability[];
}

export interface ActivityItem {
  id: string;
  at: string;
  text: string;
}

// -----------------------------------------------------------------------------
// Workspace Management & Multi-Step Ingestion Schemas
// -----------------------------------------------------------------------------

export type WorkspaceLifecycleState =
  | "empty"
  | "curriculum_imported"
  | "needs_normalization"
  | "ready_for_scheduling"
  | "elective_analysis_pending"
  | "ready_with_elective_analysis"
  | "generating"
  | "generated"
  | "validation_required"
  | "validated"
  | "failed_or_infeasible";

export type WorkspaceStatus =
  | "empty"
  | "ready"
  | "pending_import"
  | "draft"
  | "curriculum_imported"
  | "needs_normalization"
  | "validation_required"
  | "infeasible"
  | "failed"
  | string;

export interface WorkspaceSourceFiles {
  curriculumFile?: string;
  curriculumWorkbook?: string;
  electiveFiles?: string[];
}

export interface WorkspaceStats {
  coursesCount?: number;
  facultyCount?: number;
  batchesCount?: number;
  sectionsCount?: number;
  roomsCount?: number;
  electiveCoursesCount?: number;
  electiveStudentCount?: number;
}

export interface WorkspaceItem {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  path: string;
  status: WorkspaceStatus;
  sourceFiles: WorkspaceSourceFiles;
  stats?: WorkspaceStats | null;
  electiveAnalyzed?: boolean;
  hasApprovedBundles?: boolean;
  timetableGenerated?: boolean;
  hasPriorTimetable?: boolean;
}

export interface WorkspaceManifest {
  activeWorkspaceId: string;
  workspaces: WorkspaceItem[];
}

export interface NormalizeResult {
  success: boolean;
  courses: number;
  staff: number;
  batches: number;
  offerings: number;
  classroomCount: number;
  warnings: string[];
}

export interface ElectiveAnalysisSummary {
  success: boolean;
  courses: number;
  totalStudents: number;
  safePairs: number;
  conflictPairs: number;
  unknownPairs: number;
  candidateBundles: number;
  qualityBreakdown: {
    good: number;
    partial: number;
    poor: number;
  };
}
