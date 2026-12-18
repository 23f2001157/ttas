import { useCallback, useEffect, useRef, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { scheduler } from "@/services/scheduler";
import type { ServiceResult } from "@/services/scheduler/types";
import type { ApplicationStatus, WorkspaceItem, WorkspaceManifest } from "@/types/scheduler";
import {
  timetableQuery,
  coursesQuery,
  facultyQuery,
  batchesQuery,
  validationQuery,
} from "@/services/scheduler/queries";
import { cn } from "@/lib/utils";

let hasBootedSession = false;

export function resetBootStateForTesting() {
  hasBootedSession = false;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.removeItem("timetable_scheduler_booted");
    } catch {
      // ignore
    }
  }
}

export function isSessionBooted(): boolean {
  if (hasBootedSession) return true;
  if (typeof window !== "undefined") {
    try {
      if (window.sessionStorage?.getItem("timetable_scheduler_booted") === "true") {
        hasBootedSession = true;
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

export function markSessionBooted(): void {
  hasBootedSession = true;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.setItem("timetable_scheduler_booted", "true");
    } catch {
      // ignore
    }
  }
}

export interface BootScreenProps {
  queryClient?: QueryClient;
  onComplete?: () => void;
  skipIfBooted?: boolean;
  minStageDurationMs?: number;
  safetyTimeoutMs?: number;
}

const withTimeout = <T,>(p: Promise<T>, ms = 2500, fallback: T): Promise<T> =>
  Promise.race([
    p,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);

export function BootScreen({
  queryClient,
  onComplete,
  skipIfBooted = true,
  minStageDurationMs = 30,
  safetyTimeoutMs = 6000,
}: BootScreenProps) {
  const isSsr = typeof window === "undefined";

  // Remove pre-boot HTML placeholder as soon as BootScreen mounts
  useEffect(() => {
    if (typeof document !== "undefined") {
      const pre = document.getElementById("pre-boot-splash");
      if (pre) pre.remove();
    }
  }, []);

  // If already booted in this session and skipping is enabled, do not render.
  const initiallyBooted = isSsr || (skipIfBooted && isSessionBooted());
  const [mounted, setMounted] = useState(!initiallyBooted);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState("Starting application");
  const [isReady, setIsReady] = useState(false);
  const [isFadingOut, setIsFadingOut] = useState(false);
  const [error, setError] = useState<{ message: string; details?: string } | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const abortRef = useRef(false);
  const isReadyRef = useRef(false);

  const handleBypass = useCallback(() => {
    markSessionBooted();
    setIsFadingOut(true);
    setTimeout(() => {
      setMounted(false);
      onComplete?.();
    }, 200);
  }, [onComplete]);

  useEffect(() => {
    if (initiallyBooted) return;

    abortRef.current = false;
    isReadyRef.current = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let bypassTimeoutId: ReturnType<typeof setTimeout> | null = null;

    const delay = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));

    // Safety timeout to avoid permanent hanging if bridge or network freezes
    if (safetyTimeoutMs > 0) {
      timeoutId = setTimeout(() => {
        if (!abortRef.current && !isReadyRef.current) {
          setError({
            message:
              "Application startup is taking longer than usual. Continuing to application...",
          });
          // Auto-continue to app after 1.5s so user is never permanently stuck
          bypassTimeoutId = setTimeout(() => {
            if (!abortRef.current && !isReadyRef.current) {
              handleBypass();
            }
          }, 1500);
        }
      }, safetyTimeoutMs);
    }

    const runStartup = async () => {
      try {
        setError(null);
        setProgress(10);
        setStatusText("Starting application");
        if (minStageDurationMs > 0) await delay(minStageDurationMs);
        if (abortRef.current) return;

        // Stage 1: Native bridge / Runtime verification
        setProgress(30);
        setStatusText("Initializing desktop interface");

        // Concurrent initialization of status, workspaces, and active workspace
        const [statusRes, workspacesRes, activeRes] = await Promise.all([
          withTimeout<ServiceResult<ApplicationStatus>>(
            scheduler.getApplicationStatus(),
            2500,
            { status: "failed", message: "Timeout", operation: "getApplicationStatus" }
          ),
          withTimeout<ServiceResult<WorkspaceManifest>>(
            scheduler.listWorkspaces(),
            2500,
            { status: "failed", message: "Timeout", operation: "listWorkspaces" }
          ),
          withTimeout<ServiceResult<WorkspaceItem | null>>(
            scheduler.getActiveWorkspace(),
            2500,
            { status: "failed", message: "Timeout", operation: "getActiveWorkspace" }
          ),
        ]);

        if (queryClient) {
          if (statusRes) queryClient.setQueryData(["scheduler", "status"], statusRes);
          if (workspacesRes) queryClient.setQueryData(["scheduler", "workspaces"], workspacesRes);
          if (activeRes) queryClient.setQueryData(["scheduler", "activeWorkspace"], activeRes);
        }

        if (minStageDurationMs > 0) await delay(minStageDurationMs);
        if (abortRef.current) return;

        // Stage 2: Load workspace
        setProgress(60);
        setStatusText("Loading workspace");
        if (minStageDurationMs > 0) await delay(minStageDurationMs);
        if (abortRef.current) return;

        // Stage 3: Resolve active workspace & warm timetable cache
        setProgress(85);
        setStatusText("Preparing scheduler");

        if (activeRes.status === "success" && activeRes.data) {
          const ws = activeRes.data;
          const hasNormalized = Boolean(
            ws.status !== "empty" &&
            ws.status !== "pending_import" &&
            (ws.status === "ready" || ws.timetableGenerated || (ws.stats && (ws.stats.coursesCount ?? 0) > 0))
          );

          const prefetchTasks: Promise<unknown>[] = [
            withTimeout(scheduler.getDatasetSummary(), 2500, null).then((summaryRes) => {
              if (queryClient && summaryRes) {
                queryClient.setQueryData(["scheduler", "summary"], summaryRes);
              }
            }),
          ];

          if (queryClient && hasNormalized) {
            // Warm timetable queries in TanStack Query cache so timetable page renders with zero lag
            prefetchTasks.push(
              queryClient.prefetchQuery(timetableQuery),
              queryClient.prefetchQuery(coursesQuery),
              queryClient.prefetchQuery(facultyQuery),
              queryClient.prefetchQuery(batchesQuery),
              queryClient.prefetchQuery(validationQuery),
            );
          }

          await Promise.allSettled(prefetchTasks);
        }

        if (minStageDurationMs > 0) await delay(minStageDurationMs);
        if (abortRef.current) return;

        // Stage 4: Ready
        isReadyRef.current = true;
        setProgress(100);
        setStatusText("Ready");
        setIsReady(true);

        if (timeoutId) clearTimeout(timeoutId);
        if (bypassTimeoutId) clearTimeout(bypassTimeoutId);

        // Smooth transition out
        await delay(100);
        if (abortRef.current) return;
        setIsFadingOut(true);

        await delay(180);
        if (abortRef.current) return;
        markSessionBooted();
        setMounted(false);
        onComplete?.();
      } catch (err: unknown) {
        if (abortRef.current) return;
        console.error("[BootScreen] Startup failed:", err);
        setError({
          message:
            err instanceof Error
              ? err.message
              : "Failed to initialize application services.",
          details: String(err),
        });
      }
    };

    runStartup();

    return () => {
      abortRef.current = true;
      if (timeoutId) clearTimeout(timeoutId);
      if (bypassTimeoutId) clearTimeout(bypassTimeoutId);
    };
  }, [retryCount, initiallyBooted, minStageDurationMs, safetyTimeoutMs, queryClient, onComplete, handleBypass]);

  const handleRetry = () => {
    setError(null);
    setProgress(0);
    setStatusText("Starting application");
    setRetryCount((c) => c + 1);
  };

  if (isSsr) {
    return null;
  }

  if (!mounted) return null;

  return (
    <div
      className={cn("boot-screen-overlay", isFadingOut && "boot-screen-fadeout")}
      role="status"
      aria-label="Timetable Scheduler startup"
      aria-live="polite"
    >
      <main
        className={cn(
          "boot-splash",
          isReady && "ready",
          Boolean(error) && "error"
        )}
      >
        <h1 className="boot-wordmark">Timetable Scheduler</h1>

        <section className="boot-progress-area" aria-label="Startup progress">
          <div
            className="boot-progress-track"
            role="progressbar"
            aria-label="Loading Timetable Scheduler"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <div
              className="boot-progress-fill"
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="boot-status-row">
            <span className="boot-status-label">
              <span className="boot-status-dot" aria-hidden="true" />
              <span>{statusText}</span>
            </span>
            <span className="boot-percentage">{Math.round(progress)}%</span>
          </div>

          {error && (
            <div className="mt-5 flex flex-col items-center gap-2.5 animate-in fade-in duration-200">
              <p className="text-xs text-rose-300 max-w-sm text-center leading-relaxed">
                {error.message}
              </p>
              <div className="flex items-center gap-2 mt-1">
                <button
                  type="button"
                  onClick={handleRetry}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-white/10 hover:bg-white/15 text-white/90 border border-white/10 transition-colors cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={handleBypass}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-white/20 hover:bg-white/25 text-white transition-colors cursor-pointer"
                >
                  Continue to Application
                </button>
              </div>
            </div>
          )}
        </section>
      </main>

      <div className="boot-footer">Timetable Scheduler</div>
    </div>
  );
}
