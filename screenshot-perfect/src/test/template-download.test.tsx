import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { demoAdapter } from "@/integrations/demo/demo-adapter";
import { NewTimetablePage } from "../features/new-timetable/NewTimetablePage";
import { scheduler } from "../services/scheduler";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn().mockReturnValue("toast-download-123"),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@/services/scheduler", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/scheduler")>();
  return {
    ...actual,
    isTauriEnvironment: vi.fn().mockReturnValue(false),
    scheduler: {
      ...actual.scheduler,
      listWorkspaces: vi.fn(),
      getActiveWorkspace: vi.fn(),
      createWorkspace: vi.fn(),
      deleteWorkspace: vi.fn(),
      uploadWorkspaceFile: vi.fn(),
      normalizeCurriculum: vi.fn(),
      showSaveExcelDialog: vi.fn(),
      downloadTemplate: vi.fn(),
      revealInFinder: vi.fn(),
    },
  };
});

describe("Template Download Feature", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    vi.mocked(scheduler.listWorkspaces).mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        activeWorkspaceId: "default",
        workspaces: [
          {
            id: "default",
            name: "Default Workspace",
            createdAt: "2026-10-23T00:00:00Z",
            updatedAt: "2026-10-23T00:00:00Z",
            path: "/path/to/default",
            status: "ready",
            sourceFiles: {},
          },
        ],
      },
    });

    vi.mocked(scheduler.getActiveWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        id: "default",
        name: "Default Workspace",
        createdAt: "2026-10-23T00:00:00Z",
        updatedAt: "2026-10-23T00:00:00Z",
        path: "/path/to/default",
        status: "ready",
        sourceFiles: {},
      },
    });

    vi.mocked(scheduler.createWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        id: "ws_test_123",
        name: "Testing Timetable",
        createdAt: "2026-10-23T00:00:00Z",
        updatedAt: "2026-10-23T00:00:00Z",
        path: "/path/to/ws_test_123",
        status: "pending_import",
        sourceFiles: {},
      },
    });

    vi.mocked(scheduler.uploadWorkspaceFile).mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        fileName: "test_curriculum.xlsx",
        path: "/path/to/test_curriculum.xlsx",
        size: 1024,
      },
    });

    vi.mocked(scheduler.normalizeCurriculum).mockResolvedValue({
      status: "success",
      source: "solver",
      data: {
        success: true,
        courses: 10,
        staff: 8,
        batches: 4,
        offerings: 12,
        classroomCount: 5,
        warnings: [],
      },
    });
  });

  afterEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
    delete (window as any).isTauri;
  });

  it("demoAdapter provides valid template downloads for browser mode", async () => {
    const courseRes = await demoAdapter.downloadTemplate!("course");
    expect(courseRes.status).toBe("success");
    if (courseRes.status === "success") {
      expect(courseRes.data.fileName).toBe("Timetable_Scheduler_Course_Template.xlsx");
    }

    const electiveRes = await demoAdapter.downloadTemplate!("elective");
    expect(electiveRes.status).toBe("success");
    if (electiveRes.status === "success") {
      expect(electiveRes.data.fileName).toBe("Timetable_Scheduler_Elective_Enrollment_Template.xlsx");
    }
  });

  it("downloads course template via native Save As dialog in Step 2", async () => {
    (window as any).__TAURI_INTERNALS__ = {};

    vi.mocked(scheduler.showSaveExcelDialog!).mockResolvedValue(
      "/Users/test/Downloads/Timetable_Scheduler_Course_Template.xlsx"
    );
    vi.mocked(scheduler.downloadTemplate!).mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        path: "/Users/test/Downloads/Timetable_Scheduler_Course_Template.xlsx",
        fileName: "Timetable_Scheduler_Course_Template.xlsx",
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <NewTimetablePage />
      </QueryClientProvider>
    );

    // Step 1: Click Create Workspace & Begin Import
    const initBtn = screen.getByRole("button", { name: /create workspace & begin import/i });
    fireEvent.click(initBtn);

    // Now in Step 2: Look for Download Course Template button
    await waitFor(() => {
      expect(screen.getByText("Step 2 — Course & Curriculum Workbook")).toBeInTheDocument();
    });

    const downloadCourseBtns = screen.getAllByRole("button", {
      name: /download course template/i,
    });
    expect(downloadCourseBtns.length).toBeGreaterThan(0);

    fireEvent.click(downloadCourseBtns[0]!);

    await waitFor(() => {
      expect(scheduler.showSaveExcelDialog).toHaveBeenCalledWith("Timetable_Scheduler_Course_Template.xlsx");
      expect(scheduler.downloadTemplate).toHaveBeenCalledWith(
        "course",
        "/Users/test/Downloads/Timetable_Scheduler_Course_Template.xlsx"
      );
      expect(toast.success).toHaveBeenCalledWith(
        "Template Saved Successfully",
        expect.objectContaining({
          description: "/Users/test/Downloads/Timetable_Scheduler_Course_Template.xlsx",
        })
      );
    });
  });

  it("handles user cancelling native Save As dialog gracefully without error toasts", async () => {
    (window as any).__TAURI_INTERNALS__ = {};

    vi.mocked(scheduler.showSaveExcelDialog!).mockResolvedValue(null);

    render(
      <QueryClientProvider client={queryClient}>
        <NewTimetablePage />
      </QueryClientProvider>
    );

    const initBtn = screen.getByRole("button", { name: /create workspace & begin import/i });
    fireEvent.click(initBtn);

    await waitFor(() => {
      expect(screen.getByText("Step 2 — Course & Curriculum Workbook")).toBeInTheDocument();
    });

    const downloadCourseBtns = screen.getAllByRole("button", {
      name: /download course template/i,
    });
    fireEvent.click(downloadCourseBtns[0]!);

    await waitFor(() => {
      expect(scheduler.showSaveExcelDialog).toHaveBeenCalledWith("Timetable_Scheduler_Course_Template.xlsx");
      expect(scheduler.downloadTemplate).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    });
  });

  it("downloads elective template via native dialog in Step 3", async () => {
    (window as any).__TAURI_INTERNALS__ = {};

    vi.mocked(scheduler.showSaveExcelDialog!).mockResolvedValue(
      "/Users/test/Downloads/Timetable_Scheduler_Elective_Enrollment_Template.xlsx"
    );
    vi.mocked(scheduler.downloadTemplate!).mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        path: "/Users/test/Downloads/Timetable_Scheduler_Elective_Enrollment_Template.xlsx",
        fileName: "Timetable_Scheduler_Elective_Enrollment_Template.xlsx",
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <NewTimetablePage />
      </QueryClientProvider>
    );

    // Step 1: Initialize workspace
    fireEvent.click(screen.getByRole("button", { name: /create workspace & begin import/i }));
    await waitFor(() => {
      expect(screen.getByText("Step 2 — Course & Curriculum Workbook")).toBeInTheDocument();
    });

    // Ensure arrayBuffer is available on File in test environment
    if (!File.prototype.arrayBuffer) {
      File.prototype.arrayBuffer = async function () {
        return new ArrayBuffer(8);
      };
    }

    const file = new File(["dummy content"], "courses.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    fireEvent.change(fileInput, {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /continue to electives/i })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole("button", { name: /continue to electives/i }));

    await waitFor(() => {
      expect(
        screen.getByText("Step 3 — Elective Enrollment Workbooks (Optional)")
      ).toBeInTheDocument();
    });

    const downloadElectiveBtns = screen.getAllByRole("button", {
      name: /download elective template/i,
    });
    expect(downloadElectiveBtns.length).toBeGreaterThan(0);

    fireEvent.click(downloadElectiveBtns[0]!);

    await waitFor(() => {
      expect(scheduler.showSaveExcelDialog).toHaveBeenCalledWith(
        "Timetable_Scheduler_Elective_Enrollment_Template.xlsx"
      );
      expect(scheduler.downloadTemplate).toHaveBeenCalledWith(
        "elective",
        "/Users/test/Downloads/Timetable_Scheduler_Elective_Enrollment_Template.xlsx"
      );
      expect(toast.success).toHaveBeenCalledWith(
        "Template Saved Successfully",
        expect.objectContaining({
          description: "/Users/test/Downloads/Timetable_Scheduler_Elective_Enrollment_Template.xlsx",
        })
      );
    });
  });
});
