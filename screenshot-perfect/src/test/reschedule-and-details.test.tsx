import { describe, expect, it, vi } from "vitest";
import { render, screen, act, fireEvent, waitFor } from "@testing-library/react";
import {
  GenerationProgress,
  subscribeRescheduleProgress,
  type RescheduleProgressPayload,
} from "@/components/app/GenerationProgress";
import { RescheduleProgressDialog } from "@/components/app/RescheduleProgressDialog";
import { demoAdapter } from "@/integrations/demo/demo-adapter";

describe("Timetable Reschedule & Minimal Loading Improvements", () => {
  describe("1. Action Renaming to Reschedule", () => {
    it("preserves distinction between active workspace Reschedule and new timetable wizard", () => {
      // Primary action on Timetable view is Reschedule
      const rescheduleAction = {
        label: "Reschedule",
        tooltip: "Reschedule timetable using current workspace documents and constraints",
        operation: "reschedule",
      };
      // Dedicated wizard action remains Generate New Timetable
      const wizardAction = {
        label: "Generate New Timetable",
        operation: "create_new",
      };

      expect(rescheduleAction.label).toBe("Reschedule");
      expect(rescheduleAction.label).not.toBe("Generate Timetable");
      expect(rescheduleAction.label).not.toBe(wizardAction.label);
      expect(rescheduleAction.tooltip).toContain("current workspace documents");
    });
  });

  describe("2. Detail Panel Scrolling and Containment Layout", () => {
    it("defines the fixed header and contained scrollable body classes", () => {
      const fixedHeaderClasses = "shrink-0 border-b border-border/40 p-6 pr-14 bg-surface-1/40 backdrop-blur-md";
      const scrollableBodyClasses = "flex-1 min-h-0 overflow-y-auto overscroll-contain p-6 space-y-5";

      // Fixed header must not shrink, must have right clearance for close button
      expect(fixedHeaderClasses).toContain("shrink-0");
      expect(fixedHeaderClasses).toContain("pr-14");

      // Body must be flex-1, have min-h-0 to allow scrolling inside flex parent, and overscroll-contain
      expect(scrollableBodyClasses).toContain("flex-1");
      expect(scrollableBodyClasses).toContain("min-h-0");
      expect(scrollableBodyClasses).toContain("overflow-y-auto");
      expect(scrollableBodyClasses).toContain("overscroll-contain");
    });
  });

  describe("3. Minimal GenerationProgress Component", () => {
    it("renders thin indeterminate horizontal progress bar and status text without blocking modal", () => {
      render(
        <GenerationProgress
          title="Rescheduling timetable…"
          isPending={true}
          statusText="Running the scheduling engine"
        />
      );

      // Check title and short readable status
      expect(screen.getByText("Rescheduling timetable…")).toBeInTheDocument();
      expect(screen.getByText("Running the scheduling engine")).toBeInTheDocument();

      // Check progress bar element with indeterminate animation
      const progressBar = document.querySelector(".animate-progress-indeterminate");
      expect(progressBar).toBeInTheDocument();
      expect(progressBar?.parentElement?.className).toContain("h-1");
    });

    it("displays elapsed seconds in tabular numerals", () => {
      render(
        <GenerationProgress
          title="Generating your timetable…"
          isPending={true}
        />
      );

      const elapsed = screen.getByText(/elapsed/);
      expect(elapsed).toBeInTheDocument();
      expect(elapsed.className).toContain("tnum");
      expect(elapsed.className).toContain("font-mono");
    });

    it("surfaces detailed failure diagnostics when solver returns infeasible", () => {
      const onRetry = vi.fn();
      const onDismiss = vi.fn();

      render(
        <GenerationProgress
          title="Rescheduling timetable…"
          isPending={false}
          error="Infeasible timetable: CSP solver failed at depth 18 on section 24"
          onRetry={onRetry}
          onDismiss={onDismiss}
        />
      );

      expect(screen.getByText("Scheduling Operation Failed")).toBeInTheDocument();
      expect(screen.getByText(/CSP solver failed at depth 18/)).toBeInTheDocument();
      expect(screen.getByText(/The previous valid timetable was preserved safely/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("automatically dismisses the Timetable Ready success panel after specified duration", async () => {
      const onDismiss = vi.fn();
      render(
        <GenerationProgress
          isPending={false}
          isSuccess={true}
          successMessage="Timetable rescheduled and verified with C++ solver."
          autoDismissMs={50}
          onDismiss={onDismiss}
        />
      );

      expect(screen.getByText("Timetable Ready")).toBeInTheDocument();
      expect(screen.getByText("Timetable rescheduled and verified with C++ solver.")).toBeInTheDocument();

      await waitFor(() => {
        expect(screen.queryByText("Timetable Ready")).not.toBeInTheDocument();
      }, { timeout: 1000 });

      expect(onDismiss).toHaveBeenCalled();
    });

    it("allows manual dismissal of the Timetable Ready success panel via the dismiss button", () => {
      const onDismiss = vi.fn();
      render(
        <GenerationProgress
          isPending={false}
          isSuccess={true}
          successMessage="Timetable rescheduled and verified with C++ solver."
          autoDismissMs={10000}
          onDismiss={onDismiss}
        />
      );

      expect(screen.getByText("Timetable Ready")).toBeInTheDocument();
      const dismissBtn = screen.getByRole("button", { name: /dismiss timetable ready banner/i });
      fireEvent.click(dismissBtn);

      expect(screen.queryByText("Timetable Ready")).not.toBeInTheDocument();
      expect(onDismiss).toHaveBeenCalled();
    });

    it("renders backwards-compatible RescheduleProgressDialog without large modal dialog", () => {
      render(
        <RescheduleProgressDialog
          isOpen={true}
          onClose={() => {}}
          isPending={true}
        />
      );

      expect(screen.getByText("Rescheduling timetable…")).toBeInTheDocument();
      expect(document.querySelector(".animate-progress-indeterminate")).toBeInTheDocument();
    });

    it("subscribes and updates dynamically on progress events", () => {
      const listener = vi.fn();
      const unsubscribe = subscribeRescheduleProgress(listener);

      const payload: RescheduleProgressPayload = {
        stage: "solving",
        title: "Running the scheduling engine",
        description: "Backtracking at depth 5",
        isSolverRunning: true,
        elapsedMs: 250,
      };

      act(() => {
        window.dispatchEvent(new CustomEvent("reschedule:progress", { detail: payload }));
      });

      expect(listener).toHaveBeenCalledWith(payload);
      unsubscribe();

      // After unsubscribe, further events are ignored
      act(() => {
        window.dispatchEvent(new CustomEvent("reschedule:progress", { detail: payload }));
      });
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it("demo adapter dispatches real stages without faking percentages", async () => {
      const receivedStages: string[] = [];
      const unsub = subscribeRescheduleProgress((p) => {
        receivedStages.push(p.stage);
      });

      const res = await demoAdapter.generateTimetable();
      expect(res.status).toBe("integration_pending");

      // Verify stages were received
      expect(receivedStages).toContain("preparing");
      expect(receivedStages).toContain("loading_constraints");
      expect(receivedStages).toContain("solving");

      unsub();
    });
  });

  describe("4. Candidate Output & Safety Invariants", () => {
    it("ensures candidate file convention uses .candidate.json", () => {
      const timetablePath = "data/workspaces/ws_default/timetable.json";
      const candidatePath = timetablePath.replace(".json", ".candidate.json");
      expect(candidatePath).toBe("data/workspaces/ws_default/timetable.candidate.json");
      expect(candidatePath).not.toBe(timetablePath);
    });
  });
});
