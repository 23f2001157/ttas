import { describe, expect, it } from "vitest";
import tauriConfig from "../../src-tauri/tauri.conf.json";
import { normalizePreferences } from "@/components/app/preferences";

describe("Timetable Scheduler App Branding & Metadata", () => {
  it("uses Timetable Scheduler as the official productName and title in tauri.conf.json", () => {
    expect(tauriConfig.productName).toBe("Timetable Scheduler");
    expect(tauriConfig.identifier).toBe("com.cadence.timetable");
    expect(tauriConfig.app.windows[0]?.title).toBe("Timetable Scheduler");
  });

  it("does not contain old placeholder branding in Tauri configuration", () => {
    const raw = JSON.stringify(tauriConfig).toLowerCase();
    expect(raw).not.toContain("obsidian");
    expect(raw).not.toContain("screenshot-perfect");
    expect(tauriConfig.productName.toLowerCase()).not.toContain("cadence");
  });

  it("migrates preferences cleanly with fallback", () => {
    const prefs = normalizePreferences({});
    expect(prefs.density).toBe("comfortable");
    expect(prefs.timetableMode).toBe("batch");
  });
});
