import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/new-timetable")({
  head: () => ({
    meta: [
      { title: "New Timetable — Timetable Scheduler" },
      { name: "description", content: "Create a new timetable by importing and normalizing curriculum and elective documents." },
      { property: "og:title", content: "New Timetable — Timetable Scheduler" },
      { property: "og:description", content: "Create a new timetable by importing and normalizing curriculum and elective documents." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => <Navigate to="/workspaces" search={{ create: "true" } as any} replace />,
});
