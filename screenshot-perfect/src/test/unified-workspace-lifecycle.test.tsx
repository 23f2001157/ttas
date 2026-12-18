import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WorkspacesPage } from "@/features/workspaces/WorkspacesPage";
import { TimetablePage } from "@/features/timetable/TimetablePage";
import { ElectivesPage } from "@/features/elective-compatibility/ElectivesPage";
import { getWorkspaceLifecycle } from "@/services/scheduler/lifecycle";
import { demoAdapter } from "@/integrations/demo/demo-adapter";
import { scheduler } from "@/services/scheduler";
import type { WorkspaceItem } from "@/types/scheduler";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

vi.mock("@/services/scheduler", () => ({
  scheduler: {
    listWorkspaces: vi.fn(),
    getActiveWorkspace: vi.fn(),
    setActiveWorkspace: vi.fn(),
    createWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    uploadWorkspaceFile: vi.fn(),
    removeWorkspaceFile: vi.fn(),
    normalizeCurriculum: vi.fn(),
    analyzeWorkspaceElectives: vi.fn(),
    generateWorkspaceTimetable: vi.fn(),
    validateWorkspaceTimetable: vi.fn(),
    getElectiveAnalysis: vi.fn(),
    getCompatibleBundles: vi.fn(),
    downloadTemplate: vi.fn(),
    revealInFinder: vi.fn(),
  },
  isTauriEnvironment: () => false,
}));

let mockActiveWorkspace: WorkspaceItem = {
  id: "ws_empty_test",
  name: "Empty Fall 2027",
  createdAt: "2026-10-24T00:00:00Z",
  updatedAt: "2026-10-24T00:00:00Z",
  path: "data/workspaces/ws_empty_test",
  status: "empty",
  sourceFiles: { electiveFiles: [] },
  stats: null,
  electiveAnalyzed: false,
  hasApprovedBundles: false,
  timetableGenerated: false,
};

const mockWorkspacesList: WorkspaceItem[] = [
  {
    id: "default",
    name: "Default Timetable",
    createdAt: "2026-10-21T00:00:00Z",
    updatedAt: "2026-10-21T00:00:00Z",
    path: "data",
    status: "ready",
    sourceFiles: { curriculumFile: "course_template.xlsx", electiveFiles: [] },
    stats: { coursesCount: 14, facultyCount: 27, batchesCount: 12 },
    electiveAnalyzed: true,
    hasApprovedBundles: false,
    timetableGenerated: true,
  },
  mockActiveWorkspace,
];

vi.mock("@/services/scheduler/queries", () => ({
  activeWorkspaceQuery: {
    queryKey: ["activeWorkspace"],
    queryFn: () => Promise.resolve({ status: "success", data: mockActiveWorkspace }),
  },
  workspacesQuery: {
    queryKey: ["workspaces"],
    queryFn: () =>
      Promise.resolve({
        status: "success",
        data: { activeWorkspaceId: mockActiveWorkspace.id, workspaces: mockWorkspacesList },
      }),
  },
  statusQuery: {
    queryKey: ["status"],
    queryFn: () =>
      Promise.resolve({
        status: "success",
        data: { version: "1.0.0", mode: "demo", connected: true, capabilities: [] },
      }),
  },
  timetableQuery: {
    queryKey: ["timetable"],
    queryFn: () => Promise.resolve({ status: "success", data: { sections: [], validated: false } }),
  },
  validationQuery: {
    queryKey: ["validation"],
    queryFn: () =>
      Promise.resolve({ status: "success", data: { valid: false, collisions: [], bundleViolations: [] } }),
  },
  coursesQuery: {
    queryKey: ["courses"],
    queryFn: () => Promise.resolve({ status: "success", data: [] }),
  },
  facultyQuery: {
    queryKey: ["faculty"],
    queryFn: () => Promise.resolve({ status: "success", data: [] }),
  },
  roomsQuery: {
    queryKey: ["rooms"],
    queryFn: () => Promise.resolve({ status: "success", data: [] }),
  },
  batchesQuery: {
    queryKey: ["batches"],
    queryFn: () => Promise.resolve({ status: "success", data: [] }),
  },
  summaryQuery: {
    queryKey: ["summary"],
    queryFn: () => Promise.resolve({ status: "success", data: { courses: 0, faculty: 0, rooms: 0, batches: 0, sections: 0 } }),
  },
  electivesQuery: {
    queryKey: ["electives"],
    queryFn: () => Promise.resolve({ status: "success", data: { enrollments: [], pairs: [] } }),
  },
  bundlesQuery: {
    queryKey: ["bundles"],
    queryFn: () => Promise.resolve({ status: "success", data: [] }),
  },
  reportsQuery: {
    queryKey: ["reports"],
    queryFn: () => Promise.resolve({ status: "success", data: [] }),
  },
  activityQuery: {
    queryKey: ["activity"],
    queryFn: () => Promise.resolve({ status: "success", data: [] }),
  },
}));

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Unified Workspace Lifecycle & Error-Free Timetable State", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockActiveWorkspace = {
      id: "ws_empty_test",
      name: "Empty Fall 2027",
      createdAt: "2026-10-24T00:00:00Z",
      updatedAt: "2026-10-24T00:00:00Z",
      path: "data/workspaces/ws_empty_test",
      status: "empty",
      sourceFiles: { electiveFiles: [] },
      stats: null,
      electiveAnalyzed: false,
      hasApprovedBundles: false,
      timetableGenerated: false,
    };
  });

  it("evaluates lifecycle states correctly from empty to validated", () => {
    // 1. Empty workspace
    const emptyLc = getWorkspaceLifecycle(mockActiveWorkspace);
    expect(emptyLc.state).toBe("empty");
    expect(emptyLc.label).toBe("Empty");
    expect(emptyLc.hasNormalizedDataset).toBe(false);
    expect(emptyLc.hasTimetable).toBe(false);

    // 2. Curriculum staged but unnormalized
    const stagedWs: WorkspaceItem = {
      ...mockActiveWorkspace,
      status: "curriculum_imported",
      sourceFiles: { curriculumFile: "curriculum.xlsx", electiveFiles: [] },
    };
    const stagedLc = getWorkspaceLifecycle(stagedWs);
    expect(stagedLc.state).toBe("curriculum_imported");
    expect(stagedLc.label).toBe("Curriculum Imported");
    expect(stagedLc.hasNormalizedDataset).toBe(false);

    // 3. Normalized and ready for scheduling
    const normWs: WorkspaceItem = {
      ...stagedWs,
      status: "ready",
      stats: { coursesCount: 10, facultyCount: 15, batchesCount: 4 },
    };
    const normLc = getWorkspaceLifecycle(normWs);
    expect(normLc.state).toBe("ready_for_scheduling");
    expect(normLc.hasNormalizedDataset).toBe(true);
    expect(normLc.canSchedule).toBe(true);

    // 4. Staged electives but analysis pending
    const electivesPendingWs: WorkspaceItem = {
      ...normWs,
      sourceFiles: { curriculumFile: "curriculum.xlsx", electiveFiles: ["electives.xlsx"] },
      electiveAnalyzed: false,
    };
    const electivesPendingLc = getWorkspaceLifecycle(electivesPendingWs);
    expect(electivesPendingLc.state).toBe("elective_analysis_pending");

    // 5. Electives analyzed
    const electivesAnalyzedWs: WorkspaceItem = {
      ...electivesPendingWs,
      electiveAnalyzed: true,
    };
    const electivesAnalyzedLc = getWorkspaceLifecycle(electivesAnalyzedWs);
    expect(electivesAnalyzedLc.state).toBe("ready_with_elective_analysis");

    // 6. Timetable generated and validated
    const generatedWs: WorkspaceItem = {
      ...electivesAnalyzedWs,
      timetableGenerated: true,
    };
    const validatedLc = getWorkspaceLifecycle(generatedWs, {
      validationReport: { valid: true, collisions: [], bundleViolations: [] },
    });
    expect(validatedLc.state).toBe("validated");
    expect(validatedLc.label).toBe("Validated");
  });

  it("renders friendly empty state on TimetablePage when workspace is empty without raw errors", async () => {
    renderWithClient(<TimetablePage />);

    // Should display friendly empty state
    expect(await screen.findByText("No timetable available yet")).toBeInTheDocument();
    expect(
      screen.getByText(/Curriculum data must be imported and normalized before a timetable can be generated/i)
    ).toBeInTheDocument();

    // Should have Add Curriculum Documents button
    const addCurriculumBtn = screen.getByRole("link", { name: /Add Curriculum Documents/i });
    expect(addCurriculumBtn).toBeInTheDocument();
    expect(addCurriculumBtn).toHaveAttribute("href", "/workspaces");

    // Must NOT contain technical raw errors like "Cannot open dataset file" or "normalized/dataset.json"
    expect(screen.queryByText(/Cannot open dataset file/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/dataset\.json/i)).not.toBeInTheDocument();
  });

  it("renders WorkspacesPage with Create Workspace action and lifecycle indicators", async () => {
    renderWithClient(<WorkspacesPage />);

    expect(await screen.findByText("Workspaces")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create Workspace/i })).toBeInTheDocument();
    expect(await screen.findByText("Empty Fall 2027")).toBeInTheDocument();
    expect((await screen.findAllByText("Empty")).length).toBeGreaterThanOrEqual(1);
  });

  it("allows creating an empty workspace via the Create Workspace dialog", async () => {
    vi.mocked(scheduler.createWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        id: "ws_newly_created",
        name: "Spring 2028 Empty",
        createdAt: "2026-10-24T00:00:00Z",
        updatedAt: "2026-10-24T00:00:00Z",
        path: "data/workspaces/ws_newly_created",
        status: "empty",
        sourceFiles: { electiveFiles: [] },
        stats: null,
        electiveAnalyzed: false,
        hasApprovedBundles: false,
        timetableGenerated: false,
      },
    });

    renderWithClient(<WorkspacesPage />);

    // Open modal
    const createBtn = await screen.findByRole("button", { name: /Create Workspace/i });
    fireEvent.click(createBtn);

    expect(await screen.findByText("Create New Workspace")).toBeInTheDocument();
    expect(screen.getByText(/You can start with an empty workspace/i)).toBeInTheDocument();

    const nameInput = screen.getByLabelText(/Timetable Project Name/i);
    fireEvent.change(nameInput, { target: { value: "Spring 2028 Empty" } });

    // Submit dialog
    const submitBtn = screen.getByRole("button", { name: /^Create Workspace$/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(scheduler.createWorkspace).toHaveBeenCalledWith("Spring 2028 Empty");
    });
  });

  it("handles empty elective state gracefully on ElectivesPage with No data found", async () => {
    vi.mocked(scheduler.getElectiveAnalysis).mockResolvedValue({
      status: "success",
      source: "file",
      data: { enrollments: [], pairs: [] },
    });
    vi.mocked(scheduler.getActiveWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: mockActiveWorkspace,
    });

    renderWithClient(<ElectivesPage />);

    expect(await screen.findByText("No data found")).toBeInTheDocument();
    expect(screen.getByText(/No elective enrollment files have been analyzed for this workspace yet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add Elective Files/i })).toBeInTheDocument();
  });
});
