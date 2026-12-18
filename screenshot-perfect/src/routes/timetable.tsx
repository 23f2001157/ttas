import { createFileRoute } from "@tanstack/react-router";
import { TimetablePage } from "@/features/timetable/TimetablePage";

export const Route = createFileRoute("/timetable")({
  head: () => ({
    meta: [
      { title: "Timetable — Timetable Scheduler" },
      { name: "description", content: "Weekly timetable grid by day and period with filters and course details." },
      { property: "og:title", content: "Timetable — Timetable Scheduler" },
      { property: "og:description", content: "Weekly timetable grid by day and period with filters and course details." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TimetablePage,
});
