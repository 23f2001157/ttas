import { createFileRoute } from "@tanstack/react-router";
import { RoomsBatchesPage } from "@/features/resources/RoomsBatchesPage";

export const Route = createFileRoute("/resources/rooms-batches")({
  head: () => ({
    meta: [
      { title: "Rooms & Batches — Timetable Scheduler" },
      { name: "description", content: "Classrooms, labs and student batches." },
      { property: "og:title", content: "Rooms & Batches — Timetable Scheduler" },
      { property: "og:description", content: "Classrooms, labs and student batches." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RoomsBatchesPage,
});
