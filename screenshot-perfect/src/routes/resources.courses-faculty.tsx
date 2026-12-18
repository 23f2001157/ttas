import { createFileRoute } from "@tanstack/react-router";
import { CoursesFacultyPage } from "@/features/resources/CoursesFacultyPage";

export const Route = createFileRoute("/resources/courses-faculty")({
  head: () => ({
    meta: [
      { title: "Courses & Faculty — Timetable Scheduler" },
      { name: "description", content: "Course catalogue and teaching staff." },
      { property: "og:title", content: "Courses & Faculty — Timetable Scheduler" },
      { property: "og:description", content: "Course catalogue and teaching staff." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CoursesFacultyPage,
});
