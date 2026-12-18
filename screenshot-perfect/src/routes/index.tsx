import { createFileRoute } from "@tanstack/react-router";
import { OverviewPage } from "@/features/overview/OverviewPage";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Overview — Timetable Scheduler" },
      { name: "description", content: "Dataset, scheduler status and today's timetable at a glance." },
      { property: "og:title", content: "Overview — Timetable Scheduler" },
      { property: "og:description", content: "Dataset, scheduler status and today's timetable at a glance." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OverviewPage,
});
