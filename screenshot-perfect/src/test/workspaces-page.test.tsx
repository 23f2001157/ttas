import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WorkspacesPage } from "@/features/workspaces/WorkspacesPage";
import { SettingsPage } from "@/features/settings/SettingsPage";
import { scheduler } from "@/services/scheduler";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("@/services/scheduler", () => ({
  scheduler: {
    setActiveWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    uploadWorkspaceFile: vi.fn(),
    removeWorkspaceFile: vi.fn(),
    normalizeCurriculum: vi.fn(),
    createWorkspace: vi.fn(),
    analyzeWorkspaceElectives: vi.fn(),
    generateWorkspaceTimetable: vi.fn(),
  },
  isTauriEnvironment: () => false,
}));

vi.mock("@/services/scheduler/queries", () => ({
  workspacesQuery: {
    queryKey: ["workspaces"],
    queryFn: () =>
      Promise.resolve({
        status: "success",
        data: {
          activeWorkspaceId: "default",
          workspaces: [
            {
              id: "default",
              name: "Default Timetable",
              status: "ready",
              timetableGenerated: true,
              stats: { coursesCount: 12, batchesCount: 4 },
              path: "/data/workspaces/default",
            },
            {
              id: "ws_spring2027",
              name: "Spring 2027 Timetable",
              status: "ready",
              timetableGenerated: false,
              stats: { coursesCount: 8, batchesCount: 2 },
              path: "/data/workspaces/ws_spring2027",
            },
          ],
        },
        message: "",
      }),
  },
  activeWorkspaceQuery: { queryKey: ["activeWorkspace"] },
  timetableQuery: { queryKey: ["timetable"] },
  statusQuery: {
    queryKey: ["status"],
    queryFn: () =>
      Promise.resolve({
        status: "success",
        data: {
          version: "1.0.0",
          mode: "demo",
          connected: true,
          capabilities: [],
        },
      }),
  },
}));

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

// Polyfill ResizeObserver for Radix UI components in jsdom
if (typeof global.ResizeObserver === "undefined") {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe("WorkspacesPage & Settings Separation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Workspaces page with all workspaces and active badge", async () => {
    renderWithClient(<WorkspacesPage />);

    expect(await screen.findByText("Default Timetable")).toBeInTheDocument();
    expect(await screen.findByText("Spring 2027 Timetable")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("enables delete button for both active and default workspaces", async () => {
    renderWithClient(<WorkspacesPage />);

    const deleteBtns = await screen.findAllByTitle("Delete workspace");
    expect(deleteBtns.length).toBeGreaterThanOrEqual(2);
    expect(deleteBtns[0]).not.toBeDisabled();
    expect(deleteBtns[1]).not.toBeDisabled();
  });

  it("allows setting an inactive workspace as active", async () => {
    vi.mocked(scheduler.setActiveWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: null as any,
    });

    renderWithClient(<WorkspacesPage />);

    const setActiveBtn = await screen.findByRole("button", { name: /set active/i });
    expect(setActiveBtn).toBeInTheDocument();

    fireEvent.click(setActiveBtn);

    await waitFor(() => {
      expect(scheduler.setActiveWorkspace).toHaveBeenCalledWith("ws_spring2027");
    });
  });

  it("opens delete confirmation modal and executes deletion for workspace", async () => {
    vi.mocked(scheduler.deleteWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: { success: true, deletedWorkspaceId: "ws_spring2027", activeWorkspaceId: "" },
    });

    renderWithClient(<WorkspacesPage />);

    const wsDeleteBtns = await screen.findAllByTitle("Delete workspace");
    expect(wsDeleteBtns.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(wsDeleteBtns[1]!);

    // Confirmation dialog appears
    expect(await screen.findByText(/Are you sure you want to permanently delete/i)).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: /^Delete Workspace$/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(scheduler.deleteWorkspace).toHaveBeenCalledWith("ws_spring2027");
    });
  });

  it("allows switching workspace by clicking directly on the workspace panel card", async () => {
    vi.mocked(scheduler.setActiveWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: null as any,
    });

    renderWithClient(<WorkspacesPage />);

    // The inactive workspace panel has role="button" and aria-label="Switch to workspace Spring 2027 Timetable"
    const panelCard = await screen.findByRole("button", {
      name: /Switch to workspace Spring 2027 Timetable/i,
    });
    expect(panelCard).toBeInTheDocument();

    fireEvent.click(panelCard);

    await waitFor(() => {
      expect(scheduler.setActiveWorkspace).toHaveBeenCalledWith("ws_spring2027");
    });
  });

  it("supports keyboard activation (Enter/Space) on the workspace panel card", async () => {
    vi.mocked(scheduler.setActiveWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: null as any,
    });

    renderWithClient(<WorkspacesPage />);

    const panelCard = await screen.findByRole("button", {
      name: /Switch to workspace Spring 2027 Timetable/i,
    });

    fireEvent.keyDown(panelCard, { key: "Enter" });

    await waitFor(() => {
      expect(scheduler.setActiveWorkspace).toHaveBeenCalledWith("ws_spring2027");
    });
  });

  it("does not trigger active workspace change when clicking delete button", async () => {
    vi.mocked(scheduler.setActiveWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: null as any,
    });

    renderWithClient(<WorkspacesPage />);

    const wsDeleteBtns = await screen.findAllByTitle("Delete workspace");
    fireEvent.click(wsDeleteBtns[1]!);

    // setActiveWorkspace should not be called due to stopPropagation
    expect(scheduler.setActiveWorkspace).not.toHaveBeenCalled();
    // But the confirmation dialog should still open
    expect(await screen.findByText(/Are you sure you want to permanently delete/i)).toBeInTheDocument();
  });

  it("confirms SettingsPage no longer has workspace management panel", () => {
    renderWithClient(<SettingsPage />);

    expect(screen.queryByText("Workspace management")).not.toBeInTheDocument();
    expect(screen.queryByText("All Workspaces")).not.toBeInTheDocument();
    expect(screen.getByText("Appearance")).toBeInTheDocument();
    expect(screen.queryByText("Glass material")).not.toBeInTheDocument();
    expect(screen.queryByText("Scheduler integration & diagnostics")).not.toBeInTheDocument();
    expect(screen.getByText("System Diagnostics")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Diagnose System/i })).toBeInTheDocument();
  });

  it("uploads curriculum workbook when selected through dropzone in workspace details", async () => {
    vi.mocked(scheduler.uploadWorkspaceFile).mockResolvedValue({
      status: "success",
      source: "file",
      data: { fileName: "curriculum.xlsx", path: "data/workspaces/ws/raw/curriculum.xlsx", size: 100 },
    });

    const { container } = renderWithClient(<WorkspacesPage />);

    expect(await screen.findByText("Add Curriculum Workbook")).toBeInTheDocument();

    const dropZoneText = await screen.findByText("Add Curriculum Workbook");
    expect(dropZoneText).toBeInTheDocument();

    const dropBox = dropZoneText.closest('[role="button"]') as HTMLElement;
    expect(dropBox).not.toBeNull();

    const testFile = new File(["dummy content"], "curriculum.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    fireEvent.drop(dropBox, {
      dataTransfer: {
        files: [testFile],
      },
    });

    await waitFor(() => {
      expect(scheduler.uploadWorkspaceFile).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: "default",
          role: "curriculum",
          fileName: "curriculum.xlsx",
        })
      );
    });
  });
});
