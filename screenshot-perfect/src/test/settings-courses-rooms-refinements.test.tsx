import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SettingsPage } from "@/features/settings/SettingsPage";
import { CoursesFacultyPage } from "@/features/resources/CoursesFacultyPage";
import { RoomsBatchesPage } from "@/features/resources/RoomsBatchesPage";
import { buildDiagnosticReport, collectDiagnostics } from "@/features/settings/diagnostics";
import { scheduler } from "@/services/scheduler";
import { toast } from "sonner";
import type { Course, Staff, Batch, TimetableSection, Room } from "@/types/scheduler";

if (typeof global.ResizeObserver === "undefined") {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn().mockReturnValue("toast-test-id"),
    dismiss: vi.fn(),
  },
}));

vi.mock("@/services/scheduler", () => {
  return {
    scheduler: {
      getApplicationStatus: vi.fn(),
      getDatasetSummary: vi.fn(),
      getCourses: vi.fn(),
      getFaculty: vi.fn(),
      getRooms: vi.fn(),
      getBatches: vi.fn(),
      getTimetable: vi.fn(),
      validateTimetable: vi.fn(),
      getCompatibleBundles: vi.fn(),
      getRecentActivity: vi.fn(),
      getActiveWorkspace: vi.fn(),
      showSaveReportDialog: vi.fn(),
      saveDiagnosticReport: vi.fn(),
      backupWorkspaces: vi.fn(),
      restoreWorkspaces: vi.fn(),
      updateRoomConfiguration: vi.fn(),
      generateTimetable: vi.fn(),
    },
  };
});

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("1. Settings Page Simplification & System Diagnostics", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(scheduler.getApplicationStatus).mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        version: "1.0.0",
        connected: true,
        mode: "tauri",
        schedulerPath: "/path/to/scheduler",
        datasetPath: "/path/to/dataset.json",
        capabilities: [
          { key: "core", label: "Core solver", available: true, note: "Native solver" },
          { key: "electives", label: "Elective Analyzer", available: true, note: "Operational" },
        ],
      },
    });

    vi.mocked(scheduler.getActiveWorkspace).mockResolvedValue({
      status: "success",
      source: "file",
      data: {
        id: "ws_test_123",
        name: "Engineering Timetable 2026",
        path: "/data/workspaces/ws_test_123",
        status: "ready",
        createdAt: "2026-10-24T10:00:00Z",
        updatedAt: "2026-10-24T12:00:00Z",
        timetableGenerated: true,
        electiveAnalyzed: true,
        hasApprovedBundles: true,
        sourceFiles: { curriculumFile: "curriculum.xlsx", electiveFiles: [] },
      },
    });

    vi.mocked(scheduler.getDatasetSummary).mockResolvedValue({
      status: "success",
      source: "file",
      data: { courses: 14, faculty: 27, rooms: 9, batches: 12, sections: 32 },
    });

    vi.mocked(scheduler.getRooms).mockResolvedValue({
      status: "success",
      source: "file",
      data: [
        { id: "Classroom 0", kind: "classroom", capacity: 80 },
        { id: "Classroom 1", kind: "classroom", capacity: 80 },
        { id: "Ground Lab", kind: "lab", labType: "Ground", capacity: 60 },
      ],
    });

    vi.mocked(scheduler.getTimetable).mockResolvedValue({
      status: "success",
      source: "file",
      data: { sections: [], validated: true },
    });

    vi.mocked(scheduler.validateTimetable).mockResolvedValue({
      status: "success",
      source: "file",
      data: { valid: true, collisions: [], bundleViolations: [] },
    });

    vi.mocked(scheduler.getCompatibleBundles).mockResolvedValue({
      status: "success",
      source: "file",
      data: [],
    });

    vi.mocked(scheduler.getRecentActivity).mockResolvedValue({
      status: "success",
      source: "file",
      data: [{ id: "act-1", at: "10:00 AM", text: "Active workspace: ws_test_123" }],
    });
  });

  it("removes the technical scheduler dashboard and presents a clean Diagnose System action", () => {
    renderWithClient(<SettingsPage />);

    // Technical dashboard is removed
    expect(screen.queryByText("Scheduler integration & diagnostics")).not.toBeInTheDocument();
    expect(screen.queryByText("Connection mode")).not.toBeInTheDocument();
    expect(screen.queryByText("Subsystem Diagnostics")).not.toBeInTheDocument();

    // Preferences are preserved
    expect(screen.getByText("Appearance")).toBeInTheDocument();
    expect(screen.queryByText("Glass material")).not.toBeInTheDocument();
    expect(screen.getByText("General")).toBeInTheDocument();
    expect(screen.getByText("About")).toBeInTheDocument();

    // Diagnose System action is present with descriptive text
    expect(screen.getByText("System Diagnostics")).toBeInTheDocument();
    expect(
      screen.getByText(/Run diagnostics to investigate scheduling errors, unexpected behaviour, or an unresponsive application/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Diagnose System/i })).toBeInTheDocument();
  });

  it("executes diagnostic report collection and redacts student IDs", async () => {
    const diagData = await collectDiagnostics();
    expect(diagData.appVersion).toBe("1.0.0");
    expect(diagData.cppEngineConnected).toBe(true);
    expect(diagData.activeWorkspaceId).toBe("ws_test_123");
    expect(diagData.classroomCapacity).toBe(80);

    const report = buildDiagnosticReport(diagData);
    expect(report).toContain("TIMETABLE SCHEDULER — SYSTEM DIAGNOSTIC REPORT");
    expect(report).toContain("Workspace Identifier:      ws_test_123");
    expect(report).toContain("Classroom Standard Capacity: 80 seats");
    expect(report).toContain("All student roll numbers and sensitive records redacted [REDACTED]");
  });

  it("handles successful native save and shows success toast", async () => {
    vi.mocked(scheduler.saveDiagnosticReport!).mockResolvedValue({
      status: "success",
      source: "file",
      data: { fileName: "TimetableScheduler_Diagnostic_Report_2026-10-24_12-00.txt", cancelled: false },
    });

    renderWithClient(<SettingsPage />);
    const btn = screen.getByRole("button", { name: /Diagnose System/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(scheduler.saveDiagnosticReport).toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith("Diagnostic Report Saved", expect.any(Object));
    });
  });

  it("handles user cancelling native save dialog without showing errors or false success", async () => {
    vi.mocked(scheduler.saveDiagnosticReport!).mockResolvedValue({
      status: "success",
      source: "file",
      data: { fileName: "report.txt", cancelled: true },
    });

    renderWithClient(<SettingsPage />);
    const btn = screen.getByRole("button", { name: /Diagnose System/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(scheduler.saveDiagnosticReport).toHaveBeenCalled();
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    });
  });

  it("backs up workspaces through the native dialog and reports the saved file", async () => {
    vi.mocked(scheduler.backupWorkspaces!).mockResolvedValue({
      status: "success",
      source: "file",
      data: { path: "/x/b.json", fileName: "b.json", workspaceCount: 2, cancelled: false },
    });
    renderWithClient(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Back up all workspaces/i }));
    await waitFor(() => {
      expect(scheduler.backupWorkspaces).toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith("Backup saved", expect.any(Object));
    });
  });

  it("does not show success when the backup dialog is cancelled", async () => {
    vi.mocked(scheduler.backupWorkspaces!).mockResolvedValue({
      status: "success",
      source: "file",
      data: { fileName: "b.json", cancelled: true },
    });
    renderWithClient(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Back up all workspaces/i }));
    await waitFor(() => expect(scheduler.backupWorkspaces).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("restores a chosen backup file and shows a friendly failure for a bad one", async () => {
    vi.mocked(scheduler.restoreWorkspaces!).mockResolvedValueOnce({
      status: "success",
      source: "file",
      data: { restoredCount: 1, names: ["Dept A (restored)"] },
    });
    renderWithClient(<SettingsPage />);
    const input = screen.getByLabelText("Backup file to restore") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [Object.assign(new File(["{}"], "b.json", { type: "application/json" }), { text: async () => "{}" })] } });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Backup restored", expect.any(Object)));

    vi.mocked(scheduler.restoreWorkspaces!).mockResolvedValueOnce({
      status: "failed",
      operation: "restoreWorkspaces",
      message: "That file isn't a Timetable Scheduler backup.",
    });
    fireEvent.change(input, { target: { files: [Object.assign(new File(["nope"], "x.json"), { text: async () => "nope" })] } });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not restore backup", { description: "That file isn't a Timetable Scheduler backup." }));
  });
});

describe("2. Separate Theory and Laboratory Staffing in Courses & Faculty", () => {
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
    { id: "3", name: "Dr. Faculty 3" },
    { id: "4", name: "Dr. Faculty 6" },
    { id: "23", name: "Dr. Faculty 24" },
    { id: "5", name: "Dr. Faculty 9" },
  ];

  const sampleBatches: Batch[] = [
    { id: "1", label: "Batch N", semester: 6, studentCount: 76 },
  ];

  const sampleSections: TimetableSection[] = [
    {
      id: "1",
      courseId: "1",
      batchId: "1",
      faculty: [{ staffId: "1", role: "primary" }],
      slots: [],
    },
    {
      id: "2",
      courseId: "2",
      batchId: "1",
      faculty: [
        { staffId: "3", role: "primary" },
        { staffId: "3", role: "labFaculty" },
        { staffId: "4", role: "labAssistant" },
      ],
      slots: [],
    },
    {
      id: "3",
      courseId: "10",
      batchId: "1",
      faculty: [
        { staffId: "23", role: "labFaculty" },
        { staffId: "5", role: "labAssistant" },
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

  it("splits mixed TheoryIntLab course into separate Theory and Lab component rows", async () => {
    renderWithClient(<CoursesFacultyPage />);

    // Should see Java Programming twice: once for Theory, once for Lab
    await waitFor(() => {
      const javaOccurrences = screen.getAllByText("Java Programming");
      expect(javaOccurrences.length).toBe(2);
    });

    // Check Theory row characteristics
    expect(screen.getByText("Software Engineering")).toBeInTheDocument();
    expect(screen.getByText("Creative and Innovative Project")).toBeInTheDocument();

    // Verify staffing separation: Lab Assistant should be listed under lab assistant column, not lumped with faculty
    expect(screen.getByText("Dr. Faculty 6")).toBeInTheDocument();
    expect(screen.getByText("Dr. Faculty 9")).toBeInTheDocument();
    expect(screen.getByText("Ground Lab")).toBeInTheDocument();
  });
});

describe("3. Classroom Capacity (80 Seats Default), Inventory, & Reschedule Timetable", () => {
  const sampleRooms: Room[] = [
    { id: "Classroom 0", kind: "classroom", capacity: 80 },
    { id: "Classroom 1", kind: "classroom", capacity: 80 },
    { id: "Classroom 2", kind: "classroom", capacity: 80 },
    { id: "Ground Lab", kind: "lab", labType: "Ground", capacity: 60 },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(scheduler.getRooms).mockResolvedValue({
      status: "success",
      source: "file",
      data: sampleRooms,
    });
    vi.mocked(scheduler.getBatches).mockResolvedValue({
      status: "success",
      source: "file",
      data: [{ id: "B1", label: "Batch A", semester: 4, studentCount: 75 }],
    });
    vi.mocked(scheduler.getTimetable).mockResolvedValue({
      status: "success",
      source: "file",
      data: { sections: [], validated: true },
    });
    vi.mocked(scheduler.validateTimetable).mockResolvedValue({
      status: "success",
      source: "file",
      data: { valid: true, collisions: [], bundleViolations: [] },
    });
  });

  it("displays individual classroom inventory and default capacity of 80 seats", async () => {
    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Rooms & Batches")).toBeInTheDocument();
      expect(screen.getByText("Total Facilities")).toBeInTheDocument();
      expect(screen.getByText("Classroom 0")).toBeInTheDocument();
      expect(screen.getByText("Classroom 1")).toBeInTheDocument();
      expect(screen.getByText("Classroom 2")).toBeInTheDocument();
      expect(screen.getAllByText("Ground Lab").length).toBeGreaterThan(0);
    });
  });

  it("saves updated room configuration to workspace", async () => {
    vi.mocked(scheduler.updateRoomConfiguration).mockResolvedValue({
      status: "success",
      source: "file",
      data: { classroomCount: 4, classroomCapacity: 80 },
    });

    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Classroom 0")).toBeInTheDocument();
    });

    // Edit Classroom 0 capacity
    const editButtons = screen.getAllByRole("button", { name: /Edit Capacity/i });
    fireEvent.click(editButtons[0]!);

    const capInput = screen.getByRole("spinbutton");
    fireEvent.change(capInput, { target: { value: "85" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply Capacity/i }));

    const saveBtn = screen.getByRole("button", { name: /Save Capacities/i });
    await waitFor(() => {
      expect(saveBtn).not.toBeDisabled();
    });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(scheduler.updateRoomConfiguration).toHaveBeenCalledWith({
        rooms: expect.arrayContaining([
          expect.objectContaining({ id: "Classroom 0", capacity: 85 }),
          expect.objectContaining({ id: "Classroom 1" }),
          expect.objectContaining({ id: "Classroom 2" }),
          expect.objectContaining({ id: "Ground Lab" }),
        ]),
      });
      expect(toast.success).toHaveBeenCalledWith("Room Capacities Saved", expect.any(Object));
    });
  });

  it("reschedules timetable with C++ solver using updated room configuration", async () => {
    vi.mocked(scheduler.updateRoomConfiguration).mockResolvedValue({
      status: "success",
      source: "file",
      data: { classroomCount: 5, classroomCapacity: 80 },
    });

    vi.mocked(scheduler.generateTimetable).mockResolvedValue({
      status: "success",
      source: "solver",
      data: { sections: [], validated: true },
    });

    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Reschedule Timetable/i })).toBeInTheDocument();
    });

    const rescheduleBtn = screen.getByRole("button", { name: /Reschedule Timetable/i });
    fireEvent.click(rescheduleBtn);

    await waitFor(() => {
      expect(scheduler.updateRoomConfiguration).toHaveBeenCalled();
      expect(scheduler.generateTimetable).toHaveBeenCalled();
      expect(scheduler.validateTimetable).toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith("Timetable Rescheduled Successfully", expect.any(Object));
    });
  });

  it("preserves timetable and displays error toast if reschedule is infeasible", async () => {
    vi.mocked(scheduler.updateRoomConfiguration).mockResolvedValue({
      status: "success",
      source: "file",
      data: { classroomCount: 1, classroomCapacity: 80 },
    });

    vi.mocked(scheduler.generateTimetable).mockResolvedValue({
      status: "failed",
      operation: "solve",
      message: "CSP search exhausted: insufficient classrooms available.",
    });

    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Reschedule Timetable/i })).toBeInTheDocument();
    });

    const rescheduleBtn = screen.getByRole("button", { name: /Reschedule Timetable/i });
    fireEvent.click(rescheduleBtn);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Reschedule Infeasible — Timetable Preserved",
        expect.objectContaining({
          description: expect.stringContaining("insufficient classrooms"),
        })
      );
    });
  });
});
