import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { computeMaximalCandidateBundles, computeSubBundles, ElectivesPage } from "../features/elective-compatibility/ElectivesPage";
import { scheduler } from "../services/scheduler";
import type { ElectiveAnalysis, PairOverlap } from "../types/scheduler";

vi.mock("@/services/scheduler", () => ({
  isTauriEnvironment: vi.fn().mockReturnValue(false),
  scheduler: {
    getElectiveAnalysis: vi.fn(),
    getCompatibleBundles: vi.fn().mockResolvedValue({ status: "success", source: "file", data: [] }),
    setApprovedBundles: vi.fn(),
    generateTimetable: vi.fn(),
    getActiveWorkspace: vi.fn().mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        id: "default",
        name: "Existing Timetable",
        electiveAnalyzed: true,
        sourceFiles: { electiveFiles: ["DevOps.xlsx"] },
      },
    }),
  },
}));

describe("Elective Compatibility & Rescheduling Overhaul", () => {
  const samplePairs: PairOverlap[] = [
    {
      courseA: "DevOps",
      courseB: "Software Project Management",
      nameA: "DevOps [B3 Dr.Faculty 1]",
      nameB: "Software Project Management [Dr.Faculty 7]",
      sectionA: "DevOps [B3 Dr.Faculty 1]",
      sectionB: "Software Project Management [Dr.Faculty 7]",
      semA: 5,
      semB: 5,
      facultyA: "Dr.Faculty 1",
      facultyB: "Dr.Faculty 7",
      enrollmentA: 83,
      enrollmentB: 51,
      sharedCount: 0,
      overlapPct: 0.0,
      status: "compatible",
      studentStatus: "SAFE",
      facultyStatus: "OK",
      schedulingFeasibility: "feasible",
      warnings: [],
    },
    {
      courseA: "DevOps",
      courseB: "DevOps",
      nameA: "DevOps [B1 Dr.Faculty 1]",
      nameB: "DevOps [B3 Dr.Faculty 1]",
      sectionA: "DevOps [B1 Dr.Faculty 1]",
      sectionB: "DevOps [B3 Dr.Faculty 1]",
      semA: 7,
      semB: 5,
      facultyA: "Dr.Faculty 1",
      facultyB: "Dr.Faculty 1",
      enrollmentA: 83,
      enrollmentB: 83,
      sharedCount: 0,
      overlapPct: 0.0,
      status: "compatible",
      studentStatus: "SAFE",
      facultyStatus: "FACULTY_COLLISION",
      schedulingFeasibility: "faculty_collision",
      warnings: ["Faculty collision: 'Dr.Faculty 1' assigned to both sections"],
    },
    {
      courseA: "DevOps",
      courseB: "DevOps",
      nameA: "DevOps [B1 Dr.Faculty 1]",
      nameB: "DevOps [B4 Dr. Faculty 11]",
      sectionA: "DevOps [B1 Dr.Faculty 1]",
      sectionB: "DevOps [B4 Dr. Faculty 11]",
      semA: 7,
      semB: 5,
      facultyA: "Dr.Faculty 1",
      facultyB: "Dr. Faculty 11",
      enrollmentA: 83,
      enrollmentB: 83,
      sharedCount: 0,
      overlapPct: 0.0,
      status: "compatible",
      studentStatus: "SAFE",
      facultyStatus: "OK",
      schedulingFeasibility: "same_course",
      warnings: ["Same course: 'DevOps' sections cannot be bundled together"],
    },
    {
      courseA: "Business Analytics",
      courseB: "DevOps",
      nameA: "Business Analytics [Sheet1]",
      nameB: "DevOps [B1 Dr.Faculty 1]",
      sectionA: "Business Analytics [Sheet1]",
      sectionB: "DevOps [B1 Dr.Faculty 1]",
      semA: 7,
      semB: 7,
      facultyA: "",
      facultyB: "Dr.Faculty 1",
      enrollmentA: 79,
      enrollmentB: 83,
      sharedCount: 15,
      overlapPct: 19.0,
      status: "conflict",
      studentStatus: "CONFLICT",
      facultyStatus: "OK",
      schedulingFeasibility: "student_conflict",
      warnings: [],
    },
    {
      courseA: "Image Processing",
      courseB: "Responsible AI",
      nameA: "Image Processing [Dr.Faculty 5]",
      nameB: "Responsible AI [Dr.Faculty 8]",
      sectionA: "Image Processing [Dr.Faculty 5]",
      sectionB: "Responsible AI [Dr.Faculty 8]",
      semA: 7,
      semB: 7,
      facultyA: "Dr.Faculty 5",
      facultyB: "Dr.Faculty 8",
      enrollmentA: 84,
      enrollmentB: 82,
      sharedCount: 0,
      overlapPct: 0.0,
      status: "compatible",
      studentStatus: "SAFE",
      facultyStatus: "OK",
      schedulingFeasibility: "feasible",
      warnings: [],
    },
  ];

  const sampleAnalysis: ElectiveAnalysis = {
    enrollments: [],
    pairs: samplePairs,
  };

  function renderElectives() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <ElectivesPage />
      </QueryClientProvider>
    );
  }

  it("distinguishes enrollment compatibility from scheduling feasibility", async () => {
    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: sampleAnalysis,
      source: "file",
    });

    renderElectives();

    await waitFor(() => {
      expect(screen.getAllByText("DevOps [B3]")[0]).toBeInTheDocument();
    });

    // Default view shows feasible eligible pairs
    expect(screen.getAllByText("Feasible").length).toBeGreaterThan(0);

    // Infeasible pairs (e.g. same-course sections or faculty collisions) are excluded from the pairwise list
    expect(screen.queryByText("DevOps [B1]")).not.toBeInTheDocument();
  });

  it("infeasible pairs cannot be selected", async () => {
    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: sampleAnalysis,
      source: "file",
    });

    renderElectives();

    await waitFor(() => {
      expect(screen.getAllByText("DevOps [B3]")[0]).toBeInTheDocument();
    });

    // Infeasible pairs (e.g. same course sections) are excluded from the selectable table
    const sameCourseCheckbox = screen.queryByRole("button", {
      name: /Select pair DevOps \[B1\] and DevOps \[B4\]/i,
    });
    expect(sameCourseCheckbox).toBeNull();
  });

  it("selecting a feasible pair dynamically locks incompatible alternatives", async () => {
    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: sampleAnalysis,
      source: "file",
    });

    renderElectives();

    await waitFor(() => {
      expect(screen.getAllByText("DevOps [B3]")[0]).toBeInTheDocument();
    });

    const selectBtn = screen.getByRole("button", {
      name: /Select pair DevOps \[B3\] and Software Project Management/i,
    });

    fireEvent.click(selectBtn);

    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection \(1 pairs selected\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Slot #1:/i)).toBeInTheDocument();
    });

    const clearBtn = screen.getByRole("button", { name: /Clear selection/i });
    fireEvent.click(clearBtn);

    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection \(0 pairs selected\)/i)).toBeInTheDocument();
    });
  });

  it("rescheduling invokes setApprovedBundles and generates timetable", async () => {
    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: sampleAnalysis,
      source: "file",
    });

    vi.mocked(scheduler.setApprovedBundles).mockResolvedValue({
      status: "success",
      data: { success: true, count: 1 },
      source: "file",
    });

    vi.mocked(scheduler.generateTimetable).mockResolvedValue({
      status: "success",
      data: { sections: [], validated: true },
      source: "solver",
    });

    renderElectives();

    await waitFor(() => {
      expect(screen.getAllByText("DevOps [B3]")[0]).toBeInTheDocument();
    });

    const selectBtn = screen.getByRole("button", {
      name: /Select pair DevOps \[B3\] and Software Project Management/i,
    });
    fireEvent.click(selectBtn);

    const rescheduleBtn = screen.getByRole("button", {
      name: /Reschedule with Selected Pairs \(1\)/i,
    });
    fireEvent.click(rescheduleBtn);

    await waitFor(() => {
      expect(scheduler.setApprovedBundles).toHaveBeenCalledWith([
        ["DevOps [B3 Dr.Faculty 1]", "Software Project Management [Dr.Faculty 7]"],
      ]);
      expect(scheduler.generateTimetable).toHaveBeenCalled();
    });
  });

  it("uses cohesive secondary button styling for Reschedule and Run Analyzer buttons", async () => {
    renderElectives();

    await waitFor(() => {
      expect(screen.getAllByText("DevOps [B3]")[0]).toBeInTheDocument();
    });

    const rescheduleBtn = screen.getByRole("button", {
      name: /Reschedule with Selected Pairs/i,
    });
    expect(rescheduleBtn.className).not.toContain("bg-silver text-surface-0");
  });

  it("selecting one pair does not inadvertently select another pair sharing course names with different faculty", async () => {
    const multiFacultyPairs: PairOverlap[] = [
      {
        courseA: "Business Analytics",
        courseB: "DevOps",
        nameA: "Business Analytics",
        nameB: "DevOps",
        sectionA: "Business Analytics",
        sectionB: "DevOps",
        semA: 7,
        semB: 5,
        facultyA: "Dr. Faculty 10",
        facultyB: "Dr. Faculty 1",
        enrollmentA: 79,
        enrollmentB: 83,
        sharedCount: 0,
        overlapPct: 0.0,
        status: "compatible",
        studentStatus: "SAFE",
        facultyStatus: "OK",
        schedulingFeasibility: "feasible",
        warnings: [],
      },
      {
        courseA: "Business Analytics",
        courseB: "DevOps",
        nameA: "Business Analytics",
        nameB: "DevOps",
        sectionA: "Business Analytics",
        sectionB: "DevOps",
        semA: 7,
        semB: 5,
        facultyA: "Dr. Faculty 10",
        facultyB: "Dr. Faculty 11",
        enrollmentA: 79,
        enrollmentB: 83,
        sharedCount: 0,
        overlapPct: 0.0,
        status: "compatible",
        studentStatus: "SAFE",
        facultyStatus: "OK",
        schedulingFeasibility: "feasible",
        warnings: [],
      },
    ];

    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: { enrollments: [], pairs: multiFacultyPairs },
      source: "file",
    });

    renderElectives();

    await waitFor(() => {
      expect(screen.getAllByText("Dr. Faculty 1")[0]).toBeInTheDocument();
      expect(screen.getAllByText("Dr. Faculty 11")[0]).toBeInTheDocument();
    });

    const selectButtons = screen.getAllByRole("button", {
      name: /Select pair Business Analytics and DevOps/i,
    });
    expect(selectButtons).toHaveLength(2);

    // Click the first pair (Dr. Faculty 1)
    fireEvent.click(selectButtons[0]!);

    // Exactly 1 pair selected, NOT 2
    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection \(1 pairs selected\)/i)).toBeInTheDocument();
    });

    // The second pair should now be locked due to conflict with active bundle, not selected
    expect(screen.getAllByText("Locked").length).toBeGreaterThan(0);
    expect(screen.getByTitle(/Conflicts with active bundle/i)).toBeInTheDocument();
  });

  it("computes maximal candidate bundles for 4 concurrent courses", () => {
    // 4 courses fully connected with 0 shared students: A, B, C, D (6 pairs)
    const courses = ["DevOps", "Image Processing", "Responsible AI", "Software Project Management"];
    const cliquePairs: PairOverlap[] = [];
    for (let i = 0; i < courses.length; i++) {
      for (let j = i + 1; j < courses.length; j++) {
        cliquePairs.push({
          courseA: courses[i]!,
          courseB: courses[j]!,
          nameA: courses[i]!,
          nameB: courses[j]!,
          enrollmentA: 80,
          enrollmentB: 80,
          sharedCount: 0,
          overlapPct: 0.0,
          status: "compatible",
          schedulingFeasibility: "feasible",
          warnings: [],
        });
      }
    }

    const bundles = computeMaximalCandidateBundles(cliquePairs);
    expect(bundles.length).toBe(1);
    expect(bundles[0]!.courseNames).toHaveLength(4);
    expect(bundles[0]!.courseNames).toEqual(courses.sort());
  });

  it("removes 4-course and 3-course bundle option cards and toolbar, focusing on pairwise selection", async () => {
    const courses = ["DevOps", "Image Processing", "Responsible AI", "Software Project Management"];
    const cliquePairs: PairOverlap[] = [];
    for (let i = 0; i < courses.length; i++) {
      for (let j = i + 1; j < courses.length; j++) {
        cliquePairs.push({
          courseA: courses[i]!,
          courseB: courses[j]!,
          nameA: `${courses[i]!} [Sec1]`,
          nameB: `${courses[j]!} [Sec1]`,
          sectionA: `${courses[i]!} [Sec1]`,
          sectionB: `${courses[j]!} [Sec1]`,
          semA: 7,
          semB: 7,
          facultyA: `Faculty ${courses[i]}`,
          facultyB: `Faculty ${courses[j]}`,
          enrollmentA: 80,
          enrollmentB: 80,
          sharedCount: 0,
          overlapPct: 0.0,
          status: "compatible",
          schedulingFeasibility: "feasible",
          warnings: [],
        });
      }
    }

    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: { enrollments: [], pairs: cliquePairs },
      source: "file",
    });

    renderElectives();

    // Verify 4-course and 3-course bundle cards and bundle size toggle bar are completely removed
    await waitFor(() => {
      expect(screen.getByText(/Pairwise Elective Offerings/i)).toBeInTheDocument();
    });

    expect(screen.queryByText(/4-Course Bundles/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/3-Course Sub-Bundles/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/View by Bundle Size/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /4 Sub-Bundle/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /3 Sub-Bundle/i })).not.toBeInTheDocument();
  });

  it("computes sub-bundles partitioned into 4, 3, and 2 course sizes", () => {
    const courses = ["DevOps", "Image Processing", "Responsible AI", "Software Project Management"];
    const maximalCliques = [
      { id: "1", courseNames: courses },
      { id: "2", courseNames: ["Business Analytics", "DevOps", "Software Project Management"] },
    ];
    const pairs: PairOverlap[] = [];
    for (let i = 0; i < courses.length; i++) {
      for (let j = i + 1; j < courses.length; j++) {
        pairs.push({
          courseA: courses[i]!,
          courseB: courses[j]!,
          nameA: courses[i]!,
          nameB: courses[j]!,
          enrollmentA: 80,
          enrollmentB: 80,
          sharedCount: 0,
          overlapPct: 0.0,
          status: "compatible",
          schedulingFeasibility: "feasible",
          warnings: [],
        });
      }
    }

    const { bundles4, bundles3, bundles2 } = computeSubBundles(maximalCliques, pairs);
    expect(bundles4).toHaveLength(1);
    expect(bundles4[0]!.courseNames).toEqual(courses.sort());
    // 3 sub-bundles = 1 from clique 2 + 4 combinations from clique 1 = 5
    expect(bundles3).toHaveLength(5);
    expect(bundles2.length).toBeGreaterThan(0);
  });

  it("selecting pairwise offerings forms active slot bundle cleanly in header", async () => {
    const courses = ["DevOps", "Image Processing", "Responsible AI"];
    const cliquePairs: PairOverlap[] = [];
    for (let i = 0; i < courses.length; i++) {
      for (let j = i + 1; j < courses.length; j++) {
        cliquePairs.push({
          courseA: courses[i]!,
          courseB: courses[j]!,
          nameA: `${courses[i]!} [Sec1]`,
          nameB: `${courses[j]!} [Sec1]`,
          sectionA: `${courses[i]!} [Sec1]`,
          sectionB: `${courses[j]!} [Sec1]`,
          semA: 7,
          semB: 7,
          facultyA: `Faculty ${courses[i]}`,
          facultyB: `Faculty ${courses[j]}`,
          enrollmentA: 80,
          enrollmentB: 80,
          sharedCount: 0,
          overlapPct: 0.0,
          status: "compatible",
          schedulingFeasibility: "feasible",
          warnings: [],
        });
      }
    }

    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: { enrollments: [], pairs: cliquePairs },
      source: "file",
    });

    renderElectives();

    await waitFor(() => {
      expect(screen.getByText(/Pairwise Elective Offerings/i)).toBeInTheDocument();
    });

    // Select the first pair
    const selectButtons = screen.getAllByRole("button", { name: /Select pair/i });
    expect(selectButtons.length).toBe(3);

    fireEvent.click(selectButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection/i)).toBeInTheDocument();
      expect(screen.getByText(/1 concurrent bundle/i)).toBeInTheDocument();
      expect(screen.getByText(/Concurrent Slot Bundles/i)).toBeInTheDocument();
      expect(screen.getByText(/Slot #1/i)).toBeInTheDocument();
    });

    // Deselect pair
    fireEvent.click(selectButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection/i)).toBeInTheDocument();
      expect(screen.queryByText(/Concurrent Slot Bundles/i)).not.toBeInTheDocument();
    });
  });

  it("locks conflicting alternative sections dynamically when a pair is selected in pairwise table", async () => {
    const pairs: PairOverlap[] = [
      {
        courseA: "DevOps",
        courseB: "Image Processing",
        nameA: "DevOps [B3 Dr. Faculty 1]",
        nameB: "Image Processing [Dr. Faculty 5]",
        sectionA: "DevOps [B3 Dr. Faculty 1]",
        sectionB: "Image Processing [Dr. Faculty 5]",
        semA: 5,
        semB: 7,
        facultyA: "Dr. Faculty 1",
        facultyB: "Dr. Faculty 5",
        enrollmentA: 83,
        enrollmentB: 84,
        sharedCount: 0,
        overlapPct: 0,
        status: "compatible",
        schedulingFeasibility: "feasible",
        warnings: [],
      },
      {
        courseA: "DevOps",
        courseB: "Image Processing",
        nameA: "DevOps [B4 Dr. Faculty 11]",
        nameB: "Image Processing [Dr. Faculty 5]",
        sectionA: "DevOps [B4 Dr. Faculty 11]",
        sectionB: "Image Processing [Dr. Faculty 5]",
        semA: 5,
        semB: 7,
        facultyA: "Dr. Faculty 11",
        facultyB: "Dr. Faculty 5",
        enrollmentA: 83,
        enrollmentB: 84,
        sharedCount: 0,
        overlapPct: 0,
        status: "compatible",
        schedulingFeasibility: "feasible",
        warnings: [],
      },
    ];

    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: { enrollments: [], pairs },
      source: "file",
    });

    renderElectives();

    await waitFor(() => {
      expect(screen.getByText(/Pairwise Elective Offerings/i)).toBeInTheDocument();
    });

    const selectButtons = screen.getAllByRole("button", { name: /Select pair/i });
    expect(selectButtons.length).toBe(2);

    // Select the first pair (with DevOps B3)
    fireEvent.click(selectButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection/i)).toBeInTheDocument();
      expect(screen.getByText(/1 concurrent bundle/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Slot #1/i).length).toBeGreaterThan(0);
    });

    // The second pair (with DevOps B4) should now be locked due to conflict with active bundle!
    await waitFor(() => {
      expect(screen.getAllByText("Locked").length).toBeGreaterThan(0);
      expect(screen.getByTitle(/Conflicts with active bundle/i)).toBeInTheDocument();
    });
  });

  it("correctly bundles multiple pairs sharing a course (BA+DevOps then BA+SPM) into a 3-course clique without replacing", async () => {
    const multiPairAnalysis = {
      enrollments: [],
      pairs: [
        {
          courseA: "Business Analytics",
          courseB: "DevOps",
          nameA: "Business Analytics [Dr. Faculty 10]",
          nameB: "DevOps [Dr. Faculty 1]",
          facultyA: "Dr. Faculty 10",
          facultyB: "Dr. Faculty 1",
          semA: 7,
          semB: 5,
          enrollmentA: 79,
          enrollmentB: 83,
          sharedCount: 0,
          overlapPct: 0.0,
          status: "compatible" as const,
          schedulingFeasibility: "feasible" as const,
          warnings: [],
        },
        {
          courseA: "Business Analytics",
          courseB: "Software Project Management",
          nameA: "Business Analytics [Dr. Faculty 10]",
          nameB: "Software Project Management [Dr. Faculty 7]",
          facultyA: "Dr. Faculty 10",
          facultyB: "Dr. Faculty 7",
          semA: 7,
          semB: 5,
          enrollmentA: 79,
          enrollmentB: 50,
          sharedCount: 0,
          overlapPct: 0.0,
          status: "compatible" as const,
          schedulingFeasibility: "feasible" as const,
          warnings: [],
        },
        {
          courseA: "DevOps",
          courseB: "Software Project Management",
          nameA: "DevOps [Dr. Faculty 1]",
          nameB: "Software Project Management [Dr. Faculty 7]",
          facultyA: "Dr. Faculty 1",
          facultyB: "Dr. Faculty 7",
          semA: 5,
          semB: 5,
          enrollmentA: 83,
          enrollmentB: 50,
          sharedCount: 0,
          overlapPct: 0.0,
          status: "compatible" as const,
          schedulingFeasibility: "feasible" as const,
          warnings: [],
        },
      ],
    };

    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: multiPairAnalysis,
      source: "file",
    });

    renderElectives();

    await waitFor(() => {
      expect(screen.getByText(/Pairwise Elective Offerings \(3\)/i)).toBeInTheDocument();
    });

    const btnBA_DevOps = screen.getByRole("button", {
      name: /Select pair Business Analytics and DevOps/i,
    });
    const btnBA_SPM = screen.getByRole("button", {
      name: /Select pair Business Analytics and Software Project Management/i,
    });

    // 1. Select BA + DevOps
    fireEvent.click(btnBA_DevOps);

    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection \(1 pairs selected\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Business Analytics \+ DevOps/i)).toBeInTheDocument();
    });

    // 2. Select BA + SPM while BA + DevOps is already selected
    // Rather than replacing DevOps with SPM, SPM must be bundled together into Slot #1!
    fireEvent.click(btnBA_SPM);

    await waitFor(() => {
      // 3 pairs selected forming a 3-clique
      expect(screen.getByText(/Same-Slot Selection \(3 pairs selected\)/i)).toBeInTheDocument();
      // Slot #1 contains ALL THREE courses bundled together:
      expect(
        screen.getByText(/Business Analytics \+ DevOps \+ Software Project Management/i)
      ).toBeInTheDocument();
      // DevOps is NOT replaced:
      expect(screen.getByText(/DevOps \(Dr\.\s?Faculty\s?1\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Software Project Management \(Dr\.\s?Faculty\s?7\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Business Analytics \(Dr\.\s?Faculty\s?10\)/i)).toBeInTheDocument();
    });

    // 3. Uncheck BA + SPM: returns cleanly to BA + DevOps without dropping DevOps
    fireEvent.click(btnBA_SPM);

    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection \(1 pairs selected\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Business Analytics \+ DevOps/i)).toBeInTheDocument();
      expect(screen.getByText(/DevOps \(Dr\.\s?Faculty\s?1\)/i)).toBeInTheDocument();
    });
  });

  it("allows selecting mixed offering paired with multiple disjoint sections of the same course across different semesters", async () => {
    const mixedBridgePairs: PairOverlap[] = [
      {
        courseA: "DevOps",
        courseB: "Software Project Management",
        nameA: "DevOps [B2 Dr. Faculty 2]",
        nameB: "Software Project Management [Dr. Faculty 4]",
        sectionA: "DevOps [B2 Dr. Faculty 2]",
        sectionB: "Software Project Management [Dr. Faculty 4]",
        semA: 5,
        semB: 7,
        semestersPresentA: [5, 7],
        semestersPresentB: [7],
        cohortTypeA: "MIXED_COHORT_INDIVISIBLE",
        cohortTypeB: "SINGLE_SEMESTER",
        commonSemesters: [7],
        slotsSaved: 1,
        totalUniqueSlotsSaved: 1,
        facultyA: "Dr. Faculty 2",
        facultyB: "Dr. Faculty 4",
        enrollmentA: 82,
        enrollmentB: 82,
        sharedCount: 0,
        overlapPct: 0.0,
        status: "compatible",
        studentStatus: "SAFE",
        facultyStatus: "OK",
        schedulingFeasibility: "feasible",
        slotSavingEligible: true,
        warnings: [],
      },
      {
        courseA: "DevOps",
        courseB: "Software Project Management",
        nameA: "DevOps [B2 Dr. Faculty 2]",
        nameB: "Software Project Management [Dr. Faculty 7]",
        sectionA: "DevOps [B2 Dr. Faculty 2]",
        sectionB: "Software Project Management [Dr. Faculty 7]",
        semA: 5,
        semB: 5,
        semestersPresentA: [5, 7],
        semestersPresentB: [5],
        cohortTypeA: "MIXED_COHORT_INDIVISIBLE",
        cohortTypeB: "SINGLE_SEMESTER",
        commonSemesters: [5],
        slotsSaved: 1,
        totalUniqueSlotsSaved: 1,
        facultyA: "Dr. Faculty 2",
        facultyB: "Dr. Faculty 7",
        enrollmentA: 82,
        enrollmentB: 50,
        sharedCount: 0,
        overlapPct: 0.0,
        status: "compatible",
        studentStatus: "SAFE",
        facultyStatus: "OK",
        schedulingFeasibility: "feasible",
        slotSavingEligible: true,
        warnings: [],
      },
      {
        courseA: "Software Project Management",
        courseB: "Software Project Management",
        nameA: "Software Project Management [Dr. Faculty 4]",
        nameB: "Software Project Management [Dr. Faculty 7]",
        sectionA: "Software Project Management [Dr. Faculty 4]",
        sectionB: "Software Project Management [Dr. Faculty 7]",
        semA: 7,
        semB: 5,
        semestersPresentA: [7],
        semestersPresentB: [5],
        cohortTypeA: "SINGLE_SEMESTER",
        cohortTypeB: "SINGLE_SEMESTER",
        commonSemesters: [],
        totalUniqueSlotsSaved: 0,
        facultyA: "Dr. Faculty 4",
        facultyB: "Dr. Faculty 7",
        enrollmentA: 82,
        enrollmentB: 50,
        sharedCount: 0,
        overlapPct: 0.0,
        status: "compatible",
        studentStatus: "SAFE",
        facultyStatus: "OK",
        schedulingFeasibility: "feasible",
        slotSavingEligible: false,
        warnings: [],
      },
    ];

    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: { enrollments: [], pairs: mixedBridgePairs },
      source: "file",
    });

    renderElectives();

    await waitFor(() => {
      expect(screen.getByText("Dr. Faculty 4")).toBeInTheDocument();
      expect(screen.getByText("Dr. Faculty 7")).toBeInTheDocument();
    });

    const selectButtons = screen.getAllByRole("button", {
      name: /Select pair .*DevOps.*Software Project Management/i,
    });
    expect(selectButtons.length).toBe(2);

    // 1. Select DevOps B2 + SPM Faculty4
    fireEvent.click(selectButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection \(1 pairs selected\)/i)).toBeInTheDocument();
    });

    // 2. The second pair (DevOps B2 + SPM Faculty7) must NOT be locked!
    expect(screen.queryByText("Locked")).not.toBeInTheDocument();

    // 3. Select DevOps B2 + SPM Faculty7 alongside DevOps B2 + SPM Faculty4
    fireEvent.click(selectButtons[1]!);

    await waitFor(() => {
      expect(screen.getByText(/Same-Slot Selection \(3 pairs selected\)/i)).toBeInTheDocument();
      // Slot #1 contains all 3 offerings!
      expect(screen.getAllByText(/Dr\.\s?Faculty\s?2/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/Dr\.\s?Faculty\s?4/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/Dr\.\s?Faculty\s?7/i).length).toBeGreaterThan(0);
    });
  });

  it("renders Slot Reduction as a dedicated column and keeps status column clean with only Feasible/Locked", async () => {
    const pairsWithSavings: PairOverlap[] = [
      {
        courseA: "DevOps",
        courseB: "DevOps",
        nameA: "DevOps [B3 Dr. Faculty 1]",
        nameB: "DevOps [B4 Dr. Faculty 11]",
        sectionA: "DevOps [B3 Dr. Faculty 1]",
        sectionB: "DevOps [B4 Dr. Faculty 11]",
        semA: 5,
        semB: 5,
        facultyA: "Dr. Faculty 1",
        facultyB: "Dr. Faculty 11",
        enrollmentA: 83,
        enrollmentB: 83,
        sharedCount: 0,
        overlapPct: 0.0,
        status: "compatible",
        studentStatus: "SAFE",
        facultyStatus: "OK",
        schedulingFeasibility: "feasible",
        slotSavingEligible: true,
        baselineOccupiedSlots: 8,
        bundledOccupiedSlots: 4,
        slotsSaved: 4,
        slotReductionPercentage: 50.0,
        warnings: [],
      },
    ];

    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: { enrollments: [], pairs: pairsWithSavings },
      source: "file",
    });

    renderElectives();

    await waitFor(() => {
      // 1. Column header 'Slot Reduction' is rendered
      expect(screen.getByRole("columnheader", { name: /Slot Reduction/i })).toBeInTheDocument();
      // 2. Slot reduction details are displayed in the dedicated column
      expect(screen.getByText(/8 → 4 slots/i)).toBeInTheDocument();
      expect(screen.getByText(/4 saved \(50%\)/i)).toBeInTheDocument();
      // 3. Status column only has Feasible, without purple/blue/green chip clutter
      expect(screen.getByText("Feasible")).toBeInTheDocument();
      expect(screen.queryByText(/Mixed: Sem/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Saves in Sem/i)).not.toBeInTheDocument();
    });
  });

  it("renders preserved active bundles with Preserved badge and preserved slot reduction even when slotsSaved is 0", async () => {
    const preservedPair: PairOverlap = {
      courseA: "Image Processing",
      courseB: "Responsible AI",
      nameA: "Image Processing [Dr. Faculty 5]",
      nameB: "Responsible AI [Dr. Faculty 8]",
      sectionA: "Image Processing [Dr. Faculty 5]",
      sectionB: "Responsible AI [Dr. Faculty 8]",
      semA: 7,
      semB: 7,
      facultyA: "Dr. Faculty 5",
      facultyB: "Dr. Faculty 8",
      enrollmentA: 84,
      enrollmentB: 82,
      sharedCount: 0,
      overlapPct: 0.0,
      status: "compatible",
      studentStatus: "SAFE",
      facultyStatus: "OK",
      schedulingFeasibility: "feasible",
      slotSavingEligible: false,
      baselineOccupiedSlots: 3,
      bundledOccupiedSlots: 3,
      slotsSaved: 0,
      slotReductionPercentage: 0.0,
      exclusionReason: "ZERO_INCREMENTAL_SLOT_SAVINGS",
      warnings: [],
    };

    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: { enrollments: [], pairs: [preservedPair] },
      source: "file",
    });

    vi.mocked(scheduler.getCompatibleBundles).mockResolvedValue({
      status: "success",
      source: "file",
      data: [
        {
          id: "2",
          status: "approved",
          approvedAt: "timestamp-123",
          courseNames: [
            "Image Processing [Dr. Faculty 5]",
            "Responsible AI [Dr. Faculty 8]",
          ],
          courseIds: [
            "Image Processing [Dr. Faculty 5]",
            "Responsible AI [Dr. Faculty 8]",
          ],
          notes: ["Approved same-slot elective bundle"],
        },
      ],
    });

    renderElectives();

    await waitFor(() => {
      // 1. Preserved pair appears in candidate table despite slotsSaved === 0
      expect(screen.getByText("Image Processing")).toBeInTheDocument();
      expect(screen.getByText("Responsible AI")).toBeInTheDocument();
      // 2. Status column displays 'Preserved' badge
      expect(screen.getByText("Preserved")).toBeInTheDocument();
      // 3. Slot reduction column displays preserved savings
      expect(screen.getByText(/6 → 3 slots/i)).toBeInTheDocument();
      expect(screen.getByText(/3 saved \(Preserved\)/i)).toBeInTheDocument();
      // 4. Concurrent slot bundle pill displays 'Preserved in Schedule'
      expect(screen.getByText(/Preserved in Schedule/i)).toBeInTheDocument();
    });
  });

  it("correctly identifies all batch-tagged pairs (e.g. B2, B3) in approved bundles as Preserved", async () => {
    const batchPairs: PairOverlap[] = [
      {
        courseA: "DevOps",
        courseB: "DevOps",
        nameA: "DevOps [B2 Dr. Faculty 2]",
        nameB: "DevOps [B3 Dr. Faculty 1]",
        sectionA: "DevOps [B2 Dr. Faculty 2]",
        sectionB: "DevOps [B3 Dr. Faculty 1]",
        semA: 7,
        semB: 5,
        facultyA: "Dr. Faculty 2",
        facultyB: "Dr. Faculty 1",
        enrollmentA: 82,
        enrollmentB: 83,
        sharedCount: 0,
        overlapPct: 0.0,
        status: "compatible",
        studentStatus: "SAFE",
        facultyStatus: "OK",
        schedulingFeasibility: "feasible",
        slotSavingEligible: true,
        baselineOccupiedSlots: 8,
        bundledOccupiedSlots: 4,
        slotsSaved: 4,
        slotReductionPercentage: 50.0,
        warnings: [],
      },
      {
        courseA: "DevOps",
        courseB: "Software Project Management",
        nameA: "DevOps [B2 Dr. Faculty 2]",
        nameB: "Software Project Management [Dr. Faculty 4]",
        sectionA: "DevOps [B2 Dr. Faculty 2]",
        sectionB: "Software Project Management [Dr. Faculty 4]",
        semA: 7,
        semB: 7,
        facultyA: "Dr. Faculty 2",
        facultyB: "Dr. Faculty 4",
        enrollmentA: 82,
        enrollmentB: 82,
        sharedCount: 0,
        overlapPct: 0.0,
        status: "compatible",
        studentStatus: "SAFE",
        facultyStatus: "OK",
        schedulingFeasibility: "feasible",
        slotSavingEligible: true,
        baselineOccupiedSlots: 7,
        bundledOccupiedSlots: 4,
        slotsSaved: 3,
        slotReductionPercentage: 43.0,
        warnings: [],
      },
    ];

    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      data: { enrollments: [], pairs: batchPairs },
      source: "file",
    });

    vi.mocked(scheduler.getCompatibleBundles).mockResolvedValue({
      status: "success",
      source: "file",
      data: [
        {
          id: "1",
          status: "approved",
          approvedAt: "timestamp-456",
          courseNames: [
            "DevOps [B2 Dr. Faculty 2]",
            "Software Project Management [Dr. Faculty 4]",
            "DevOps [B3 Dr. Faculty 1]",
          ],
          courseIds: [
            "DevOps [B2 Dr. Faculty 2]",
            "Software Project Management [Dr. Faculty 4]",
            "DevOps [B3 Dr. Faculty 1]",
          ],
          notes: ["Approved same-slot elective bundle"],
        },
      ],
    });

    renderElectives();

    await waitFor(() => {
      // Both batch-tagged pairs should be identified as Preserved
      const preservedBadges = screen.getAllByText("Preserved");
      expect(preservedBadges.length).toBe(2);
      expect(screen.getByText(/4 saved \(Preserved\)/i)).toBeInTheDocument();
      expect(screen.getByText(/3 saved \(Preserved\)/i)).toBeInTheDocument();
    });
  });
});
