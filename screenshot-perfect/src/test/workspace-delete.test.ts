import { describe, expect, it } from "vitest";
import { demoAdapter } from "@/integrations/demo/demo-adapter";

describe("Workspace Deletion & Safety Guards", () => {
  it("safely deletes a staged non-active workspace", async () => {
    // Create new workspace
    const createRes = await demoAdapter.createWorkspace("Staged Workspace To Delete");
    expect(createRes.status).toBe("success");
    if (createRes.status !== "success") return;
    const wsId = createRes.data.id;

    // Verify workspace is present
    const beforeList = await demoAdapter.listWorkspaces();
    expect(beforeList.status).toBe("success");
    if (beforeList.status !== "success") return;
    expect(beforeList.data.workspaces.some((w) => w.id === wsId)).toBe(true);

    // Delete the workspace
    const deleteRes = await demoAdapter.deleteWorkspace(wsId);
    expect(deleteRes.status).toBe("success");
    if (deleteRes.status === "success") {
      expect(deleteRes.data.deletedWorkspaceId).toBe(wsId);
    }

    // Verify workspace is no longer in list
    const afterList = await demoAdapter.listWorkspaces();
    expect(afterList.status).toBe("success");
    if (afterList.status !== "success") return;
    expect(afterList.data.workspaces.some((w) => w.id === wsId)).toBe(false);
  });

  it("deleting the active workspace clears the active reference without silently activating another", async () => {
    // Create a new workspace and activate it
    const createRes = await demoAdapter.createWorkspace("Temporary Active Workspace");
    expect(createRes.status).toBe("success");
    if (createRes.status !== "success") return;
    const wsId = createRes.data.id;

    const setActiveRes = await demoAdapter.setActiveWorkspace(wsId);
    expect(setActiveRes.status).toBe("success");

    const activeBefore = await demoAdapter.getActiveWorkspace();
    expect(activeBefore.status).toBe("success");
    if (activeBefore.status !== "success") return;
    expect(activeBefore.data?.id).toBe(wsId);

    // Delete the active workspace
    const deleteRes = await demoAdapter.deleteWorkspace(wsId);
    expect(deleteRes.status).toBe("success");
    if (deleteRes.status === "success") {
      expect(deleteRes.data.deletedWorkspaceId).toBe(wsId);
      // Active workspace reference must be cleared rather than silently re-assigning another workspace
      expect(deleteRes.data.activeWorkspaceId).toBe("");
    }

    // Verify active workspace returns null / empty
    const activeAfter = await demoAdapter.getActiveWorkspace();
    expect(activeAfter.status).toBe("success");
    if (activeAfter.status !== "success") return;
    expect(activeAfter.data).toBeNull();
  });

  it("allows deleting the default workspace", async () => {
    // If "default" exists in demo workspaces list, delete it
    const listRes = await demoAdapter.listWorkspaces();
    if (listRes.status === "success" && listRes.data.workspaces.some((w) => w.id === "default")) {
      const res = await demoAdapter.deleteWorkspace("default");
      expect(res.status).toBe("success");
      if (res.status === "success") {
        expect(res.data.deletedWorkspaceId).toBe("default");
      }
    }
  });

  it("supports deleting all remaining workspaces to reach a zero-workspace state", async () => {
    const listRes = await demoAdapter.listWorkspaces();
    expect(listRes.status).toBe("success");
    if (listRes.status !== "success") return;

    for (const ws of [...listRes.data.workspaces]) {
      const del = await demoAdapter.deleteWorkspace(ws.id);
      expect(del.status).toBe("success");
    }

    const finalList = await demoAdapter.listWorkspaces();
    expect(finalList.status).toBe("success");
    if (finalList.status !== "success") return;
    expect(finalList.data.workspaces).toHaveLength(0);
    expect(finalList.data.activeWorkspaceId).toBe("");

    const activeRes = await demoAdapter.getActiveWorkspace();
    expect(activeRes.status).toBe("success");
    if (activeRes.status !== "success") return;
    expect(activeRes.data).toBeNull();

    // Dataset summary returns clean empty summary
    const summaryRes = await demoAdapter.getDatasetSummary();
    expect(summaryRes.status).toBe("success");
    if (summaryRes.status !== "success") return;
    expect(summaryRes.data.courses).toBe(0);
  });

  it("handles non-existent workspace deletion gracefully", async () => {
    const res = await demoAdapter.deleteWorkspace("ws_non_existent_99999");
    expect(res.status).toBe("failed");
    if (res.status === "failed") {
      expect(res.message).toMatch(/not found/i);
    }
  });
});
