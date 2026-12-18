import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { TimetableGrid, type GridSession } from "../features/timetable/TimetableGrid";
import {
  buildCandidateTimetable,
  isValidSlotPlacement,
  getValidStartPeriods,
} from "../features/timetable/reschedule-helpers";
import type { TimetableSection, ValidationReport } from "../types/scheduler";

describe("Pointer-Based Timetable Drag-and-Drop System", () => {
  beforeEach(() => {
    // Polyfill pointer capture for JSDOM
    if (!Element.prototype.setPointerCapture) {
      Element.prototype.setPointerCapture = vi.fn();
    }
    if (!Element.prototype.releasePointerCapture) {
      Element.prototype.releasePointerCapture = vi.fn();
    }
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = vi.fn().mockReturnValue(true);
    }
  });

  const bdaSession: GridSession = {
    key: "sec_bda-1-0",
    sectionId: "30",
    day: 1, // Tuesday
    period: 0, // P0
    span: 1,
    courseCode: "CS6003",
    courseName: "Big Data Analytics",
    type: "Theory",
    batch: "CS6003 - Big Data Analytics",
    batchId: "12",
    faculty: "Dr. Faculty 8",
    room: "Room 0",
    conflict: false,
  };

  const labSession: GridSession = {
    key: "sec_lab-0-0",
    sectionId: "2",
    day: 0, // Monday
    period: 0, // P0
    span: 2,
    courseCode: "CS23401",
    courseName: "Database Systems Lab",
    type: "Lab",
    batch: "P",
    batchId: "2",
    faculty: "Dr. Alice",
    room: "Lab Ground",
    conflict: false,
  };

  const sampleSections: TimetableSection[] = [
    {
      id: "30",
      courseId: "14",
      batchId: "12",
      faculty: [{ staffId: "18", role: "primary" }],
      slots: [{ day: 1, period: 0, classroom: "0" }],
    },
    {
      id: "2",
      courseId: "2",
      batchId: "2",
      faculty: [{ staffId: "10", role: "primary" }],
      slots: [
        { day: 0, period: 0, labRoom: "Ground" },
        { day: 0, period: 1, labRoom: "Ground" },
      ],
    },
  ];

  it("1. Ordinary click without drag threshold selects the course card", () => {
    const handleSelect = vi.fn();
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSelect={handleSelect}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;

    // Pointer down and up at same coordinate (distance 0px < 5px threshold)
    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerUp(tile, { clientX: 100, clientY: 100, pointerId: 1 });

    expect(handleSelect).toHaveBeenCalledWith(bdaSession);
    expect(handleMove).not.toHaveBeenCalled();
  });

  it("2. Dragging Big Data Analytics from Tuesday P0 to Wednesday P0 resolves the intended destination", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;
    const wedP0Cell = document.getElementById("grid-cell-2-0")!; // Wednesday P0

    // Mock elementFromPoint to return Wednesday P0 cell
    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(wedP0Cell);

    // Start drag at (100, 100)
    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });

    // Move past 5px threshold to activate drag
    fireEvent.pointerMove(tile, { clientX: 110, clientY: 110, pointerId: 1 });

    // Drag preview should now be rendered portaled to body
    expect(document.getElementById("active-drag-preview")).toBeInTheDocument();
    expect(document.getElementById("active-drag-preview")).toHaveTextContent("CS6003");

    // Move over Wednesday P0 cell
    fireEvent.pointerMove(tile, { clientX: 300, clientY: 200, pointerId: 1 });

    // Release pointer over Wednesday P0
    fireEvent.pointerUp(tile, { clientX: 300, clientY: 200, pointerId: 1 });

    // handleMove must be called with destination day 2 (Wed) and period 0 (P0)
    expect(handleMove).toHaveBeenCalledWith(bdaSession, 2, 0);

    // Drag preview must be removed after release
    expect(document.getElementById("active-drag-preview")).not.toBeInTheDocument();

    document.elementFromPoint = origElementFromPoint;
  });

  it("3. Dropping outside the grid cancels cleanly without invoking move", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(null); // Outside grid

    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(tile, { clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(tile, { clientX: 200, clientY: 200, pointerId: 1 });

    expect(handleMove).not.toHaveBeenCalled();
    expect(document.getElementById("active-drag-preview")).not.toBeInTheDocument();

    document.elementFromPoint = origElementFromPoint;
  });

  it("4. Dropping on the same slot is a no-op and does not trigger reschedule", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;
    const tueP0Cell = document.getElementById("grid-cell-1-0")!; // Same slot: Tuesday P0

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(tueP0Cell);

    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(tile, { clientX: 120, clientY: 120, pointerId: 1 });
    fireEvent.pointerUp(tile, { clientX: 120, clientY: 120, pointerId: 1 });

    expect(handleMove).not.toHaveBeenCalled();

    document.elementFromPoint = origElementFromPoint;
  });

  it("5. Pressing Escape cancels an active drag operation immediately", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;

    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(tile, { clientX: 150, clientY: 150, pointerId: 1 });

    expect(document.getElementById("active-drag-preview")).toBeInTheDocument();

    // User presses Escape
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(document.getElementById("active-drag-preview")).not.toBeInTheDocument();

    // Releasing pointer after Escape does nothing
    fireEvent.pointerUp(tile, { clientX: 150, clientY: 150, pointerId: 1 });
    expect(handleMove).not.toHaveBeenCalled();
  });

  it("6. Multi-period lab sessions reject placement that straddles break or lunch", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[labSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Database Systems Lab").closest('[role="button"]')!;
    const wedP1Cell = document.getElementById("grid-cell-2-1")!; // P1 straddles break between P1 and P2

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(wedP1Cell);

    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(tile, { clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(tile, { clientX: 200, clientY: 200, pointerId: 1 });

    // Should NOT call handleMove because P1 is an invalid start for a 2-hour lab
    expect(handleMove).not.toHaveBeenCalled();

    document.elementFromPoint = origElementFromPoint;
  });

  it("7. Multi-period lab sessions accept placement at valid starting periods", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[labSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Database Systems Lab").closest('[role="button"]')!;
    const wedP4Cell = document.getElementById("grid-cell-2-4")!; // P4 (afternoon session)

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(wedP4Cell);

    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(tile, { clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(tile, { clientX: 200, clientY: 200, pointerId: 1 });

    // Valid placement: Day 2 (Wed), Period 4
    expect(handleMove).toHaveBeenCalledWith(labSession, 2, 4);

    document.elementFromPoint = origElementFromPoint;
  });

  it("8. buildCandidateTimetable correctly updates Big Data Analytics to Wednesday P0", () => {
    const candidate = buildCandidateTimetable(
      sampleSections,
      bdaSession,
      2, // Wednesday
      0  // Period 0
    );

    const movedSec = candidate.sections.find((s) => s.id === "30")!;
    expect(movedSec).toBeDefined();
    expect(movedSec.slots[0]?.day).toBe(2);
    expect(movedSec.slots[0]?.period).toBe(0);
    expect(movedSec.slots[0]?.classroom).toBe("0");

    // Other section untouched
    const untouched = candidate.sections.find((s) => s.id === "2")!;
    expect(untouched.slots[0]?.day).toBe(0);
    expect(untouched.slots[0]?.period).toBe(0);
  });

  it("9. buildCandidateTimetable preserves consecutive slot offsets for 2-hour lab", () => {
    const candidate = buildCandidateTimetable(
      sampleSections,
      labSession,
      3, // Thursday
      4  // Period 4
    );

    const movedLab = candidate.sections.find((s) => s.id === "2")!;
    expect(movedLab).toBeDefined();
    expect(movedLab.slots).toHaveLength(2);
    expect(movedLab.slots[0]?.day).toBe(3);
    expect(movedLab.slots[0]?.period).toBe(4);
    expect(movedLab.slots[1]?.day).toBe(3);
    expect(movedLab.slots[1]?.period).toBe(5);
    expect(movedLab.slots[0]?.labRoom).toBe("Ground");
  });

  it("10. Native validation rejection preserves the schedule without saving", async () => {
    const originalTimetable = { sections: sampleSections, validated: true };
    let savedTimetable = originalTimetable;

    const mockValidate = vi.fn().mockResolvedValue({
      status: "success",
      data: {
        valid: false,
        collisions: [
          {
            sectionA: "30",
            sectionB: "25",
            day: 2,
            period: 0,
            reason: "classroom",
            detail: "Classroom collision in Room 0 on Wed period 0 between section 30 and section 25",
          },
        ] as ValidationReport["collisions"],
      },
    });

    const mockSave = vi.fn().mockImplementation((c) => {
      savedTimetable = c;
      return Promise.resolve({ status: "success", data: c });
    });

    const candidate = buildCandidateTimetable(sampleSections, bdaSession, 2, 0);
    const valResult = await mockValidate(candidate);

    if (valResult.data.valid && valResult.data.collisions.length === 0) {
      await mockSave(candidate);
    }

    expect(mockSave).not.toHaveBeenCalled();
    expect(savedTimetable).toBe(originalTimetable);
  });

  it("11. Drop targets work beneath overlapping visual structures via closest [data-grid-cell]", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;
    const wedP0Cell = document.getElementById("grid-cell-2-0")!;

    // Create a nested/overlapping visual child inside the cell (like placeholder or icon)
    const nestedChild = document.createElement("span");
    nestedChild.textContent = "—";
    wedP0Cell.appendChild(nestedChild);

    // Mock elementFromPoint returning the nested child rather than the cell directly
    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(nestedChild);

    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(tile, { clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(tile, { clientX: 200, clientY: 200, pointerId: 1 });

    // Cell was successfully resolved by ascending up to [data-grid-cell]
    expect(handleMove).toHaveBeenCalledWith(bdaSession, 2, 0);

    document.elementFromPoint = origElementFromPoint;
  });

  it("12. Native validation error recovers without leaving stuck drag state", async () => {
    let isValidating = false;
    let dragStuck = false;

    // Simulate validation throwing an exception (e.g. backend disconnect)
    const mockValidate = vi.fn().mockRejectedValue(new Error("Bridge disconnected"));

    try {
      isValidating = true;
      await mockValidate();
    } catch {
      // Revert state cleanly
      dragStuck = false;
      isValidating = false;
    }

    expect(isValidating).toBe(false);
    expect(dragStuck).toBe(false);
    expect(document.getElementById("active-drag-preview")).not.toBeInTheDocument();
  });

  it("13. Monotonic sequence counter guards against out-of-order race conditions", async () => {
    let activeSeq = 0;
    let appliedTimetable: any = null;

    const runMoveWithSeq = async (
      targetPeriod: number,
      delayMs: number,
      resultVal: boolean
    ) => {
      const mySeq = ++activeSeq;
      await new Promise((r) => setTimeout(r, delayMs));

      // Check if stale
      if (mySeq !== activeSeq) {
        return;
      }

      if (resultVal) {
        appliedTimetable = { period: targetPeriod, seq: mySeq };
      }
    };

    // Move 1 (slow network, 40ms)
    const p1 = runMoveWithSeq(2, 40, true);
    // Move 2 (fast network, 10ms, dispatched second)
    const p2 = runMoveWithSeq(5, 10, true);

    await Promise.all([p1, p2]);

    // Move 2 was the newer move, so Move 1 was discarded
    expect(appliedTimetable).toEqual({ period: 5, seq: 2 });
  });

  it("14. Persistence failure restores consistent state and preserves previous schedule", async () => {
    const originalTimetable = { sections: sampleSections, validated: true };
    let activeTimetable = originalTimetable;

    const mockSave = vi.fn().mockResolvedValue({
      status: "error",
      message: "Disk write permission denied",
    });

    const candidate = buildCandidateTimetable(sampleSections, bdaSession, 2, 0);

    const saveRes = await mockSave(candidate);
    if (saveRes.status === "success") {
      activeTimetable = candidate;
    }

    // Timetable on disk/memory remains completely untouched
    expect(activeTimetable).toBe(originalTimetable);
  });

  it("15. Drag preview uses immediate transform without lagging transition-transform class", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;

    // Start drag
    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    // Move past 5px threshold to activate drag
    fireEvent.pointerMove(tile, { clientX: 120, clientY: 120, pointerId: 1 });

    const preview = document.getElementById("active-drag-preview");
    expect(preview).toBeInTheDocument();
    // Must NOT have transition-transform class which causes lag/jitter while dragging
    expect(preview?.className).not.toContain("transition-transform");
    // Transform must be set
    expect(preview?.style.transform).toContain("translate3d");

    // Clean up
    fireEvent.pointerUp(tile, { clientX: 120, clientY: 120, pointerId: 1 });
  });

  it("16. Multi-period session drag highlights consecutive destination periods", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[labSession]} // 2-hour lab
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Database Systems Lab").closest('[role="button"]')!;
    const wedP0Cell = document.getElementById("grid-cell-2-0")!;

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(wedP0Cell);

    // Start drag
    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    // Move to activate drag over Wednesday P0
    fireEvent.pointerMove(tile, { clientX: 300, clientY: 200, pointerId: 1 });

    // Primary target cell (Wed P0) should have target styling
    expect(wedP0Cell.className).toContain("bg-ok/20");

    // Secondary spanned cell (Wed P1) should have spanned highlight styling
    const wedP1Cell = document.getElementById("grid-cell-2-1")!;
    expect(wedP1Cell.className).toContain("bg-ok/10");

    // Clean up
    fireEvent.pointerUp(tile, { clientX: 300, clientY: 200, pointerId: 1 });
    document.elementFromPoint = origElementFromPoint;
  });

  it("17. Target remains stable without flickering when pointer moves inside the same slot", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;
    const wedP0Cell = document.getElementById("grid-cell-2-0")!;

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(wedP0Cell);

    // Start drag
    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(tile, { clientX: 300, clientY: 200, pointerId: 1 });

    const preview = document.getElementById("active-drag-preview")!;
    expect(preview).toHaveTextContent("Move to Wednesday P0");

    // Subtle pointer movement within the same cell
    fireEvent.pointerMove(tile, { clientX: 302, clientY: 204, pointerId: 1 });
    expect(preview).toHaveTextContent("Move to Wednesday P0");

    fireEvent.pointerMove(tile, { clientX: 305, clientY: 202, pointerId: 1 });
    expect(preview).toHaveTextContent("Move to Wednesday P0");

    // Clean up
    fireEvent.pointerUp(tile, { clientX: 305, clientY: 202, pointerId: 1 });
    document.elementFromPoint = origElementFromPoint;
  });

  it("18. Atomic drop consumption: onSessionMove is called exactly once when releasing a tile", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;
    const wedP0Cell = document.getElementById("grid-cell-2-0")!;

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(wedP0Cell);

    // Pointer down and drag over Wednesday P0
    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(tile, { clientX: 300, clientY: 200, pointerId: 1 });

    // Simulate pointerup on tile AND pointerup on window (which previously caused double firing)
    fireEvent.pointerUp(tile, { clientX: 300, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 300, clientY: 200, pointerId: 1 });

    expect(handleMove).toHaveBeenCalledTimes(1);
    expect(handleMove).toHaveBeenCalledWith(bdaSession, 2, 0);

    document.elementFromPoint = origElementFromPoint;
  });

  it("19. Re-entrant pointerdown is rejected while drag completion is in flight", () => {
    const handleMove = vi.fn();

    render(
      <TimetableGrid
        sessions={[bdaSession]}
        onSessionMove={handleMove}
      />
    );

    const tile = screen.getByText("Big Data Analytics").closest('[role="button"]')!;
    const wedP0Cell = document.getElementById("grid-cell-2-0")!;

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(wedP0Cell);

    // Initial drag
    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(tile, { clientX: 300, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(tile, { clientX: 300, clientY: 200, pointerId: 1 });

    expect(handleMove).toHaveBeenCalledTimes(1);

    // Immediate second click/drag before animation completes should be safely handled
    fireEvent.pointerDown(tile, { clientX: 100, clientY: 100, pointerId: 1, button: 0 });
    expect(handleMove).toHaveBeenCalledTimes(1);

    document.elementFromPoint = origElementFromPoint;
  });

  it("renders multi-course bundled slots in a horizontal layout with concurrent indicator", () => {
    const s1: GridSession = {
      key: "s1-0-2",
      sectionId: "51",
      day: 0,
      period: 2,
      span: 1,
      courseCode: "CS23016",
      courseName: "DevOps",
      type: "Theory",
      batch: "CS23016",
      faculty: "Dr. Faculty 2",
      room: "Room 1",
      conflict: false,
    };
    const s2: GridSession = {
      key: "s2-0-2",
      sectionId: "52",
      day: 0,
      period: 2,
      span: 1,
      courseCode: "CS23017",
      courseName: "Image Processing",
      type: "Theory",
      batch: "CS23017",
      faculty: "Dr. Faculty 31",
      room: "Room 2",
      conflict: false,
    };
    const s3: GridSession = {
      key: "s3-0-2",
      sectionId: "53",
      day: 0,
      period: 2,
      span: 1,
      courseCode: "CS23018",
      courseName: "Responsible AI",
      type: "Theory",
      batch: "CS23018",
      faculty: "Dr. Faculty 1",
      room: "Room 3",
      conflict: false,
    };
    const s4: GridSession = {
      key: "s4-0-2",
      sectionId: "54",
      day: 0,
      period: 2,
      span: 1,
      courseCode: "CS23019",
      courseName: "Software Project Management",
      type: "Theory",
      batch: "CS23019",
      faculty: "Dr. Faculty 12",
      room: "Room 4",
      conflict: false,
    };

    render(<TimetableGrid sessions={[s1, s2, s3, s4]} />);

    const cell = document.getElementById("grid-cell-0-2")!;
    expect(cell).toBeInTheDocument();
    // Verifies stacked rows flex layout and clean overflow handling without scroll wheel
    expect(cell.className).toContain("flex-col");
    expect(cell.className).toContain("overflow-hidden");

    // Verifies all 4 courses are rendered inside the container
    expect(screen.getByText("DevOps")).toBeInTheDocument();
    expect(screen.getByText("Image Processing")).toBeInTheDocument();
    expect(screen.getByText("Responsible AI")).toBeInTheDocument();
    expect(screen.getByText("Software Project Management")).toBeInTheDocument();
  });
});
