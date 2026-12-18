import { createFileRoute } from "@tanstack/react-router";
import { ElectivesPage } from "@/features/elective-compatibility/ElectivesPage";

export const Route = createFileRoute("/electives")({
  head: () => ({
    meta: [
      { title: "Elective Compatibility — Timetable Scheduler" },
      { name: "description", content: "Elective enrollment overlap matrix and same-slot bundle review." },
      { property: "og:title", content: "Elective Compatibility — Timetable Scheduler" },
      { property: "og:description", content: "Elective enrollment overlap matrix and same-slot bundle review." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ElectivesPage,
});
