import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import type { DataSource, ServiceResult } from "@/services/scheduler/types";
import { EmptyState, LoadingState, PendingNotice } from "./primitives";

/** Renders loading / pending / failed states for a service query; calls children only with real data. */
export function ResultView<T>({ query, children }: { query: UseQueryResult<ServiceResult<T>>; children: (data: T, source: DataSource) => ReactNode }) {
  if (query.isLoading) return <LoadingState />;
  if (query.isError) return <EmptyState icon={AlertTriangle} title="Could not load data" description={String(query.error)} />;
  const r = query.data;
  if (!r) return <LoadingState />;
  if (r.status === "integration_pending") return <div className="p-4"><PendingNotice>{r.message}</PendingNotice></div>;
  if (r.status === "failed") return <EmptyState icon={AlertTriangle} title={`${r.operation} failed`} description={r.message} />;
  return <>{children(r.data, r.source)}</>;
}
