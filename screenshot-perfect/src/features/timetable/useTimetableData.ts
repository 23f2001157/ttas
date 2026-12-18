import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  activeWorkspaceQuery,
  batchesQuery,
  coursesQuery,
  facultyQuery,
  timetableQuery,
  validationQuery,
} from "@/services/scheduler/queries";
import { demoConflictSectionIds } from "@/integrations/demo/dataset";
import { buildSessions } from "./build-sessions";
import { getWorkspaceLifecycle, type LifecycleInfo } from "@/services/scheduler/lifecycle";
import type { ValidationReport } from "@/types/scheduler";

export function useTimetableData() {
  const activeWs = useQuery(activeWorkspaceQuery);
  const currentWs =
    activeWs.data?.status === "success" && activeWs.data.data ? activeWs.data.data : null;

  const hasCurriculum = Boolean(
    currentWs?.sourceFiles?.curriculumFile || currentWs?.sourceFiles?.curriculumWorkbook
  );
  const hasNormalizedDataset = Boolean(
    currentWs &&
      currentWs.status !== "empty" &&
      currentWs.status !== "curriculum_imported" &&
      currentWs.status !== "pending_import" &&
      (currentWs.status === "ready" ||
        currentWs.timetableGenerated ||
        (currentWs.stats && (currentWs.stats.coursesCount ?? 0) > 0))
  );

  const tt = useQuery({
    ...timetableQuery,
    enabled: hasNormalizedDataset,
  });
  const val = useQuery({
    ...validationQuery,
    enabled: hasNormalizedDataset,
  });
  const courses = useQuery({
    ...coursesQuery,
    enabled: hasNormalizedDataset,
  });
  const staff = useQuery({
    ...facultyQuery,
    enabled: hasNormalizedDataset,
  });
  const batches = useQuery({
    ...batchesQuery,
    enabled: hasNormalizedDataset,
  });

  const all = [tt, courses, staff, batches];
  const isLoading = activeWs.isLoading || (hasNormalizedDataset && all.some((q) => q.isLoading));
  const pendingMsg = hasNormalizedDataset
    ? all.map((q) => q.data).find((d) => d && d.status !== "success")
    : undefined;

  const ttData = tt.data?.status === "success" ? tt.data.data : null;
  const coursesData = courses.data?.status === "success" ? courses.data.data : null;
  const staffData = staff.data?.status === "success" ? staff.data.data : null;
  const batchesData = batches.data?.status === "success" ? batches.data.data : null;

  const ok = Boolean(ttData && coursesData && staffData && batchesData);
  const isDemo = ok && (tt.data as { source?: string }).source === "demo";

  const validationReport: ValidationReport | null =
    val.data?.status === "success" ? val.data.data : null;

  const conflictIds = useMemo(() => {
    if (isDemo) return demoConflictSectionIds;
    if (validationReport?.collisions) {
      const ids = new Set<string>();
      for (const c of validationReport.collisions) {
        if (c.sectionA) ids.add(c.sectionA);
        if (c.sectionB) ids.add(c.sectionB);
      }
      return ids;
    }
    return new Set<string>();
  }, [isDemo, validationReport]);

  const sessions =
    ttData && coursesData && staffData && batchesData
      ? buildSessions(ttData.sections, coursesData, staffData, batchesData, conflictIds)
      : [];

  const isValidated = ttData
    ? validationReport
      ? validationReport.valid
      : ttData.validated
    : false;

  const lifecycle: LifecycleInfo = getWorkspaceLifecycle(currentWs, {
    validationReport,
  });

  const hasTimetable = Boolean(
    (currentWs?.timetableGenerated && sessions.length > 0) ||
      (ttData && ttData.sections && ttData.sections.length > 0)
  );

  return {
    isLoading,
    isDemo,
    sessions,
    pending: pendingMsg,
    validated: isValidated,
    validationReport,
    conflictIds,
    courses: courses.data?.status === "success" ? courses.data.data : [],
    staff: staff.data?.status === "success" ? staff.data.data : [],
    batches: batches.data?.status === "success" ? batches.data.data : [],
    sections: tt.data?.status === "success" ? tt.data.data.sections : [],
    workspace: currentWs,
    lifecycle,
    hasCurriculum,
    hasNormalizedDataset,
    hasTimetable,
  };
}
