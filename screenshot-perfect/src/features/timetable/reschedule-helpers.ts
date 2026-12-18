import type { Timetable, TimetableSection } from "@/types/scheduler";
import type { GridSession } from "./TimetableGrid";

/**
 * Validates whether a session of a given duration (span) can legally start at startPeriod.
 * Respects institution break (between P1 and P2) and lunch (between P3 and P4) boundaries.
 */
export function isValidSlotPlacement(
  startPeriod: number,
  span: number,
  isLab: boolean = false
): boolean {
  if (startPeriod < 0 || startPeriod + span > 8) {
    return false;
  }

  // A session spanning across lunch (starts <= 3 and ends > 4) is forbidden
  if (startPeriod <= 3 && startPeriod + span > 4) {
    return false;
  }

  if (isLab) {
    if (span === 2) {
      // 2-hour labs cannot start at P1 (straddles break) or P3 (straddles lunch)
      if (startPeriod === 1 || startPeriod === 3) {
        return false;
      }
    } else if (span === 4) {
      // 4-hour labs must start at P0 (morning) or P4 (afternoon)
      if (startPeriod !== 0 && startPeriod !== 4) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Returns all valid start periods for a session with the given duration.
 */
export function getValidStartPeriods(span: number, isLab: boolean = false): number[] {
  const valid: number[] = [];
  for (let p = 0; p <= 8 - span; p++) {
    if (isValidSlotPlacement(p, span, isLab)) {
      valid.push(p);
    }
  }
  return valid;
}

/**
 * Constructs a candidate Timetable object by moving the slots associated with
 * originalSession to targetDay and targetPeriod.
 * Preserves multi-period block offsets, classroom/labRoom assignments, and all other sections.
 */
export function buildCandidateTimetable(
  sections: TimetableSection[],
  originalSession: Pick<GridSession, "sectionId" | "day" | "period" | "span">,
  targetDay: number,
  targetPeriod: number,
  meta?: { classroomCount?: number; version?: number }
): Timetable {
  const origSecIdStr = String(originalSession.sectionId);
  const origDay = Number(originalSession.day);
  const origPeriod = Number(originalSession.period);
  const origSpan = Number(originalSession.span);
  const tDay = Number(targetDay) as 0 | 1 | 2 | 3 | 4;
  const tPeriod = Number(targetPeriod);

  const updatedSections = sections.map((sec) => {
    const secIdStr = String(sec.id ?? (sec as { sectionId?: number | string }).sectionId ?? "");
    if (secIdStr !== origSecIdStr) {
      return sec;
    }

    // Identify slots belonging to this specific scheduled block
    const updatedSlots = sec.slots.map((slot) => {
      const sDay = Number(slot.day);
      const sPeriod = Number(slot.period);
      if (
        sDay === origDay &&
        sPeriod >= origPeriod &&
        sPeriod < origPeriod + origSpan
      ) {
        const offset = sPeriod - origPeriod;
        return {
          ...slot,
          day: tDay,
          period: tPeriod + offset,
        };
      }
      return slot;
    });

    return {
      ...sec,
      slots: updatedSlots,
    };
  });

  return {
    version: meta?.version ?? 1,
    classroomCount: meta?.classroomCount ?? 5,
    generatedAt: new Date().toISOString(),
    validated: false,
    sections: updatedSections,
  };
}
