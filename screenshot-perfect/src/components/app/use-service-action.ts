import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ServiceResult } from "@/services/scheduler/types";

/**
 * Runs a service operation and reports the truthful outcome.
 * Success toasts only appear when the adapter returned status "success".
 */
export function useServiceAction<A, T>(
  fn: (arg: A) => Promise<ServiceResult<T>>,
  successText: string,
  invalidateKeys?: unknown[][],
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (res) => {
      if (res.status === "success") {
        if (successText) {
          toast.success(successText);
        }
        if (invalidateKeys && invalidateKeys.length > 0) {
          for (const k of invalidateKeys) {
            qc.invalidateQueries({ queryKey: k });
          }
        } else {
          qc.invalidateQueries();
        }
      } else if (res.status === "integration_pending") {
        toast.info(`${res.operation}: integration pending`, { description: res.message });
      } else {
        toast.error(`${res.operation} failed`, { description: res.message });
      }
    },
    onError: (e) => toast.error("Operation failed", { description: e instanceof Error ? e.message : String(e) }),
  });
}

/** For UI-only management actions with no service method at all. */
export function notConnected(action: string) {
  toast.info(`${action}: not connected`, { description: "There is no connected data source for this action. Nothing was saved." });
}
