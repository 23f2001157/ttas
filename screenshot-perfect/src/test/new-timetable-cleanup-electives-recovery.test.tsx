import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NewTimetablePage } from "@/features/new-timetable/NewTimetablePage";
import { ElectivesPage } from "@/features/elective-compatibility/ElectivesPage";
import { scheduler } from "@/services/scheduler";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("@/services/scheduler", () => ({
  scheduler: {
    createWorkspace: vi.fn(),
    getActiveWorkspace: vi.fn(),
    uploadWorkspaceFile: vi.fn(),
    removeWorkspaceFile: vi.fn(),
    analyzeWorkspaceElectives: vi.fn(),
    getElectiveAnalysis: vi.fn(),
    setApprovedBundles: vi.fn(),
    generateTimetable: vi.fn(),
  },
  isTauriEnvironment: () => false,
}));

vi.mock("@/services/scheduler/queries", () => ({
  activeWorkspaceQuery: {
    queryKey: ["activeWorkspace"],
    queryFn: () =>
      Promise.resolve({
        status: "success",
        data: {
          id: "ws_test_clean",
          name: "Test Active Workspace",
          createdAt: "2026-10-24T00:00:00Z",
          updatedAt: "2026-10-24T00:00:00Z",
          path: "data/workspaces/ws_test_clean",
          status: "ready",
          sourceFiles: { electiveFiles: [] },
          electiveAnalyzed: false,
        },
      }),
  },
  workspacesQuery: {
    queryKey: ["workspaces"],
    queryFn: () =>
      Promise.resolve({
        status: "success",
        data: {
          activeWorkspaceId: "ws_test_clean",
          workspaces: [
            {
              id: "default",
              name: "Default Timetable",
              status: "ready",
              path: "data",
              sourceFiles: {},
            },
            {
              id: "ws_test_clean",
              name: "Test Active Workspace",
              status: "ready",
              path: "data/workspaces/ws_test_clean",
              sourceFiles: { electiveFiles: [] },
            },
            {
              id: "ws_other",
              name: "Other Staged Timetable",
              status: "staging",
              path: "data/workspaces/ws_other",
              sourceFiles: {},
            },
          ],
        },
      }),
  },
  electivesQuery: {
    queryKey: ["electives"],
    queryFn: () =>
      Promise.resolve({
        status: "failed",
        message: "Failed to load elective analysis: Could not load course_enrollments.json. Run the elective analyzer first.",
        data: { enrollments: [], pairs: [] },
      }),
  },
  timetableQuery: { queryKey: ["timetable"] },
  validationQuery: { queryKey: ["validation"] },
  reportsQuery: { queryKey: ["reports"] },
  bundlesQuery: { queryKey: ["bundles"] },
}));

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("New Timetable Step 1 Cleanup & Elective Recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Requirement 1: Wizard Step 1 Workspace List Removal", () => {
    it("renders Step 1 with Project Name and Create button, but without Existing Staged Workspaces list", async () => {
      renderWithClient(<NewTimetablePage />);

      // Step 1 title and project name field exist
      expect(await screen.findByText(/Step 1 — Project Details & Workspace Isolation/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Timetable Project Name/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Create Workspace & Begin Import/i })).toBeInTheDocument();

      // Confirms Existing Staged Workspaces list is completely absent
      expect(screen.queryByText(/Existing Staged Workspaces/i)).not.toBeInTheDocument();
      expect(screen.queryByText("Other Staged Timetable")).not.toBeInTheDocument();
      expect(screen.queryByTitle(/Cannot delete default workspace/i)).not.toBeInTheDocument();
    });
  });

  describe("Requirement 2: Elective Compatibility 'No data found' State when Skipped", () => {
    it("displays clean 'No data found' state rather than technical missing file error", async () => {
      renderWithClient(<ElectivesPage />);

      // Main message must be exact
      expect(await screen.findByText("No data found")).toBeInTheDocument();
      expect(
        screen.getByText("No elective enrollment files have been analyzed for this workspace yet.")
      ).toBeInTheDocument();

      // Add Elective Files action must be prominent
      expect(screen.getByRole("button", { name: /Add Elective Files/i })).toBeInTheDocument();

      // Technical error should not be visible
      expect(screen.queryByText(/getElectiveAnalysis failed/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Could not load course_enrollments.json/i)).not.toBeInTheDocument();
    });
  });

  describe("Requirement 3: In-Place File Management & Recovery on Elective Page", () => {
    it("offers Run Elective Analyzer when files are staged but unanalyzed", async () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      qc.setQueryData(["activeWorkspace"], {
        status: "success",
        data: {
          id: "ws_with_files",
          name: "Workspace With Staged Files",
          sourceFiles: {
            electiveFiles: ["Business Analytics.xlsx", "DevOps.xlsx"],
          },
          electiveAnalyzed: false,
        },
      });

      render(
        <QueryClientProvider client={qc}>
          <ElectivesPage />
        </QueryClientProvider>
      );

      expect(await screen.findByText(/Staged Elective Files — Awaiting Analysis/i)).toBeInTheDocument();
      expect(screen.getByText("Business Analytics.xlsx")).toBeInTheDocument();
      expect(screen.getByText("DevOps.xlsx")).toBeInTheDocument();

      const runAnalyzerBtn = screen.getByRole("button", { name: /Run Elective Analyzer/i });
      expect(runAnalyzerBtn).toBeInTheDocument();

      vi.mocked(scheduler.analyzeWorkspaceElectives).mockResolvedValue({
        status: "success",
        data: {
          success: true,
          courses: 2,
          totalStudents: 150,
          safePairs: 1,
          conflictPairs: 0,
          unknownPairs: 0,
          candidateBundles: 1,
          qualityBreakdown: { good: 2, partial: 0, poor: 0 },
        },
        source: "file",
      });

      fireEvent.click(runAnalyzerBtn);

      await waitFor(() => {
        expect(scheduler.analyzeWorkspaceElectives).toHaveBeenCalledWith({
          workspaceId: "ws_with_files",
        });
      });
    });

    it("allows removing a staged elective file", async () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      qc.setQueryData(["activeWorkspace"], {
        status: "success",
        data: {
          id: "ws_with_files",
          name: "Workspace With Staged Files",
          sourceFiles: {
            electiveFiles: ["DevOps.xlsx"],
          },
          electiveAnalyzed: false,
        },
      });

      render(
        <QueryClientProvider client={qc}>
          <ElectivesPage />
        </QueryClientProvider>
      );

      expect(await screen.findByText("DevOps.xlsx")).toBeInTheDocument();

      vi.mocked(scheduler.removeWorkspaceFile).mockResolvedValue({
        status: "success",
        data: { success: true, fileName: "DevOps.xlsx" },
        source: "file",
      });

      const trashBtn = screen.getByRole("button", { name: "" }); // icon button
      fireEvent.click(trashBtn);

      // Confirmation modal
      expect(await screen.findByText(/Remove Elective Workbook/i)).toBeInTheDocument();
      const confirmBtn = screen.getByRole("button", { name: /^Remove File$/i });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(scheduler.removeWorkspaceFile).toHaveBeenCalledWith({
          workspaceId: "ws_test_clean",
          role: "elective",
          fileName: "DevOps.xlsx",
        });
      });
    });
  });

  describe("Requirement 4: Displaying Zero Results Distinction", () => {
    it("distinguishes completed analysis with 0 results from unanalyzed data", async () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      qc.setQueryData(["activeWorkspace"], {
        status: "success",
        data: {
          id: "ws_zero_results",
          name: "Workspace Zero Results",
          sourceFiles: { electiveFiles: ["Elective1.xlsx"] },
          electiveAnalyzed: true,
        },
      });
      qc.setQueryData(["electives"], {
        status: "success",
        data: { enrollments: [], pairs: [] },
        source: "file",
      });

      render(
        <QueryClientProvider client={qc}>
          <ElectivesPage />
        </QueryClientProvider>
      );

      expect(await screen.findByText("No qualifying elective pairs found")).toBeInTheDocument();
      expect(
        screen.getByText(/The elective analyzer completed successfully, but found no concurrent course or section pairings/i)
      ).toBeInTheDocument();
    });
  });
});
