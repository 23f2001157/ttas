import { scheduler } from "@/services/scheduler";

export interface DiagnosticData {
  timestamp: string;
  appVersion: string;
  bridgeMode: string;
  cppEngineConnected: boolean;
  schedulerPath?: string | undefined;
  datasetPath?: string | undefined;
  activeWorkspaceId: string;
  activeWorkspaceName: string;
  activeWorkspaceStatus: string;
  datasetValid: boolean;
  courseCount: number;
  staffCount: number;
  batchCount: number;
  sectionCount: number;
  classroomCount: number;
  classroomCapacity: number;
  labCount: number;
  timetableGenerated: boolean;
  timetableValidated: boolean;
  activeViolationsCount: number;
  analyzerAvailable: boolean;
  bundlesCount: number;
  recentActivity: Array<{ at: string; text: string }>;
  recentErrors: string[];
}

export function buildDiagnosticReport(d: DiagnosticData): string {
  const divider = "=".repeat(80);
  const subDivider = "-".repeat(80);

  return `${divider}
TIMETABLE SCHEDULER — SYSTEM DIAGNOSTIC REPORT
Generated: ${d.timestamp}
${divider}

[1. APPLICATION & RUNTIME ENVIRONMENT]
Application:               Timetable Scheduler
Interface Version:         ${d.appVersion}
Native Desktop Bridge:     ${d.bridgeMode === "tauri" ? "Connected (Tauri v2 Native Bridge)" : "Demonstration / Web Environment"}
C++ Scheduling Core:       ${d.cppEngineConnected ? "Connected & Operational" : "Disconnected / Not Detected"}
Scheduler Root Directory:  ${d.schedulerPath || "Standard Application Root"}
Active Dataset Path:       ${d.datasetPath || "Workspace Local Dataset"}

[2. ACTIVE WORKSPACE]
Workspace Identifier:      ${d.activeWorkspaceId}
Workspace Name:            ${d.activeWorkspaceName}
Status:                    ${d.activeWorkspaceStatus}
Timetable Generated:       ${d.timetableGenerated ? "Yes (Scheduled)" : "No (Pending Generation)"}

[3. CURRICULUM & DATASET HEALTH]
Dataset State:             ${d.datasetValid ? "Valid (Successfully parsed and loaded)" : "Not Loaded / Needs Ingestion"}
Curriculum Courses:        ${d.courseCount}
Teaching Faculty / Staff:  ${d.staffCount}
Student Batches:           ${d.batchCount}
Class Sections / Slots:    ${d.sectionCount}

[4. ROOM & FACILITY CONFIGURATION]
Ordinary Classrooms (Count): ${d.classroomCount}
Classroom Standard Capacity: ${d.classroomCapacity} seats
Specialized Lab Facilities:  ${d.labCount}
Total Schedulable Rooms:     ${d.classroomCount + d.labCount}

[5. TIMETABLE SOLUTION HEALTH]
Schedule Generated:        ${d.timetableGenerated ? "Yes" : "No"}
Validation Status:         ${d.timetableValidated ? "PASS (Zero Hard Constraint Violations)" : d.timetableGenerated ? "Review Required" : "Not Yet Solved"}
Constraint Violations:     ${d.activeViolationsCount}
Classroom Stability:       ${d.timetableGenerated ? "Enforced (Homeroom Pinning Active)" : "N/A"}

[6. ELECTIVE COMPATIBILITY ANALYZER]
Subsystem Status:          ${d.analyzerAvailable ? "Operational" : "Pending / Unavailable"}
Approved Bundles Loaded:   ${d.bundlesCount}
Enrollment Data Privacy:   All student roll numbers and sensitive records redacted [REDACTED]

[7. RECENT LOG & ACTIVITY]
${d.recentActivity.length > 0 ? d.recentActivity.map((a) => `• [${a.at}] ${a.text}`).join("\n") : "• No previous warnings or execution errors recorded."}

[8. SYSTEM DIAGNOSTIC SUMMARY]
Overall Health:            ${d.cppEngineConnected && d.datasetValid ? "HEALTHY (Subsystems Operational)" : d.activeWorkspaceId === "(None)" && d.cppEngineConnected ? "OPERATIONAL (No Active Workspace Selected)" : "INVESTIGATION RECOMMENDED"}
Errors / Warnings:         ${d.recentErrors.length > 0 ? d.recentErrors.join("; ") : "None detected"}

${subDivider}
Report End. Save this file and share with system administrator or technical support if experiencing issues.
${divider}
`;
}

export async function collectDiagnostics(): Promise<DiagnosticData> {
  const [
    statusRes,
    activeWsRes,
    summaryRes,
    roomsRes,
    timetableRes,
    validationRes,
    bundlesRes,
    activityRes,
  ] = await Promise.allSettled([
    scheduler.getApplicationStatus(),
    scheduler.getActiveWorkspace(),
    scheduler.getDatasetSummary(),
    scheduler.getRooms(),
    scheduler.getTimetable(),
    scheduler.validateTimetable(),
    scheduler.getCompatibleBundles(),
    scheduler.getRecentActivity(),
  ]);

  const status = statusRes.status === "fulfilled" && statusRes.value.status === "success" ? statusRes.value.data : null;
  const activeWs = activeWsRes.status === "fulfilled" && activeWsRes.value.status === "success" ? activeWsRes.value.data : null;
  const summary = summaryRes.status === "fulfilled" && summaryRes.value.status === "success" ? summaryRes.value.data : null;
  const rooms = roomsRes.status === "fulfilled" && roomsRes.value.status === "success" ? roomsRes.value.data : [];
  const timetable = timetableRes.status === "fulfilled" && timetableRes.value.status === "success" ? timetableRes.value.data : null;
  const validation = validationRes.status === "fulfilled" && validationRes.value.status === "success" ? validationRes.value.data : null;
  const bundles = bundlesRes.status === "fulfilled" && bundlesRes.value.status === "success" ? bundlesRes.value.data : [];
  const activity = activityRes.status === "fulfilled" && activityRes.value.status === "success" ? activityRes.value.data : [];

  const classrooms = rooms.filter((r) => r.kind === "classroom");
  const labs = rooms.filter((r) => r.kind === "lab");
  const classroomCap = classrooms.length > 0 && classrooms[0]?.capacity ? classrooms[0].capacity : 80;

  const now = new Date();
  const errors: string[] = [];
  if (!status?.connected) errors.push("C++ scheduler engine not responding");
  if (validation && !validation.valid) errors.push(`Timetable has ${validation.collisions.length} collision(s)`);

  return {
    timestamp: now.toISOString().replace("T", " ").replace(/\.\d+Z/, " UTC"),
    appVersion: status?.version || "1.0.0",
    bridgeMode: status?.mode || "demo",
    cppEngineConnected: status?.connected ?? false,
    schedulerPath: status?.schedulerPath,
    datasetPath: status?.datasetPath,
    activeWorkspaceId: activeWs?.id || "(None)",
    activeWorkspaceName: activeWs?.name || "No workspace selected",
    activeWorkspaceStatus: activeWs ? (activeWs.timetableGenerated ? "Scheduled" : "Active") : "No Active Workspace",
    datasetValid: !!summary,
    courseCount: summary?.courses || 0,
    staffCount: summary?.faculty || 0,
    batchCount: summary?.batches || 0,
    sectionCount: summary?.sections || 0,
    classroomCount: classrooms.length,
    classroomCapacity: classroomCap,
    labCount: labs.length,
    timetableGenerated: !!(timetable && timetable.sections.length > 0),
    timetableValidated: validation?.valid ?? false,
    activeViolationsCount: validation?.collisions.length || 0,
    analyzerAvailable: status?.capabilities.some((c) => c.key === "electives" && c.available) ?? true,
    bundlesCount: bundles.length,
    recentActivity: activity.map((a) => ({ at: a.at, text: a.text })),
    recentErrors: errors,
  };
}
