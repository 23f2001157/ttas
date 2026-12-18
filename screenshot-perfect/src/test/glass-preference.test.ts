import { describe, expect, it } from "vitest";
import { normalizePreferences } from "@/components/app/preferences";

describe("sidebar preference", () => {
  it("defaults to expanded (labelled nav)", () => expect(normalizePreferences({}).sidebarExpanded).toBe(true));
  it("keeps a stored collapsed state", () => expect(normalizePreferences({ sidebarExpanded: false }).sidebarExpanded).toBe(false));
  it("keeps a stored expanded state", () => expect(normalizePreferences({ sidebarExpanded: true }).sidebarExpanded).toBe(true));
  it("falls back to the default for invalid values", () => expect(normalizePreferences({ sidebarExpanded: "yes" }).sidebarExpanded).toBe(true));
});

describe("timetable preferences", () => {
  it("defaults timetableMode to batch", () => expect(normalizePreferences({}).timetableMode).toBe("batch"));
  it("accepts valid timetableMode", () => expect(normalizePreferences({ timetableMode: "all" }).timetableMode).toBe("all"));
  it("persists valid semester and batchId", () => {
    const p = normalizePreferences({ lastSemester: 4, lastBatchId: "5" });
    expect(p.lastSemester).toBe(4);
    expect(p.lastBatchId).toBe("5");
  });
  it("defaults includeElectivesInBatch to true", () => {
    expect(normalizePreferences({}).includeElectivesInBatch).toBe(true);
  });
});

describe("removed settings", () => {
  it("drops obsolete stored keys on normalise", () => {
    const p = normalizePreferences({ glassTranslucency: 10, glassBlur: 90, weekStartsToday: true, density: "compact" }) as unknown as Record<string, unknown>;
    expect(p["glassTranslucency"]).toBeUndefined();
    expect(p["glassBlur"]).toBeUndefined();
    expect(p["weekStartsToday"]).toBeUndefined();
    expect(p["density"]).toBe("compact");
  });
});
