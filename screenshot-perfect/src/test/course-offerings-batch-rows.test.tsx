import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CoursesFacultyPage } from "@/features/resources/CoursesFacultyPage";
import { scheduler } from "@/services/scheduler";
import type { Batch, Course, Staff, TimetableSection } from "@/types/scheduler";

if (typeof global.ResizeObserver === "undefined") {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

vi.mock("@/services/scheduler", () => ({
  scheduler: {
    getCourses: vi.fn(),
    getFaculty: vi.fn(),
    getBatches: vi.fn(),
    getTimetable: vi.fn(),
    validateTimetable: vi.fn(),
    getActiveWorkspace: vi.fn().mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        id: "default",
        name: "Existing Timetable",
        status: "ready",
      },
    }),
  },
}));

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
      },
    },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("Course Offerings - Individual Batch Rows", () => {
  const sampleCourses: Course[] = [
    {
      id: "1",
      code: "CS6304",
      name: "Software Engineering",
      type: "Theory",
      theoryHours: 3,
      labHours: 0,
      requiredRoom: "Any",
    },
    {
      id: "2",
      code: "CS6308",
      name: "Java Programming",
      type: "TheoryIntLab",
      theoryHours: 3,
      labHours: 4,
      requiredRoom: "Ground Lab",
    },
    {
      id: "10",
      code: "CS6611",
      name: "Creative and Innovative Project",
      type: "Lab",
      theoryHours: 0,
      labHours: 4,
      requiredRoom: "Any Lab",
    },
  ];

  const sampleStaff: Staff[] = [
    { id: "1", name: "Dr. Faculty 1" },
    { id: "2", name: "Dr. Faculty 15" },
    { id: "3", name: "Dr. Faculty 3" },
    { id: "4", name: "Dr. Faculty 6" },
    { id: "5", name: "Dr. Faculty 9" },
    { id: "6", name: "Dr. Faculty 12" },
    { id: "23", name: "Dr. Faculty 24" },
  ];

  const sampleBatches: Batch[] = [
    { id: "1", label: "Batch N", semester: 6, studentCount: 76 },
    { id: "2", label: "Batch P", semester: 6, studentCount: 74 },
    { id: "3", label: "Batch Q", semester: 6, studentCount: 75 },
  ];

  const sampleSections: TimetableSection[] = [
    // Course 1 (Theory-only): 3 batches N, P, Q
    {
      id: "1",
      sectionId: 1,
      courseId: "1",
      batchId: "1",
      semester: 6,
      faculty: [{ staffId: "1", role: "primary" }],
      slots: [],
    },
    {
      id: "2",
      sectionId: 2,
      courseId: "1",
      batchId: "2",
      semester: 6,
      faculty: [{ staffId: "1", role: "primary" }],
      slots: [],
    },
    {
      id: "3",
      sectionId: 3,
      courseId: "1",
      batchId: "3",
      semester: 6,
      faculty: [{ staffId: "2", role: "primary" }],
      slots: [],
    },

    // Course 2 (TheoryIntLab): 3 batches N, P, Q
    {
      id: "4",
      sectionId: 4,
      courseId: "2",
      batchId: "1",
      semester: 6,
      faculty: [
        { staffId: "3", role: "primary" },
        { staffId: "3", role: "labFaculty" },
        { staffId: "4", role: "labAssistant" },
      ],
      slots: [],
    },
    {
      id: "5",
      sectionId: 5,
      courseId: "2",
      batchId: "2",
      semester: 6,
      faculty: [
        { staffId: "5", role: "primary" },
        { staffId: "5", role: "labFaculty" },
        { staffId: "6", role: "labAssistant" },
      ],
      slots: [],
    },
    {
      id: "6",
      sectionId: 6,
      courseId: "2",
      batchId: "3",
      semester: 6,
      faculty: [
        { staffId: "3", role: "primary" },
        { staffId: "3", role: "labFaculty" },
        // Unassigned labAssistant in Batch Q to test "Not specified"
      ],
      slots: [],
    },

    // Course 10 (Lab-only): 3 batches N, P, Q
    {
      id: "22",
      sectionId: 22,
      courseId: "10",
      batchId: "1",
      semester: 6,
      faculty: [
        { staffId: "23", role: "labFaculty" },
        { staffId: "5", role: "labAssistant" },
      ],
      slots: [],
    },
    {
      id: "23",
      sectionId: 23,
      courseId: "10",
      batchId: "2",
      semester: 6,
      faculty: [
        { staffId: "23", role: "labFaculty" },
        { staffId: "4", role: "labAssistant" },
      ],
      slots: [],
    },
    {
      id: "24",
      sectionId: 24,
      courseId: "10",
      batchId: "3",
      semester: 6,
      faculty: [
        { staffId: "2", role: "labFaculty" },
        { staffId: "1", role: "labAssistant" },
      ],
      slots: [],
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(scheduler.getCourses).mockResolvedValue({
      status: "success",
      source: "file",
      data: sampleCourses,
    });
    vi.mocked(scheduler.getFaculty).mockResolvedValue({
      status: "success",
      source: "file",
      data: sampleStaff,
    });
    vi.mocked(scheduler.getBatches).mockResolvedValue({
      status: "success",
      source: "file",
      data: sampleBatches,
    });
    vi.mocked(scheduler.getTimetable).mockResolvedValue({
      status: "success",
      source: "file",
      data: { sections: sampleSections, validated: true },
    });
    vi.mocked(scheduler.validateTimetable).mockResolvedValue({
      status: "success",
      source: "file",
      data: { valid: true, collisions: [], bundleViolations: [] },
    });
  });

  it("renders distinct rows for each batch offering with separate theory and lab components", async () => {
    renderWithClient(<CoursesFacultyPage />);

    // Total rows expected:
    // Course 1 (Theory only, 3 batches) -> 3 rows
    // Course 2 (Theory + Lab, 3 batches) -> 6 rows
    // Course 10 (Lab only, 3 batches) -> 3 rows
    // Total = 12 rows in table
    await waitFor(() => {
      // CS6308 Java Programming should appear 6 times (3 Theory + 3 Lab)
      const javaOccurrences = screen.getAllByText("Java Programming");
      expect(javaOccurrences.length).toBe(6);
    });

    // CS6304 Software Engineering should appear 3 times (3 Theory)
    const seOccurrences = screen.getAllByText("Software Engineering");
    expect(seOccurrences.length).toBe(3);

    // CS6611 Creative and Innovative Project should appear 3 times (3 Lab)
    const projectOccurrences = screen.getAllByText("Creative and Innovative Project");
    expect(projectOccurrences.length).toBe(3);

    // Check table headers
    expect(screen.getByRole("columnheader", { name: /Course code/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Course name/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Component/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Semester/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Batch/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Hours/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Theory faculty/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Lab faculty/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Lab-in-charge/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Room requirement/i })).toBeInTheDocument();
  });

  it("displays accurate batch-specific faculty and lab-in-charge assignments", async () => {
    renderWithClient(<CoursesFacultyPage />);

    await waitFor(() => {
      expect(screen.getAllByText("Java Programming").length).toBe(6);
    });

    // In Batch N for Java Programming: Theory & Lab faculty is Dr. Faculty 3, Lab assistant is Dr. Faculty 6
    // In Batch P for Java Programming: Theory & Lab faculty is Dr. Faculty 9, Lab assistant is Dr. Faculty 12
    // In Batch Q for Java Programming: Theory & Lab faculty is Dr. Faculty 3, Lab assistant is unassigned -> "Not specified"
    expect(screen.getByText("Dr. Faculty 12")).toBeInTheDocument();
    expect(screen.getAllByText("Dr. Faculty 6").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Not specified")).toBeInTheDocument();
  });

  it("filters rows by search input", async () => {
    renderWithClient(<CoursesFacultyPage />);

    await waitFor(() => {
      expect(screen.getAllByText("Java Programming").length).toBe(6);
    });

    const searchInput = screen.getByPlaceholderText(/Search course code, name, batch, faculty, or room/i);
    fireEvent.change(searchInput, { target: { value: "CS6308" } });

    // Only Java Programming rows (6 rows) should be present
    expect(screen.getAllByText("Java Programming").length).toBe(6);
    expect(screen.queryByText("Software Engineering")).not.toBeInTheDocument();
    expect(screen.queryByText("Creative and Innovative Project")).not.toBeInTheDocument();
  });

  it("filters rows by batch in search input", async () => {
    renderWithClient(<CoursesFacultyPage />);

    await waitFor(() => {
      expect(screen.getAllByText("Java Programming").length).toBe(6);
    });

    const searchInput = screen.getByPlaceholderText(/Search course code, name, batch, faculty, or room/i);
    fireEvent.change(searchInput, { target: { value: "Batch P" } });

    // With Batch P searched, each course should only show its Batch P row(s):
    // CS6304 -> 1 row (Theory)
    // CS6308 -> 2 rows (Theory, Lab)
    // CS6611 -> 1 row (Lab)
    // Total = 4 rows
    expect(screen.getAllByText("Batch P").length).toBe(4);
    expect(screen.queryByText("Batch N")).not.toBeInTheDocument();
    expect(screen.queryByText("Batch Q")).not.toBeInTheDocument();
  });

  it("opens detail sheet for the clicked batch offering", async () => {
    renderWithClient(<CoursesFacultyPage />);

    await waitFor(() => {
      expect(screen.getAllByText("Java Programming").length).toBe(6);
    });

    // Click on the first row with Java Programming
    const javaCells = screen.getAllByText("Java Programming");
    expect(javaCells.length).toBeGreaterThan(0);
    fireEvent.click(javaCells[0]!);

    // Detail sheet should open
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Course Code")).toBeInTheDocument();
    expect(within(dialog).getByText("CS6308")).toBeInTheDocument();
    expect(within(dialog).getByText("Batch")).toBeInTheDocument();
    expect(within(dialog).getByText("Batch N")).toBeInTheDocument();
    expect(within(dialog).getByText("Component")).toBeInTheDocument();
  });
});
