import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { buildSessions } from "@/features/timetable/build-sessions";
import { TimetableCourseTile, type GridSession } from "@/features/timetable/TimetableGrid";
import { CoursesFacultyPage } from "@/features/resources/CoursesFacultyPage";
import { NewTimetablePage } from "@/features/new-timetable/NewTimetablePage";
import type { Course, TimetableSection, Staff, Batch } from "@/types/scheduler";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("@/services/scheduler/queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/scheduler/queries")>();
  return {
    ...actual,
    coursesQuery: {
      queryKey: ["courses"],
      queryFn: () => Promise.resolve({ status: "success", data: [] }),
    },
    facultyQuery: {
      queryKey: ["faculty"],
      queryFn: () => Promise.resolve({ status: "success", data: [] }),
    },
    timetableQuery: {
      queryKey: ["timetable"],
      queryFn: () =>
        Promise.resolve({
          status: "success",
          data: {
            sections: [],
            courses: [],
            staff: [],
            batches: [],
          },
        }),
    },
    workspacesQuery: {
      queryKey: ["workspaces"],
      queryFn: () =>
        Promise.resolve({
          status: "success",
          data: { activeWorkspaceId: "default", workspaces: [] },
        }),
    },
    activeWorkspaceQuery: {
      queryKey: ["activeWorkspace"],
      queryFn: () =>
        Promise.resolve({
          status: "success",
          data: { id: "default", name: "Default" },
        }),
    },
    validationQuery: {
      queryKey: ["validation"],
      queryFn: () =>
        Promise.resolve({
          status: "success",
          data: { valid: true, hardViolations: [], softViolations: [] },
        }),
    },
  };
});

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Session Type Refinements", () => {
  it("buildSessions correctly assigns isLab to theory and lab slots of a TheoryIntLab course", () => {
    const courses: Course[] = [
      {
        id: "C_CS302",
        code: "CS302",
        name: "Operating Systems",
        type: "TheoryIntLab",
        theoryHours: 3,
        labHours: 2,
      },
    ];

    const staff: Staff[] = [{ id: "S01", name: "Dr. Smith" }];
    const batches: Batch[] = [{ id: "B1", label: "CSE-A", semester: 5, studentCount: 60 }];

    const sections: TimetableSection[] = [
      {
        id: "SEC_CS302",
        courseId: "C_CS302",
        batchId: "B1",
        faculty: [{ staffId: "S01" }],
        slots: [
          // Mon P1: Theory session
          { day: 0, period: 1, classroom: "CR-101", isLab: false },
          // Wed P2-P3: Lab session
          { day: 2, period: 2, labRoom: "LAB-201", isLab: true },
          { day: 2, period: 3, labRoom: "LAB-201", isLab: true },
        ],
      },
    ];

    const sessions = buildSessions(sections, courses, staff, batches);

    expect(sessions).toHaveLength(2);

    const theorySession = sessions.find((s) => s.day === 0 && s.period === 1);
    expect(theorySession).toBeDefined();
    expect(theorySession?.isLab).toBe(false);
    expect(theorySession?.type).toBe("TheoryIntLab");
    expect(theorySession?.span).toBe(1);

    const labSession = sessions.find((s) => s.day === 2 && s.period === 2);
    expect(labSession).toBeDefined();
    expect(labSession?.isLab).toBe(true);
    expect(labSession?.type).toBe("TheoryIntLab");
    expect(labSession?.span).toBe(2);
  });

  it("buildSessions separates theory faculty for theory slots and lab in-charge + lab assistant for lab slots in TheoryIntLab courses", () => {
    const courses: Course[] = [
      {
        id: "2",
        code: "CS6308",
        name: "Java Programming",
        type: "TheoryIntLab",
        theoryHours: 3,
        labHours: 4,
      },
    ];

    const staff: Staff[] = [
      { id: "3", name: "Dr. Faculty 3" },
      { id: "4", name: "Dr. Faculty 6" },
    ];

    const batches: Batch[] = [{ id: "1", label: "N", semester: 6, studentCount: 60 }];

    const sections: TimetableSection[] = [
      {
        id: "4",
        courseId: "2",
        batchId: "1",
        faculty: [
          { staffId: "3", name: "Dr. Faculty 3", role: "primary" },
          { staffId: "3", name: "Dr. Faculty 3", role: "labFaculty" },
          { staffId: "4", name: "Dr. Faculty 6", role: "labAssistant" },
        ],
        slots: [
          // Wed P0: Theory session
          { day: 2, period: 0, classroom: "0", isLab: false },
          // Thu P0-P3: 4-hour Lab session
          { day: 3, period: 0, labRoom: "Ground", isLab: true },
          { day: 3, period: 1, labRoom: "Ground", isLab: true },
          { day: 3, period: 2, labRoom: "Ground", isLab: true },
          { day: 3, period: 3, labRoom: "Ground", isLab: true },
        ],
      },
    ];

    const sessions = buildSessions(sections, courses, staff, batches);
    expect(sessions).toHaveLength(2);

    const theorySession = sessions.find((s) => s.day === 2 && s.period === 0);
    expect(theorySession).toBeDefined();
    expect(theorySession?.isLab).toBe(false);
    // Theory slot: only the theory faculty (Dr. Faculty 3)
    expect(theorySession?.faculty).toBe("Dr. Faculty 3");
    expect(theorySession?.facultyStaffIds).toEqual(["3"]);
    expect(theorySession?.facultyMembers).toHaveLength(1);
    expect(theorySession?.facultyMembers?.[0]?.role).toBe("primary");

    const labSession = sessions.find((s) => s.day === 3 && s.period === 0);
    expect(labSession).toBeDefined();
    expect(labSession?.isLab).toBe(true);
    expect(labSession?.span).toBe(4);
    // Lab slot: lab in-charge (Dr. Faculty 3) + lab assistant (Dr. Faculty 6)
    expect(labSession?.faculty).toBe("Dr. Faculty 3, Dr. Faculty 6");
    expect(labSession?.facultyStaffIds).toEqual(["3", "4"]);
    expect(labSession?.facultyMembers).toHaveLength(2);
    expect(labSession?.facultyMembers?.[0]?.role).toBe("labFaculty");
    expect(labSession?.facultyMembers?.[1]?.role).toBe("labAssistant");
  });

  it("TimetableCourseTile displays separated faculty correctly for TheoryIntLab sessions", () => {
    const theorySession: GridSession = {
      key: "s-theory",
      sectionId: "sec-4",
      day: 2,
      period: 0,
      span: 1,
      courseCode: "CS6308",
      courseName: "Java Programming",
      type: "TheoryIntLab",
      batch: "N",
      faculty: "Dr. Faculty 3",
      room: "0",
      conflict: false,
      isLab: false,
    };

    const { unmount } = render(<TimetableCourseTile s={theorySession} />);
    expect(screen.getByText("Dr. Faculty 3")).toBeInTheDocument();
    expect(screen.queryByText(/Dr\.\s?Faculty\s?6/)).not.toBeInTheDocument();
    unmount();

    const labSession: GridSession = {
      key: "s-lab",
      sectionId: "sec-4",
      day: 3,
      period: 0,
      span: 4,
      courseCode: "CS6308",
      courseName: "Java Programming",
      type: "TheoryIntLab",
      batch: "N",
      faculty: "Dr. Faculty 3, Dr. Faculty 6",
      room: "Ground",
      conflict: false,
      isLab: true,
    };

    render(<TimetableCourseTile s={labSession} />);
    expect(screen.getByText("Dr. Faculty 3, Dr. Faculty 6")).toBeInTheDocument();
  });

  it("TimetableCourseTile renders Theory badge for theory slot and Lab badge for lab slot of TheoryIntLab course", () => {
    const theorySession: GridSession = {
      key: "s1",
      sectionId: "sec1",
      day: 0,
      period: 1,
      span: 1,
      courseCode: "CS302",
      courseName: "Operating Systems",
      type: "TheoryIntLab",
      batch: "CSE-A",
      faculty: "Dr. Smith",
      room: "CR-101",
      conflict: false,
      isLab: false,
    };

    const { unmount } = render(<TimetableCourseTile s={theorySession} />);
    expect(screen.getByText("Theory")).toBeInTheDocument();
    expect(screen.queryByText("Lab")).not.toBeInTheDocument();
    expect(screen.queryByText("Theory + Lab")).not.toBeInTheDocument();
    unmount();

    const labSession: GridSession = {
      ...theorySession,
      key: "s2",
      day: 2,
      period: 2,
      span: 2,
      room: "LAB-201",
      isLab: true,
    };

    render(<TimetableCourseTile s={labSession} />);
    expect(screen.getByText("Lab")).toBeInTheDocument();
    expect(screen.queryByText("Theory + Lab")).not.toBeInTheDocument();
  });

  it("TimetableCourseTile renders Theory badge for lecture type courses", () => {
    const lectureSession: GridSession = {
      key: "s3",
      sectionId: "sec3",
      day: 1,
      period: 0,
      span: 1,
      courseCode: "MA301",
      courseName: "Discrete Mathematics",
      type: "lecture",
      batch: "CSE-A",
      faculty: "Dr. John",
      room: "CR-102",
      conflict: false,
    };

    render(<TimetableCourseTile s={lectureSession} />);
    expect(screen.getByText("Theory")).toBeInTheDocument();
    expect(screen.queryByText("Lecture")).not.toBeInTheDocument();
  });

  it("TimetableCourseTile renders Lab (Elective) badge and lab styles for elective lab sessions", () => {
    const electiveLabSession: GridSession = {
      key: "s-elec-lab",
      sectionId: "sec-devops-lab",
      day: 0,
      period: 4,
      span: 2,
      courseCode: "CS23016",
      courseName: "DevOps",
      type: "TheoryIntLab",
      batch: "CS23016 - DevOps",
      faculty: "Dr. Faculty 1, Dr. Faculty 8",
      room: "Ground",
      conflict: false,
      isElectiveCohort: true,
      isLab: true,
    };

    const { container, unmount } = render(<TimetableCourseTile s={electiveLabSession} />);
    const badge = screen.getByText("Lab (Elective)");
    expect(badge).toBeInTheDocument();
    // Verify it follows other labs card styling (border-l-lab, text-lab, etc.)
    expect(badge.className).toContain("text-lab");
    expect(badge.className).toContain("border-lab");
    expect(container.firstChild).toHaveClass("border-l-lab");
    unmount();

    const electiveTheorySession: GridSession = {
      ...electiveLabSession,
      key: "s-elec-theory",
      span: 1,
      room: "3",
      isLab: false,
    };

    render(<TimetableCourseTile s={electiveTheorySession} />);
    const theoryBadge = screen.getByText("Elective");
    expect(theoryBadge).toBeInTheDocument();
    expect(theoryBadge.className).toContain("text-silver");
    expect(screen.queryByText("Lab (Elective)")).not.toBeInTheDocument();
  });

  it("TimetableCourseTile handles onSelect when clicked on elective cards", () => {
    const onSelect = vi.fn();
    const electiveSession: GridSession = {
      key: "s-elec-click",
      sectionId: "sec-devops",
      day: 0,
      period: 4,
      span: 2,
      courseCode: "CS23016",
      courseName: "DevOps",
      type: "TheoryIntLab",
      batch: "CS23016 - DevOps",
      faculty: "Dr. Faculty 1",
      room: "Ground",
      conflict: false,
      isElectiveCohort: true,
      isLab: true,
    };

    render(<TimetableCourseTile s={electiveSession} onSelect={onSelect} canDrag={false} />);
    const tile = screen.getByRole("button", { name: /DevOps/i });
    fireEvent.pointerDown(tile);
    expect(onSelect).toHaveBeenCalledWith(electiveSession);
  });

  it("CoursesFacultyPage does not contain Tutorial in type filters and uses Theory", async () => {
    renderWithClient(<CoursesFacultyPage />);

    expect(screen.queryByText("Tutorial")).not.toBeInTheDocument();
    expect(await screen.findByRole("combobox", { name: /course type/i })).toBeInTheDocument();
  });

  it("NewTimetablePage Step 1 does not contain Isolated Storage Allocation info card", async () => {
    renderWithClient(<NewTimetablePage />);

    expect(screen.queryByText("Isolated Storage Allocation")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Raw documents, normalized datasets, elective reports/i)
    ).not.toBeInTheDocument();
  });

  it("TimetableCourseTile renders S5-N batch label when semester is 5 and batch is N", () => {
    const session: GridSession = {
      key: "s-5n",
      sectionId: "sec-5n",
      day: 0,
      period: 0,
      span: 1,
      courseCode: "CS23501",
      courseName: "Operating Systems",
      type: "Theory",
      batch: "N",
      semester: 5,
      faculty: "Dr. Faculty 23",
      room: "Classroom 2",
      conflict: false,
      isElectiveCohort: false,
      isLab: false,
    };

    render(<TimetableCourseTile s={session} onSelect={vi.fn()} canDrag={false} />);
    expect(screen.getByText("S5-N")).toBeInTheDocument();
  });

  it("filtering by staff displays sessions across all batches irrespective of active batch", () => {
    // Session in Batch 5N (Sem 5)
    const session5N: GridSession = {
      key: "s-5n",
      sectionId: "sec-5n",
      day: 0,
      period: 0,
      span: 1,
      courseCode: "CS23501",
      courseName: "Operating Systems",
      type: "Theory",
      batch: "N",
      batchId: "4",
      semester: 5,
      faculty: "Dr. Faculty 23",
      facultyStaffIds: ["st-bose"],
      room: "Classroom 2",
      conflict: false,
      isElectiveCohort: false,
      isLab: false,
    };

    // Session in Batch 3Q (Sem 3)
    const session3Q: GridSession = {
      key: "s-3q",
      sectionId: "sec-3q",
      day: 1,
      period: 2,
      span: 1,
      courseCode: "CS23301",
      courseName: "Software Engineering",
      type: "Theory",
      batch: "Q",
      batchId: "3",
      semester: 3,
      faculty: "Dr. Faculty 23",
      facultyStaffIds: ["st-bose"],
      room: "Classroom 3",
      conflict: false,
      isElectiveCohort: false,
      isLab: false,
    };

    // Other faculty session in Batch 5N
    const sessionOther: GridSession = {
      key: "s-other",
      sectionId: "sec-other",
      day: 2,
      period: 3,
      span: 1,
      courseCode: "CS23502",
      courseName: "Networks",
      type: "Theory",
      batch: "N",
      batchId: "4",
      semester: 5,
      faculty: "Dr. Faculty 2",
      facultyStaffIds: ["st-saravanan"],
      room: "Classroom 1",
      conflict: false,
      isElectiveCohort: false,
      isLab: false,
    };

    const allSessions = [session5N, session3Q, sessionOther];

    // User is currently viewing Batch 5N (batchId = 4)
    const selectedBatchId = "4";

    // When NO filter is active: only sessions for selectedBatchId (4) are returned
    const noFilter = allSessions.filter((s) => s.batchId === selectedBatchId);
    expect(noFilter.map((s) => s.key)).toEqual(["s-5n", "s-other"]);

    // When staff filter "st-bose" is active: returns all sessions for Faculty23 irrespective of batchId
    const boseFilter = "st-bose";
    const filteredForBose = allSessions.filter((s) =>
      s.facultyStaffIds?.includes(boseFilter)
    );
    expect(filteredForBose.map((s) => s.key)).toEqual(["s-5n", "s-3q"]);
    expect(filteredForBose.some((s) => s.batchId === "3")).toBe(true);
    expect(filteredForBose.some((s) => s.batchId === "4")).toBe(true);
  });

  it("strictly filters sessions by session-specific faculty assignments without false positives from section roster", () => {
    // Scenario replicating user issue:
    // Course: CS23304 Java Programming
    // Theory Faculty: Dr. Faculty 13 (staffId: "9")
    // Lab Assistant: Dr. Faculty 20 (staffId: "17")
    const sectionRoster = [
      { staffId: "9", role: "primary" },
      { staffId: "9", role: "labFaculty" },
      { staffId: "17", role: "labAssistant" },
    ];

    const theorySession: GridSession = {
      key: "s-theory",
      sectionId: "sec-13",
      day: 2,
      period: 2,
      span: 1,
      courseCode: "CS23304",
      courseName: "Java Programming",
      type: "Theory",
      batch: "N",
      batchId: "1",
      semester: 3,
      faculty: "Dr. Faculty 13",
      facultyStaffIds: ["9"],
      room: "Classroom 4",
      conflict: false,
      isElectiveCohort: false,
      isLab: false,
    };

    const labSession: GridSession = {
      key: "s-lab",
      sectionId: "sec-13",
      day: 3,
      period: 0,
      span: 4,
      courseCode: "CS23304",
      courseName: "Java Programming",
      type: "Lab",
      batch: "N",
      batchId: "1",
      semester: 3,
      faculty: "Dr. Faculty 13, Dr. Faculty 20",
      facultyStaffIds: ["9", "17"],
      room: "Lab Ground",
      conflict: false,
      isElectiveCohort: false,
      isLab: true,
    };

    const sessions = [theorySession, labSession];

    // Simulate TimetablePage filter logic for faculty="17" (Dr. Faculty 20)
    const targetFaculty = "17";
    const karthikaSessions = sessions.filter((s) => {
      const matchesStaffId =
        s.facultyStaffIds && s.facultyStaffIds.length > 0
          ? s.facultyStaffIds.map(String).includes(targetFaculty)
          : Boolean(sectionRoster.some((f) => String(f.staffId) === targetFaculty));
      return matchesStaffId;
    });

    // Dr. Faculty 20 should ONLY see the lab session, NOT Dr. Faculty 13's theory session
    expect(karthikaSessions.map((s) => s.key)).toEqual(["s-lab"]);
    expect(karthikaSessions.some((s) => s.key === "s-theory")).toBe(false);

    // Simulate filter for faculty="9" (Dr. Faculty 13)
    const sudhaFaculty = "9";
    const sudhaSessions = sessions.filter((s) => {
      const matchesStaffId =
        s.facultyStaffIds && s.facultyStaffIds.length > 0
          ? s.facultyStaffIds.map(String).includes(sudhaFaculty)
          : Boolean(sectionRoster.some((f) => String(f.staffId) === sudhaFaculty));
      return matchesStaffId;
    });

    // Dr. Faculty 13 teaches both theory and lab
    expect(sudhaSessions.map((s) => s.key)).toEqual(["s-theory", "s-lab"]);
  });
});
