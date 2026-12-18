import { createFileRoute } from "@tanstack/react-router";
import { SettingsPage } from "@/features/settings/SettingsPage";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings — Timetable Scheduler" },
      { name: "description", content: "Interface preferences and scheduler integration status." },
      { property: "og:title", content: "Settings — Timetable Scheduler" },
      { property: "og:description", content: "Interface preferences and scheduler integration status." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});
