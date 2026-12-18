import { demoAdapter } from "@/integrations/demo/demo-adapter";
import { tauriAdapter } from "@/integrations/tauri/tauri-adapter";
import type { SchedulerService } from "./types";

export * from "./types";

export function isTauriEnvironment(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    (window as any).isTauri ||
    "__TAURI_INTERNALS__" in window ||
    "__TAURI__" in window
  );
}

/**
 * Dynamic scheduler proxy.
 * Evaluates the runtime environment dynamically on every call, preventing
 * SSR module initialization from locking the application into demoAdapter.
 */
export const scheduler: SchedulerService = new Proxy({} as SchedulerService, {
  get(_target, prop: string | symbol) {
    const adapter = isTauriEnvironment() ? tauriAdapter : demoAdapter;
    const value = (adapter as any)[prop];
    if (typeof value === "function") {
      return value.bind(adapter);
    }
    return value;
  },
});
