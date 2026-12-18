import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { KV, Missing, PageHeader, Panel, SearchInput } from "@/components/app/primitives";
import { DemoBadge } from "@/components/app/status";
import { DataTable } from "@/components/app/DataTable";
import { ResultView } from "@/components/app/ResultView";
import { WorkspaceEmptyState } from "@/components/app/WorkspaceEmptyState";
import { activeWorkspaceQuery, coursesQuery, facultyQuery } from "@/services/scheduler/queries";
import { useTimetableData } from "@/features/timetable/useTimetableData";
import type { Course, Staff, TimetableSection } from "@/types/scheduler";
import { DetailSheet } from "./shared";

export interface CourseOfferingRow {
  rowKey: string;
  sectionId: string;
  courseId: string;
  courseCode: string;
  courseName: string;
  component: "Theory" | "Lab";
  semester: number | null;
  batchId: string;
  batchLabel: string;
  hours: number;
  theoryFaculty: string;
  labFaculty: string;
  labAssistant: string;
  facility: string;
}

export function CoursesFacultyPage() {
  const activeWsRes = useQuery(activeWorkspaceQuery);
  const activeWs = activeWsRes.data?.status === "success" ? activeWsRes.data.data : null;
  const hasActiveWorkspace = Boolean(activeWs?.id);

  const courses = useQuery({
    ...coursesQuery,
    enabled: hasActiveWorkspace,
  });
  const faculty = useQuery({
    ...facultyQuery,
    enabled: hasActiveWorkspace,
  });
  const tt = useTimetableData();
  const [tab, setTab] = useState("courses");
  const [q, setQ] = useState("");
  const [type, setType] = useState("all");
  const [batchFilter, setBatchFilter] = useState("all");
  const [selRow, setSelRow] = useState<CourseOfferingRow | null>(null);
  const [selF, setSelF] = useState<Staff | null>(null);
  const isDemo = courses.data?.status === "success" && courses.data.source === "demo";
  const term = q.toLowerCase();

  const getStaffName = (staffId: string) =>
    tt.staff.find((x) => String(x.id) === String(staffId))?.name ?? staffId;

  const staffSections = (id: string) => tt.sections.filter((s) => s.faculty.some((f) => f.staffId === id));
  const courseName = (id: string) => tt.courses.find((c) => c.id === id)?.code ?? id;

  // Build offering rows: one row per course-batch-component combination
  const buildOfferingRows = (courseList: Course[]): CourseOfferingRow[] => {
    const rows: CourseOfferingRow[] = [];

    const getSectionStaffing = (s: TimetableSection) => {
      const primaryStaff: string[] = [];
      const labStaff: string[] = [];
      const labAsst: string[] = [];

      for (let i = 0; i < s.faculty.length; i++) {
        const f = s.faculty[i];
        if (!f) continue;
        const name = f.name || getStaffName(f.staffId);
        if (f.role === "primary") {
          primaryStaff.push(name);
        } else if (f.role === "labFaculty") {
          labStaff.push(name);
        } else if (f.role === "labAssistant") {
          labAsst.push(name);
        } else {
          // Fallback if role is unassigned/demo
          if (i === 0) {
            primaryStaff.push(name);
            labStaff.push(name);
          } else {
            labAsst.push(name);
          }
        }
      }

      return {
        theoryFaculty: primaryStaff.length > 0 ? primaryStaff.join(", ") : "Not specified",
        labFaculty: labStaff.length > 0 ? labStaff.join(", ") : "Not specified",
        labAssistant: labAsst.length > 0 ? labAsst.join(", ") : "Not specified",
      };
    };

    for (const c of courseList) {
      const courseSections = tt.sections.filter((s) => String(s.courseId) === String(c.id));
      const hasTheory = c.theoryHours > 0 || c.type.toLowerCase() === "theory" || c.type.toLowerCase() === "lecture";
      const hasLab = c.labHours > 0 || c.type.toLowerCase() === "lab";

      if (courseSections.length > 0) {
        for (const s of courseSections) {
          const batch = tt.batches.find((b) => String(b.id) === String(s.batchId));
          const batchLabel = s.batchLabel || batch?.label || s.batchId;
          const semester = s.semester ?? batch?.semester ?? null;
          const staffing = getSectionStaffing(s);

          if (hasTheory && hasLab) {
            // Mixed Theory + Lab: generate 2 separate rows for this batch
            rows.push({
              rowKey: `${s.id}-theory`,
              sectionId: String(s.id),
              courseId: String(c.id),
              courseCode: c.code || s.courseCode || String(c.id),
              courseName: c.name || s.courseName || String(c.id),
              component: "Theory",
              semester,
              batchId: String(s.batchId),
              batchLabel,
              hours: c.theoryHours,
              theoryFaculty: staffing.theoryFaculty,
              labFaculty: "—",
              labAssistant: "—",
              facility: "Any",
            });
            rows.push({
              rowKey: `${s.id}-lab`,
              sectionId: String(s.id),
              courseId: String(c.id),
              courseCode: c.code || s.courseCode || String(c.id),
              courseName: c.name || s.courseName || String(c.id),
              component: "Lab",
              semester,
              batchId: String(s.batchId),
              batchLabel,
              hours: c.labHours,
              theoryFaculty: "—",
              labFaculty: staffing.labFaculty,
              labAssistant: staffing.labAssistant,
              facility: c.requiredRoom || s.requiredRoom || "Any Lab",
            });
          } else if (hasLab) {
            // Lab only
            rows.push({
              rowKey: `${s.id}-lab`,
              sectionId: String(s.id),
              courseId: String(c.id),
              courseCode: c.code || s.courseCode || String(c.id),
              courseName: c.name || s.courseName || String(c.id),
              component: "Lab",
              semester,
              batchId: String(s.batchId),
              batchLabel,
              hours: c.labHours,
              theoryFaculty: "—",
              labFaculty: staffing.labFaculty,
              labAssistant: staffing.labAssistant,
              facility: c.requiredRoom || s.requiredRoom || "Any Lab",
            });
          } else {
            // Theory only
            rows.push({
              rowKey: `${s.id}-theory`,
              sectionId: String(s.id),
              courseId: String(c.id),
              courseCode: c.code || s.courseCode || String(c.id),
              courseName: c.name || s.courseName || String(c.id),
              component: "Theory",
              semester,
              batchId: String(s.batchId),
              batchLabel,
              hours: c.theoryHours,
              theoryFaculty: staffing.theoryFaculty,
              labFaculty: "—",
              labAssistant: "—",
              facility: "Any",
            });
          }
        }
      } else {
        // Course has no registered sections yet (e.g. unassigned curriculum course)
        if (hasTheory && hasLab) {
          rows.push({
            rowKey: `${c.id}-theory`,
            sectionId: "—",
            courseId: String(c.id),
            courseCode: c.code,
            courseName: c.name,
            component: "Theory",
            semester: null,
            batchId: "—",
            batchLabel: "—",
            hours: c.theoryHours,
            theoryFaculty: "Not specified",
            labFaculty: "—",
            labAssistant: "—",
            facility: "Any",
          });
          rows.push({
            rowKey: `${c.id}-lab`,
            sectionId: "—",
            courseId: String(c.id),
            courseCode: c.code,
            courseName: c.name,
            component: "Lab",
            semester: null,
            batchId: "—",
            batchLabel: "—",
            hours: c.labHours,
            theoryFaculty: "—",
            labFaculty: "Not specified",
            labAssistant: "Not specified",
            facility: c.requiredRoom || "Any Lab",
          });
        } else if (hasLab) {
          rows.push({
            rowKey: `${c.id}-lab`,
            sectionId: "—",
            courseId: String(c.id),
            courseCode: c.code,
            courseName: c.name,
            component: "Lab",
            semester: null,
            batchId: "—",
            batchLabel: "—",
            hours: c.labHours,
            theoryFaculty: "—",
            labFaculty: "Not specified",
            labAssistant: "Not specified",
            facility: c.requiredRoom || "Any Lab",
          });
        } else {
          rows.push({
            rowKey: `${c.id}-theory`,
            sectionId: "—",
            courseId: String(c.id),
            courseCode: c.code,
            courseName: c.name,
            component: "Theory",
            semester: null,
            batchId: "—",
            batchLabel: "—",
            hours: c.theoryHours,
            theoryFaculty: "Not specified",
            labFaculty: "—",
            labAssistant: "—",
            facility: "Any",
          });
        }
      }
    }

    return rows;
  };

  const availableBatches = useMemo(() => {
    const set = new Set<string>();
    for (const s of tt.sections) {
      const b = tt.batches.find((x) => String(x.id) === String(s.batchId));
      const label = s.batchLabel || b?.label || s.batchId;
      if (label && label !== "—") set.add(label);
    }
    for (const b of tt.batches) {
      if (b.label && b.label !== "—") set.add(b.label);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tt.sections, tt.batches]);

  if (!hasActiveWorkspace) {
    return (
      <>
        <PageHeader
          title="Courses & Faculty"
          description="Curriculum course offerings, batch allocations, and faculty staffing."
          badge={
            <span className="flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-0.5 text-[11px] text-muted-foreground">
              <span className="size-1.5 rounded-full bg-muted-foreground/40" />
              No workspace selected
            </span>
          }
        />
        <WorkspaceEmptyState
          title="No workspace selected"
          description="Select or create a workspace before importing curriculum data to view course offerings and faculty staffing."
          icon={BookOpen}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Courses & Faculty"
        description="Course catalogue with individual batch offerings and separate theory and lab staffing."
        badge={isDemo ? <DemoBadge /> : undefined}
      />
      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v);
          setQ("");
          setType("all");
          setBatchFilter("all");
        }}
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <TabsList>
            <TabsTrigger value="courses">Courses</TabsTrigger>
            <TabsTrigger value="faculty">Faculty</TabsTrigger>
          </TabsList>
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder={
              tab === "courses"
                ? "Search course code, name, batch, faculty, or room"
                : "Search faculty"
            }
          />
          {tab === "courses" && (
            <>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger aria-label="Course type" className="h-8 w-36 bg-surface-2 text-[12.5px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All components</SelectItem>
                  <SelectItem value="theory">Theory only</SelectItem>
                  <SelectItem value="lab">Lab only</SelectItem>
                </SelectContent>
              </Select>
              <Select value={batchFilter} onValueChange={setBatchFilter}>
                <SelectTrigger aria-label="Filter batch" className="h-8 w-36 bg-surface-2 text-[12.5px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All batches</SelectItem>
                  {availableBatches.map((b) => (
                    <SelectItem key={b} value={b}>
                      {b}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
        </div>
        <TabsContent value="courses">
          <Panel bodyClassName="p-0">
            <ResultView query={courses}>
              {(courseList) => {
                const componentRows = buildOfferingRows(courseList);
                const filteredRows = componentRows.filter((row) => {
                  if (type === "theory" && row.component !== "Theory") return false;
                  if (type === "lab" && row.component !== "Lab") return false;
                  if (batchFilter !== "all" && row.batchLabel !== batchFilter && row.batchId !== batchFilter)
                    return false;
                  if (!term) return true;
                  const searchStr = `${row.courseCode} ${row.courseName} ${row.component} ${row.batchLabel} ${
                    row.semester !== null ? `sem ${row.semester}` : ""
                  } ${row.facility} ${row.theoryFaculty} ${row.labFaculty} ${row.labAssistant}`.toLowerCase();
                  return searchStr.includes(term);
                });

                return (
                  <DataTable
                    rows={filteredRows}
                    rowKey={(r) => r.rowKey}
                    onRowClick={setSelRow}
                    empty={<p className="p-4 text-muted-foreground">No course offerings match your criteria.</p>}
                    columns={[
                      {
                        key: "code",
                        header: "Course code",
                        cell: (r) => <span className="tnum font-medium text-silver">{r.courseCode}</span>,
                        sortValue: (r) => r.courseCode,
                      },
                      {
                        key: "name",
                        header: "Course name",
                        cell: (r) => <span className="font-medium text-foreground">{r.courseName}</span>,
                        sortValue: (r) => r.courseName,
                      },
                      {
                        key: "component",
                        header: "Component",
                        cell: (r) => (
                          <Badge
                            variant="outline"
                            className={`text-[11px] font-medium h-5 px-2 ${
                              r.component === "Theory"
                                ? "border-sky-500/40 text-sky-300 bg-sky-500/10"
                                : "border-emerald-500/40 text-emerald-300 bg-emerald-500/10"
                            }`}
                          >
                            {r.component}
                          </Badge>
                        ),
                        sortValue: (r) => r.component,
                      },
                      {
                        key: "semester",
                        header: "Semester",
                        cell: (r) =>
                          r.semester !== null ? (
                            <span className="tnum text-silver">Sem {r.semester}</span>
                          ) : (
                            <span className="text-muted-foreground/40">—</span>
                          ),
                        sortValue: (r) => r.semester ?? -1,
                      },
                      {
                        key: "batch",
                        header: "Batch",
                        cell: (r) => <span className="font-medium text-foreground">{r.batchLabel}</span>,
                        sortValue: (r) => r.batchLabel,
                      },
                      {
                        key: "hours",
                        header: "Hours",
                        cell: (r) => <span className="tnum">{r.hours} h</span>,
                        sortValue: (r) => r.hours,
                      },
                      {
                        key: "theoryFaculty",
                        header: "Theory faculty",
                        cell: (r) =>
                          r.component === "Theory" ? (
                            r.theoryFaculty === "Not specified" ? (
                              <span className="text-amber-400/80 italic text-[12px]">Not specified</span>
                            ) : (
                              <span className="text-foreground">{r.theoryFaculty}</span>
                            )
                          ) : (
                            <span className="text-muted-foreground/40">—</span>
                          ),
                        sortValue: (r) => r.theoryFaculty,
                      },
                      {
                        key: "labFaculty",
                        header: "Lab faculty",
                        cell: (r) =>
                          r.component === "Lab" ? (
                            r.labFaculty === "Not specified" ? (
                              <span className="text-amber-400/80 italic text-[12px]">Not specified</span>
                            ) : (
                              <span className="text-foreground">{r.labFaculty}</span>
                            )
                          ) : (
                            <span className="text-muted-foreground/40">—</span>
                          ),
                        sortValue: (r) => r.labFaculty,
                      },
                      {
                        key: "labAssistant",
                        header: "Lab-in-charge",
                        cell: (r) =>
                          r.component === "Lab" ? (
                            r.labAssistant === "Not specified" ? (
                              <span className="text-amber-400/80 italic text-[12px]">Not specified</span>
                            ) : (
                              <span className="text-foreground">{r.labAssistant}</span>
                            )
                          ) : (
                            <span className="text-muted-foreground/40">—</span>
                          ),
                        sortValue: (r) => r.labAssistant,
                      },
                      {
                        key: "facility",
                        header: "Room requirement",
                        cell: (r) =>
                          r.facility === "Any" ? (
                            <span className="text-muted-foreground">Any</span>
                          ) : (
                            <span className="text-silver font-medium">{r.facility}</span>
                          ),
                        sortValue: (r) => r.facility,
                      },
                    ]}
                  />
                );
              }}
            </ResultView>
          </Panel>
        </TabsContent>
        <TabsContent value="faculty">
          <Panel bodyClassName="p-0">
            <ResultView query={faculty}>
              {(rows) => (
                <DataTable
                  rows={rows.filter((s) => !term || `${s.id} ${s.name}`.toLowerCase().includes(term))}
                  rowKey={(s) => s.id}
                  onRowClick={setSelF}
                  empty={<p className="p-4 text-muted-foreground">No faculty match.</p>}
                  columns={[
                    {
                      key: "id",
                      header: "ID",
                      cell: (s) => <span className="tnum text-silver">{s.id}</span>,
                      sortValue: (s) => s.id,
                    },
                    { key: "name", header: "Name", cell: (s) => s.name, sortValue: (s) => s.name },
                    {
                      key: "courses",
                      header: "Courses",
                      cell: (s) =>
                        [...new Set(staffSections(s.id).map((x) => courseName(x.courseId)))].join(", ") || (
                          <Missing text="—" />
                        ),
                    },
                    {
                      key: "sections",
                      header: "Sections",
                      cell: (s) => <span className="tnum">{staffSections(s.id).length}</span>,
                      sortValue: (s) => staffSections(s.id).length,
                    },
                    {
                      key: "load",
                      header: "Weekly periods",
                      cell: (s) => (
                        <span className="tnum">
                          {staffSections(s.id).reduce((n, x) => n + x.slots.length, 0)}
                        </span>
                      ),
                      sortValue: (s) => staffSections(s.id).reduce((n, x) => n + x.slots.length, 0),
                    },
                    { key: "avail", header: "Availability", cell: () => <Missing /> },
                  ]}
                />
              )}
            </ResultView>
          </Panel>
        </TabsContent>
      </Tabs>

      <DetailSheet
        open={!!selRow}
        onClose={() => setSelRow(null)}
        title={selRow?.courseName ?? ""}
        subtitle={`${selRow?.courseCode} · ${selRow?.component} · ${selRow?.batchLabel}`}
        entity="course offering"
        demo={isDemo}
      >
        {selRow && (
          <>
            <KV label="Course ID">{selRow.courseId}</KV>
            <KV label="Course Code">{selRow.courseCode}</KV>
            <KV label="Course Name">{selRow.courseName}</KV>
            <KV label="Component">
              <Badge
                variant="outline"
                className={`text-[11px] font-medium ${
                  selRow.component === "Theory"
                    ? "border-sky-500/40 text-sky-300 bg-sky-500/10"
                    : "border-emerald-500/40 text-emerald-300 bg-emerald-500/10"
                }`}
              >
                {selRow.component}
              </Badge>
            </KV>
            <KV label="Batch">{selRow.batchLabel}</KV>
            <KV label="Semester">
              {selRow.semester !== null ? `Semester ${selRow.semester}` : <Missing text="Not specified" />}
            </KV>
            <KV label="Section ID">{selRow.sectionId}</KV>
            <KV label="Component Duration">{selRow.hours} hours / week</KV>
            <KV label="Room Requirement">{selRow.facility}</KV>
            {selRow.component === "Theory" ? (
              <KV label="Theory Faculty">
                {selRow.theoryFaculty !== "—" && selRow.theoryFaculty !== "Not specified" ? (
                  selRow.theoryFaculty
                ) : (
                  <Missing text={selRow.theoryFaculty} />
                )}
              </KV>
            ) : (
              <>
                <KV label="Lab Faculty">
                  {selRow.labFaculty !== "—" && selRow.labFaculty !== "Not specified" ? (
                    selRow.labFaculty
                  ) : (
                    <Missing text={selRow.labFaculty} />
                  )}
                </KV>
                <KV label="Lab-in-charge">
                  {selRow.labAssistant !== "—" && selRow.labAssistant !== "Not specified" ? (
                    selRow.labAssistant
                  ) : (
                    <Missing text={selRow.labAssistant} />
                  )}
                </KV>
              </>
            )}
          </>
        )}
      </DetailSheet>

      <DetailSheet
        open={!!selF}
        onClose={() => setSelF(null)}
        title={selF?.name ?? ""}
        subtitle={selF?.id}
        entity="faculty member"
        demo={isDemo}
      >
        {selF && (
          <>
            <KV label="Staff ID">{selF.id}</KV>
            <KV label="Sections">
              {staffSections(selF.id)
                .map((s) => `${s.id} (${courseName(s.courseId)})`)
                .join(", ") || <Missing text="None" />}
            </KV>
            <KV label="Weekly periods">
              {staffSections(selF.id).reduce((n, x) => n + x.slots.length, 0)}
            </KV>
            <KV label="Availability">
              <Missing />
            </KV>
          </>
        )}
      </DetailSheet>
    </>
  );
}
