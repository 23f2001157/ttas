import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReportsPage } from "../features/reports/ReportsPage";
import { scheduler } from "../services/scheduler";
import type { ReportEntry } from "../types/scheduler";

vi.mock("@/services/scheduler", () => ({
  scheduler: {
    getReports: vi.fn(),
    exportTimetablePdf: vi.fn(),
    getActiveWorkspace: vi.fn().mockResolvedValue({
      status: "success",
      source: "file",
      data: { id: "default", name: "Default Timetable" },
    }),
  },
}));

describe("Reports Page & Integration Audit", () => {
  const sampleReports: ReportEntry[] = [
    {
      id: "summary",
      title: "Timetable summary",
      description: "Sections, slots and periods used",
      source: "solver",
      status: "available",
      rows: [
        { label: "Courses", value: "14" },
        { label: "Sections", value: "30" },
        { label: "Scheduled Sections", value: "30 / 30" },
        { label: "Faculty Members", value: "27" },
        { label: "Total Allocated Slots", value: "93" },
      ],
    },
    {
      id: "validation",
      title: "Collision & validation report",
      description: "Independent CSP & constraint audit results",
      source: "solver",
      status: "available",
      rows: [
        { label: "Audit Status", value: "Conflict-free (Pass)" },
        { label: "Total Collisions", value: "0" },
        { label: "Batch Clashes", value: "0" },
        { label: "Faculty Clashes", value: "0" },
      ],
    },
    {
      id: "electives",
      title: "Elective compatibility report",
      description: "Course & section enrollment overlap",
      source: "file",
      status: "available",
      rows: [
        { label: "Analyzed Offerings", value: "6" },
        { label: "Evaluated Section Pairs", value: "66" },
        { label: "Feasible Scheduling Pairs", value: "26" },
      ],
    },
    {
      id: "pdf_export",
      title: "Department PDF timetable",
      description: "Landscape multi-batch timetable matching official department format",
      source: "solver",
      status: "available",
      rows: [
        { label: "Document Format", value: "Landscape Multi-Batch Vector PDF" },
        { label: "Target Output File", value: "timetable_export.pdf" },
        { label: "Export Status", value: "Exported (176 KB)" },
      ],
    },
  ];

  function renderReports() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <ReportsPage />
      </QueryClientProvider>
    );
  }

  it("renders real content for summary report without false pending notice", async () => {
    vi.mocked(scheduler.getReports).mockResolvedValue({
      status: "success",
      data: sampleReports,
      source: "solver",
    });

    renderReports();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Timetable summary/i })).toBeInTheDocument();
    });

    // Verify real rows are rendered in the preview
    expect(screen.getByText("14")).toBeInTheDocument();
    expect(screen.getByText("30 / 30")).toBeInTheDocument();
    expect(screen.getByText("93")).toBeInTheDocument();

    // Verify there is NO contradictory "integration pending" message for ready reports
    expect(
      screen.queryByText(/Integration pending.*which is not connected yet/i)
    ).not.toBeInTheDocument();
  });

  it("switches to validation report and displays conflict-free audit status", async () => {
    vi.mocked(scheduler.getReports).mockResolvedValue({
      status: "success",
      data: sampleReports,
      source: "solver",
    });

    renderReports();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Collision & validation report/i })).toBeInTheDocument();
    });

    // Click on validation report in the sidebar list
    const validationBtn = screen.getByRole("button", { name: /Collision & validation report/i });
    fireEvent.click(validationBtn);

    // Verify validation preview displays
    await waitFor(() => {
      expect(screen.getByText("Conflict-free (Pass)")).toBeInTheDocument();
      expect(
        screen.getByText(/Independent C\+\+ validator verified 0 constraint violations/i)
      ).toBeInTheDocument();
    });
  });

  it("switches to PDF export report and allows triggering real PDF export", async () => {
    vi.mocked(scheduler.getReports).mockResolvedValue({
      status: "success",
      data: sampleReports,
      source: "solver",
    });

    vi.mocked(scheduler.exportTimetablePdf).mockResolvedValue({
      status: "success",
      data: { path: "data/workspaces/ws_1792647403/timetable_export.pdf" },
      source: "solver",
    });

    renderReports();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Department PDF timetable/i })).toBeInTheDocument();
    });

    const pdfBtn = screen.getByRole("button", { name: /Department PDF timetable/i });
    fireEvent.click(pdfBtn);

    await waitFor(() => {
      expect(screen.getByText("Exported (176 KB)")).toBeInTheDocument();
    });

    // Click export button in the preview
    const exportAction = screen.getByRole("button", { name: /Export \/ Generate PDF/i });
    fireEvent.click(exportAction);

    await waitFor(() => {
      expect(scheduler.exportTimetablePdf).toHaveBeenCalled();
    });
  });

  it("honestly renders unavailable state when timetable is missing", async () => {
    const missingReports: ReportEntry[] = [
      {
        id: "validation",
        title: "Collision & validation report",
        description: "Independent CSP audit",
        source: "solver",
        status: "unavailable",
      },
    ];

    vi.mocked(scheduler.getReports).mockResolvedValue({
      status: "success",
      data: missingReports,
      source: "solver",
    });

    renderReports();

    await waitFor(() => {
      expect(
        screen.getByText(/This report is currently unavailable for the active workspace/i)
      ).toBeInTheDocument();
    });
  });
});
