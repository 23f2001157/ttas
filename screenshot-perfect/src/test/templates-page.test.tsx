import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TemplatesPage } from "@/features/templates/TemplatesPage";
import { scheduler } from "@/services/scheduler";

vi.mock("@/services/scheduler", () => ({
  scheduler: {
    showSaveExcelDialog: vi.fn(),
    downloadTemplate: vi.fn(),
    revealInFinder: vi.fn(),
  },
}));

describe("TemplatesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders page header and both canonical templates", () => {
    render(<TemplatesPage />);

    expect(screen.getByText("Templates")).toBeInTheDocument();
    expect(screen.getByText("Course & Curriculum Template")).toBeInTheDocument();
    expect(screen.getByText("Timetable_Scheduler_Course_Template.xlsx")).toBeInTheDocument();
    expect(screen.getByText("Elective Enrollment Template")).toBeInTheDocument();
    expect(screen.getByText("Timetable_Scheduler_Elective_Enrollment_Template.xlsx")).toBeInTheDocument();
  });

  it("triggers course template download via dialog when in Tauri environment", async () => {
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

    render(<TemplatesPage />);

    const downloadBtns = screen.getAllByRole("button", { name: /download/i });
    expect(downloadBtns.length).toBe(2);

    fireEvent.click(downloadBtns[0]!);

    await waitFor(() => {
      expect(scheduler.showSaveExcelDialog).toHaveBeenCalledWith("Timetable_Scheduler_Course_Template.xlsx");
      expect(scheduler.downloadTemplate).toHaveBeenCalledWith(
        "course",
        "/Users/test/Downloads/Timetable_Scheduler_Course_Template.xlsx"
      );
    });

    delete (window as any).__TAURI_INTERNALS__;
  });

  it("triggers elective template download via dialog when in Tauri environment", async () => {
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

    render(<TemplatesPage />);

    const downloadBtns = screen.getAllByRole("button", { name: /download/i });
    fireEvent.click(downloadBtns[1]!);

    await waitFor(() => {
      expect(scheduler.showSaveExcelDialog).toHaveBeenCalledWith(
        "Timetable_Scheduler_Elective_Enrollment_Template.xlsx"
      );
      expect(scheduler.downloadTemplate).toHaveBeenCalledWith(
        "elective",
        "/Users/test/Downloads/Timetable_Scheduler_Elective_Enrollment_Template.xlsx"
      );
    });

    delete (window as any).__TAURI_INTERNALS__;
  });
});
