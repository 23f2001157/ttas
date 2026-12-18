import { useState, useMemo } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Building2,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FileUp,
  Info,
  Layers,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FileDropZone } from "@/components/ui/file-drop-zone";
import { PageHeader, Panel, SummaryCard } from "@/components/app/primitives";
import { DemoBadge } from "@/components/app/status";
import { GenerationProgress } from "@/components/app/GenerationProgress";
import { scheduler } from "@/services/scheduler";
import { readFileBytes } from "@/lib/utils";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import {
  activeWorkspaceQuery,
  timetableQuery,
  validationQuery,
  workspacesQuery,
} from "@/services/scheduler/queries";
import type {
  CompatBundle,
  ElectiveAnalysisSummary,
  NormalizeResult,
  Timetable,
  ValidationReport,
  WorkspaceItem,
} from "@/types/scheduler";

function isTauriApp(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    (window as any).isTauri ||
    "__TAURI_INTERNALS__" in window ||
    "__TAURI__" in window
  );
}

const WIZARD_STEPS = [
  { id: 1, title: "Workspace Details", desc: "Project name & staging isolation" },
  { id: 2, title: "Curriculum Documents", desc: "Upload and normalize course workbook" },
  { id: 3, title: "Elective Enrollments", desc: "Optional student allotment lists" },
  { id: 4, title: "Review & Validate", desc: "Verify extracted entities & constraints" },
  { id: 5, title: "Elective Analysis", desc: "Overlap detection & bundle approval" },
  { id: 6, title: "Generate Timetable", desc: "Invoke C++ CSP solver & validator" },
  { id: 7, title: "Activate Workspace", desc: "Review timetable & set active" },
];

export function NewTimetablePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: activeWsRes } = useQuery(activeWorkspaceQuery);

  // Wizard state
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [workspaceName, setWorkspaceName] = useState<string>("Spring 2027 Timetable");
  const [stagedWorkspace, setStagedWorkspace] = useState<WorkspaceItem | null>(null);

  // Curriculum file state
  const [curriculumFile, setCurriculumFile] = useState<File | null>(null);
  const [isNormalizing, setIsNormalizing] = useState<boolean>(false);
  const [normResult, setNormResult] = useState<NormalizeResult | null>(null);
  const [normError, setNormError] = useState<string | null>(null);

  // Elective files state
  const [electiveFiles, setElectiveFiles] = useState<File[]>([]);
  const [skipElectives, setSkipElectives] = useState<boolean>(false);
  const [isUploadingElectives, setIsUploadingElectives] = useState<boolean>(false);

  // Analysis state
  const [isAnalyzingElectives, setIsAnalyzingElectives] = useState<boolean>(false);
  const [electiveSummary, setElectiveSummary] = useState<ElectiveAnalysisSummary | null>(null);
  const [candidateBundles, setCandidateBundles] = useState<CompatBundle[]>([]);
  const [approvedBundleIds, setApprovedBundleIds] = useState<Set<string>>(new Set());

  // Generation state
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generatedTimetable, setGeneratedTimetable] = useState<Timetable | null>(null);
  const [validationReport, setValidationReport] = useState<ValidationReport | null>(null);

  // Step 1: Initialize Workspace
  const handleCreateWorkspace = async () => {
    try {
      const res = await scheduler.createWorkspace(workspaceName);
      if (res.status === "success") {
        setStagedWorkspace(res.data);
        setCurrentStep(2);
      }
    } catch (err: unknown) {
      console.error("Failed to create workspace:", err);
    }
  };

  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState<boolean>(false);

  const handleDownloadTemplate = async (templateType: "course" | "elective") => {
    try {
      setIsDownloadingTemplate(true);
      const defaultFilename =
        templateType === "course"
          ? "Timetable_Scheduler_Course_Template.xlsx"
          : "Timetable_Scheduler_Elective_Enrollment_Template.xlsx";

      if (isTauriApp() && typeof scheduler.showSaveExcelDialog === "function") {
        const chosenPath = await scheduler.showSaveExcelDialog(defaultFilename);
        if (!chosenPath) {
          // User clicked Cancel in native Save As dialog
          return;
        }
        const toastId = toast.loading(`Saving ${templateType} template...`);
        const res = await scheduler.downloadTemplate?.(templateType, chosenPath);
        if (res && res.status === "success" && res.data?.path) {
          const savedPath = res.data.path;
          toast.success("Template Saved Successfully", {
            id: toastId,
            description: savedPath,
            action: {
              label: "Show in Finder",
              onClick: () => {
                scheduler.revealInFinder?.(savedPath);
              },
            },
          });
        } else if (res && res.status === "failed") {
          toast.error("Failed to Save Template", {
            id: toastId,
            description: res.message || "An error occurred while saving the template.",
          });
        }
      } else {
        // Browser / Demo mode
        const res = await scheduler.downloadTemplate?.(templateType);
        if (res && res.status === "success") {
          toast.success(
            `${templateType === "course" ? "Course" : "Elective"} Template Downloaded`,
            {
              description: res.data?.fileName || defaultFilename,
            }
          );
        } else {
          // Direct fallback if adapter doesn't provide it
          const anchor = document.createElement("a");
          anchor.href = `/templates/${defaultFilename}`;
          anchor.download = defaultFilename;
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          toast.success("Template Downloaded", {
            description: defaultFilename,
          });
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error("Download Failed", { description: msg });
    } finally {
      setIsDownloadingTemplate(false);
    }
  };

  // Step 2: Upload & Normalize Curriculum
  const handleCurriculumUpload = async (targetFile?: File) => {
    const file = targetFile ?? curriculumFile;
    if (!file || !stagedWorkspace) return;
    setIsNormalizing(true);
    setNormError(null);
    try {
      const bytes = await readFileBytes(file);

      const uploadRes = await scheduler.uploadWorkspaceFile({
        workspaceId: stagedWorkspace.id,
        role: "curriculum",
        fileName: file.name,
        bytes,
        sourcePath: (file as any).sourcePath,
      });

      if (uploadRes.status !== "success") {
        throw new Error(uploadRes.message || "Failed to stage curriculum workbook");
      }

      const normRes = await scheduler.normalizeCurriculum({
        workspaceId: stagedWorkspace.id,
        curriculumFile: file.name,
      });

      if (normRes.status === "success") {
        setNormResult(normRes.data);
      } else {
        setNormError(normRes.message || "Normalization failed on the provided workbook.");
      }
    } catch (err: unknown) {
      setNormError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsNormalizing(false);
    }
  };

  // Step 3: Elective File Selection
  const handleAddElectiveFiles = (files: FileList | null) => {
    if (!files) return;
    const newFiles = Array.from(files).filter(
      (f) => !electiveFiles.some((existing) => existing.name === f.name)
    );
    setElectiveFiles((prev) => [...prev, ...newFiles]);
  };

  const handleRemoveElectiveFile = (name: string) => {
    setElectiveFiles((prev) => prev.filter((f) => f.name !== name));
  };

  const handleContinueFromElectives = async () => {
    if (!stagedWorkspace) return;
    if (skipElectives || electiveFiles.length === 0) {
      setCurrentStep(4);
      return;
    }

    setIsUploadingElectives(true);
    try {
      for (const f of electiveFiles) {
        const bytes = await readFileBytes(f);
        await scheduler.uploadWorkspaceFile({
          workspaceId: stagedWorkspace.id,
          role: "elective",
          fileName: f.name,
          bytes,
          sourcePath: (f as any).sourcePath,
        });
      }
      setCurrentStep(4);
    } catch (err: unknown) {
      console.error("Error staging elective files:", err);
    } finally {
      setIsUploadingElectives(false);
    }
  };

  // Step 5: Run Elective Analysis
  const handleRunElectiveAnalysis = async () => {
    if (!stagedWorkspace) return;
    setIsAnalyzingElectives(true);
    try {
      const summaryRes = await scheduler.analyzeWorkspaceElectives({
        workspaceId: stagedWorkspace.id,
      });
      if (summaryRes.status === "success") {
        setElectiveSummary(summaryRes.data);
      }

      const bundlesRes = await scheduler.getWorkspaceCompatibleBundles({
        workspaceId: stagedWorkspace.id,
      });
      if (bundlesRes.status === "success") {
        setCandidateBundles(bundlesRes.data);
      }
    } catch (err: unknown) {
      console.error("Failed to analyze electives:", err);
    } finally {
      setIsAnalyzingElectives(false);
    }
  };

  const handleToggleBundleApproval = async (bundleId: string, isApproved: boolean) => {
    if (!stagedWorkspace) return;
    try {
      if (isApproved) {
        await scheduler.revokeWorkspaceBundle({
          workspaceId: stagedWorkspace.id,
          bundleId,
        });
        setApprovedBundleIds((prev) => {
          const next = new Set(prev);
          next.delete(bundleId);
          return next;
        });
      } else {
        await scheduler.approveWorkspaceBundle({
          workspaceId: stagedWorkspace.id,
          bundleId,
        });
        setApprovedBundleIds((prev) => {
          const next = new Set(prev);
          next.add(bundleId);
          return next;
        });
      }
    } catch (err: unknown) {
      console.error("Error updating bundle approval:", err);
    }
  };

  // Step 6: Generate Timetable
  const [isGenerationSuccess, setIsGenerationSuccess] = useState(false);

  const handleGenerateTimetable = async () => {
    if (!stagedWorkspace || isGenerating) return;
    setIsGenerating(true);
    setIsGenerationSuccess(false);
    setGenerationError(null);
    try {
      const solveRes = await scheduler.generateWorkspaceTimetable({
        workspaceId: stagedWorkspace.id,
      });

      if (solveRes.status !== "success") {
        setGenerationError(solveRes.message || "CSP Solver failed to find a valid schedule.");
        return;
      }

      setGeneratedTimetable(solveRes.data);

      const valRes = await scheduler.validateWorkspaceTimetable({
        workspaceId: stagedWorkspace.id,
      });

      if (valRes.status === "success") {
        setValidationReport(valRes.data);
      }

      setIsGenerationSuccess(true);
      setTimeout(() => {
        setCurrentStep(7);
      }, 1000);
    } catch (err: unknown) {
      setGenerationError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsGenerating(false);
    }
  };

  // Step 7: Activate Workspace
  const handleActivateWorkspace = async () => {
    if (!stagedWorkspace) return;
    try {
      await scheduler.setActiveWorkspace(stagedWorkspace.id);
      qc.invalidateQueries({ queryKey: workspacesQuery.queryKey });
      qc.invalidateQueries({ queryKey: activeWorkspaceQuery.queryKey });
      qc.invalidateQueries({ queryKey: timetableQuery.queryKey });
      qc.invalidateQueries({ queryKey: validationQuery.queryKey });
      navigate({ to: "/timetable" });
    } catch (err: unknown) {
      console.error("Failed to activate workspace:", err);
    }
  };

  const handleExportPdf = async () => {
    if (!stagedWorkspace) return;
    try {
      await scheduler.exportWorkspacePdf({ workspaceId: stagedWorkspace.id });
    } catch (err: unknown) {
      console.error("Failed to export PDF:", err);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Create New Timetable"
        description="Multi-step ingestion wizard to import documents, normalize course offerings, analyze electives, and generate an independent timetable."
        badge={
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-0.5 text-[11px] text-muted-foreground">
              <span className="size-1.5 rounded-full bg-cyan-400 shadow-[0_0_6px_0_oklch(0.7_0.2_200)]" />
              Staged Workspace: {stagedWorkspace ? stagedWorkspace.name : "Not Started"}
            </span>
          </div>
        }
      />

      {/* Step Indicator */}
      <div className="panel p-3.5 overflow-hidden">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {WIZARD_STEPS.map((s) => {
            const isCurrent = currentStep === s.id;
            const isCompleted = currentStep > s.id;
            const canNavigate = isCompleted && currentStep !== 6 && !isGenerating;
            return (
              <button
                key={s.id}
                type="button"
                disabled={!canNavigate && !isCurrent}
                onClick={() => {
                  if (canNavigate) {
                    setCurrentStep(s.id);
                  }
                }}
                className={`flex items-center gap-2.5 p-2 rounded-lg text-left transition-all ${
                  isCurrent
                    ? "bg-silver/10 border border-silver/40 shadow-[0_0_12px_0_oklch(0.9_0.01_275/0.15)] ring-1 ring-silver/20"
                    : isCompleted
                    ? "bg-surface-2/50 border border-border/50 hover:bg-surface-2 hover:border-silver/30 cursor-pointer"
                    : "opacity-45 cursor-not-allowed border border-transparent"
                }`}
              >
                <div
                  className={`grid size-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold transition-colors ${
                    isCurrent
                      ? "border border-silver/60 bg-silver text-surface-1 shadow-[0_0_8px_0_oklch(0.9_0.01_275/0.4)]"
                      : isCompleted
                      ? "border border-ok/40 bg-ok/20 text-ok"
                      : "border border-border/60 bg-surface-2 text-subtle"
                  }`}
                >
                  {isCompleted ? <Check className="size-3.5" /> : s.id}
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-[12px] font-medium truncate ${
                      isCurrent
                        ? "text-foreground font-semibold"
                        : isCompleted
                        ? "text-silver"
                        : "text-subtle"
                    }`}
                  >
                    {s.title}
                  </div>
                  <div className="text-[10px] text-muted-foreground truncate">{s.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* STEP 1: Workspace Details */}
      {/* --------------------------------------------------------------------- */}
      {currentStep === 1 && (
        <Panel title="Step 1 — Project Details & Workspace Isolation">
          <div className="max-w-xl space-y-4">
            <p className="text-[13px] text-muted-foreground leading-relaxed">
              Every timetable is generated inside its own isolated staging workspace. The currently
              active workspace (<strong>{activeWsRes?.status === "success" && activeWsRes.data ? activeWsRes.data.name : "Existing Timetable"}</strong>)
              will not be modified, overwritten, or disrupted while you prepare and validate this new timetable.
            </p>

            <div className="space-y-2">
              <Label htmlFor="ws-name">Timetable Project Name</Label>
              <Input
                id="ws-name"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                placeholder="e.g. Spring 2027 Timetable"
                className="bg-surface-2"
              />
              <p className="text-[11.5px] text-subtle">
                A descriptive title for this scheduling session (e.g., academic year, term, or department).
              </p>
            </div>

            <div className="pt-2">
              <Button
                variant="secondary"
                onClick={handleCreateWorkspace}
                disabled={!workspaceName.trim()}
              >
                <span>Create Workspace & Begin Import</span>
                <ArrowRight className="size-4 ml-1.5" />
              </Button>
            </div>
          </div>
        </Panel>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* STEP 2: Curriculum Documents */}
      {/* --------------------------------------------------------------------- */}
      {currentStep === 2 && (
        <Panel title="Step 2 — Course & Curriculum Workbook">
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
              <p className="text-[13px] text-muted-foreground leading-relaxed max-w-xl">
                Provide the primary curriculum workbook expected by the course normalizer. The sheet
                must have a <strong>Courses</strong> tab specifying Course Code, Course Name, Theory Hours,
                Lab Hours, Faculty, Student Split-up, and Lab Allotment.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleDownloadTemplate("course")}
                disabled={isDownloadingTemplate}
                className="shrink-0 gap-2 text-[12.5px] border-border hover:bg-surface-3 self-start sm:self-center"
              >
                <Download className="size-3.5 text-silver" />
                <span>Download Course Template (.xlsx)</span>
              </Button>
            </div>

            {/* Drag & Drop File Upload */}
            <FileDropZone
              label="Select or Drop Course Data Workbook (.xlsx)"
              description="Standard course definition format matching course_data_template.xlsx with Courses sheet"
              accept=".xlsx"
              multiple={false}
              files={curriculumFile ? [curriculumFile] : []}
              onFilesSelected={(selected) => {
                if (selected[0]) {
                  const picked = selected[0];
                  setCurriculumFile(picked);
                  setNormResult(null);
                  setNormError(null);
                  void handleCurriculumUpload(picked);
                }
              }}
              onFileRemoved={() => {
                setCurriculumFile(null);
                setNormResult(null);
                setNormError(null);
              }}
              disabled={isNormalizing}
            />

            {/* Normalization Trigger & Feedback */}
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <Button
                variant="secondary"
                disabled={!curriculumFile || isNormalizing}
                onClick={() => void handleCurriculumUpload()}
              >
                <FileUp className="size-4 mr-1.5" />
                {isNormalizing
                  ? "Uploading & Normalizing…"
                  : normResult
                    ? "Re-normalize Workbook"
                    : "Normalize Workbook"}
              </Button>

              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleDownloadTemplate("course")}
                disabled={isDownloadingTemplate}
                className="text-[12px] text-muted-foreground hover:text-foreground gap-1.5"
              >
                <Download className="size-3.5" />
                <span>Need the format? Download official Course Template</span>
              </Button>
            </div>

            {normError && (
              <div className="rounded-lg border border-bad/40 bg-bad/10 p-3 text-[12.5px] text-bad flex items-start gap-2">
                <AlertCircle className="size-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Workbook Normalization Error:</div>
                  <div>{normError}</div>
                </div>
              </div>
            )}

            {normResult && (
              <div className="space-y-3 pt-2">
                <div className="flex items-center gap-2 text-ok text-[13px] font-medium">
                  <CheckCircle2 className="size-4" />
                  <span>Curriculum successfully parsed and normalized into C++ dataset schema.</span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  <SummaryCard label="Courses" value={normResult.courses} icon={BookOpen} />
                  <SummaryCard label="Faculty" value={normResult.staff} icon={Users} />
                  <SummaryCard label="Batches" value={normResult.batches} icon={Layers} />
                  <SummaryCard label="Offerings" value={normResult.offerings} icon={CalendarDays} />
                  <SummaryCard label="Classrooms" value={normResult.classroomCount} icon={Building2} />
                </div>
                {normResult.warnings && normResult.warnings.length > 0 && (
                  <div className="rounded-lg border border-border bg-surface-2 p-3 text-[12px] space-y-1">
                    <div className="font-medium text-silver">Normalization Notes & Warnings:</div>
                    <ul className="list-disc pl-5 text-muted-foreground space-y-0.5">
                      {normResult.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <Button variant="ghost" size="sm" onClick={() => setCurrentStep(1)}>
                <ArrowLeft className="size-4 mr-1.5" /> Back
              </Button>
              <Button
                variant="secondary"
                disabled={!normResult || normResult.courses === 0}
                onClick={() => setCurrentStep(3)}
              >
                <span>Continue to Electives</span>
                <ArrowRight className="size-4 ml-1.5" />
              </Button>
            </div>
          </div>
        </Panel>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* STEP 3: Elective Enrollment Documents (Optional) */}
      {/* --------------------------------------------------------------------- */}
      {currentStep === 3 && (
        <Panel title="Step 3 — Elective Enrollment Workbooks (Optional)">
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
              <p className="text-[13px] text-muted-foreground leading-relaxed max-w-xl">
                Elective student allotment lists enable the C++ scheduler to detect student collisions
                and calculate maximal compatible cliques for concurrent same-slot scheduling.
                If your curriculum does not include concurrent electives, you may skip this step.
              </p>
              {!skipElectives && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleDownloadTemplate("elective")}
                  disabled={isDownloadingTemplate}
                  className="shrink-0 gap-2 text-[12.5px] border-border hover:bg-surface-3 self-start sm:self-center"
                >
                  <Download className="size-3.5 text-silver" />
                  <span>Download Elective Template (.xlsx)</span>
                </Button>
              )}
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border bg-surface-2 p-3.5">
              <div>
                <div className="text-[13px] font-medium text-foreground">Skip Elective Analysis</div>
                <div className="text-[11.5px] text-muted-foreground">
                  Generate the timetable considering regular core courses and staff/classroom constraints only.
                </div>
              </div>
              <Switch checked={skipElectives} onCheckedChange={setSkipElectives} />
            </div>

            {!skipElectives && (
              <div className="space-y-3">
                <FileDropZone
                  label="Select or Drop Elective Student Lists (.xlsx)"
                  description="Upload one or more workbooks (e.g. Business Analytics, DevOps, Digital Marketing)"
                  accept=".xlsx"
                  multiple={true}
                  files={electiveFiles}
                  onFilesSelected={(selected) => {
                    const newFiles = selected.filter(
                      (f) => !electiveFiles.some((existing) => existing.name === f.name)
                    );
                    setElectiveFiles((prev) => [...prev, ...newFiles]);
                  }}
                  onFileRemoved={(fileName) => {
                    handleRemoveElectiveFile(fileName);
                  }}
                />

                <div className="flex justify-end">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleDownloadTemplate("elective")}
                    disabled={isDownloadingTemplate}
                    className="text-[12px] text-muted-foreground hover:text-foreground gap-1.5"
                  >
                    <Download className="size-3.5" />
                    <span>Need the format? Download official Elective Template</span>
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <Button variant="ghost" size="sm" onClick={() => setCurrentStep(2)}>
                <ArrowLeft className="size-4 mr-1.5" /> Back
              </Button>
              <Button
                variant="secondary"
                disabled={isUploadingElectives || (!skipElectives && electiveFiles.length === 0)}
                onClick={handleContinueFromElectives}
              >
                <span>{isUploadingElectives ? "Staging Files…" : "Review & Validation"}</span>
                <ArrowRight className="size-4 ml-1.5" />
              </Button>
            </div>
          </div>
        </Panel>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* STEP 4: Review and Data Validation */}
      {/* --------------------------------------------------------------------- */}
      {currentStep === 4 && (
        <Panel title="Step 4 — Review & Pre-Flight Validation">
          <div className="space-y-5">
            <p className="text-[13px] text-muted-foreground leading-relaxed max-w-2xl">
              Inspect the parsed scheduling entities and configuration before invoking the solver.
              Confirm that all core course offerings and faculty members are represented accurately.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border bg-surface-2 p-4 space-y-3">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-silver">
                  <FileText className="size-4" />
                  Workspace Summary
                </div>
                <div className="space-y-1.5 text-[12px]">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Workspace Name:</span>
                    <span className="font-medium text-foreground">{stagedWorkspace?.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Workspace Identifier:</span>
                    <span className="font-mono text-silver">{stagedWorkspace?.id}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Curriculum File:</span>
                    <span className="text-foreground">{curriculumFile?.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Elective Mode:</span>
                    <span className={skipElectives ? "text-subtle" : "text-ok"}>
                      {skipElectives ? "Skipped (Regular Courses Only)" : `${electiveFiles.length} Workbooks Supplied`}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-surface-2 p-4 space-y-3">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-silver">
                  <Layers className="size-4" />
                  Extracted Entities
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg border border-border/60 bg-surface-3 p-2">
                    <div className="text-[18px] font-bold text-silver">{normResult?.courses}</div>
                    <div className="text-[11px] text-muted-foreground">Courses</div>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-surface-3 p-2">
                    <div className="text-[18px] font-bold text-silver">{normResult?.staff}</div>
                    <div className="text-[11px] text-muted-foreground">Faculty</div>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-surface-3 p-2">
                    <div className="text-[18px] font-bold text-silver">{normResult?.offerings}</div>
                    <div className="text-[11px] text-muted-foreground">Sections</div>
                  </div>
                </div>
              </div>
            </div>

            {skipElectives && (
              <div className="rounded-lg border border-silver/30 bg-surface-2 p-3 text-[12px] text-muted-foreground flex items-center gap-2">
                <Info className="size-4 shrink-0 text-silver" />
                <span>
                  Elective overlap analysis will not be performed. Electives will not be co-scheduled
                  in concurrent same-slot groups.
                </span>
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <Button variant="ghost" size="sm" onClick={() => setCurrentStep(3)}>
                <ArrowLeft className="size-4 mr-1.5" /> Back
              </Button>
              <Button
                variant="secondary"
                onClick={() => setCurrentStep(skipElectives ? 6 : 5)}
              >
                <span>{skipElectives ? "Proceed to Generation" : "Run Elective Analysis"}</span>
                <ArrowRight className="size-4 ml-1.5" />
              </Button>
            </div>
          </div>
        </Panel>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* STEP 5: Elective Analysis & Bundle Approval */}
      {/* --------------------------------------------------------------------- */}
      {currentStep === 5 && (
        <Panel title="Step 5 — Elective Compatibility & Same-Slot Bundles">
          <div className="space-y-5">
            <p className="text-[13px] text-muted-foreground leading-relaxed max-w-2xl">
              Execute student-ID overlap detection across all supplied elective lists.
              Maximal compatible cliques identify electives that share zero students and can be
              safely scheduled in the same time slot across parallel classrooms.
            </p>

            {!electiveSummary && (
              <div className="flex flex-col items-center justify-center py-6">
                <Button
                  variant="secondary"
                  disabled={isAnalyzingElectives}
                  onClick={handleRunElectiveAnalysis}
                >
                  <Play className="size-4 mr-1.5" />
                  {isAnalyzingElectives ? "Analyzing Student Registrations…" : "Execute Compatibility Analyzer"}
                </Button>
              </div>
            )}

            {electiveSummary && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <SummaryCard label="Courses Analyzed" value={electiveSummary.courses} icon={BookOpen} />
                  <SummaryCard label="Total Students" value={electiveSummary.totalStudents} icon={Users} />
                  <SummaryCard label="Compatible Pairs" value={electiveSummary.safePairs} icon={CheckCircle2} />
                  <SummaryCard label="Candidate Cliques" value={candidateBundles.length} icon={Layers} />
                </div>

                <div className="space-y-2">
                  <div className="text-[13px] font-semibold text-silver">
                    Candidate Same-Slot Bundles ({candidateBundles.length}):
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {candidateBundles.map((b) => {
                      const isApproved = approvedBundleIds.has(b.id) || b.status === "approved";
                      return (
                        <div
                          key={b.id}
                          className={`rounded-xl border p-3.5 space-y-2 transition-colors ${
                            isApproved
                              ? "border-ok/40 bg-ok/10"
                              : "border-border bg-surface-2"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[13px] text-foreground">
                              Bundle #{b.id} ({b.courseNames.length} Courses)
                            </span>
                            <Button
                              size="sm"
                              variant={isApproved ? "default" : "secondary"}
                              onClick={() => handleToggleBundleApproval(b.id, isApproved)}
                            >
                              {isApproved ? "Approved" : "Approve Bundle"}
                            </Button>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {b.courseNames.map((name, i) => (
                              <span
                                key={i}
                                className="rounded-full border border-border/80 bg-surface-3 px-2 py-0.5 text-[11px] text-silver"
                              >
                                {name}
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <Button variant="ghost" size="sm" onClick={() => setCurrentStep(4)}>
                <ArrowLeft className="size-4 mr-1.5" /> Back
              </Button>
              <Button
                variant="secondary"
                disabled={!electiveSummary}
                onClick={() => setCurrentStep(6)}
              >
                <span>Proceed to Generation</span>
                <ArrowRight className="size-4 ml-1.5" />
              </Button>
            </div>
          </div>
        </Panel>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* STEP 6: Generate Timetable */}
      {/* --------------------------------------------------------------------- */}
      {currentStep === 6 && (
        <Panel title="Step 6 — Generate & Validate Timetable">
          <div className="space-y-5">
            <p className="text-[13px] text-muted-foreground leading-relaxed max-w-2xl">
              The C++ CSP backtracking solver will schedule all required theory and laboratory blocks,
              enforcing batch constraints, teacher conflicts, room suitability, break/lunch intervals,
              and approved elective same-slot bundle constraints.
            </p>

            <div className="rounded-xl border border-border bg-surface-2 p-4 space-y-2 text-[12.5px]">
              <div className="font-semibold text-silver">Scheduling Execution Parameters:</div>
              <div className="grid grid-cols-2 gap-2 text-muted-foreground">
                <div>Workspace: <span className="text-foreground">{stagedWorkspace?.name}</span></div>
                <div>Course Offerings: <span className="text-foreground">{normResult?.offerings}</span></div>
                <div>Classrooms: <span className="text-foreground">{normResult?.classroomCount}</span></div>
                <div>Approved Bundles: <span className="text-foreground">{approvedBundleIds.size}</span></div>
              </div>
            </div>

            {/* Minimal Generation Progress Indicator */}
            <GenerationProgress
              title="Generating your timetable…"
              isPending={isGenerating}
              isSuccess={isGenerationSuccess}
              successMessage="Timetable generated and verified with C++ solver."
              error={generationError}
              onRetry={handleGenerateTimetable}
              onDismiss={() => setGenerationError(null)}
            />

            {!isGenerating && !isGenerationSuccess && (
              <div className="flex items-center justify-center py-6">
                <Button
                  size="lg"
                  variant="secondary"
                  disabled={isGenerating}
                  onClick={handleGenerateTimetable}
                  className="px-8"
                >
                  <Play className="size-4 mr-2" />
                  Generate New Timetable
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <Button variant="ghost" size="sm" onClick={() => setCurrentStep(skipElectives ? 4 : 5)}>
                <ArrowLeft className="size-4 mr-1.5" /> Back
              </Button>
            </div>
          </div>
        </Panel>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* STEP 7: Completion & Workspace Activation */}
      {/* --------------------------------------------------------------------- */}
      {currentStep === 7 && (
        <Panel title="Step 7 — Timetable Ready & Workspace Activation">
          <div className="space-y-5">
            <div className="rounded-xl border border-ok/40 bg-ok/10 p-4 flex items-start gap-3">
              <CheckCircle2 className="size-5 text-ok shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-[14px] text-ok">
                  Timetable Successfully Generated and Validated
                </div>
                <div className="text-[12.5px] text-muted-foreground mt-0.5">
                  The C++ solver generated assignments for {generatedTimetable?.sections.length || 0} course sections.
                  {validationReport?.collisions.length === 0
                    ? " Independent audit confirmed 0 hard constraint collisions."
                    : ` Independent audit reported ${validationReport?.collisions.length || 0} cross-batch collisions.`}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <SummaryCard
                label="Scheduled Sections"
                value={generatedTimetable?.sections.length || 0}
                icon={CalendarDays}
              />
              <SummaryCard
                label="Validation Status"
                value={validationReport?.valid ? "Passed" : "Collision Audit"}
                icon={ShieldCheck}
              />
              <SummaryCard
                label="Active Collisions"
                value={validationReport?.collisions.length || 0}
                icon={AlertTriangle}
              />
            </div>

            <div className="rounded-xl border border-border bg-surface-2 p-4 space-y-3">
              <div className="text-[13px] font-semibold text-silver">Workspace Activation</div>
              <p className="text-[12px] text-muted-foreground leading-relaxed">
                Activating will set <strong>{stagedWorkspace?.name}</strong> as the active workspace across
                the entire application. The previous workspace remains completely intact and recoverable.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button
                  size="sm"
                  variant="default"
                  onClick={handleActivateWorkspace}
                >
                  <Check className="size-4 mr-1.5" />
                  Open This Timetable (Set Active)
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleExportPdf}
                >
                  <Download className="size-4 mr-1.5" />
                  Export PDF
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => navigate({ to: "/" })}
                >
                  Keep As Staged & Return to Overview
                </Button>
              </div>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}
