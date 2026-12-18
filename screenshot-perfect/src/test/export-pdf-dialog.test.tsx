import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { ReportsPage } from "../features/reports/ReportsPage";
import { scheduler } from "../services/scheduler";
import type { ReportEntry } from "../types/scheduler";

vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn().mockReturnValue("toast-123"),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@/services/scheduler", () => ({
  scheduler: {
    getReports: vi.fn(),
    exportTimetablePdf: vi.fn(),
    showSavePdfDialog: vi.fn(),
    revealInFinder: vi.fn(),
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

describe("Native Save As PDF Export Workflow", () => {
  const sampleReports: ReportEntry[] = [
    {
      id: "summary",
      title: "Timetable summary",
      description: "Sections, slots and periods used",
      source: "solver",
      status: "available",
      rows: [{ label: "Total Allocated Slots", value: "93" }],
    },
    {
      id: "pdf_export",
      title: "Department PDF timetable",
      description: "Official printable timetable",
      source: "solver",
      status: "available",
      rows: [{ label: "File status", value: "Exported (176 KB)" }],
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(scheduler.getReports).mockResolvedValue({
      status: "success",
      data: sampleReports,
      source: "solver",
    });
  });

  afterEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
    delete (window as any).isTauri;
  });

  function renderReports() {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={qc}>
        <ReportsPage />
      </QueryClientProvider>
    );
  }

  it("prompts native Save As dialog when in Tauri environment and exports to chosen path", async () => {
    (window as any).__TAURI_INTERNALS__ = {};
    const chosenDestination = "/Users/test/Documents/Custom_Export.pdf";

    vi.mocked(scheduler.showSavePdfDialog!).mockResolvedValue(chosenDestination);
    vi.mocked(scheduler.exportTimetablePdf).mockResolvedValue({
      status: "success",
      data: { path: chosenDestination },
      source: "solver",
    });

    renderReports();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Export Department PDF/i })).toBeInTheDocument();
    });

    const exportBtn = screen.getByRole("button", { name: /Export Department PDF/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(scheduler.showSavePdfDialog).toHaveBeenCalledWith("Timetable_Scheduler_Department_Report.pdf");
      expect(scheduler.exportTimetablePdf).toHaveBeenCalledWith(chosenDestination);
      expect(toast.success).toHaveBeenCalledWith(
        "Timetable PDF Exported",
        expect.objectContaining({
          id: "toast-123",
          description: chosenDestination,
          action: expect.objectContaining({
            label: "Show in Finder",
          }),
        })
      );
    });
  });

  it("silently cancels export if user cancels the native Save As dialog", async () => {
    (window as any).__TAURI_INTERNALS__ = {};

    // User clicks 'Cancel' in NSSavePanel
    vi.mocked(scheduler.showSavePdfDialog!).mockResolvedValue(null);

    renderReports();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Export Department PDF/i })).toBeInTheDocument();
    });

    const exportBtn = screen.getByRole("button", { name: /Export Department PDF/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(scheduler.showSavePdfDialog).toHaveBeenCalled();
    });

    // Should NOT have called exporter or shown success/error
    expect(scheduler.exportTimetablePdf).not.toHaveBeenCalled();
    expect(toast.loading).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("invokes revealInFinder when 'Show in Finder' action callback is clicked", async () => {
    (window as any).__TAURI_INTERNALS__ = {};
    const chosenDestination = "/Users/test/Documents/Custom_Export.pdf";

    vi.mocked(scheduler.showSavePdfDialog!).mockResolvedValue(chosenDestination);
    vi.mocked(scheduler.exportTimetablePdf).mockResolvedValue({
      status: "success",
      data: { path: chosenDestination },
      source: "solver",
    });

    renderReports();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Export Department PDF/i })).toBeInTheDocument();
    });

    const exportBtn = screen.getByRole("button", { name: /Export Department PDF/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
    });

    const successCall = vi.mocked(toast.success).mock.calls[0]!;
    const toastOptions = successCall[1] as any;
    expect(toastOptions.action).toBeDefined();

    // Trigger the Show in Finder action callback
    toastOptions.action.onClick();
    expect(scheduler.revealInFinder).toHaveBeenCalledWith(chosenDestination);
  });
});
