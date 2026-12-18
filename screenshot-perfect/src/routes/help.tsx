import { createFileRoute } from "@tanstack/react-router";
import { HelpPage } from "@/features/help/HelpPage";

export const Route = createFileRoute("/help")({
  head: () => ({
    meta: [
      { title: "Help — Timetable Scheduler" },
      { name: "description", content: "Setup guide and troubleshooting for Timetable Scheduler." },
      { property: "og:title", content: "Help — Timetable Scheduler" },
      { property: "og:description", content: "Setup guide and troubleshooting for Timetable Scheduler." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: HelpPage,
});
