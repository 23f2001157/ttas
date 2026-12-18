import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export interface Preferences {
  density: "comfortable" | "compact";
  ambient: boolean;
  showPeriodTimes: boolean;
  /** Sidebar expanded (true) or icon rail (false). */
  sidebarExpanded: boolean;
  /** Remembered semester filter in timetable. */
  lastSemester?: number | undefined;
  /** Remembered batch ID in timetable. */
  lastBatchId?: string | undefined;
  /** Timetable landing view mode: batch-focused vs full institutional overview. */
  timetableMode?: "batch" | "all" | undefined;
  /** Whether to show elective sessions the selected batch participates in. */
  includeElectivesInBatch?: boolean | undefined;
}

export const defaultPreferences: Preferences = {
  density: "comfortable",
  ambient: true,
  showPeriodTimes: true,
  sidebarExpanded: true, // labelled navigation by default; icon-only rail is opt-in
  timetableMode: "batch",
  includeElectivesInBatch: true,
};
const KEY = "cadence-prefs";
const LEGACY_KEY = "obsidian-glass-prefs";

export function normalizePreferences(raw: unknown): Preferences {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    density: r["density"] === "compact" ? "compact" : "comfortable",
    ambient: typeof r["ambient"] === "boolean" ? r["ambient"] : defaultPreferences.ambient,
    showPeriodTimes: typeof r["showPeriodTimes"] === "boolean" ? r["showPeriodTimes"] : defaultPreferences.showPeriodTimes,
    sidebarExpanded: typeof r["sidebarExpanded"] === "boolean" ? r["sidebarExpanded"] : defaultPreferences.sidebarExpanded,
    lastSemester: typeof r["lastSemester"] === "number" ? r["lastSemester"] : undefined,
    lastBatchId: typeof r["lastBatchId"] === "string" ? r["lastBatchId"] : undefined,
    timetableMode: r["timetableMode"] === "all" ? "all" : "batch",
    includeElectivesInBatch: typeof r["includeElectivesInBatch"] === "boolean" ? r["includeElectivesInBatch"] : true,
  };
}

const Ctx = createContext<{ prefs: Preferences; set: (p: Partial<Preferences>) => void }>({
  prefs: defaultPreferences,
  set: () => {},
});

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState(defaultPreferences);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY) || localStorage.getItem(LEGACY_KEY);
      if (raw) setPrefs(normalizePreferences(JSON.parse(raw)));
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset["density"] = prefs.density;
  }, [prefs.density]);
  const set = (p: Partial<Preferences>) =>
    setPrefs((cur) => {
      const next = normalizePreferences({ ...cur, ...p });
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  return <Ctx.Provider value={{ prefs, set }}>{children}</Ctx.Provider>;
}

export const usePreferences = () => useContext(Ctx);
