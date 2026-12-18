import { createFileRoute } from "@tanstack/react-router";
import { TemplatesPage } from "@/features/templates/TemplatesPage";

export const Route = createFileRoute("/templates")({
  head: () => ({
    meta: [
      { title: "Templates — Timetable Scheduler" },
      { name: "description", content: "Download official Excel templates for courses and elective enrollments." },
      { property: "og:title", content: "Templates — Timetable Scheduler" },
      { property: "og:description", content: "Download official Excel templates for courses and elective enrollments." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TemplatesPage,
});
