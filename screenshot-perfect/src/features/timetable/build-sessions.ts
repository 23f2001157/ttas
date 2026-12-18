import type { Batch, Course, FacultyAssignment, Staff, TimetableSection } from "@/types/scheduler";
import type { GridFacultyMember, GridSession } from "./TimetableGrid";

function normalizeRole(role?: string): string {
  if (!role) return "";
  return role.toLowerCase().replace(/[\s_-]+/g, "");
}

function isTheoryRole(role?: string): boolean {
  const nr = normalizeRole(role);
  return (
    nr === "primary" ||
    nr === "theory" ||
    nr === "theoryfaculty" ||
    nr === "lecture"
  );
}

function isLabInchargeRole(role?: string): boolean {
  const nr = normalizeRole(role);
  return (
    nr === "labfaculty" ||
    nr === "lab" ||
    nr === "incharge" ||
    nr === "labincharge" ||
    nr === "practical"
  );
}

function isLabAssistantRole(role?: string): boolean {
  const nr = normalizeRole(role);
  return (
    nr === "labassistant" ||
    nr === "assistant" ||
    nr === "asst" ||
    nr === "labasst"
  );
}

function isAnyLabRole(role?: string): boolean {
  return isLabInchargeRole(role) || isLabAssistantRole(role);
}

/**
 * Resolves the appropriate faculty members for a session block depending on
 * whether the slot is a Theory session or a Laboratory session.
 * - Theory slots: display only the primary/theory faculty.
 * - Lab slots: display the lab in-charge / lab faculty and lab assistant.
 */
export function resolveSessionFaculty(
  sec: TimetableSection,
  isLab: boolean,
  staffMap: Map<string, Staff>
): {
  facultyString: string;
  staffIds: string[];
  members: GridFacultyMember[];
} {
  if (!sec.faculty || sec.faculty.length === 0) {
    return { facultyString: "Unassigned", staffIds: [], members: [] };
  }

  const hasAnyRoles = sec.faculty.some((f) => Boolean(f.role));

  let matched: FacultyAssignment[] = [];

  if (hasAnyRoles) {
    if (isLab) {
      // Prioritize lab in-charge / lab faculty first, then lab assistant
      const labIncharges = sec.faculty.filter((f) => isLabInchargeRole(f.role));
      const labAssistants = sec.faculty.filter((f) => isLabAssistantRole(f.role));
      const labAll = [...labIncharges, ...labAssistants];
      if (labAll.length > 0) {
        matched = labAll;
      } else {
        matched = sec.faculty.filter((f) => isAnyLabRole(f.role));
      }
    } else {
      // For theory sessions, pick primary / theory faculty
      matched = sec.faculty.filter((f) => isTheoryRole(f.role));
    }
  }

  // Fallbacks if no role match was found
  if (matched.length === 0) {
    if (!isLab) {
      // For theory: take faculty not explicitly marked as lab-only
      const nonLab = sec.faculty.filter((f) => !isAnyLabRole(f.role));
      matched = nonLab.length > 0 ? nonLab : sec.faculty;
    } else {
      // For lab: take faculty not explicitly marked as theory-only
      const nonTheory = sec.faculty.filter((f) => !isTheoryRole(f.role));
      matched = nonTheory.length > 0 ? nonTheory : sec.faculty;
    }
  }

  // Deduplicate by staffId while preserving order
  const seenStaffIds = new Set<string>();
  const uniqueMembers: GridFacultyMember[] = [];

  for (const f of matched) {
    if (!f.staffId) continue;
    if (seenStaffIds.has(f.staffId)) continue;
    seenStaffIds.add(f.staffId);

    const name = f.name || staffMap.get(f.staffId)?.name || f.staffId;
    uniqueMembers.push({
      staffId: f.staffId,
      name,
      role: f.role,
    });
  }

  const facultyString =
    uniqueMembers.map((m) => m.name).filter(Boolean).join(", ") || "Unassigned";
  const staffIds = uniqueMembers.map((m) => m.staffId);

  return { facultyString, staffIds, members: uniqueMembers };
}

/**
 * Pure presentation mapping: merges consecutive periods of the same section on the
 * same day into one tile. No scheduling or validation logic lives here.
 */
export function buildSessions(
  sections: TimetableSection[],
  courses: Course[],
  staff: Staff[],
  batches: Batch[],
  conflictIds: Set<string> = new Set(),
): GridSession[] {
  const c = new Map(courses.map((x) => [x.id, x]));
  const st = new Map(staff.map((x) => [x.id, x]));
  const b = new Map(batches.map((x) => [x.id, x]));
  const out: GridSession[] = [];
  for (const sec of sections) {
    const course = c.get(sec.courseId);
    const batch = b.get(sec.batchId);
    const rawContrib =
      (sec.contributingBatchIds && sec.contributingBatchIds.length > 0)
        ? sec.contributingBatchIds
        : (batch?.contributingBatchIds ?? []);
    const contributingBatchIds = rawContrib.map(String);
    const isElective = Boolean(
      batch && (batch.semester === -1 || contributingBatchIds.length > 0)
    );
    const sorted = [...sec.slots].sort((x, y) => x.day - y.day || x.period - y.period);
    let i = 0;
    while (i < sorted.length) {
      const start = sorted[i]!;
      const isSlotLab =
        start.isLab !== undefined
          ? Boolean(start.isLab)
          : Boolean(start.labRoom || course?.type?.toLowerCase() === "lab");
      let span = 1;
      while (
        i + span < sorted.length &&
        sorted[i + span]!.day === start.day &&
        sorted[i + span]!.period === start.period + span &&
        (sorted[i + span]!.isLab !== undefined
          ? Boolean(sorted[i + span]!.isLab) === isSlotLab
          : Boolean(sorted[i + span]!.labRoom || course?.type?.toLowerCase() === "lab") === isSlotLab)
      ) {
        span++;
      }

      const resolvedFaculty = resolveSessionFaculty(sec, isSlotLab, st);

      out.push({
        key: `${sec.id}-${start.day}-${start.period}`,
        sectionId: sec.id,
        day: start.day,
        period: start.period,
        span,
        courseCode: course?.code ?? sec.courseId,
        courseName: course?.name ?? sec.courseId,
        type: course?.type ?? "unknown",
        batch: batch?.label ?? sec.batchId,
        batchId: sec.batchId,
        semester: batch?.semester ?? (sec as { semester?: number }).semester ?? 0,
        isElectiveCohort: isElective,
        contributingBatchIds,
        faculty: resolvedFaculty.facultyString,
        facultyStaffIds: resolvedFaculty.staffIds,
        facultyMembers: resolvedFaculty.members,
        room: start.labRoom ?? start.classroom ?? "—",
        conflict: conflictIds.has(sec.id),
        isLab: isSlotLab,
      });
      i += span;
    }
  }
  return out;
}
