import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Activity, DatabaseBackup, Upload } from "lucide-react";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { KV, PageHeader, Panel } from "@/components/app/primitives";
import { usePreferences } from "@/components/app/preferences";
import { statusQuery } from "@/services/scheduler/queries";
import { scheduler } from "@/services/scheduler";
import { toast } from "sonner";
import { buildDiagnosticReport, collectDiagnostics } from "./diagnostics";

function Row({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b py-3 last:border-0">
      <div><Label htmlFor={id} className="text-[13px]">{label}</Label>{hint && <p className="text-[11.5px] text-muted-foreground">{hint}</p>}</div>
      {children}
    </div>
  );
}

export function SettingsPage() {
  const { prefs, set } = usePreferences();
  const status = useQuery(statusQuery);
  const [diagnosing, setDiagnosing] = useState(false);
  const [lastReportTime, setLastReportTime] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const restoreInput = useRef<HTMLInputElement>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const handleBackup = async () => {
    if (backupBusy || !scheduler.backupWorkspaces) return;
    setBackupBusy(true);
    try {
      const res = await scheduler.backupWorkspaces();
      if (res.status === "success") {
        if (!res.data.cancelled) {
          toast.success("Backup saved", {
            description: `${res.data.workspaceCount ?? ""} workspace(s) saved to ${res.data.fileName}. Keep this file somewhere safe, such as a USB drive or cloud folder.`,
          });
        }
      } else {
        toast.error("Backup failed", { description: res.status === "failed" ? res.message : "Backups require the desktop app." });
      }
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreFile = async (file: File | undefined) => {
    if (!file || !scheduler.restoreWorkspaces) return;
    try {
      const res = await scheduler.restoreWorkspaces(await file.text());
      if (res.status === "success") {
        await queryClient.invalidateQueries();
        toast.success("Backup restored", {
          description: `${res.data.restoredCount} workspace(s) added: ${res.data.names.join(", ")}. Your existing workspaces were not changed.`,
        });
      } else {
        toast.error("Could not restore backup", { description: res.status === "failed" ? res.message : "Restoring requires the desktop app." });
      }
    } finally {
      if (restoreInput.current) restoreInput.current.value = "";
    }
  };

  const handleDiagnose = async () => {
    if (diagnosing) return;
    setDiagnosing(true);
    try {
      const diagData = await collectDiagnostics();
      const reportContent = buildDiagnosticReport(diagData);

      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
      const defaultFilename = `TimetableScheduler_Diagnostic_Report_${timestamp}.txt`;

      if (scheduler.saveDiagnosticReport) {
        const res = await scheduler.saveDiagnosticReport(reportContent, defaultFilename);
        if (res.status === "success") {
          if (!res.data.cancelled) {
            setLastReportTime(now.toLocaleTimeString());
            toast.success("Diagnostic Report Saved", {
              description: `Report saved to ${res.data.fileName}`,
            });
          }
          // If cancelled, gracefully do nothing
        } else if (res.status === "failed") {
          toast.error("Failed to Save Report", { description: res.message });
        }
      } else {
        // Fallback for browser download
        const blob = new Blob([reportContent], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = defaultFilename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setLastReportTime(now.toLocaleTimeString());
        toast.success("Diagnostic Report Saved", {
          description: `Report downloaded as ${defaultFilename}`,
        });
      }
    } catch (err) {
      toast.error("Diagnostics Encountered an Issue", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDiagnosing(false);
    }
  };

  return (
    <>
      <PageHeader title="Settings" description="Interface preferences and system diagnostics." />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="grid content-start gap-4">
          <Panel title="Appearance">
            <Row id="ambient" label="Ambient lighting" hint="Soft silver glow behind the workspace."><Switch id="ambient" checked={prefs.ambient} onCheckedChange={(v) => set({ ambient: v })} /></Row>
            <Row id="density" label="Interface density">
              <ToggleGroup id="density" type="single" value={prefs.density} onValueChange={(v) => v && set({ density: v as "compact" | "comfortable" })} className="rounded-md border p-0.5">
                <ToggleGroupItem value="comfortable" className="h-7 px-3 text-[12px]">Comfortable</ToggleGroupItem>
                <ToggleGroupItem value="compact" className="h-7 px-3 text-[12px]">Compact</ToggleGroupItem>
              </ToggleGroup>
            </Row>
          </Panel>
        </div>
        <div className="grid content-start gap-4">
          <Panel title="General">
            <Row id="times" label="Show period times" hint="Display clock times under period numbers in the timetable."><Switch id="times" checked={prefs.showPeriodTimes} onCheckedChange={(v) => set({ showPeriodTimes: v })} /></Row>
            <p className="pt-2 text-[11.5px] text-subtle">Preferences are stored on this device only.</p>
          </Panel>
          <Panel title="Backup & restore">
            <div className="space-y-3 py-1">
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                Save all your workspaces (uploaded workbooks, timetables and approved bundles) into one file. Restoring adds the saved workspaces alongside your current ones, so nothing is overwritten.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={handleBackup} disabled={backupBusy} className="h-8 gap-2 text-[12.5px]">
                  <DatabaseBackup className="size-3.5" />
                  {backupBusy ? "Saving backup..." : "Back up all workspaces"}
                </Button>
                <Button variant="outline" onClick={() => restoreInput.current?.click()} className="h-8 gap-2 text-[12.5px]">
                  <Upload className="size-3.5" />
                  Restore from backup...
                </Button>
                <input
                  ref={restoreInput}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  aria-label="Backup file to restore"
                  onChange={(e) => void handleRestoreFile(e.target.files?.[0])}
                />
              </div>
            </div>
          </Panel>
          <Panel title="System Diagnostics">
            <div className="space-y-3 py-1">
              <p className="text-[12.5px] text-muted-foreground leading-relaxed">
                Run diagnostics to investigate scheduling errors, unexpected behaviour, or an unresponsive application.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  onClick={handleDiagnose}
                  disabled={diagnosing}
                  className="h-8 gap-2 bg-silver/10 hover:bg-silver/20 text-silver border border-silver/30 text-[12.5px] font-medium shadow-sm transition-all"
                >
                  <Activity className={`size-3.5 ${diagnosing ? "animate-spin text-primary" : "text-silver"}`} />
                  {diagnosing ? "Running Diagnostics..." : "Diagnose System"}
                </Button>
                {lastReportTime && (
                  <span className="text-[11.5px] text-muted-foreground">
                    Last report generated at {lastReportTime}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-subtle pt-1">
                A structured report is created and saved via the native file dialog. Student roll numbers and sensitive records are automatically redacted.
              </p>
            </div>
          </Panel>
          <Panel title="About">
            <dl>
              <KV label="Application">Timetable Scheduler</KV>
              <KV label="Interface version">{status.data?.status === "success" ? status.data.data.version : "1.0.0"}</KV>
              <KV label="Scheduler engine">Native C++20 Core + Tauri Desktop Shell</KV>
              <KV label="Rendering">Timetable Scheduler Dark Glass with Liquid Nav</KV>
            </dl>
          </Panel>
        </div>
      </div>
    </>
  );
}
