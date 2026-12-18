import { describe, expect, it } from "vitest";
import { buildSessions } from "@/features/timetable/build-sessions";
import {
  findCohortGroup,
  groupCompositeBatches,
  resolveCohortSelectionId,
} from "@/features/timetable/cohort-groups";
import {
  buildCandidateTimetable,
  getValidStartPeriods,
  isValidSlotPlacement,
} from "@/features/timetable/reschedule-helpers";
import type { Batch, Course, Staff, TimetableSection, CollisionPair } from "@/types/scheduler";

const mockCourses: Course[] = [
  { id: "1", code: "CS6304", name: "Software Engineering", type: "Theory", theoryHours: 3, labHours: 0 },
  { id: "2", code: "CS6308", name: "Java Programming", type: "TheoryIntLab", theoryHours: 3, labHours: 4 },
  { id: "10", code: "CS6001", name: "Data Mining", type: "Theory", theoryHours: 3, labHours: 0 },
];

const mockStaff: Staff[] = [
  { id: "1", name: "Dr. Faculty 1" },
  { id: "3", name: "Dr. Faculty 3" },
  { id: "18", name: "Dr. Faculty 8" },
];

const mockBatches: Batch[] = [
  { id: "1", label: "N", semester: 6, studentCount: 76 },
  { id: "2", label: "P", semester: 6, studentCount: 74 },
  { id: "4", label: "N", semester: 4, studentCount: 81 },
  { id: "7", label: "N", semester: 2, studentCount: 73 },
  { id: "8", label: "P", semester: 2, studentCount: 72 },
  { id: "10", label: "CS6001 - Data Mining -1", semester: -1, studentCount: 95, contributingBatchIds: ["1", "2"] },
  { id: "11", label: "CS6001 - Data Mining -2", semester: -1, studentCount: 75, contributingBatchIds: ["4"] },
];

const mockSections: TimetableSection[] = [
  // Batch 1 (Sem 6 N)
  {
    id: "sec-1",
    courseId: "1",
    batchId: "1",
    semester: 6,
    faculty: [{ staffId: "1", role: "primary" }],
    slots: [
      { day: 0, period: 0, classroom: "1", isLab: false, blockIndex: 0, periodOffset: 0, lengthInPeriods: 1 },
      { day: 2, period: 2, classroom: "1", isLab: false, blockIndex: 1, periodOffset: 0, lengthInPeriods: 1 },
    ],
  },
  // Batch 7 (Sem 2 N) - 2-period lab
  {
    id: "sec-7",
    courseId: "2",
    batchId: "7",
    semester: 2,
    faculty: [{ staffId: "3", role: "primary" }],
    slots: [
      { day: 1, period: 0, labRoom: "Lab1", isLab: true, blockIndex: 0, periodOffset: 0, lengthInPeriods: 2 },
      { day: 1, period: 1, labRoom: "Lab1", isLab: true, blockIndex: 0, periodOffset: 1, lengthInPeriods: 2 },
    ],
  },
  // Composite Batch 10 (contributing: ["1", "2"])
  {
    id: "sec-10",
    courseId: "10",
    batchId: "10",
    semester: -1,
    faculty: [{ staffId: "18", role: "primary" }],
    slots: [{ day: 2, period: 4, classroom: "3", isLab: false, blockIndex: 0, periodOffset: 0, lengthInPeriods: 1 }],
  },
  // Composite Batch 11 (contributing: ["4"])
  {
    id: "sec-11",
    courseId: "10",
    batchId: "11",
    semester: -1,
    faculty: [{ staffId: "18", role: "primary" }],
    slots: [{ day: 3, period: 3, classroom: "3", isLab: false, blockIndex: 0, periodOffset: 0, lengthInPeriods: 1 }],
  },
];

describe("Timetable Landing View Logic", () => {
  it("determines the earliest regular semester numerically", () => {
    const regularBatches = mockBatches.filter((b) => b.semester != null && b.semester > 0);
    const sortedSemesters = [...new Set(regularBatches.map((b) => b.semester))].sort((a, b) => a - b);
    expect(sortedSemesters).toEqual([2, 4, 6]);
    expect(sortedSemesters[0]).toBe(2);
  });

  it("determines the first valid batch naturally sorted within the earliest semester", () => {
    const sem2Batches = mockBatches
      .filter((b) => b.semester === 2)
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    expect(sem2Batches.map((b) => b.id)).toEqual(["7", "8"]);
    expect(sem2Batches[0]!.id).toBe("7");
    expect(sem2Batches[0]!.label).toBe("N");
  });

  it("builds sessions with correct batch metadata and elective cohort flags", () => {
    const sessions = buildSessions(mockSections, mockCourses, mockStaff, mockBatches);
    expect(sessions).toHaveLength(5);

    const sec1 = sessions.find((s) => s.sectionId === "sec-1" && s.day === 0);
    expect(sec1?.batch).toBe("N");
    expect(sec1?.isElectiveCohort).toBe(false);

    const sec10 = sessions.find((s) => s.sectionId === "sec-10");
    expect(sec10?.isElectiveCohort).toBe(true);
    expect(sec10?.contributingBatchIds).toEqual(["1", "2"]);
  });

  it("includes participating composite electives when viewing regular batch", () => {
    const sessions = buildSessions(mockSections, mockCourses, mockStaff, mockBatches);
    const selectedBatchId = "1"; // Sem 6 Batch N

    // Filter for Batch 1 including participating electives
    const relevant = sessions.filter(
      (s) =>
        s.batchId === selectedBatchId ||
        s.contributingBatchIds?.includes(selectedBatchId)
    );

    // Should include sec-1 (direct) and sec-10 (contributing ["1", "2"])
    // Should NOT include sec-7 (Batch 7) or sec-11 (contributing ["4"])
    expect([...new Set(relevant.map((s) => s.sectionId))].sort()).toEqual(["sec-1", "sec-10"]);
  });

  it("filters sessions by faculty correctly considering session-specific faculty assignments", () => {
    const mixedCourse: Course = {
      id: "c-mixed",
      code: "CS6308",
      name: "Java Programming",
      type: "TheoryIntLab",
      theoryHours: 3,
      labHours: 4,
    };
    const staffFaculty3: Staff = { id: "st-3", name: "Dr. Faculty 3" };
    const staffAnnie: Staff = { id: "st-4", name: "Dr. Faculty 6" };
    const testBatch: Batch = { id: "b-1", label: "N", semester: 6, studentCount: 60 };

    const mixedSection: TimetableSection = {
      id: "sec-mixed",
      courseId: "c-mixed",
      batchId: "b-1",
      faculty: [
        { staffId: "st-3", role: "primary" },
        { staffId: "st-3", role: "labFaculty" },
        { staffId: "st-4", role: "labAssistant" },
      ],
      slots: [
        { day: 2, period: 0, classroom: "0", isLab: false },
        { day: 3, period: 0, labRoom: "Ground", isLab: true },
        { day: 3, period: 1, labRoom: "Ground", isLab: true },
      ],
    };

    const sessions = buildSessions([mixedSection], [mixedCourse], [staffFaculty3, staffAnnie], [testBatch]);
    expect(sessions).toHaveLength(2);

    const theorySession = sessions.find((s) => !s.isLab);
    const labSession = sessions.find((s) => s.isLab);

    expect(theorySession?.faculty).toBe("Dr. Faculty 3");
    expect(labSession?.faculty).toBe("Dr. Faculty 3, Dr. Faculty 6");

    // Simulating TimetablePage faculty filter for Dr. Faculty 6 (st-4):
    const annieFilter = "st-4";
    const annieSessions = sessions.filter((s) =>
      s.facultyStaffIds && s.facultyStaffIds.length > 0
        ? s.facultyStaffIds.includes(annieFilter)
        : mixedSection.faculty.some((f) => f.staffId === annieFilter)
    );

    // Dr. Faculty 6 is ONLY the lab assistant, so only the lab session matches!
    expect(annieSessions).toHaveLength(1);
    expect(annieSessions[0]?.isLab).toBe(true);

    // Simulating TimetablePage faculty filter for Dr. Faculty 3 (st-3):
    const shanthiFilter = "st-3";
    const shanthiSessions = sessions.filter((s) =>
      s.facultyStaffIds && s.facultyStaffIds.length > 0
        ? s.facultyStaffIds.includes(shanthiFilter)
        : mixedSection.faculty.some((f) => f.staffId === shanthiFilter)
    );

    // Dr. Faculty 3 teaches both theory and lab
    expect(shanthiSessions).toHaveLength(2);
  });

  it("truthfully partitions batch collisions from external collisions", () => {
    const collisions: CollisionPair[] = [
      { sectionA: "sec-1", sectionB: "sec-99", reason: "faculty", detail: "Faculty collision" },
      { sectionA: "sec-88", sectionB: "sec-99", reason: "classroom", detail: "Room collision" },
    ];

    const displayedSectionIds = new Set(["sec-1", "sec-10"]);

    const batchCollisions = collisions.filter(
      (c) => displayedSectionIds.has(c.sectionA) || displayedSectionIds.has(c.sectionB)
    );
    const externalCollisions = collisions.filter(
      (c) => !displayedSectionIds.has(c.sectionA) && !displayedSectionIds.has(c.sectionB)
    );

    expect(batchCollisions).toHaveLength(1);
    expect(batchCollisions[0]!.sectionA).toBe("sec-1");
    expect(externalCollisions).toHaveLength(1);
    expect(externalCollisions[0]!.sectionA).toBe("sec-88");
  });
});

describe("Drag-and-Drop Rescheduling & Boundary Helpers", () => {
  it("enforces break and lunch boundaries for slot placement", () => {
    // 1-hour session: any period 0..7
    expect(isValidSlotPlacement(0, 1, false)).toBe(true);
    expect(isValidSlotPlacement(3, 1, false)).toBe(true);
    expect(isValidSlotPlacement(7, 1, false)).toBe(true);
    expect(isValidSlotPlacement(8, 1, false)).toBe(false);

    // 2-hour lab: cannot start at P1 (break) or P3 (lunch)
    expect(isValidSlotPlacement(0, 2, true)).toBe(true);
    expect(isValidSlotPlacement(1, 2, true)).toBe(false); // straddles break at 1
    expect(isValidSlotPlacement(2, 2, true)).toBe(true);
    expect(isValidSlotPlacement(3, 2, true)).toBe(false); // straddles lunch at 3
    expect(isValidSlotPlacement(4, 2, true)).toBe(true);
    expect(isValidSlotPlacement(6, 2, true)).toBe(true);
    expect(isValidSlotPlacement(7, 2, true)).toBe(false); // exceeds 8 periods

    // 4-hour lab: must start at 0 or 4
    expect(isValidSlotPlacement(0, 4, true)).toBe(true);
    expect(isValidSlotPlacement(1, 4, true)).toBe(false);
    expect(isValidSlotPlacement(2, 4, true)).toBe(false);
    expect(isValidSlotPlacement(3, 4, true)).toBe(false);
    expect(isValidSlotPlacement(4, 4, true)).toBe(true);
    expect(isValidSlotPlacement(5, 4, true)).toBe(false);
  });

  it("computes valid start periods for accessible dropdown picker", () => {
    const singleHours = getValidStartPeriods(1, false);
    expect(singleHours).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);

    const lab2Hours = getValidStartPeriods(2, true);
    expect(lab2Hours).toEqual([0, 2, 4, 5, 6]);

    const lab4Hours = getValidStartPeriods(4, true);
    expect(lab4Hours).toEqual([0, 4]);
  });

  it("constructs candidate timetable moving only the target session block", () => {
    // Move sec-1 (day 0, period 0, span 1) to Wednesday (day 2), period 5
    const originalSession = {
      sectionId: "sec-1",
      day: 0,
      period: 0,
      span: 1,
    };

    const candidate = buildCandidateTimetable(mockSections, originalSession, 2, 5);

    // Sec-1 should have its day 0 slot moved to day 2, period 5
    const candidateSec1 = candidate.sections.find((s) => s.id === "sec-1");
    expect(candidateSec1).toBeDefined();

    const movedSlot = candidateSec1?.slots.find((s) => s.blockIndex === 0);
    expect(movedSlot?.day).toBe(2);
    expect(movedSlot?.period).toBe(5);

    // Sec-1's second slot (blockIndex 1) on day 2 period 2 should remain unchanged
    const secondSlot = candidateSec1?.slots.find((s) => s.blockIndex === 1);
    expect(secondSlot?.day).toBe(2);
    expect(secondSlot?.period).toBe(2);

    // Unrelated sections should not be mutated
    const candidateSec7 = candidate.sections.find((s) => s.id === "sec-7");
    expect(candidateSec7?.slots).toEqual(mockSections.find((s) => s.id === "sec-7")?.slots);
  });

  it("preserves offsets when moving a multi-period lab block", () => {
    // Move sec-7 (2-period lab on day 1, starting at P0) to Thursday (day 3), starting at P4
    const originalSession = {
      sectionId: "sec-7",
      day: 1,
      period: 0,
      span: 2,
    };

    const candidate = buildCandidateTimetable(mockSections, originalSession, 3, 4);
    const candidateSec7 = candidate.sections.find((s) => s.id === "sec-7");

    expect(candidateSec7?.slots).toHaveLength(2);
    expect(candidateSec7?.slots[0]).toMatchObject({
      day: 3,
      period: 4,
      periodOffset: 0,
      lengthInPeriods: 2,
      labRoom: "Lab1",
    });
    expect(candidateSec7?.slots[1]).toMatchObject({
      day: 3,
      period: 5,
      periodOffset: 1,
      lengthInPeriods: 2,
      labRoom: "Lab1",
    });
  });

  it("supports cross-batch collision navigation targeting", () => {
    const collision: CollisionPair = {
      sectionA: "sec-1",
      sectionB: "sec-7",
      day: 1,
      period: 0,
      reason: "faculty",
      detail: "Faculty overlap",
    };

    // Looking up sectionA finds batch 1 (Sem 6)
    const secA = mockSections.find((s) => s.id === collision.sectionA);
    const batchA = mockBatches.find((b) => b.id === secA?.batchId);
    expect(batchA?.semester).toBe(6);
    expect(batchA?.id).toBe("1");

    // Looking up sectionB finds batch 7 (Sem 2)
    const secB = mockSections.find((s) => s.id === collision.sectionB);
    const batchB = mockBatches.find((b) => b.id === secB?.batchId);
    expect(batchB?.semester).toBe(2);
    expect(batchB?.id).toBe("7");
  });

  it("schedules elective bundles together and shows them only in the respective batches they belong to", () => {
    // Scenario:
    // Sem 7 has batches N (id "8"), P (id "9"), Q (id "10")
    // Offering A (DevOps B1) has students from P and Q (contributing: ["9", "10"])
    // Offering B (SPM) has students from N and Q (contributing: ["8", "10"])
    // Both are bundled in Slot #1 at Day 0, Period 1
    const sem7Batches: Batch[] = [
      { id: "8", label: "N", semester: 7, studentCount: 81 },
      { id: "9", label: "P", semester: 7, studentCount: 80 },
      { id: "10", label: "Q", semester: 7, studentCount: 78 },
      { id: "comp-devops", label: "DevOps [B1]", semester: -1, studentCount: 33, contributingBatchIds: ["9", "10"] },
      { id: "comp-spm", label: "Software Project Management", semester: -1, studentCount: 54, contributingBatchIds: ["8", "10"] },
    ];

    const bundledSections: TimetableSection[] = [
      {
        id: "sec-devops",
        courseId: "c-devops",
        courseName: "DevOps",
        batchId: "comp-devops",
        contributingBatchIds: ["9", "10"],
        faculty: [{ staffId: "st-velvizhy", name: "Dr. Faculty 1" }],
        slots: [{ day: 0, period: 1, classroom: "1", isLab: false, blockIndex: 0, lengthInPeriods: 1 }],
      },
      {
        id: "sec-spm",
        courseId: "c-spm",
        courseName: "Software Project Management",
        batchId: "comp-spm",
        contributingBatchIds: ["8", "10"],
        faculty: [{ staffId: "st-bhuvaneshwari", name: "Dr. Faculty 4" }],
        slots: [{ day: 0, period: 1, classroom: "2", isLab: false, blockIndex: 0, lengthInPeriods: 1 }],
      },
    ];

    const courses: Course[] = [
      { id: "c-devops", code: "CS23016", name: "DevOps", type: "Theory", theoryHours: 1, labHours: 0 },
      { id: "c-spm", code: "CS23018", name: "Software Project Management", type: "Theory", theoryHours: 1, labHours: 0 },
    ];
    const staff: Staff[] = [
      { id: "st-velvizhy", name: "Dr. Faculty 1" },
      { id: "st-bhuvaneshwari", name: "Dr. Faculty 4" },
    ];

    const gridSessions = buildSessions(bundledSections, courses, staff, sem7Batches);

    // 1. Batch N view (id "8"):
    // SPM has students from N; DevOps does NOT have students from N.
    // Result: ONLY SPM should be visible in Batch N!
    const batchNSessions = gridSessions.filter(
      (s) => s.batchId === "8" || s.contributingBatchIds?.map(String).includes("8")
    );
    expect(batchNSessions).toHaveLength(1);
    expect(batchNSessions[0]?.courseName).toBe("Software Project Management");

    // 2. Batch P view (id "9"):
    // DevOps has students from P; SPM does NOT have students from P.
    // Result: ONLY DevOps should be visible in Batch P!
    const batchPSessions = gridSessions.filter(
      (s) => s.batchId === "9" || s.contributingBatchIds?.map(String).includes("9")
    );
    expect(batchPSessions).toHaveLength(1);
    expect(batchPSessions[0]?.courseName).toBe("DevOps");

    // 3. Batch Q view (id "10"):
    // BOTH DevOps and SPM have students from Q.
    // Result: BOTH courses are visible concurrently bundled at Day 0 Period 1!
    const batchQSessions = gridSessions.filter(
      (s) => s.batchId === "10" || s.contributingBatchIds?.map(String).includes("10")
    );
    expect(batchQSessions).toHaveLength(2);
    const qCourseNames = batchQSessions.map((s) => s.courseName).sort();
    expect(qCourseNames).toEqual(["DevOps", "Software Project Management"]);
    // Both scheduled in the exact same time slot
    expect(batchQSessions[0]?.day).toBe(0);
    expect(batchQSessions[0]?.period).toBe(1);
    expect(batchQSessions[1]?.day).toBe(0);
    expect(batchQSessions[1]?.period).toBe(1);
  });

  it("groups duplicate composite elective cohort labels so all sections render together", () => {
    const compBatches: Batch[] = [
      { id: "18", label: "CS23016 - DevOps", semester: -1, studentCount: 83, contributingBatchIds: ["8", "9", "10"] },
      { id: "19", label: "CS23016 - DevOps", semester: -1, studentCount: 82, contributingBatchIds: ["4", "9", "10"] },
      { id: "20", label: "CS23016 - DevOps", semester: -1, studentCount: 83, contributingBatchIds: ["4", "5"] },
      { id: "21", label: "CS23016 - DevOps", semester: -1, studentCount: 83, contributingBatchIds: ["4", "5", "6"] },
      { id: "7", label: "CS23018 - Software Project Management", semester: -1, studentCount: 50, contributingBatchIds: ["4", "5", "6"] },
      { id: "17", label: "CS23018 - Software Project Management", semester: -1, studentCount: 82, contributingBatchIds: ["8", "9", "10"] },
      { id: "16", label: "CS23005 - Business Analytics", semester: -1, studentCount: 79, contributingBatchIds: ["8", "9", "10"] },
    ];

    const groups = groupCompositeBatches(compBatches);
    expect(groups.map((g) => g.optionLabel)).toEqual([
      "CS23005 - Business Analytics",
      "CS23016 - DevOps (4 cohorts)",
      "CS23018 - Software Project Management (2 cohorts)",
    ]);

    const devopsGroup = findCohortGroup(groups, "19");
    expect(devopsGroup).toBeDefined();
    expect(devopsGroup?.batchIds).toEqual(["18", "19", "20", "21"]);
    expect(resolveCohortSelectionId(groups, "21")).toBe(devopsGroup?.id);
    expect(resolveCohortSelectionId(groups, "nonexistent")).toBe(groups[0]?.id);
  });
});
