import { describe, expect, it } from "vitest";
import { demoAdapter } from "@/integrations/demo/demo-adapter";

describe("New Timetable Creation Wizard & Workspace Isolation", () => {
  it("creates a new staged workspace without altering active workspace", async () => {
    const initialList = await demoAdapter.listWorkspaces();
    expect(initialList.status).toBe("success");
    if (initialList.status !== "success") return;

    const initialActive = initialList.data.activeWorkspaceId;
    expect(initialActive).toBe("default");

    // Create new workspace
    const createRes = await demoAdapter.createWorkspace("Fall 2027 Timetable");
    expect(createRes.status).toBe("success");
    if (createRes.status !== "success") return;

    expect(createRes.data.name).toBe("Fall 2027 Timetable");
    expect(createRes.data.status).toBe("pending_import");
    expect(createRes.data.id).toMatch(/^ws_/);

    // Verify active workspace is still "default"
    const afterList = await demoAdapter.listWorkspaces();
    expect(afterList.status).toBe("success");
    if (afterList.status !== "success") return;

    expect(afterList.data.activeWorkspaceId).toBe("default");
    expect(afterList.data.workspaces.some((w) => w.id === createRes.data.id)).toBe(true);
  });

  it("normalizes curriculum and records entity counts", async () => {
    const wsRes = await demoAdapter.createWorkspace("Science Department 2026");
    expect(wsRes.status).toBe("success");
    if (wsRes.status !== "success") return;

    const uploadRes = await demoAdapter.uploadWorkspaceFile({
      workspaceId: wsRes.data.id,
      role: "curriculum",
      fileName: "course_data_template.xlsx",
    });
    expect(uploadRes.status).toBe("success");

    const normRes = await demoAdapter.normalizeCurriculum({
      workspaceId: wsRes.data.id,
      curriculumFile: "course_data_template.xlsx",
    });

    expect(normRes.status).toBe("success");
    if (normRes.status !== "success") return;

    expect(normRes.data.courses).toBeGreaterThan(0);
    expect(normRes.data.staff).toBeGreaterThan(0);
    expect(normRes.data.batches).toBeGreaterThan(0);
    expect(normRes.data.offerings).toBeGreaterThan(0);
  });

  it("handles elective analysis and bundle discovery", async () => {
    const wsRes = await demoAdapter.createWorkspace("Engineering Term");
    expect(wsRes.status).toBe("success");
    if (wsRes.status !== "success") return;

    const analysisRes = await demoAdapter.analyzeWorkspaceElectives({
      workspaceId: wsRes.data.id,
    });

    expect(analysisRes.status).toBe("success");
    if (analysisRes.status !== "success") return;

    expect(analysisRes.data.courses).toBe(6);
    expect(analysisRes.data.candidateBundles).toBeGreaterThan(0);
    expect(analysisRes.data.safePairs).toBe(35);
  });

  it("approves and revokes same-slot candidate bundles in workspace", async () => {
    const wsRes = await demoAdapter.createWorkspace("Business Electives");
    expect(wsRes.status).toBe("success");
    if (wsRes.status !== "success") return;

    const bundlesRes = await demoAdapter.getWorkspaceCompatibleBundles({
      workspaceId: wsRes.data.id,
    });
    expect(bundlesRes.status).toBe("success");
    if (bundlesRes.status !== "success") return;

    const firstBundle = bundlesRes.data[0];
    expect(firstBundle).toBeDefined();
    if (!firstBundle) return;

    const approveRes = await demoAdapter.approveWorkspaceBundle({
      workspaceId: wsRes.data.id,
      bundleId: firstBundle.id,
    });
    expect(approveRes.status).toBe("success");
    if (approveRes.status !== "success") return;
    expect(approveRes.data.status).toBe("approved");

    const revokeRes = await demoAdapter.revokeWorkspaceBundle({
      workspaceId: wsRes.data.id,
      bundleId: firstBundle.id,
    });
    expect(revokeRes.status).toBe("success");
    if (revokeRes.status !== "success") return;
    expect(revokeRes.data.status).toBe("candidate");
  });

  it("activates workspace cleanly preserving previous workspace", async () => {
    const wsRes = await demoAdapter.createWorkspace("Activated Workspace");
    expect(wsRes.status).toBe("success");
    if (wsRes.status !== "success") return;

    const newWsId = wsRes.data.id;

    // Activate the new workspace
    const setActiveRes = await demoAdapter.setActiveWorkspace(newWsId);
    expect(setActiveRes.status).toBe("success");
    if (setActiveRes.status !== "success") return;
    expect(setActiveRes.data.id).toBe(newWsId);

    // Verify active is now the new workspace
    const activeCheck = await demoAdapter.getActiveWorkspace();
    expect(activeCheck.status).toBe("success");
    if (activeCheck.status !== "success" || !activeCheck.data) return;
    expect(activeCheck.data.id).toBe(newWsId);

    // Switch back to "default" to confirm recovery
    const restoreRes = await demoAdapter.setActiveWorkspace("default");
    expect(restoreRes.status).toBe("success");
    if (restoreRes.status !== "success") return;
    expect(restoreRes.data.id).toBe("default");
  });
});
