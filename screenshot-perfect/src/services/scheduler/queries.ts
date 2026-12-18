import { queryOptions } from "@tanstack/react-query";
import { scheduler } from "./index";
import type { ServiceResult } from "./types";

const q = <T,>(key: string, fn: () => Promise<ServiceResult<T>>) =>
  queryOptions({ queryKey: ["scheduler", key], queryFn: fn, staleTime: 60_000 });

export const statusQuery = q("status", () => scheduler.getApplicationStatus());
export const summaryQuery = q("summary", () => scheduler.getDatasetSummary());
export const coursesQuery = q("courses", () => scheduler.getCourses());
export const facultyQuery = q("faculty", () => scheduler.getFaculty());
export const roomsQuery = q("rooms", () => scheduler.getRooms());
export const batchesQuery = q("batches", () => scheduler.getBatches());
export const timetableQuery = q("timetable", () => scheduler.getTimetable());
export const validationQuery = q("validation", () => scheduler.validateTimetable());
export const electivesQuery = q("electives", () => scheduler.getElectiveAnalysis());
export const bundlesQuery = q("bundles", () => scheduler.getCompatibleBundles());
export const reportsQuery = q("reports", () => scheduler.getReports());
export const activityQuery = q("activity", () => scheduler.getRecentActivity());
export const workspacesQuery = q("workspaces", () => scheduler.listWorkspaces());
export const activeWorkspaceQuery = q("activeWorkspace", () => scheduler.getActiveWorkspace());
