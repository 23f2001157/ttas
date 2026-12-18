import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OverviewPage } from "@/features/overview/OverviewPage";
import { TimetablePage } from "@/features/timetable/TimetablePage";
import { ElectivesPage } from "@/features/elective-compatibility/ElectivesPage";
import { CoursesFacultyPage } from "@/features/resources/CoursesFacultyPage";
import { RoomsBatchesPage } from "@/features/resources/RoomsBatchesPage";
import { ReportsPage } from "@/features/reports/ReportsPage";
import { WorkspacesPage } from "@/features/workspaces/WorkspacesPage";
import { TemplatesPage } from "@/features/templates/TemplatesPage";
import { SettingsPage } from "@/features/settings/SettingsPage";
import { collectDiagnostics, buildDiagnosticReport } from "@/features/settings/diagnostics";
import { scheduler } from "@/services/scheduler";

if (typeof global.ResizeObserver === "undefined") {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

vi.mock("@/services/scheduler", () => ({
  isTauriEnvironment: vi.fn().mockReturnValue(false),
  scheduler: {
    getActiveWorkspace: vi.fn(),
    listWorkspaces: vi.fn(),
    getDatasetSummary: vi.fn(),
    getApplicationStatus: vi.fn(),
    getRooms: vi.fn(),
    getTimetable: vi.fn(),
    validateTimetable: vi.fn(),
    getCompatibleBundles: vi.fn(),
    getRecentActivity: vi.fn(),
    getCourses: vi.fn(),
    getFaculty: vi.fn(),
    getBatches: vi.fn(),
    getElectiveAnalysis: vi.fn(),
    getReports: vi.fn(),
    downloadTemplate: vi.fn(),
    revealInFinder: vi.fn(),
  },
}));

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("Zero-Workspace & Inactive Workspace Experience Across All Pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(scheduler.getActiveWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: null as any,
    });
    vi.mocked(scheduler.listWorkspaces).mockResolvedValue({
      status: "success",
      source: "file",
      data: { activeWorkspaceId: "", workspaces: [] },
    });
    vi.mocked(scheduler.getApplicationStatus).mockResolvedValue({
      status: "success",
      source: "solver",
      data: {
        connected: true,
        version: "1.0.0",
        mode: "tauri",
        capabilities: [{ key: "electives", label: "Electives", available: true, note: "Active" }],
      },
    });
    vi.mocked(scheduler.getRooms).mockResolvedValue({ status: "success", source: "file", data: [] });
    vi.mocked(scheduler.getTimetable).mockResolvedValue({ status: "success", source: "file", data: null as any });
    vi.mocked(scheduler.validateTimetable).mockResolvedValue({ status: "success", source: "file", data: null as any });
    vi.mocked(scheduler.getCompatibleBundles).mockResolvedValue({ status: "success", source: "file", data: [] });
    vi.mocked(scheduler.getRecentActivity).mockResolvedValue({ status: "success", source: "file", data: [] });
    vi.mocked(scheduler.getDatasetSummary).mockResolvedValue({ status: "success", source: "file", data: null as any });
    vi.mocked(scheduler.getCourses).mockResolvedValue({ status: "success", source: "file", data: [] });
    vi.mocked(scheduler.getFaculty).mockResolvedValue({ status: "success", source: "file", data: [] });
    vi.mocked(scheduler.getBatches).mockResolvedValue({ status: "success", source: "file", data: [] });
    vi.mocked(scheduler.getReports).mockResolvedValue({ status: "success", source: "file", data: [] });
  });

  it("Overview: renders 'No workspace selected' empty state", async () => {
    renderWithClient(<OverviewPage />);
    expect(await screen.findByRole("heading", { name: "No workspace selected" })).toBeInTheDocument();
    expect(screen.getByText(/Creating or selecting a workspace is required to view scheduling information/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /create workspace/i })).toBeInTheDocument();
  });

  it("Timetable: renders 'No timetable available' empty state", async () => {
    renderWithClient(<TimetablePage />);
    expect(await screen.findByRole("heading", { name: "No timetable available" })).toBeInTheDocument();
    expect(screen.getByText(/Select or create a workspace and prepare the required curriculum data/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /create workspace/i })).toBeInTheDocument();
  });

  it("Elective Compatibility: renders 'No workspace selected' empty state", async () => {
    renderWithClient(<ElectivesPage />);
    expect(await screen.findByRole("heading", { name: "No workspace selected" })).toBeInTheDocument();
    expect(screen.getByText(/Select or create a workspace before uploading elective enrollment files/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /create workspace/i })).toBeInTheDocument();
  });

  it("Courses & Faculty: renders 'No workspace selected' empty state", async () => {
    renderWithClient(<CoursesFacultyPage />);
    expect(await screen.findByRole("heading", { name: "No workspace selected" })).toBeInTheDocument();
    expect(screen.getByText(/Select or create a workspace before importing curriculum data to view course offerings/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /create workspace/i })).toBeInTheDocument();
  });

  it("Rooms & Batches: renders 'No workspace selected' empty state", async () => {
    renderWithClient(<RoomsBatchesPage />);
    expect(await screen.findByRole("heading", { name: "No workspace selected" })).toBeInTheDocument();
    expect(screen.getByText(/Select or create a workspace before configuring individual room capacities/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /create workspace/i })).toBeInTheDocument();
  });

  it("Reports: renders 'No workspace selected' empty state", async () => {
    renderWithClient(<ReportsPage />);
    expect(await screen.findByRole("heading", { name: "No workspace selected" })).toBeInTheDocument();
    expect(screen.getByText(/Select or create a workspace to view validation, elective compatibility, and allocation reports/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /create workspace/i })).toBeInTheDocument();
  });

  it("Workspaces: displays 'No workspaces yet' and prominent 'Create Workspace' button when list is empty", async () => {
    renderWithClient(<WorkspacesPage />);
    expect(await screen.findByRole("heading", { name: "No workspaces yet" })).toBeInTheDocument();
    expect(screen.getByText(/Create a new workspace to start building a timetable/i)).toBeInTheDocument();
    const createButtons = screen.getAllByRole("button", { name: /create workspace/i });
    expect(createButtons.length).toBeGreaterThanOrEqual(1);
  });

  it("Templates: renders and functions independently without requiring an active workspace", async () => {
    renderWithClient(<TemplatesPage />);
    expect(screen.getByRole("heading", { name: "Templates" })).toBeInTheDocument();
    expect(screen.getByText("Course & Curriculum Template")).toBeInTheDocument();
    expect(screen.getByText("Elective Enrollment Template")).toBeInTheDocument();
    const downloadButtons = screen.getAllByRole("button", { name: /download/i });
    expect(downloadButtons).toHaveLength(2);
  });

  it("Settings: collects system diagnostics safely when no workspace is active", async () => {
    const diag = await collectDiagnostics();
    expect(diag.activeWorkspaceId).toBe("(None)");
    expect(diag.activeWorkspaceName).toBe("No workspace selected");
    expect(diag.activeWorkspaceStatus).toBe("No Active Workspace");
    expect(diag.timetableGenerated).toBe(false);

    const report = buildDiagnosticReport(diag);
    expect(report).toContain("Workspace Identifier:      (None)");
    expect(report).toContain("Workspace Name:            No workspace selected");
    expect(report).toContain("OPERATIONAL (No Active Workspace Selected)");
  });
});
