import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  DoorOpen,
  Download,
  FileText,
  GitCompare,
  RotateCcw,
  ShieldCheck,
  Users,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { KV, PageHeader, Panel, PendingNotice, SummaryCard } from "@/components/app/primitives";
import { DemoBadge, StatusBadge } from "@/components/app/status";
import { ResultView } from "@/components/app/ResultView";
import { ConstraintPanel } from "@/components/app/ConstraintPanel";
import { GenerationProgress } from "@/components/app/GenerationProgress";
import { WorkspaceEmptyState } from "@/components/app/WorkspaceEmptyState";
import { useServiceAction } from "@/components/app/use-service-action";
import { scheduler } from "@/services/scheduler";
import { activeWorkspaceQuery, statusQuery, summaryQuery, timetableQuery, validationQuery } from "@/services/scheduler/queries";
import { useTimetableData } from "@/features/timetable/useTimetableData";
import { DAYS, PERIOD_LABELS } from "@/config/timetable";

export function OverviewPage() {
  const activeWsRes = useQuery(activeWorkspaceQuery);
  const activeWs = activeWsRes.data?.status === "success" ? activeWsRes.data.data : null;
  const hasActiveWorkspace = Boolean(activeWs?.id);

  const summary = useQuery({
    ...summaryQuery,
    enabled: hasActiveWorkspace,
  });
  const status = useQuery(statusQuery);
  const tt = useTimetableData();

  const generate = useServiceAction(
    () => scheduler.generateTimetable(),
    "Timetable generated",
    [timetableQuery.queryKey, validationQuery.queryKey]
  );
  const validate = useServiceAction(
    () => scheduler.validateTimetable(),
    "Validation complete",
    [timetableQuery.queryKey, validationQuery.queryKey]
  );
  const exportPdf = useServiceAction(
    () => scheduler.exportTimetablePdf(),
    "PDF exported"
  );

  // Saturday/Sunday have no classes: show the next school day (Monday) and say so,
  // instead of labelling Monday (Sunday) or Friday (Saturday) as "Today".
  const jsDay = new Date().getDay();
  const isWeekend = jsDay === 0 || jsDay === 6;
  const today = isWeekend ? 0 : jsDay - 1;
  const todays = tt.sessions.filter((s) => s.day === today).sort((a, b) => a.period - b.period);
  const isDemo = summary.data?.status === "success" && summary.data.source === "demo";

  if (!hasActiveWorkspace) {
    return (
      <>
        <PageHeader
          title="Overview"
          description="State of the dataset, scheduler connection and current timetable."
          badge={
            <span className="flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-0.5 text-[11px] text-muted-foreground">
              <span className="size-1.5 rounded-full bg-muted-foreground/40" />
              No workspace selected
            </span>
          }
        />
        <WorkspaceEmptyState
          title="No workspace selected"
          description="Creating or selecting a workspace is required to view scheduling information, resource allocations, and timetable metrics."
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Overview"
        description="State of the dataset, scheduler connection and current timetable."
        badge={isDemo ? <DemoBadge /> : undefined}
        actions={
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => generate.mutate(undefined)}
              disabled={generate.isPending}
              title="Reschedule timetable using current workspace documents and constraints"
            >
              <RotateCcw className={`size-3.5 ${generate.isPending ? "animate-spin" : ""}`} />
              {generate.isPending ? "Rescheduling…" : "Reschedule"}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => validate.mutate(undefined)} disabled={validate.isPending}>
              <ShieldCheck className="size-3.5" />Validate
            </Button>
            <Link to="/timetable" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[12.5px] font-medium text-primary-foreground hover:bg-primary/90">
              Open timetable <ArrowRight className="size-3.5" />
            </Link>
          </div>
        }
      />

      {/* Reschedule Loading & Status Panel matching Timetable page */}
      <GenerationProgress
        className="mb-4"
        title="Rescheduling timetable…"
        isPending={generate.isPending}
        isSuccess={generate.data?.status === "success"}
        successMessage="Timetable rescheduled and verified with C++ solver."
        autoDismissMs={4000}
        error={
          generate.data?.status === "failed"
            ? generate.data.message
            : generate.error
            ? (generate.error instanceof Error ? generate.error.message : String(generate.error))
            : null
        }
        onRetry={() => generate.mutate(undefined)}
        onDismiss={() => generate.reset()}
      />

      {(generate.data?.status === "integration_pending" ||
        validate.data?.status === "integration_pending" ||
        exportPdf.data?.status === "integration_pending") && (
        <div className="mb-4 grid gap-2">
          {[generate.data, validate.data, exportPdf.data].map(
            (r, i) => r?.status === "integration_pending" && <PendingNotice key={i} title={r.operation}>{r.message}</PendingNotice>
          )}
        </div>
      )}

      <ResultView query={summary}>
        {(d) => (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <SummaryCard label="Courses" value={d.courses} icon={BookOpen} />
            <SummaryCard label="Faculty" value={d.faculty} icon={Users} />
            <SummaryCard label="Rooms" value={d.rooms} icon={DoorOpen} />
            <SummaryCard label="Batches" value={d.batches} icon={UsersRound} />
          </div>
        )}
      </ResultView>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Panel title={isWeekend ? `Next school day · ${DAYS[today]}` : `Today · ${DAYS[today]}`} className="lg:col-span-2" actions={tt.isDemo ? <DemoBadge /> : undefined} bodyClassName="p-0">
          {todays.length === 0 ? (
            <p className="p-4 text-muted-foreground">No sessions for today in the loaded timetable.</p>
          ) : (
            <ul>
              {todays.map((s) => (
                <li key={s.key} className="grid grid-cols-[70px_1fr_auto] items-center gap-3 border-b px-4 py-2 last:border-0">
                  <span className="tnum text-[12px] text-muted-foreground">P{s.period} · {PERIOD_LABELS[s.period]}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{s.courseName}</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">{s.courseCode} · {s.faculty} · {s.batch}</span>
                  </span>
                  <span className="tnum text-[12px] text-silver">{/^\d+$/.test(String(s.room)) ? `Room ${s.room}` : s.room}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Scheduler">
          <ResultView query={status}>
            {(s) => (
              <dl>
                <KV label="Mode">{s.mode === "demo" ? <StatusBadge kind="integration_pending" label="Demo mode" /> : "Desktop bridge"}</KV>
                <KV label="C++ engine">{s.connected ? <StatusBadge kind="available" label="Connected" /> : <StatusBadge kind="unavailable" label="Not connected" />}</KV>
                <KV label="Generation">
                  {isDemo ? (
                    <StatusBadge kind="not_run" label="Demo data" />
                  ) : (
                    <StatusBadge kind={tt.sections.length > 0 ? "available" : "not_run"} label={tt.sections.length > 0 ? `${tt.sections.length} sections` : "Not run"} />
                  )}
                </KV>
                <KV label="Validation">
                  <StatusBadge kind={tt.validated ? "available" : (tt.validationReport && !tt.validationReport.valid ? "conflict" : "unvalidated")} label={tt.validated ? "Passed" : (tt.validationReport && !tt.validationReport.valid ? `${tt.validationReport.collisions.length} collisions` : "Unvalidated")} />
                </KV>
              </dl>
            )}
          </ResultView>
          {isDemo && (
            <div className="mt-3"><PendingNotice>The timetable shown is demonstration data, not solver output.</PendingNotice></div>
          )}
          {!isDemo && tt.sections.length === 0 && (
            <div className="mt-3"><PendingNotice>No timetable generated yet. Click Generate timetable above.</PendingNotice></div>
          )}
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <ConstraintPanel compact report={tt.validationReport} />
        <Panel title="Quick actions" bodyClassName="grid gap-2">
          {[
            { to: "/timetable" as const, label: "Open timetable", icon: CalendarDays },
            { to: "/electives" as const, label: "Review elective compatibility", icon: GitCompare },
            { to: "/resources/courses-faculty" as const, label: "View resources", icon: BookOpen },
            { to: "/reports" as const, label: "Open reports", icon: FileText },
          ].map((a) => (
            <Link key={a.to} to={a.to} className="lift flex items-center justify-between rounded-lg border bg-surface-2 px-3 py-2.5 hover:bg-surface-3">
              <span className="flex items-center gap-2.5"><a.icon className="size-4 text-silver" />{a.label}</span>
              <ArrowRight className="size-3.5 text-subtle" />
            </Link>
          ))}
        </Panel>
        <Panel title="Engine controls" bodyClassName="p-4 space-y-3">
          <p className="text-[12px] text-muted-foreground">
            Execute native C++ solver and validation routines on the local dataset.
          </p>
          <div className="grid gap-2">
            <Button size="sm" variant="secondary" className="w-full justify-start" onClick={() => generate.mutate(undefined)} disabled={generate.isPending}>
              <RotateCcw className={`mr-2 size-3.5 ${generate.isPending ? "animate-spin" : ""}`} />
              {generate.isPending ? "Rescheduling…" : "Reschedule timetable (CSP solver)"}
            </Button>
            <Button size="sm" variant="secondary" className="w-full justify-start" onClick={() => validate.mutate(undefined)} disabled={validate.isPending}>
              <ShieldCheck className="mr-2 size-3.5" />
              {validate.isPending ? "Validating…" : "Run constraint validator"}
            </Button>
            <Button size="sm" variant="secondary" className="w-full justify-start" onClick={() => exportPdf.mutate(undefined)} disabled={exportPdf.isPending}>
              <Download className="mr-2 size-3.5" />
              {exportPdf.isPending ? "Exporting…" : "Export department PDF"}
            </Button>
          </div>
        </Panel>
      </div>
    </>
  );
}
