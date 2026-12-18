/**
 * DEMONSTRATION DATA ONLY. Not produced by the C++ solver, not loaded from
 * data/normalized/dataset.json. Used so the UI can be browsed in the preview.
 */
import type {
  ActivityItem,
  Batch,
  CompatBundle,
  Course,
  CourseEnrollment,
  PairOverlap,
  Room,
  Staff,
  TimetableSection,
} from "@/types/scheduler";

export const demoCourses: Course[] = [
  { id: "C01", code: "CS301", name: "Data Structures", type: "lecture", theoryHours: 3, labHours: 0 },
  { id: "C02", code: "CS302", name: "Operating Systems", type: "lecture", theoryHours: 3, labHours: 2, requiredRoom: "OS Lab" },
  { id: "C03", code: "CS303L", name: "DBMS Laboratory", type: "lab", theoryHours: 0, labHours: 3, requiredRoom: "DB Lab" },
  { id: "C04", code: "MA301", name: "Discrete Mathematics", type: "lecture", theoryHours: 3, labHours: 0 },
  { id: "C05", code: "CS304", name: "Computer Networks", type: "lecture", theoryHours: 3, labHours: 0 },
  { id: "C06", code: "CS305T", name: "Algorithms Tutorial", type: "tutorial", theoryHours: 1, labHours: 0 },
  { id: "E01", code: "EL401", name: "Machine Learning", type: "lecture", theoryHours: 3, labHours: 0 },
  { id: "E02", code: "EL402", name: "Cryptography", type: "lecture", theoryHours: 3, labHours: 0 },
  { id: "E03", code: "EL403", name: "Computer Vision", type: "lecture", theoryHours: 3, labHours: 0 },
  { id: "E04", code: "EL404", name: "Cloud Computing", type: "lecture", theoryHours: 3, labHours: 0 },
  { id: "E05", code: "EL405", name: "Natural Language Processing", type: "lecture", theoryHours: 3, labHours: 0 },
];

export const demoStaff: Staff[] = [
  { id: "S01", name: "Dr. A. Raman" },
  { id: "S02", name: "Dr. K. Meera" },
  { id: "S03", name: "Prof. V. Iyer" },
  { id: "S04", name: "Dr. S. Nair" },
  { id: "S05", name: "Ms. P. Das" },
  { id: "S06", name: "Dr. R. Menon" },
];

export const demoRooms: Room[] = [
  { id: "A-101", kind: "classroom", capacity: 80 },
  { id: "A-102", kind: "classroom", capacity: 80 },
  { id: "A-201", kind: "classroom", capacity: 80 },
  { id: "B-104", kind: "classroom", capacity: 80 },
  { id: "OS Lab", kind: "lab", labType: "Systems", capacity: 60 },
  { id: "DB Lab", kind: "lab", labType: "Database", capacity: 60 },
];

export const demoBatches: Batch[] = [
  { id: "B3A", label: "CSE 3A", semester: 5, studentCount: 62 },
  { id: "B3B", label: "CSE 3B", semester: 5, studentCount: 58 },
  { id: "B4E", label: "CSE 4 Electives", semester: 7, studentCount: 0, contributingBatchIds: ["B4A", "B4B"] },
  { id: "B4A", label: "CSE 4A", semester: 7, studentCount: 60, parentId: "B4E" },
  { id: "B4B", label: "CSE 4B", semester: 7, studentCount: 57, parentId: "B4E" },
];

const s = (day: 0 | 1 | 2 | 3 | 4, period: number, classroom?: string, labRoom?: string) => ({ day, period, classroom, labRoom });

export const demoSections: TimetableSection[] = [
  { id: "SEC-01", courseId: "C01", batchId: "B3A", faculty: [{ staffId: "S01" }], slots: [s(0, 0, "A-101"), s(2, 1, "A-101"), s(4, 2, "A-101")] },
  { id: "SEC-02", courseId: "C02", batchId: "B3A", faculty: [{ staffId: "S02" }], slots: [s(0, 2, "A-101"), s(3, 0, "A-101")] },
  { id: "SEC-03", courseId: "C03", batchId: "B3A", faculty: [{ staffId: "S05" }, { staffId: "S02" }], slots: [s(1, 4, undefined, "DB Lab"), s(1, 5, undefined, "DB Lab"), s(1, 6, undefined, "DB Lab")] },
  { id: "SEC-04", courseId: "C04", batchId: "B3A", faculty: [{ staffId: "S03" }], slots: [s(1, 0, "A-101"), s(3, 2, "A-101"), s(4, 0, "A-101")] },
  { id: "SEC-05", courseId: "C05", batchId: "B3B", faculty: [{ staffId: "S04" }], slots: [s(0, 0, "A-102"), s(2, 3, "A-102"), s(3, 1, "A-102")] },
  { id: "SEC-06", courseId: "C06", batchId: "B3A", faculty: [{ staffId: "S01" }], slots: [s(2, 4, "A-201")] },
  { id: "SEC-07", courseId: "C01", batchId: "B3B", faculty: [{ staffId: "S01" }], slots: [s(0, 1, "A-102"), s(2, 1, "A-102"), s(4, 3, "A-102")] },
  { id: "SEC-08", courseId: "E01", batchId: "B4E", faculty: [{ staffId: "S06" }], slots: [s(0, 4, "B-104"), s(3, 4, "B-104")] },
  { id: "SEC-09", courseId: "E02", batchId: "B4E", faculty: [{ staffId: "S03" }], slots: [s(0, 4, "A-201"), s(3, 4, "A-201")] },
  { id: "SEC-10", courseId: "E03", batchId: "B4E", faculty: [{ staffId: "S04" }], slots: [s(1, 2, "B-104"), s(4, 5, "B-104")] },
  { id: "SEC-11", courseId: "C02", batchId: "B3B", faculty: [{ staffId: "S02" }], slots: [s(1, 1, "A-102"), s(4, 1, "A-102")] },
  { id: "SEC-12", courseId: "C05", batchId: "B3A", faculty: [{ staffId: "S04" }], slots: [s(2, 6, "A-101"), s(4, 6, "A-101")] },
];

/** Demo-only conflict markers so the UI can show its conflict treatment. Not validator output. */
export const demoConflictSectionIds = new Set(["SEC-01", "SEC-07"]);

export const demoEnrollments: CourseEnrollment[] = [
  { courseId: "E01", courseName: "Machine Learning", source: "demo", enrollmentCount: 48, dataQuality: "ok", warnings: [], studentIds: [] },
  { courseId: "E02", courseName: "Cryptography", source: "demo", enrollmentCount: 31, dataQuality: "ok", warnings: [], studentIds: [] },
  { courseId: "E03", courseName: "Computer Vision", source: "demo", enrollmentCount: 37, dataQuality: "partial", warnings: ["8 rows missing roll numbers"], studentIds: [] },
  { courseId: "E04", courseName: "Cloud Computing", source: "demo", enrollmentCount: 29, dataQuality: "ok", warnings: [], studentIds: [] },
  { courseId: "E05", courseName: "Natural Language Processing", source: "demo", enrollmentCount: 0, dataQuality: "missing", warnings: ["No enrollment file found"], studentIds: [] },
];

const pair = (a: string, b: string, sh: number, status: PairOverlap["status"], warnings: string[] = []): PairOverlap => {
  const ea = demoEnrollments.find((e) => e.courseId === a)!;
  const eb = demoEnrollments.find((e) => e.courseId === b)!;
  const min = Math.min(ea.enrollmentCount, eb.enrollmentCount);
  return {
    courseA: a, courseB: b, nameA: ea.courseName, nameB: eb.courseName,
    enrollmentA: ea.enrollmentCount, enrollmentB: eb.enrollmentCount,
    sharedCount: sh, overlapPct: min ? Math.round((sh / min) * 1000) / 10 : 0, status, warnings,
  };
};

export const demoPairs: PairOverlap[] = [
  pair("E01", "E02", 0, "compatible"),
  pair("E01", "E03", 14, "conflict"),
  pair("E01", "E04", 0, "compatible"),
  pair("E01", "E05", 0, "unknown", ["NLP enrollment missing"]),
  pair("E02", "E03", 0, "needs_review", ["Computer Vision data partial"]),
  pair("E02", "E04", 6, "conflict"),
  pair("E02", "E05", 0, "unknown", ["NLP enrollment missing"]),
  pair("E03", "E04", 0, "needs_review", ["Computer Vision data partial"]),
  pair("E03", "E05", 0, "unknown", ["NLP enrollment missing"]),
  pair("E04", "E05", 0, "unknown", ["NLP enrollment missing"]),
];

export const demoBundles: CompatBundle[] = [
  { id: "BND-1", courseIds: ["E01", "E02"], courseNames: ["Machine Learning", "Cryptography"], status: "approved", approvedAt: "2026-10-14T10:20:00Z" },
  { id: "BND-2", courseIds: ["E01", "E04"], courseNames: ["Machine Learning", "Cloud Computing"], status: "candidate" },
  { id: "BND-3", courseIds: ["E02", "E03"], courseNames: ["Cryptography", "Computer Vision"], status: "needs_review", notes: ["Partial enrollment data for Computer Vision"] },
  { id: "BND-4", courseIds: ["E03", "E04"], courseNames: ["Computer Vision", "Cloud Computing"], status: "infeasible", notes: ["Example: shared faculty would collide (illustrative)"] },
];

export const demoActivity: ActivityItem[] = [
  { id: "a1", at: "Demo", text: "Demo dataset loaded in the browser preview" },
  { id: "a2", at: "Demo", text: "Example bundle BND-1 shown as approved (illustrative)" },
  { id: "a3", at: "Demo", text: "Scheduler bridge not connected — generation not run" },
];
