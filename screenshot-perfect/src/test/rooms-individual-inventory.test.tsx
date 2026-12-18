import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RoomsBatchesPage } from "@/features/resources/RoomsBatchesPage";
import { scheduler } from "@/services/scheduler";
import { toast } from "sonner";
import type { Room, Timetable } from "@/types/scheduler";

if (typeof global.ResizeObserver === "undefined") {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

vi.mock("@/services/scheduler", () => ({
  scheduler: {
    getRooms: vi.fn(),
    getBatches: vi.fn(),
    getTimetable: vi.fn(),
    validateTimetable: vi.fn(),
    updateRoomConfiguration: vi.fn(),
    generateTimetable: vi.fn(),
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

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn().mockReturnValue("toast-test-id"),
    dismiss: vi.fn(),
    info: vi.fn(),
  },
}));

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("Classroom and Laboratory Capacity Management", () => {
  const initialRooms: Room[] = [
    { id: "Classroom 0", name: "Classroom 0", kind: "classroom", capacity: 80, available: true, source: "source" },
    { id: "Classroom 1", name: "Classroom 1", kind: "classroom", capacity: 80, available: true, source: "source" },
    { id: "Classroom 2", name: "Classroom 2", kind: "classroom", capacity: 80, available: true, source: "source" },
    { id: "Ground Lab", name: "Ground Lab", kind: "lab", labType: "Ground", capacity: 100, available: true, source: "source" },
    { id: "First Lab", name: "First Lab", kind: "lab", labType: "First", capacity: 36, available: true, source: "source" },
  ];

  const initialTimetable: Timetable = {
    sections: [
      {
        id: "sec-1",
        batchId: "B1",
        courseId: "CS101",
        courseCode: "CS101",
        courseName: "Course 101",
        courseType: "Theory",
        batchLabel: "Batch A",
        semester: 4,
        faculty: [{ staffId: "FAC1", name: "Faculty 1", role: "primary" }],
        slots: [
          { day: 0, period: 0, classroom: "Classroom 0" },
        ],
      },
    ],
    validated: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(scheduler.getRooms).mockResolvedValue({
      status: "success",
      source: "file",
      data: initialRooms,
    });
    vi.mocked(scheduler.getBatches).mockResolvedValue({
      status: "success",
      source: "file",
      data: [
        { id: "B1", label: "Batch A", semester: 4, studentCount: 75 },
        { id: "B2", label: "Batch B", semester: 6, studentCount: 110 },
      ],
    });
    vi.mocked(scheduler.getTimetable).mockResolvedValue({
      status: "success",
      source: "file",
      data: initialTimetable,
    });
    vi.mocked(scheduler.validateTimetable).mockResolvedValue({
      status: "success",
      source: "file",
      data: { valid: true, collisions: [], bundleViolations: [] },
    });
  });

  it("displays classrooms from curriculum and predefined laboratories with initial default capacity of 80 seats", async () => {
    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Rooms & Batches")).toBeInTheDocument();
      expect(screen.getByText("Total Facilities")).toBeInTheDocument();
      expect(screen.getByText("5")).toBeInTheDocument(); // total facilities count
    });

    // Check individual facility entries
    expect(screen.getByText("Classroom 0")).toBeInTheDocument();
    expect(screen.getByText("Classroom 1")).toBeInTheDocument();
    expect(screen.getByText("Classroom 2")).toBeInTheDocument();
    expect(screen.getAllByText("Ground Lab").length).toBeGreaterThan(0);
    expect(screen.getByText("First Lab")).toBeInTheDocument();

    // Capacities: default 80 seats for classrooms
    const eightySeatBadges = screen.getAllByText("80 seats");
    expect(eightySeatBadges.length).toBe(3);
    expect(screen.getByText("100 seats")).toBeInTheDocument();
    expect(screen.getByText("36 seats")).toBeInTheDocument();

    // Verify Slots Used is NOT present
    expect(screen.queryByText(/Slots used/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\/ 40/)).not.toBeInTheDocument();
  });

  it("does not navigate or crash when clicking capacity cells or rows", async () => {
    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Classroom 0")).toBeInTheDocument();
    });

    const eightySeatBadges = screen.getAllByText("80 seats");
    expect(eightySeatBadges.length).toBeGreaterThan(0);

    // Click on the capacity cell itself
    fireEvent.click(eightySeatBadges[0]!);

    // Verify page didn't crash, still on Rooms & Batches, and no error message
    expect(screen.getByText("Rooms & Batches")).toBeInTheDocument();
    expect(screen.queryByText(/This page didn't load/i)).not.toBeInTheDocument();

    // Click on Classroom 0 row
    fireEvent.click(screen.getByText("Classroom 0"));
    expect(screen.getByText("Rooms & Batches")).toBeInTheDocument();
    expect(screen.queryByText(/This page didn't load/i)).not.toBeInTheDocument();
  });

  it("allows canceling an edit without modifying the stored capacity", async () => {
    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Classroom 0")).toBeInTheDocument();
    });

    const editBtn = screen.getByRole("button", { name: /Edit capacity for Classroom 0/i });
    fireEvent.click(editBtn);

    await waitFor(() => {
      expect(screen.getByText(/Edit Seating Capacity: Classroom 0/i)).toBeInTheDocument();
    });

    const capInput = screen.getByRole("spinbutton");
    fireEvent.change(capInput, { target: { value: "150" } });

    // Click Cancel
    fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));

    // Capacity remains unchanged at 80
    await waitFor(() => {
      expect(screen.queryByText("150 seats")).not.toBeInTheDocument();
      expect(screen.getAllByText("80 seats").length).toBe(3);
    });
  });

  it("allows editing laboratory capacity through explicit Edit Capacity action", async () => {
    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Ground Lab")).toBeInTheDocument();
    });

    const editBtn = screen.getByRole("button", { name: /Edit capacity for Ground Lab/i });
    fireEvent.click(editBtn);

    await waitFor(() => {
      expect(screen.getByText(/Edit Seating Capacity: Ground Lab/i)).toBeInTheDocument();
    });

    const capInput = screen.getByRole("spinbutton");
    expect(capInput).toHaveValue(100);

    fireEvent.change(capInput, { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply Capacity/i }));

    await waitFor(() => {
      expect(screen.getByText("120 seats")).toBeInTheDocument();
    });
  });

  it("does not offer dynamic classroom adding or removal actions", async () => {
    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Classroom 0")).toBeInTheDocument();
    });

    // No Add Classroom or Add Laboratory buttons
    expect(screen.queryByRole("button", { name: /Add Classroom/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add Laboratory/i })).not.toBeInTheDocument();
    // No trash or delete buttons
    expect(screen.queryByRole("button", { name: /Remove/i })).not.toBeInTheDocument();
  });

  it("allows editing only the capacity of a classroom", async () => {
    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Classroom 0")).toBeInTheDocument();
      expect(screen.getByText("Classroom 1")).toBeInTheDocument();
    });

    // Click Edit Capacity for Classroom 0
    const editBtn = screen.getByRole("button", { name: /Edit capacity for Classroom 0/i });
    fireEvent.click(editBtn);

    await waitFor(() => {
      expect(screen.getByText(/Edit Seating Capacity: Classroom 0/i)).toBeInTheDocument();
    });

    // Capacity input is present
    const capInput = screen.getByRole("spinbutton");
    expect(capInput).toHaveValue(80);

    // Modify capacity to 95
    fireEvent.change(capInput, { target: { value: "95" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply Capacity/i }));

    // Classroom 0 now displays 95 seats
    await waitFor(() => {
      expect(screen.getByText("95 seats")).toBeInTheDocument();
      // Other rooms unchanged
      expect(screen.getAllByText("80 seats").length).toBe(2);
    });
  });

  it("rejects non-positive capacity in the edit capacity modal", async () => {
    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Classroom 0")).toBeInTheDocument();
    });

    const editBtn = screen.getByRole("button", { name: /Edit capacity for Classroom 0/i });
    fireEvent.click(editBtn);

    await waitFor(() => {
      expect(screen.getByText(/Edit Seating Capacity: Classroom 0/i)).toBeInTheDocument();
    });

    const capInput = screen.getByRole("spinbutton");
    fireEvent.change(capInput, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply Capacity/i }));

    await waitFor(() => {
      expect(screen.getByText(/Capacity must be a positive integer/i)).toBeInTheDocument();
    });
  });

  it("persists room capacities to the active workspace on Save Capacities", async () => {
    vi.mocked(scheduler.updateRoomConfiguration).mockResolvedValue({
      status: "success",
      source: "file",
      data: { classroomCount: 3, classroomCapacity: 80 },
    });

    renderWithClient(<RoomsBatchesPage />);

    await waitFor(() => {
      expect(screen.getByText("Classroom 0")).toBeInTheDocument();
    });

    // Edit Classroom 0 capacity
    const editBtn = screen.getByRole("button", { name: /Edit capacity for Classroom 0/i });
    fireEvent.click(editBtn);

    const capInput = screen.getByRole("spinbutton");
    fireEvent.change(capInput, { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply Capacity/i }));

    const saveBtn = screen.getByRole("button", { name: /Save Capacities/i });
    await waitFor(() => {
      expect(saveBtn).not.toBeDisabled();
    });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(scheduler.updateRoomConfiguration).toHaveBeenCalledWith({
        rooms: expect.arrayContaining([
          expect.objectContaining({ id: "Classroom 0", capacity: 90 }),
          expect.objectContaining({ id: "Classroom 1", capacity: 80 }),
          expect.objectContaining({ id: "Classroom 2", capacity: 80 }),
          expect.objectContaining({ id: "Ground Lab" }),
          expect.objectContaining({ id: "First Lab" }),
        ]),
      });
      expect(toast.success).toHaveBeenCalledWith("Room Capacities Saved", expect.any(Object));
    });
  });

  it("reschedules timetable with C++ solver using updated capacities", async () => {
    vi.mocked(scheduler.updateRoomConfiguration).mockResolvedValue({
      status: "success",
      source: "file",
      data: { classroomCount: 3, classroomCapacity: 80 },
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

    fireEvent.click(screen.getByRole("button", { name: /Reschedule Timetable/i }));

    await waitFor(() => {
      // 1. Persists rooms
      expect(scheduler.updateRoomConfiguration).toHaveBeenCalled();
      // 2. Calls CSP solver
      expect(scheduler.generateTimetable).toHaveBeenCalled();
      // 3. Calls validator
      expect(scheduler.validateTimetable).toHaveBeenCalled();
      // 4. Shows success toast
      expect(toast.success).toHaveBeenCalledWith("Timetable Rescheduled Successfully", expect.any(Object));
    });
  });
});
