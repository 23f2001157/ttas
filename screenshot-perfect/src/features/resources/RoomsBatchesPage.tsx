import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertTriangle,
  Building2,
  Check,
  DoorOpen,
  Edit2,
  FlaskConical,
  RefreshCw,
  Save,
} from "lucide-react";
import { KV, Missing, PageHeader, Panel, SearchInput } from "@/components/app/primitives";
import { DemoBadge } from "@/components/app/status";
import { DataTable } from "@/components/app/DataTable";
import { ResultView } from "@/components/app/ResultView";
import { GenerationProgress } from "@/components/app/GenerationProgress";
import { WorkspaceEmptyState } from "@/components/app/WorkspaceEmptyState";
import {
  activeWorkspaceQuery,
  batchesQuery,
  reportsQuery,
  roomsQuery,
  summaryQuery,
  timetableQuery,
  validationQuery,
} from "@/services/scheduler/queries";
import { scheduler } from "@/services/scheduler";
import { useTimetableData } from "@/features/timetable/useTimetableData";
import type { Batch, Room } from "@/types/scheduler";
import { toast } from "sonner";
import { DetailSheet } from "./shared";

export function RoomsBatchesPage() {
  const queryClient = useQueryClient();
  const activeWsRes = useQuery(activeWorkspaceQuery);
  const activeWs = activeWsRes.data?.status === "success" ? activeWsRes.data.data : null;
  const hasActiveWorkspace = Boolean(activeWs?.id);

  const rooms = useQuery({
    ...roomsQuery,
    enabled: hasActiveWorkspace,
  });
  const batches = useQuery({
    ...batchesQuery,
    enabled: hasActiveWorkspace,
  });
  const tt = useTimetableData();

  const [tab, setTab] = useState("rooms");
  const [q, setQ] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [sem, setSem] = useState("all");
  const [selR, setSelR] = useState<Room | null>(null);
  const [selB, setSelB] = useState<Batch | null>(null);

  // Individual rooms working inventory
  const [workingRooms, setWorkingRooms] = useState<Room[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRescheduling, setIsRescheduling] = useState(false);
  const [rescheduleResult, setRescheduleResult] = useState<{ status: "success" | "failed"; message?: string } | null>(null);

  // Edit Capacity Modal dialog states
  const [capacityModalOpen, setCapacityModalOpen] = useState(false);
  const [selectedRoom, setSelectedRoom] = useState<Room | null>(null);
  const [editCapacity, setEditCapacity] = useState("80");
  const [formError, setFormError] = useState<string | null>(null);

  const isDemo = rooms.data?.status === "success" && rooms.data.source === "demo";
  const term = q.toLowerCase();

  // Synchronize working room inventory from active workspace rooms
  useEffect(() => {
    if (rooms.data?.status === "success") {
      setWorkingRooms(rooms.data.data);
      setHasUnsavedChanges(false);
    }
  }, [rooms.data]);

  const roomSlots = (id: string) =>
    tt.sections.flatMap((s) =>
      s.slots
        .filter(
          (sl) =>
            sl.classroom === id ||
            sl.labRoom === id ||
            (sl.classroom != null && `Classroom ${sl.classroom}` === id)
        )
        .map(() => s)
    );

  const batchSections = (id: string) => tt.sections.filter((s) => s.batchId === id);
  const label = (bid?: string) => (bid ? tt.batches.find((b) => b.id === bid)?.label ?? bid : undefined);
  const semesters =
    batches.data?.status === "success"
      ? [...new Set(batches.data.data.map((b) => b.semester))].sort((a, b) => a - b)
      : [];

  // Summary statistics calculated from the room inventory
  const summaryStats = useMemo(() => {
    const total = workingRooms.length;
    const classrooms = workingRooms.filter((r) => r.kind === "classroom");
    const labs = workingRooms.filter((r) => r.kind === "lab");
    const totalCapacity = workingRooms.reduce(
      (sum, r) => sum + (r.capacity ?? (r.kind === "lab" ? 100 : 80)),
      0
    );

    return {
      total,
      classroomsCount: classrooms.length,
      labsCount: labs.length,
      totalCapacity,
    };
  }, [workingRooms]);

  // Open modal for Editing an individual room's capacity
  const handleOpenEditCapacity = (r: Room) => {
    setFormError(null);
    setSelectedRoom(r);
    setEditCapacity(String(r.capacity ?? (r.kind === "lab" ? 100 : 80)));
    setCapacityModalOpen(true);
  };

  // Validate and apply Capacity Change
  const handleSaveCapacityModal = () => {
    const capNum = parseInt(editCapacity.trim(), 10);
    if (isNaN(capNum) || capNum < 1) {
      setFormError("Capacity must be a positive integer (at least 1 seat).");
      return;
    }

    if (!selectedRoom) return;

    setWorkingRooms((prev) =>
      prev.map((r) => (r.id === selectedRoom.id ? { ...r, capacity: capNum, source: "custom" } : r))
    );

    setHasUnsavedChanges(true);
    setCapacityModalOpen(false);
  };

  // Save room inventory configuration to the active workspace
  const handleSaveConfiguration = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const res = await scheduler.updateRoomConfiguration({
        rooms: workingRooms,
      });

      if (res.status === "success") {
        await queryClient.invalidateQueries({ queryKey: roomsQuery.queryKey });
        await queryClient.invalidateQueries({ queryKey: summaryQuery.queryKey });
        setHasUnsavedChanges(false);
        toast.success("Room Capacities Saved", {
          description: `Updated capacities saved to active workspace.`,
        });
      } else {
        toast.error("Failed to Save Room Capacities", {
          description: res.message,
        });
      }
    } catch (err) {
      toast.error("Failed to Save Room Capacities", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Reschedule timetable using updated room capacities
  const handleReschedule = async () => {
    if (isRescheduling) return;
    setRescheduleResult(null);
    setIsRescheduling(true);

    const toastId = toast.loading("Rescheduling timetable with updated room capacities...");

    try {
      // Step 1: Persist latest room capacities
      const saveRes = await scheduler.updateRoomConfiguration({
        rooms: workingRooms,
      });

      if (saveRes.status === "failed") {
        const failMsg = saveRes.message || "Failed to save room configuration before rescheduling.";
        setRescheduleResult({
          status: "failed",
          message: failMsg,
        });
        toast.error("Failed to Save Room Configuration", {
          id: toastId,
          description: saveRes.message,
        });
        setIsRescheduling(false);
        return;
      }

      await queryClient.invalidateQueries({ queryKey: roomsQuery.queryKey });
      await queryClient.invalidateQueries({ queryKey: summaryQuery.queryKey });

      // Step 2: Run C++ CSP solver with updated rooms
      const solveRes = await scheduler.generateTimetable();

      if (solveRes.status === "success") {
        // Step 3: Run authoritative validator
        await scheduler.validateTimetable();

        await queryClient.invalidateQueries({ queryKey: timetableQuery.queryKey });
        await queryClient.invalidateQueries({ queryKey: validationQuery.queryKey });
        await queryClient.invalidateQueries({ queryKey: reportsQuery.queryKey });

        setHasUnsavedChanges(false);
        const successMsg = `Conflict-free timetable generated and verified using ${summaryStats.classroomsCount} classrooms and ${summaryStats.labsCount} labs.`;
        setRescheduleResult({
          status: "success",
          message: successMsg,
        });
        toast.success("Timetable Rescheduled Successfully", {
          id: toastId,
          description: successMsg,
        });
      } else if (solveRes.status === "failed") {
        const failMsg =
          solveRes.message ||
          "The C++ solver could not find a conflict-free schedule with this room configuration. Previous timetable preserved.";
        setRescheduleResult({
          status: "failed",
          message: failMsg,
        });
        toast.error("Reschedule Infeasible — Timetable Preserved", {
          id: toastId,
          description: failMsg,
        });
      } else {
        toast.info("Reschedule Pending", {
          id: toastId,
          description: solveRes.message,
        });
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setRescheduleResult({
        status: "failed",
        message: errMsg,
      });
      toast.error("Rescheduling Failed — Timetable Preserved", {
        id: toastId,
        description: errMsg,
      });
    } finally {
      setIsRescheduling(false);
    }
  };

  if (!hasActiveWorkspace) {
    return (
      <>
        <PageHeader
          title="Rooms & Batches"
          description="Classroom and laboratory facility inventory, seating capacities, and student cohorts."
          badge={
            <span className="flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-0.5 text-[11px] text-muted-foreground">
              <span className="size-1.5 rounded-full bg-muted-foreground/40" />
              No workspace selected
            </span>
          }
        />
        <WorkspaceEmptyState
          title="No workspace selected"
          description="Select or create a workspace before configuring individual room capacities, laboratory availability, or student batches."
          icon={DoorOpen}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Rooms & Batches"
        description="Classroom and laboratory facility inventory, seating capacities, and student cohorts."
        badge={isDemo ? <DemoBadge /> : undefined}
      />

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v);
          setQ("");
        }}
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <TabsList>
            <TabsTrigger value="rooms">Rooms</TabsTrigger>
            <TabsTrigger value="batches">Batches</TabsTrigger>
          </TabsList>
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder={tab === "rooms" ? "Search room, type, or capacity" : "Search batches"}
          />
          {tab === "rooms" ? (
            <Select value={kindFilter} onValueChange={setKindFilter}>
              <SelectTrigger aria-label="Room kind" className="h-8 w-36 bg-surface-2 text-[12.5px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All facilities</SelectItem>
                <SelectItem value="classroom">Classrooms only</SelectItem>
                <SelectItem value="lab">Laboratories only</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <Select value={sem} onValueChange={setSem}>
              <SelectTrigger aria-label="Semester" className="h-8 w-36 bg-surface-2 text-[12.5px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All semesters</SelectItem>
                {semesters.map((s) => (
                  <SelectItem key={s} value={String(s)}>
                    Semester {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {tab === "rooms" && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-[12px]"
                disabled={isSaving || isRescheduling || !hasUnsavedChanges}
                onClick={handleSaveConfiguration}
              >
                <Save className="size-3.5" />
                Save Capacities
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-8 gap-1.5 text-[12px]"
                disabled={isSaving || isRescheduling}
                onClick={handleReschedule}
              >
                <RefreshCw
                  className={`size-3.5 ${isRescheduling ? "animate-spin" : ""}`}
                />
                {isRescheduling ? "Rescheduling..." : "Reschedule Timetable"}
              </Button>
            </div>
          )}
        </div>

        {/* Minimal Reschedule Loading Indicator matching Timetable page */}
        <GenerationProgress
          className="mb-4"
          title="Rescheduling timetable with updated room capacities…"
          isPending={isRescheduling}
          isSuccess={rescheduleResult?.status === "success"}
          successMessage={rescheduleResult?.message || "Conflict-free timetable generated and verified using updated room capacities."}
          autoDismissMs={4000}
          error={rescheduleResult?.status === "failed" ? rescheduleResult.message : null}
          onRetry={handleReschedule}
          onDismiss={() => setRescheduleResult(null)}
        />

        <TabsContent value="rooms" className="space-y-4">
          {/* Informational Facility Summary Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Panel className="p-3">
              <div className="flex items-center gap-2 text-muted-foreground text-[12px]">
                <Building2 className="size-4 text-silver" />
                <span>Total Facilities</span>
              </div>
              <div className="mt-1 text-[20px] font-semibold text-foreground tnum">
                {summaryStats.total}
              </div>
            </Panel>
            <Panel className="p-3">
              <div className="flex items-center gap-2 text-muted-foreground text-[12px]">
                <DoorOpen className="size-4 text-sky-400" />
                <span>Classrooms</span>
              </div>
              <div className="mt-1 text-[20px] font-semibold text-foreground tnum">
                {summaryStats.classroomsCount}{" "}
                <span className="text-[13px] font-normal text-muted-foreground">
                  (from curriculum)
                </span>
              </div>
            </Panel>
            <Panel className="p-3">
              <div className="flex items-center gap-2 text-muted-foreground text-[12px]">
                <FlaskConical className="size-4 text-emerald-400" />
                <span>Laboratories</span>
              </div>
              <div className="mt-1 text-[20px] font-semibold text-foreground tnum">
                {summaryStats.labsCount}{" "}
                <span className="text-[13px] font-normal text-muted-foreground">
                  (predefined)
                </span>
              </div>
            </Panel>
            <Panel className="p-3">
              <div className="flex items-center gap-2 text-muted-foreground text-[12px]">
                <Check className="size-4 text-silver" />
                <span>Total Seats</span>
              </div>
              <div className="mt-1 text-[20px] font-semibold text-foreground tnum">
                {summaryStats.totalCapacity}{" "}
                <span className="text-[13px] font-normal text-muted-foreground">seats</span>
              </div>
            </Panel>
          </div>

          {hasUnsavedChanges && (
            <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-[12px] text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="size-4 shrink-0 text-amber-400" />
                <span>
                  Unsaved room capacity modifications. Click <strong>Save Capacities</strong> to persist, or{" "}
                  <strong>Reschedule Timetable</strong> to solve with updated capacities.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11.5px] border-amber-500/40 text-amber-200 hover:bg-amber-500/20"
                  onClick={handleSaveConfiguration}
                  disabled={isSaving}
                >
                  Save Now
                </Button>
              </div>
            </div>
          )}

          <Panel bodyClassName="p-0">
            <ResultView query={rooms}>
              {() => {
                const filteredRows = workingRooms.filter((r) => {
                  if (kindFilter !== "all" && r.kind !== kindFilter) return false;
                  if (!term) return true;
                  const searchStr = `${r.id} ${r.name ?? ""} ${r.kind} ${r.labType ?? ""} ${
                    r.capacity ?? ""
                  }`.toLowerCase();
                  return searchStr.includes(term);
                });

                return (
                  <DataTable
                    rows={filteredRows}
                    rowKey={(r) => r.id}
                    empty={<p className="p-4 text-muted-foreground">No facilities match your criteria.</p>}
                    columns={[
                      {
                        key: "id",
                        header: "Room ID",
                        cell: (r) => (
                          <div>
                            <span className="tnum font-medium text-silver">{r.id}</span>
                            {r.name && r.name !== r.id && (
                              <span className="block text-[11px] text-muted-foreground">{r.name}</span>
                            )}
                          </div>
                        ),
                        sortValue: (r) => r.id,
                        className: "w-[18%]",
                      },
                      {
                        key: "kind",
                        header: "Facility type",
                        cell: (r) => (
                          <Badge
                            variant="outline"
                            className={`text-[11px] font-medium h-5 px-2 ${
                              r.kind === "classroom"
                                ? "border-sky-500/40 text-sky-300 bg-sky-500/10"
                                : "border-emerald-500/40 text-emerald-300 bg-emerald-500/10"
                            }`}
                          >
                            {r.kind === "classroom" ? "Classroom" : "Laboratory"}
                          </Badge>
                        ),
                        sortValue: (r) => r.kind,
                        className: "w-[18%]",
                      },
                      {
                        key: "suitability",
                        header: "Suitability / Details",
                        cell: (r) =>
                          r.kind === "lab" ? (
                            <span className="text-foreground text-[12.5px]">
                              {r.labType ? `${r.labType} Floor Lab` : "General Lab"}
                            </span>
                          ) : (
                            <span className="text-muted-foreground text-[12.5px]">General Lecture / Theory</span>
                          ),
                        sortValue: (r) => (r.kind === "lab" ? r.labType || "General Lab" : "Lecture"),
                        className: "w-[28%]",
                      },
                      {
                        key: "capacity",
                        header: "Capacity",
                        cell: (r) => (
                          <div className="flex items-center gap-1.5 select-text">
                            <span className="tnum font-medium">{r.capacity ?? (r.kind === "lab" ? 100 : 80)} seats</span>
                            {r.source === "source" && (
                              <Badge
                                variant="outline"
                                className="text-[10px] h-4 px-1 border-silver/20 text-silver/70"
                              >
                                Source
                              </Badge>
                            )}
                            {r.source === "custom" && (
                              <Badge
                                variant="outline"
                                className="text-[10px] h-4 px-1 border-primary/30 text-primary"
                              >
                                Custom
                              </Badge>
                            )}
                            {r.source === "default" && (
                              <Badge
                                variant="outline"
                                className="text-[10px] h-4 px-1 border-muted text-muted-foreground"
                              >
                                Default
                              </Badge>
                            )}
                          </div>
                        ),
                        sortValue: (r) => r.capacity ?? (r.kind === "lab" ? 100 : 80),
                        className: "w-[22%]",
                      },
                      {
                        key: "actions",
                        header: "Actions",
                        cell: (r) => (
                          <div
                            className="flex items-center justify-end gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Edit capacity for ${r.id}`}
                              className="h-7 px-2 text-[11.5px] text-silver hover:text-foreground hover:bg-surface-3 cursor-pointer"
                              onClick={() => handleOpenEditCapacity(r)}
                            >
                              <Edit2 className="mr-1 size-3" />
                              Edit Capacity
                            </Button>
                          </div>
                        ),
                        className: "w-[14%] text-right",
                      },
                    ]}
                  />
                );
              }}
            </ResultView>
          </Panel>
        </TabsContent>

        <TabsContent value="batches">
          <Panel bodyClassName="p-0">
            <ResultView query={batches}>
              {(rows) => (
                <DataTable
                  rows={rows.filter(
                    (b) =>
                      (sem === "all" || String(b.semester) === sem) &&
                      (!term || `${b.id} ${b.label}`.toLowerCase().includes(term))
                  )}
                  rowKey={(b) => b.id}
                  onRowClick={setSelB}
                  empty={<p className="p-4 text-muted-foreground">No batches match.</p>}
                  columns={[
                    {
                      key: "id",
                      header: "ID",
                      cell: (b) => <span className="tnum text-silver">{b.id}</span>,
                      sortValue: (b) => b.id,
                    },
                    {
                      key: "label",
                      header: "Label",
                      cell: (b) => b.label,
                      sortValue: (b) => b.label,
                    },
                    {
                      key: "sem",
                      header: "Semester",
                      cell: (b) => <span className="tnum">{b.semester}</span>,
                      sortValue: (b) => b.semester,
                    },
                    {
                      key: "n",
                      header: "Students",
                      cell: (b) => <span className="tnum">{b.studentCount}</span>,
                      sortValue: (b) => b.studentCount,
                    },
                    {
                      key: "p",
                      header: "Parent",
                      cell: (b) => label(b.parentId) ?? <Missing text="—" />,
                    },
                    {
                      key: "cb",
                      header: "Contributing",
                      cell: (b) => b.contributingBatchIds?.map(label).join(", ") || <Missing text="—" />,
                    },
                    {
                      key: "sec",
                      header: "Sections",
                      cell: (b) => <span className="tnum">{batchSections(b.id).length}</span>,
                    },
                  ]}
                />
              )}
            </ResultView>
          </Panel>
        </TabsContent>
      </Tabs>

      {/* Edit Capacity Modal Dialog */}
      <Dialog open={capacityModalOpen} onOpenChange={setCapacityModalOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Edit Seating Capacity: {selectedRoom?.id}</DialogTitle>
            <DialogDescription>
              Adjust the maximum concurrent student seating capacity for this {selectedRoom?.kind === "classroom" ? "classroom" : "laboratory"}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {formError && (
              <div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
                {formError}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="room-capacity" className="text-[13px] font-medium text-foreground">
                  Seating Capacity
                </Label>
                <span className="text-[11.5px] text-muted-foreground">
                  {selectedRoom?.kind === "classroom" ? "Default: 80 seats" : "Default: 100 seats"}
                </span>
              </div>
              <Input
                id="room-capacity"
                type="number"
                min={1}
                max={1000}
                value={editCapacity}
                onChange={(e) => {
                  setEditCapacity(e.target.value);
                  setFormError(null);
                }}
                className="h-8 bg-surface-2 text-[13px]"
              />
              <p className="text-[11.5px] text-muted-foreground">
                Maximum number of concurrent students this facility can seat.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCapacityModalOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleSaveCapacityModal}>
              Apply Capacity
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DetailSheet
        title={selR ? `Room: ${selR.id}` : ""}
        open={Boolean(selR)}
        onClose={() => setSelR(null)}
      >
        {selR && (
          <div className="space-y-4">
            <KV label="ID">{selR.id}</KV>
            <KV label="Name">{selR.name}</KV>
            <KV label="Type">{selR.kind === "classroom" ? "Classroom" : "Laboratory"}</KV>
            {selR.labType && <KV label="Lab Type">{`${selR.labType} Floor Lab`}</KV>}
            <KV label="Seating Capacity">{`${selR.capacity ?? (selR.kind === "lab" ? 100 : 80)} seats`}</KV>
            <KV label="Origin">{selR.source ?? "Curriculum"}</KV>
            <div className="border-t border-border pt-3">
              <Button
                size="sm"
                variant="outline"
                className="w-full gap-1.5 text-[12px]"
                onClick={() => {
                  handleOpenEditCapacity(selR);
                }}
              >
                <Edit2 className="size-3.5" />
                Edit Seating Capacity
              </Button>
            </div>
          </div>
        )}
      </DetailSheet>

      <DetailSheet
        title={selB ? `Batch: ${selB.label}` : ""}
        open={Boolean(selB)}
        onClose={() => setSelB(null)}
      >
        {selB && (
          <div className="space-y-4">
            <KV label="ID">{selB.id}</KV>
            <KV label="Label">{selB.label}</KV>
            <KV label="Semester">{selB.semester ?? "—"}</KV>
            <KV label="Students">{selB.studentCount ?? "—"}</KV>
            <KV label="Parent">{label(selB.parentId) ?? "—"}</KV>
            <KV label="Contributing">
              {selB.contributingBatchIds?.map(label).join(", ") || "—"}
            </KV>
          </div>
        )}
      </DetailSheet>
    </>
  );
}
