import { createFileRoute } from "@tanstack/react-router";
import { WorkspacesPage } from "@/features/workspaces/WorkspacesPage";

export const Route = createFileRoute("/workspaces")({
  head: () => ({
    meta: [
      { title: "Workspaces — Timetable Scheduler" },
      { name: "description", content: "View, switch, create, and manage timetable scheduling workspaces." },
      { property: "og:title", content: "Workspaces — Timetable Scheduler" },
      { property: "og:description", content: "View, switch, create, and manage timetable scheduling workspaces." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { create?: boolean | undefined } =>
    search["create"] ? { create: Boolean(search["create"]) } : {},
  component: WorkspacesPage,
});
