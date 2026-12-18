import React from "react";
import { Layers, Plus, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/app/primitives";
import { useQuery } from "@tanstack/react-query";
import { workspacesQuery } from "@/services/scheduler/queries";
import { cn } from "@/lib/utils";
import * as TanStackRouter from "@tanstack/react-router";

const useNoopRouter = (_opts?: { warn?: boolean }) => undefined;

export interface WorkspaceEmptyStateProps {
  title?: string;
  description?: string;
  icon?: React.ComponentType<{ className?: string }>;
  showSelectAction?: boolean;
  className?: string;
  onCreateClick?: () => void;
}

/**
 * Client-safe navigation link that uses TanStack Router when available,
 * while safely falling back to standard link behavior in unit test environments.
 */
function SafeWorkspaceLink({
  to,
  search,
  children,
  className,
}: {
  to: string;
  search?: Record<string, unknown>;
  children: React.ReactNode;
  className?: string;
}) {
  const hasUseRouter = Object.prototype.hasOwnProperty.call(TanStackRouter, "useRouter");
  const useMaybeRouter = hasUseRouter ? TanStackRouter.useRouter : useNoopRouter;
  const router = useMaybeRouter({ warn: false }) as unknown as {
    navigate?: (opts: { to: string; search?: Record<string, unknown> }) => void;
  } | undefined;

  const handleClick = (e: React.MouseEvent) => {
    if (router && typeof router.navigate === "function") {
      e.preventDefault();
      router.navigate({ to, ...(search ? { search } : {}) });
    }
  };

  const queryString = search
    ? "?" + new URLSearchParams(search as Record<string, string>).toString()
    : "";

  return (
    <a
      href={`${to}${queryString}`}
      onClick={handleClick}
      className={className}
    >
      {children}
    </a>
  );
}

/**
 * Universal contextual empty state for workspace-dependent pages when no workspace is active.
 * Provides consistent Liquid Glass styling, actionable Create Workspace button, and
 * Select Existing Workspace button when other workspaces remain.
 */
export function WorkspaceEmptyState({
  title = "No workspace selected",
  description = "Creating or selecting a workspace is required to view scheduling information.",
  icon: Icon = Layers,
  showSelectAction = true,
  className,
  onCreateClick,
}: WorkspaceEmptyStateProps) {
  const { data: wsRes } = useQuery(workspacesQuery);
  const workspaces =
    wsRes?.status === "success" && wsRes.data ? wsRes.data.workspaces : [];
  const hasExistingWorkspaces = workspaces.length > 0;

  return (
    <Panel className={cn("mt-2", className)}>
      <div className="py-14 px-6 text-center max-w-lg mx-auto space-y-4">
        <div className="size-13 rounded-full bg-surface-2 border border-border/80 flex items-center justify-center mx-auto text-silver shadow-[0_0_15px_0_oklch(0.9_0.01_275/0.05)]">
          <Icon className="size-6 text-silver" />
        </div>
        <div>
          <h3 className="text-[16px] font-semibold text-foreground tracking-tight">
            {title}
          </h3>
          <p className="text-[12.5px] text-muted-foreground mt-1.5 leading-relaxed">
            {description}
          </p>
        </div>

        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2.5">
          {onCreateClick ? (
            <Button
              size="sm"
              onClick={onCreateClick}
              className="bg-primary text-primary-foreground font-medium text-[12px] h-8 px-3.5 shadow-sm"
            >
              <Plus className="size-3.5 mr-1.5" />
              Create Workspace
            </Button>
          ) : (
            <Button
              size="sm"
              asChild
              className="bg-primary text-primary-foreground font-medium text-[12px] h-8 px-3.5 shadow-sm"
            >
              <SafeWorkspaceLink to="/workspaces" search={{ create: true }}>
                <Plus className="size-3.5 mr-1.5" />
                Create Workspace
              </SafeWorkspaceLink>
            </Button>
          )}

          {showSelectAction && hasExistingWorkspaces && (
            <Button
              size="sm"
              variant="outline"
              asChild
              className="text-[12px] h-8 px-3.5 border-border/70"
            >
              <SafeWorkspaceLink to="/workspaces">
                <FolderOpen className="size-3.5 mr-1.5 text-silver" />
                Select Existing Workspace
              </SafeWorkspaceLink>
            </Button>
          )}
        </div>
      </div>
    </Panel>
  );
}
