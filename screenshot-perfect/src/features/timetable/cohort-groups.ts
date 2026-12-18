import type { Batch } from "@/types/scheduler";

export interface CohortGroup {
  id: string;
  label: string;
  optionLabel: string;
  batches: Batch[];
  batchIds: string[];
  batchIdSet: Set<string>;
}

function normalizeCohortLabelKey(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Groups composite elective batches that share the same course/cohort label
 * (e.g., multiple parallel offerings of "CS23016 - DevOps") into a single
 * selectable cohort group so users can inspect all sections together.
 */
export function groupCompositeBatches(compositeBatches: Batch[]): CohortGroup[] {
  const grouped = new Map<string, { label: string; batches: Batch[] }>();

  for (const batch of compositeBatches) {
    const cleanLabel = batch.label.trim().replace(/\s+/g, " ") || `Cohort ${batch.id}`;
    const key = normalizeCohortLabelKey(cleanLabel) || `id:${batch.id}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.batches.push(batch);
    } else {
      grouped.set(key, { label: cleanLabel, batches: [batch] });
    }
  }

  return [...grouped.entries()]
    .map(([key, entry]) => {
      const sortedBatches = [...entry.batches].sort((a, b) =>
        String(a.id).localeCompare(String(b.id), undefined, { numeric: true })
      );
      const batchIds = sortedBatches.map((b) => String(b.id));
      const optionLabel =
        sortedBatches.length > 1
          ? `${entry.label} (${sortedBatches.length} cohorts)`
          : entry.label;

      return {
        id: `cohort:${key}`,
        label: entry.label,
        optionLabel,
        batches: sortedBatches,
        batchIds,
        batchIdSet: new Set(batchIds),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/**
 * Finds the CohortGroup matching either a synthetic group ID ("cohort:...")
 * or any member composite batch ID.
 */
export function findCohortGroup(
  groups: CohortGroup[],
  idOrMemberBatchId: string | null | undefined
): CohortGroup | undefined {
  if (!idOrMemberBatchId) return undefined;
  const target = String(idOrMemberBatchId);
  return groups.find((g) => g.id === target || g.batchIdSet.has(target));
}

/**
 * Resolves a stored/raw batch selection into a canonical CohortGroup ID when
 * viewing Elective Cohorts, falling back to the first available group.
 */
export function resolveCohortSelectionId(
  groups: CohortGroup[],
  idOrMemberBatchId?: string | null
): string {
  return findCohortGroup(groups, idOrMemberBatchId)?.id ?? groups[0]?.id ?? "";
}
