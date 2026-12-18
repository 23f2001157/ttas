import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import {
  BootScreen,
  resetBootStateForTesting,
  isSessionBooted,
  markSessionBooted,
} from "@/components/app/BootScreen";
import { demoAdapter } from "@/integrations/demo/demo-adapter";

describe("BootScreen Component", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    resetBootStateForTesting();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetBootStateForTesting();
  });

  it("renders the boot screen with wordmark 'Timetable Scheduler' and no subtitle", () => {
    render(
      <BootScreen
        queryClient={queryClient}
        skipIfBooted={false}
        minStageDurationMs={50}
      />
    );

    // Check wordmark
    const wordmark = screen.getByRole("heading", { level: 1 });
    expect(wordmark.textContent).toBe("Timetable Scheduler");

    // Ensure subtitle tagline is NOT present
    expect(screen.queryByText(/Academic planning, in sync/i)).toBeNull();
    expect(screen.queryByText(/analysis\.\.\./i)).toBeNull();

    // Footer is present
    expect(screen.getByText("Timetable Scheduler", { selector: ".boot-footer" })).toBeDefined();
  });

  it("advances through real initialization stages to Ready and completes", async () => {
    const onComplete = vi.fn();

    render(
      <BootScreen
        queryClient={queryClient}
        skipIfBooted={false}
        minStageDurationMs={10}
        onComplete={onComplete}
      />
    );

    // Initial state
    expect(screen.getByRole("status")).toBeDefined();
    expect(screen.getByText(/Starting application|Initializing desktop interface/)).toBeDefined();

    // Waits until it reaches Ready
    await waitFor(
      () => {
        expect(screen.getByText("Ready")).toBeDefined();
      },
      { timeout: 3000 }
    );

    // Expect 100% progress
    expect(screen.getByText("100%")).toBeDefined();

    // Eventually unmounts and calls onComplete
    await waitFor(
      () => {
        expect(onComplete).toHaveBeenCalled();
        expect(screen.queryByRole("status")).toBeNull();
      },
      { timeout: 3000 }
    );

    // Session should now be marked as booted
    expect(isSessionBooted()).toBe(true);
  });

  it("does not render when session is already booted and skipIfBooted is true", () => {
    markSessionBooted();
    expect(isSessionBooted()).toBe(true);

    const { container } = render(
      <BootScreen
        queryClient={queryClient}
        skipIfBooted={true}
        minStageDurationMs={10}
      />
    );

    expect(container.firstChild).toBeNull();
  });

  it("handles errors gracefully with error recovery UI, Retry and Continue buttons", async () => {
    // Mock getApplicationStatus to fail
    vi.spyOn(demoAdapter, "getApplicationStatus").mockRejectedValueOnce(
      new Error("Native bridge connection refused")
    );

    render(
      <BootScreen
        queryClient={queryClient}
        skipIfBooted={false}
        minStageDurationMs={10}
      />
    );

    // Error recovery message should appear
    await waitFor(() => {
      expect(screen.getByText("Native bridge connection refused")).toBeDefined();
    });

    const retryBtn = screen.getByRole("button", { name: /retry/i });
    const continueBtn = screen.getByRole("button", { name: /continue to application/i });
    expect(retryBtn).toBeDefined();
    expect(continueBtn).toBeDefined();

    // Clicking Retry attempts restart
    fireEvent.click(retryBtn);

    // It should now succeed on retry since mock was once
    await waitFor(
      () => {
        expect(screen.getByText("Ready")).toBeDefined();
      },
      { timeout: 3000 }
    );
  });

  it("allows user to bypass error recovery via Continue to Application button", async () => {
    const onComplete = vi.fn();
    vi.spyOn(demoAdapter, "getApplicationStatus").mockRejectedValue(
      new Error("Fatal backend error")
    );

    render(
      <BootScreen
        queryClient={queryClient}
        skipIfBooted={false}
        minStageDurationMs={10}
        onComplete={onComplete}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Fatal backend error")).toBeDefined();
    });

    const continueBtn = screen.getByRole("button", { name: /continue to application/i });
    fireEvent.click(continueBtn);

    await waitFor(
      () => {
        expect(isSessionBooted()).toBe(true);
        expect(screen.queryByRole("status")).toBeNull();
        expect(onComplete).toHaveBeenCalled();
      },
      { timeout: 1000 }
    );
  });

  it("handles safety timeout if initialization hangs", async () => {
    // Hang listWorkspaces indefinitely
    vi.spyOn(demoAdapter, "listWorkspaces").mockImplementation(
      () => new Promise(() => {})
    );

    render(
      <BootScreen
        queryClient={queryClient}
        skipIfBooted={false}
        minStageDurationMs={10}
        safetyTimeoutMs={100} // short safety timeout for testing
      />
    );

    await waitFor(
      () => {
        expect(
          screen.getByText(/Application startup is taking longer than usual/i)
        ).toBeDefined();
      },
      { timeout: 1000 }
    );

    expect(screen.getByRole("button", { name: /continue to application/i })).toBeDefined();
  });
});
