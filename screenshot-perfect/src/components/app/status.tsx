import {
  AlertTriangle, CheckCircle2, CircleDashed, CircleHelp, Clock, FlaskConical, Loader2, PlugZap, ShieldCheck, ShieldOff, XCircle, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type StatusKind =
  | "compatible" | "conflict" | "needs_review" | "unknown" | "loading" | "integration_pending" | "failed"
  | "validated" | "unvalidated" | "candidate" | "approved" | "rejected" | "infeasible" | "not_run" | "available" | "unavailable";

const map: Record<StatusKind, { label: string; icon: LucideIcon; tone: string }> = {
  compatible: { label: "Compatible", icon: CheckCircle2, tone: "text-ok border-ok/30 bg-ok/10" },
  conflict: { label: "Conflict", icon: XCircle, tone: "text-bad border-bad/30 bg-bad/10" },
  needs_review: { label: "Needs review", icon: AlertTriangle, tone: "text-warn border-warn/30 bg-warn/10" },
  unknown: { label: "Unknown", icon: CircleHelp, tone: "text-muted-foreground border-border bg-surface-2" },
  loading: { label: "Loading", icon: Loader2, tone: "text-muted-foreground border-border bg-surface-2" },
  integration_pending: { label: "Integration pending", icon: PlugZap, tone: "text-info border-info/30 bg-info/10" },
  failed: { label: "Failed", icon: XCircle, tone: "text-bad border-bad/30 bg-bad/10" },
  validated: { label: "Validated", icon: ShieldCheck, tone: "text-ok border-ok/30 bg-ok/10" },
  unvalidated: { label: "Not validated", icon: ShieldOff, tone: "text-warn border-warn/30 bg-warn/10" },
  candidate: { label: "Candidate", icon: CircleDashed, tone: "text-silver border-border bg-surface-2" },
  approved: { label: "Approved", icon: CheckCircle2, tone: "text-ok border-ok/30 bg-ok/10" },
  rejected: { label: "Rejected", icon: XCircle, tone: "text-muted-foreground border-border bg-surface-2" },
  infeasible: { label: "Infeasible", icon: XCircle, tone: "text-bad border-bad/30 bg-bad/10" },
  not_run: { label: "Not run", icon: Clock, tone: "text-muted-foreground border-border bg-surface-2" },
  available: { label: "Available", icon: CheckCircle2, tone: "text-ok border-ok/30 bg-ok/10" },
  unavailable: { label: "Unavailable", icon: CircleHelp, tone: "text-muted-foreground border-border bg-surface-2" },
};

export function StatusBadge({ kind, label, className }: { kind: StatusKind; label?: string | undefined; className?: string | undefined }) {
  const m = map[kind];
  const Icon = m.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap", m.tone, className)}>
      <Icon className={cn("size-3", kind === "loading" && "animate-spin")} aria-hidden />
      {label ?? m.label}
    </span>
  );
}

export function DemoBadge({ className }: { className?: string }) {
  return (
    <span
      title="Demonstration data — not produced by the C++ scheduler"
      className={cn("inline-flex items-center gap-1 rounded-md border border-warn/30 bg-warn/10 px-1.5 py-0.5 text-[10.5px] font-semibold tracking-wide text-warn uppercase", className)}
    >
      <FlaskConical className="size-3" aria-hidden /> Demo data
    </span>
  );
}
