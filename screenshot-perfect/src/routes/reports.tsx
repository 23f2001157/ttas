import { createFileRoute } from "@tanstack/react-router";
import { ReportsPage } from "@/features/reports/ReportsPage";

export const Route = createFileRoute("/reports")({
  head: () => ({
    meta: [
      { title: "Reports — Timetable Scheduler" },
      { name: "description", content: "Timetable, allocation, validation and elective reports." },
      { property: "og:title", content: "Reports — Timetable Scheduler" },
      { property: "og:description", content: "Timetable, allocation, validation and elective reports." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ReportsPage,
});
