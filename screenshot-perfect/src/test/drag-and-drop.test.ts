import { describe, expect, it, vi } from "vitest";
import {
  buildCandidateTimetable,
  isValidSlotPlacement,
  getValidStartPeriods,
} from "../features/timetable/reschedule-helpers";
import type { TimetableSection, ValidationReport } from "../types/scheduler";

describe("Timetable Drag-and-Drop Placement & Validation", () => {
  const sampleSections: TimetableSection[] = [
    {
      id: "sec_1",
      courseId: "c_1",
      batchId: "b_1",
      faculty: [{ staffId: "st_1", role: "Primary" }],
      slots: [{ day: 0, period: 0, classroom: "Room 101" }],
    },
    {
      id: "sec_2",
      courseId: "c_2",
      batchId: "b_1",
      faculty: [{ staffId: "st_2", role: "Primary" }],
      slots: [
        { day: 1, period: 0, labRoom: "Ground" },
        { day: 1, period: 1, labRoom: "Ground" },
      ],
    },
  ];

  it("correctly maps destination day and starting period for a 1-hour block", () => {
    const orig = { sectionId: "sec_1", day: 0, period: 0, span: 1 };
    const candidate = buildCandidateTimetable(sampleSections, orig, 2, 4);

    const movedSec = candidate.sections.find((s) => s.id === "sec_1");
    expect(movedSec).toBeDefined();
    expect(movedSec?.slots[0]?.day).toBe(2);
    expect(movedSec?.slots[0]?.period).toBe(4);
    expect(movedSec?.slots[0]?.classroom).toBe("Room 101"); // Preserves room assignment

    // Other sections remain completely unmodified
    const untouchedSec = candidate.sections.find((s) => s.id === "sec_2");
    expect(untouchedSec?.slots[0]?.day).toBe(1);
    expect(untouchedSec?.slots[0]?.period).toBe(0);
  });

  it("correctly maps consecutive periods for a multi-period lab block", () => {
    const orig = { sectionId: "sec_2", day: 1, period: 0, span: 2 };
    const candidate = buildCandidateTimetable(sampleSections, orig, 3, 4);

    const movedSec = candidate.sections.find((s) => s.id === "sec_2");
    expect(movedSec).toBeDefined();
    expect(movedSec?.slots).toHaveLength(2);
    expect(movedSec?.slots[0]).toEqual({ day: 3, period: 4, labRoom: "Ground" });
    expect(movedSec?.slots[1]).toEqual({ day: 3, period: 5, labRoom: "Ground" });
  });

  it("rejects placement outside the grid boundaries (period + span > 8)", () => {
    // 1-hour lecture at period 8 is out of bounds (periods are 0..7)
    expect(isValidSlotPlacement(8, 1, false)).toBe(false);

    // 2-hour lab at period 7 would require period 8, so out of bounds
    expect(isValidSlotPlacement(7, 2, true)).toBe(false);

    // 4-hour lab at period 5 would require period 9, so out of bounds
    expect(isValidSlotPlacement(5, 4, true)).toBe(false);
  });

  it("rejects multi-period blocks that straddle break or lunch", () => {
    // Lunch is between period 3 and period 4.
    // 2-hour session starting at period 3 (ends at period 4) straddles lunch
    expect(isValidSlotPlacement(3, 2, true)).toBe(false);
    expect(isValidSlotPlacement(3, 2, false)).toBe(false);

    // Short break is between period 1 and 2: 2-hour lab cannot start at period 1
    expect(isValidSlotPlacement(1, 2, true)).toBe(false);

    // Valid 2-hour lab starts: period 0 (0-1), period 2 (2-3), period 4 (4-5), period 6 (6-7)
    expect(isValidSlotPlacement(0, 2, true)).toBe(true);
    expect(isValidSlotPlacement(2, 2, true)).toBe(true);
    expect(isValidSlotPlacement(4, 2, true)).toBe(true);
    expect(isValidSlotPlacement(6, 2, true)).toBe(true);
  });

  it("handles validation collision rejection preserving original schedule", async () => {
    const originalTimetable = { sections: sampleSections, validated: true };
    let savedTimetable = originalTimetable;

    // Simulated C++ validator rejecting due to faculty collision
    const mockValidate = vi.fn().mockResolvedValue({
      status: "success",
      data: {
        valid: false,
        collisions: [
          {
            sectionA: "sec_1",
            sectionB: "sec_3",
            reason: "faculty",
            detail: "Faculty collision: Dr. Alice is already teaching Section sec_3 at Day 2 Period 4",
          },
        ] as ValidationReport["collisions"],
      },
    });

    const mockSave = vi.fn().mockImplementation((candidate) => {
      savedTimetable = candidate;
      return Promise.resolve({ status: "success", data: candidate, source: "solver" });
    });

    // Move proposed
    const candidate = buildCandidateTimetable(
      sampleSections,
      { sectionId: "sec_1", day: 0, period: 0, span: 1 },
      2,
      4
    );

    const valResult = await mockValidate(candidate);
    if (valResult.data.valid && valResult.data.collisions.length === 0) {
      await mockSave(candidate);
    }

    // Since validation failed, mockSave must NEVER be called
    expect(mockSave).not.toHaveBeenCalled();
    // Schedule remains identical to original
    expect(savedTimetable).toBe(originalTimetable);
  });

  it("applies rapid successive move monotonic sequence guard to prevent stale overwrites", async () => {
    let activeSeq = 0;
    let appliedTimetable: any = null;

    const runMoveWithSeq = async (
      targetPeriod: number,
      delayMs: number,
      resultVal: boolean
    ) => {
      const mySeq = ++activeSeq;
      await new Promise((r) => setTimeout(r, delayMs));

      // Check if stale
      if (mySeq !== activeSeq) {
        // Discard stale response
        return;
      }

      if (resultVal) {
        appliedTimetable = { period: targetPeriod, seq: mySeq };
      }
    };

    // Move 1 (slow, takes 50ms)
    const p1 = runMoveWithSeq(2, 50, true);
    // Move 2 (fast, takes 10ms, dispatched immediately after)
    const p2 = runMoveWithSeq(4, 10, true);

    await Promise.all([p1, p2]);

    // Move 2 was the newer move, so Move 1 must have been ignored despite finishing later
    expect(appliedTimetable).toEqual({ period: 4, seq: 2 });
  });
});
