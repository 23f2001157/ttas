import { useQuery } from "@tanstack/react-query";
import { Panel } from "./primitives";
import { StatusBadge } from "./status";
import { validationQuery } from "@/services/scheduler/queries";
import type { CollisionReason, ValidationReport } from "@/types/scheduler";

const rows: { key: CollisionReason | "overall"; label: string }[] = [
  { key: "student", label: "Student enrollment collisions" },
  { key: "faculty", label: "Faculty collisions" },
  { key: "classroom", label: "Classroom collisions" },
  { key: "batch_section", label: "Batch / section conflicts" },
  { key: "multi_period", label: "Multi-period session violations" },
  { key: "elective_bundle", label: "Elective bundle violations" },
  { key: "room_suitability", label: "Room capacity / suitability" },
  { key: "data_quality", label: "Data-quality issues" },
  { key: "overall", label: "Overall schedule validation" },
];

export function ConstraintPanel({
  compact,
  report: propReport,
}: {
  compact?: boolean;
  report?: ValidationReport | null;
}) {
  const query = useQuery(validationQuery);
  const report =
    propReport !== undefined
      ? propReport
      : query.data?.status === "success"
      ? query.data.data
      : null;

  const headerBadge = report
    ? report.valid
      ? <StatusBadge kind="available" label="Valid" />
      : <StatusBadge kind="conflict" label={`${report.collisions.length} conflicts`} />
    : <StatusBadge kind="not_run" label="Not run" />;

  return (
    <Panel title="Constraint validation" actions={headerBadge} bodyClassName="p-0">
      <ul>
        {(compact ? rows.slice(0, 4).concat(rows.slice(-1)) : rows).map((r) => {
          let badge = <StatusBadge kind="not_run" label="Not run" />;
          if (report) {
            if (r.key === "overall") {
              badge = report.valid ? (
                <StatusBadge kind="available" label="Passed" />
              ) : (
                <StatusBadge kind="conflict" label={`${report.collisions.length} issues`} />
              );
            } else {
              const count = report.collisions.filter((c) => c.reason === r.key).length;
              badge = count === 0 ? (
                <StatusBadge kind="available" label="0 issues" />
              ) : (
                <StatusBadge kind="conflict" label={`${count} issue${count > 1 ? "s" : ""}`} />
              );
            }
          }
          return (
            <li key={r.key} className="flex items-center justify-between border-b px-4 py-2 last:border-0">
              <span className={r.key === "overall" ? "font-medium" : "text-muted-foreground"}>{r.label}</span>
              {badge}
            </li>
          );
        })}
      </ul>
      <p className="border-t px-4 py-2 text-[11.5px] text-subtle">
        Results come from the C++ validator. Nothing is computed in the interface.
      </p>
    </Panel>
  );
}
