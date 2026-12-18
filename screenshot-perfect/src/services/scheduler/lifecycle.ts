import type {
  ValidationReport,
  WorkspaceItem,
  WorkspaceLifecycleState,
} from "@/types/scheduler";

export interface LifecycleInfo {
  state: WorkspaceLifecycleState;
  label: string;
  description: string;
  badgeVariant: "default" | "secondary" | "destructive" | "outline";
  badgeClass: string;
  dotColor: string;
  canSchedule: boolean;
  canNormalize: boolean;
  canAnalyzeElectives: boolean;
  hasCurriculum: boolean;
  hasNormalizedDataset: boolean;
  hasTimetable: boolean;
  nextActionLabel?: string;
  nextActionType?:
    | "add_curriculum"
    | "normalize"
    | "analyze_electives"
    | "generate"
    | "reschedule"
    | "view_timetable";
}

export function getWorkspaceLifecycle(
  ws: WorkspaceItem | null | undefined,
  options?: {
    isGenerating?: boolean;
    isNormalizing?: boolean;
    isAnalyzing?: boolean;
    validationReport?: ValidationReport | null;
  }
): LifecycleInfo {
  if (!ws) {
    return {
      state: "empty",
      label: "Empty",
      description: "No workspace selected.",
      badgeVariant: "outline",
      badgeClass: "border-border/60 bg-surface-2 text-muted-foreground",
      dotColor: "bg-muted-foreground",
      canSchedule: false,
      canNormalize: false,
      canAnalyzeElectives: false,
      hasCurriculum: false,
      hasNormalizedDataset: false,
      hasTimetable: false,
      nextActionLabel: "Add Curriculum Workbook",
      nextActionType: "add_curriculum",
    };
  }

  // 1. In-progress states
  if (options?.isGenerating) {
    return {
      state: "generating",
      label: "Generating",
      description: "C++ CSP solver is generating the conflict-free timetable...",
      badgeVariant: "secondary",
      badgeClass: "border-primary/40 bg-primary/10 text-primary animate-pulse",
      dotColor: "bg-primary animate-ping",
      canSchedule: false,
      canNormalize: false,
      canAnalyzeElectives: false,
      hasCurriculum: true,
      hasNormalizedDataset: true,
      hasTimetable: Boolean(ws.timetableGenerated),
    };
  }

  // 2. Explicit failure
  if (ws.status === "infeasible" || ws.status === "failed") {
    return {
      state: "failed_or_infeasible",
      label: "Failed / Infeasible",
      description: "The timetable generation or validation failed. Review constraints or update documents.",
      badgeVariant: "destructive",
      badgeClass: "border-destructive/40 bg-destructive/10 text-destructive",
      dotColor: "bg-destructive",
      canSchedule: true,
      canNormalize: true,
      canAnalyzeElectives: true,
      hasCurriculum: Boolean(ws.sourceFiles?.curriculumFile),
      hasNormalizedDataset: Boolean(ws.stats && (ws.stats.coursesCount ?? 0) > 0),
      hasTimetable: false,
      nextActionLabel: "Reschedule Timetable",
      nextActionType: "reschedule",
    };
  }

  // 3. Curriculum presence check
  const hasCurriculum = Boolean(
    ws.sourceFiles?.curriculumFile || ws.sourceFiles?.curriculumWorkbook
  );
  if (!hasCurriculum) {
    return {
      state: "empty",
      label: "Empty",
      description: "No curriculum documents added yet. Upload a course curriculum workbook to begin.",
      badgeVariant: "outline",
      badgeClass: "border-border/60 bg-surface-2 text-muted-foreground",
      dotColor: "bg-muted-foreground/60",
      canSchedule: false,
      canNormalize: false,
      canAnalyzeElectives: false,
      hasCurriculum: false,
      hasNormalizedDataset: false,
      hasTimetable: false,
      nextActionLabel: "Add Curriculum Workbook",
      nextActionType: "add_curriculum",
    };
  }

  // 4. Normalized dataset check
  const hasNormalizedData = Boolean(
    ws.stats &&
      typeof ws.stats.coursesCount === "number" &&
      ws.stats.coursesCount > 0 &&
      ws.status !== "curriculum_imported" &&
      ws.status !== "needs_normalization"
  );

  if (!hasNormalizedData) {
    const isImported = ws.status === "curriculum_imported" || !ws.stats;
    return {
      state: isImported ? "curriculum_imported" : "needs_normalization",
      label: isImported ? "Curriculum Imported" : "Needs Normalization",
      description: "Curriculum workbook is staged. Run normalization to extract courses, faculty, and room counts.",
      badgeVariant: "secondary",
      badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-300",
      dotColor: "bg-amber-400",
      canSchedule: false,
      canNormalize: true,
      canAnalyzeElectives: false,
      hasCurriculum: true,
      hasNormalizedDataset: false,
      hasTimetable: false,
      nextActionLabel: "Normalize Workbook",
      nextActionType: "normalize",
    };
  }

  // 5. Elective document analysis status check
  const hasElectiveFiles = Boolean(
    ws.sourceFiles?.electiveFiles && ws.sourceFiles.electiveFiles.length > 0
  );
  const isElectiveAnalyzed = Boolean(ws.electiveAnalyzed);

  // 6. Timetable generation and validation check
  const hasTimetable = Boolean(ws.timetableGenerated);

  if (hasTimetable) {
    if (ws.status === "validation_required") {
      return {
        state: "validation_required",
        label: "Validation Required",
        description: "Source configuration changed since last run. Timetable requires rescheduling.",
        badgeVariant: "outline",
        badgeClass: "border-amber-500/40 bg-amber-500/10 text-amber-300",
        dotColor: "bg-amber-400",
        canSchedule: true,
        canNormalize: true,
        canAnalyzeElectives: hasElectiveFiles,
        hasCurriculum: true,
        hasNormalizedDataset: true,
        hasTimetable: true,
        nextActionLabel: "Reschedule Timetable",
        nextActionType: "reschedule",
      };
    }

    const isValidated = options?.validationReport
      ? options.validationReport.valid && options.validationReport.collisions.length === 0
      : true;

    if (isValidated) {
      return {
        state: "validated",
        label: "Validated",
        description: "Timetable generated and verified with 0 constraint collisions.",
        badgeVariant: "default",
        badgeClass: "border-ok/30 bg-ok/15 text-ok",
        dotColor: "bg-ok",
        canSchedule: true,
        canNormalize: true,
        canAnalyzeElectives: hasElectiveFiles,
        hasCurriculum: true,
        hasNormalizedDataset: true,
        hasTimetable: true,
        nextActionLabel: "View Timetable",
        nextActionType: "view_timetable",
      };
    }

    return {
      state: "generated",
      label: "Generated",
      description: "Timetable generated successfully.",
      badgeVariant: "default",
      badgeClass: "border-silver/40 bg-silver/15 text-silver",
      dotColor: "bg-silver",
      canSchedule: true,
      canNormalize: true,
      canAnalyzeElectives: hasElectiveFiles,
      hasCurriculum: true,
      hasNormalizedDataset: true,
      hasTimetable: true,
      nextActionLabel: "View Timetable",
      nextActionType: "view_timetable",
    };
  }

  // Normalized, but no timetable generated yet
  if (hasElectiveFiles && !isElectiveAnalyzed) {
    return {
      state: "elective_analysis_pending",
      label: "Elective Analysis Pending",
      description: "Elective documents are staged but not analyzed. Run elective analysis before scheduling.",
      badgeVariant: "secondary",
      badgeClass: "border-cyan-500/30 bg-cyan-500/10 text-cyan-300",
      dotColor: "bg-cyan-400",
      canSchedule: true,
      canNormalize: true,
      canAnalyzeElectives: true,
      hasCurriculum: true,
      hasNormalizedDataset: true,
      hasTimetable: false,
      nextActionLabel: "Run Elective Analyzer",
      nextActionType: "analyze_electives",
    };
  }

  if (hasElectiveFiles && isElectiveAnalyzed) {
    return {
      state: "ready_with_elective_analysis",
      label: "Ready with Elective Analysis",
      description: "Curriculum and elective enrollments analyzed. Ready to generate conflict-free timetable.",
      badgeVariant: "default",
      badgeClass: "border-primary/40 bg-primary/15 text-primary",
      dotColor: "bg-primary",
      canSchedule: true,
      canNormalize: true,
      canAnalyzeElectives: true,
      hasCurriculum: true,
      hasNormalizedDataset: true,
      hasTimetable: false,
      nextActionLabel: "Generate Timetable",
      nextActionType: "generate",
    };
  }

  return {
    state: "ready_for_scheduling",
    label: "Ready for Scheduling",
    description: "Curriculum dataset normalized and verified. Ready to generate conflict-free timetable.",
    badgeVariant: "default",
    badgeClass: "border-primary/40 bg-primary/15 text-primary",
    dotColor: "bg-primary",
    canSchedule: true,
    canNormalize: true,
    canAnalyzeElectives: true,
    hasCurriculum: true,
    hasNormalizedDataset: true,
    hasTimetable: false,
    nextActionLabel: "Generate Timetable",
    nextActionType: "generate",
  };
}
