import { describe, expect, it } from "vitest";
import { demoAdapter } from "@/integrations/demo/demo-adapter";
import { tauriAdapter } from "@/integrations/tauri/tauri-adapter";
import { scheduler } from "@/services/scheduler";
import { allDestinations } from "@/config/navigation";

describe("demo adapter never fakes scheduler operations", () => {
  it("generate is integration_pending", async () => expect((await demoAdapter.generateTimetable()).status).toBe("integration_pending"));
  it("validate is integration_pending", async () => expect((await demoAdapter.validateTimetable()).status).toBe("integration_pending"));
  it("PDF export is integration_pending", async () => expect((await demoAdapter.exportTimetablePdf()).status).toBe("integration_pending"));
  it("bundle approval is integration_pending", async () => expect((await demoAdapter.approveBundle("BND-2")).status).toBe("integration_pending"));
  it("demo timetable is not marked validated", async () => {
    const r = await demoAdapter.getTimetable();
    expect(r.status === "success" && r.source).toBe("demo");
    expect(r.status === "success" && r.data.validated).toBe(false);
  });
  it("demo timetable stays within Mon–Fri, periods 0–7", async () => {
    const r = await demoAdapter.getTimetable();
    const slots = r.status === "success" ? r.data.sections.flatMap((s) => s.slots) : [];
    expect(slots.every((s) => s.day >= 0 && s.day <= 4 && s.period >= 0 && s.period <= 7)).toBe(true);
  });
  it("returns canonical 11 capabilities in status", async () => {
    const r = await demoAdapter.getApplicationStatus();
    expect(r.status).toBe("success");
    if (r.status === "success") {
      expect(r.data.capabilities).toHaveLength(11);
      expect(r.data.capabilities.every((c) => !c.available)).toBe(true);
    }
  });
});

describe("scheduler dynamic proxy", () => {
  it("routes to demoAdapter when window.__TAURI_INTERNALS__ is absent", async () => {
    const status = await scheduler.getApplicationStatus();
    expect(status.status).toBe("success");
    if (status.status === "success") {
      expect(status.data.mode).toBe("demo");
      expect(status.source).toBe("demo");
    }
  });
});

describe("tauri adapter", () => {
  it("returns integration_pending until bridge exists", async () => expect((await tauriAdapter.getCourses()).status).toBe("integration_pending"));
});

describe("navigation", () => {
  it("contains all destinations with unified workspaces and without redundant new-timetable", () => {
    expect(allDestinations.map((d) => d.to).sort()).toEqual(
      ["/", "/electives", "/help", "/reports", "/resources/courses-faculty", "/resources/rooms-batches", "/settings", "/templates", "/timetable", "/workspaces"],
    );
  });
});
