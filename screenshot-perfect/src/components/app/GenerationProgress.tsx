import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function hasTauri(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    (window as any).isTauri ||
    "__TAURI_INTERNALS__" in window ||
    "__TAURI__" in window
  );
}

export type RescheduleStageId =
  | "preparing"
  | "loading_constraints"
  | "solving"
  | "validating"
  | "completed"
  | "failed";

export interface RescheduleProgressPayload {
  stage: RescheduleStageId;
  title: string;
  description: string;
  isSolverRunning: boolean;
  elapsedMs: number;
  error?: string | null;
}

const STAGE_LABELS: Record<RescheduleStageId, string> = {
  preparing: "Preparing scheduling data",
  loading_constraints: "Loading curriculum & approved bundles",
  solving: "Running the scheduling engine",
  validating: "Validating timetable constraints",
  completed: "Finalizing timetable",
  failed: "Scheduling failed",
};

/**
 * Subscribes to real lifecycle progress events from Tauri or browser CustomEvents.
 */
export function subscribeRescheduleProgress(
  onProgress: (payload: RescheduleProgressPayload) => void
): () => void {
  let unlistenTauri: (() => void) | undefined;
  let active = true;

  if (hasTauri()) {
    import("@tauri-apps/api/event")
      .then(({ listen }) => {
        if (!active) return;
        listen<RescheduleProgressPayload>("reschedule:progress", (event) => {
          onProgress(event.payload);
        }).then((unlisten) => {
          if (!active) {
            unlisten();
          } else {
            unlistenTauri = unlisten;
          }
        });
      })
      .catch((err) => {
        console.warn("Failed to subscribe to Tauri progress:", err);
      });
  }

  const domHandler = (e: Event) => {
    const custom = e as CustomEvent<RescheduleProgressPayload>;
    if (custom.detail) {
      onProgress(custom.detail);
    }
  };
  window.addEventListener("reschedule:progress", domHandler);

  return () => {
    active = false;
    if (unlistenTauri) {
      unlistenTauri();
    }
    window.removeEventListener("reschedule:progress", domHandler);
  };
}

export interface GenerationProgressProps {
  title?: string | undefined;
  statusText?: string | undefined;
  isPending: boolean;
  isSuccess?: boolean | undefined;
  successMessage?: string | undefined;
  error?: string | null | undefined;
  onRetry?: (() => void) | undefined;
  onDismiss?: (() => void) | undefined;
  autoDismissMs?: number | undefined;
  className?: string | undefined;
}

/**
 * Shared minimal loading indicator for timetable generation & rescheduling.
 * Thin horizontal indeterminate progress bar, monochrome styling, responsive and non-blocking.
 */
export function GenerationProgress({
  title = "Generating your timetable…",
  statusText,
  isPending,
  isSuccess = false,
  successMessage = "Timetable generated and verified successfully.",
  error = null,
  onRetry,
  onDismiss,
  autoDismissMs = 4000,
  className,
}: GenerationProgressProps) {
  const [currentPayload, setCurrentPayload] = useState<RescheduleProgressPayload | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  // Reset dismissed state whenever rescheduling becomes pending
  useEffect(() => {
    if (isPending) {
      setDismissed(false);
    }
  }, [isPending]);

  // Automatically dismiss success panel after a few seconds
  useEffect(() => {
    if (!isPending && isSuccess && !dismissed && autoDismissMs > 0) {
      const timer = setTimeout(() => {
        setDismissed(true);
        onDismiss?.();
      }, autoDismissMs);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isPending, isSuccess, dismissed, autoDismissMs, onDismiss]);

  const handleDismiss = () => {
    setDismissed(true);
    onDismiss?.();
  };

  // Subscribe to real progress events while pending
  useEffect(() => {
    if (!isPending) {
      setElapsedSeconds(0);
      setCurrentPayload(null);
      return;
    }

    const start = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - start) / 1000));
    }, 500);

    const unsubscribe = subscribeRescheduleProgress((payload) => {
      setCurrentPayload(payload);
    });

    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [isPending]);

  if (!isPending && !isSuccess && !error) {
    return null;
  }

  // Once dismissed, hide the success panel until the next pending operation
  if (!isPending && isSuccess && dismissed) {
    return null;
  }

  // Derive readable status message
  const displayStatus =
    currentPayload?.description ||
    (currentPayload?.stage ? STAGE_LABELS[currentPayload.stage] : null) ||
    statusText ||
    "Running the scheduling engine";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={isPending}
      className={cn(
        "rounded-xl border p-4 transition-all duration-300 shadow-sm",
        isPending && "border-border/60 bg-surface-2/90 backdrop-blur-md",
        isSuccess && "border-ok/40 bg-ok/10",
        error && "border-bad/40 bg-bad/10",
        className
      )}
    >
      {/* 1. RUNNING / PENDING STATE */}
      {isPending && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="size-3.5 animate-spin text-silver shrink-0" />
              <h4 className="font-semibold text-[13px] text-silver truncate">
                {title}
              </h4>
            </div>

            <span className="tnum font-mono text-[11px] text-muted-foreground px-2 py-0.5 rounded bg-surface-3 border border-border/30 shrink-0">
              {elapsedSeconds}s elapsed
            </span>
          </div>

          {/* Thin Horizontal Progress Bar */}
          <div
            className="relative h-1 w-full overflow-hidden rounded-full bg-surface-3 border border-border/20"
            aria-hidden="true"
          >
            <div className="h-full w-full bg-silver/80 rounded-full animate-progress-indeterminate" />
          </div>

          <p className="text-[11.5px] text-muted-foreground leading-snug">
            {displayStatus}
          </p>
        </div>
      )}

      {/* 2. SUCCESS STATE */}
      {!isPending && isSuccess && (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="size-4 text-ok shrink-0" />
            <div>
              <h4 className="font-semibold text-[13px] text-ok">
                Timetable Ready
              </h4>
              <p className="text-[11.5px] text-muted-foreground mt-0.5">
                {successMessage}
              </p>
            </div>
          </div>

          <Button
            size="sm"
            variant="ghost"
            onClick={handleDismiss}
            aria-label="Dismiss timetable ready banner"
            className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}

      {/* 3. ERROR / FAILURE STATE */}
      {!isPending && error && (
        <div className="space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="size-4 text-bad shrink-0 mt-0.5" />
              <div>
                <h4 className="font-semibold text-[13px] text-bad">
                  Scheduling Operation Failed
                </h4>
                <p className="text-[11.5px] text-muted-foreground mt-1 leading-relaxed break-words font-mono bg-surface-3/50 p-2 rounded border border-border/30">
                  {error}
                </p>
              </div>
            </div>

            {onDismiss && (
              <Button
                size="sm"
                variant="ghost"
                onClick={onDismiss}
                className="h-7 px-2 text-[11px] shrink-0"
              >
                <X className="size-3.5" />
              </Button>
            )}
          </div>

          <div className="flex items-center justify-between pt-1 text-[11px] text-muted-foreground">
            <span>The previous valid timetable was preserved safely.</span>
            {onRetry && (
              <Button
                size="sm"
                variant="secondary"
                onClick={onRetry}
                className="h-7 text-[11.5px]"
              >
                <RotateCcw className="size-3 mr-1" />
                Retry
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
