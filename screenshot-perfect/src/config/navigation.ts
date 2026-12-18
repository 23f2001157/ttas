import {
  BookOpen,
  Building2,
  CalendarDays,
  CalendarPlus,
  FileChartColumn,
  FileSpreadsheet,
  CircleHelp,
  Folder,
  GitCompareArrows,
  Layers,
  LayoutDashboard,
  Settings,
  type LucideIcon,
} from "lucide-react";

export type NavPath =
  | "/"
  | "/timetable"
  | "/workspaces"
  | "/new-timetable"
  | "/templates"
  | "/electives"
  | "/resources/courses-faculty"
  | "/resources/rooms-batches"
  | "/reports"
  | "/help"
  | "/settings";

export interface NavLeaf { label: string; to: NavPath; icon: LucideIcon; description?: string }
export interface NavGroup { label: string; icon: LucideIcon; children: NavLeaf[] }
export type NavItem = NavLeaf | NavGroup;

export const isGroup = (i: NavItem): i is NavGroup => "children" in i;

/** Primary navigation. Add, reorder or rename destinations here only. */
export const primaryNav: NavItem[] = [
  { label: "Overview", to: "/", icon: LayoutDashboard },
  { label: "Timetable", to: "/timetable", icon: CalendarDays },
  { label: "Workspaces", to: "/workspaces", icon: Layers, description: "Manage timetable workspaces" },
  { label: "Templates", to: "/templates", icon: FileSpreadsheet, description: "Download schedule templates" },
  { label: "Elective Compatibility", to: "/electives", icon: GitCompareArrows },
  {
    label: "Resources",
    icon: Folder,
    children: [
      { label: "Courses & Faculty", to: "/resources/courses-faculty", icon: BookOpen, description: "Course catalogue and staff" },
      { label: "Rooms & Batches", to: "/resources/rooms-batches", icon: Building2, description: "Classrooms, labs and student groups" },
    ],
  },
  { label: "Reports", to: "/reports", icon: FileChartColumn },
  { label: "Help", to: "/help", icon: CircleHelp },
];

export const settingsNav: NavLeaf = { label: "Settings", to: "/settings", icon: Settings };

export const allDestinations: NavLeaf[] = [
  ...primaryNav.flatMap((i) => (isGroup(i) ? i.children : [i])),
  settingsNav,
];
