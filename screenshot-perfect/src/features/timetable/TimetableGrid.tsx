import React, { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Clock, GripVertical, MapPin, Sparkles, User } from "lucide-react";
import { toast } from "sonner";
import { DAYS, PERIOD_COUNT, PERIOD_LABELS } from "@/config/timetable";
import { cn } from "@/lib/utils";
import { isValidSlotPlacement } from "./reschedule-helpers";

export interface GridFacultyMember {
  staffId: string;
  name: string;
  role?: string | undefined;
}

export interface GridSession {
  key: string;
  sectionId: string;
  day: number;
  period: number;
  span: number;
  courseCode: string;
  courseName: string;
  type: string;
  batch: string;
  batchId?: string;
  semester?: number;
  isElectiveCohort?: boolean;
  contributingBatchIds?: string[];
  faculty: string;
  facultyStaffIds?: string[];
  facultyMembers?: GridFacultyMember[];
  room: string;
  conflict: boolean;
  isLab?: boolean;
}

const typeStyle: Record<string, string> = {
  lecture: "border-l-lecture bg-lecture/[0.08]",
  lab: "border-l-lab bg-lab/[0.08]",
  theory: "border-l-lecture bg-lecture/[0.08]",
  theoryintlab: "border-l-lab bg-lab/[0.08]",
  elective: "border-l-silver bg-silver/[0.08]",
};

const typePill: Record<string, string> = {
  lecture: "text-lecture border-lecture/30 bg-lecture/10",
  lab: "text-lab border-lab/30 bg-lab/10",
  theory: "text-lecture border-lecture/30 bg-lecture/10",
  theoryintlab: "text-lab border-lab/30 bg-lab/10",
  elective: "text-silver border-silver/30 bg-silver/10",
};

export function getSessionTypePresentation(s: {
  type: string;
  isLab?: boolean;
  isElectiveCohort?: boolean;
}): {
  normType: string;
  displayType: string;
} {
  const isTheoryIntLab = s.type === "TheoryIntLab" || s.type.toLowerCase() === "theoryintlab";

  if (s.isElectiveCohort) {
    if (s.isLab) {
      return { normType: "lab", displayType: "Lab (Elective)" };
    }
    return { normType: "elective", displayType: "Elective" };
  }

  if (isTheoryIntLab) {
    return {
      normType: s.isLab ? "lab" : "theory",
      displayType: s.isLab ? "Lab" : "Theory",
    };
  }

  const lower = s.type.toLowerCase();
  if (lower === "lecture" || lower === "theory") {
    return { normType: "theory", displayType: "Theory" };
  }
  if (lower === "lab") {
    return { normType: "lab", displayType: "Lab" };
  }

  return {
    normType: lower.replace(/[^a-z]/g, ""),
    displayType: s.type,
  };
}

export const TimetableCourseTile = React.memo(function TimetableCourseTile({
  s,
  compact = false,
  multiCount = 1,
  onSelect,
  selected,
  isHighlighted = false,
  isProposed = false,
  isDemo = false,
  canDrag = true,
  onTilePointerDown,
  onTilePointerMove,
  onTilePointerUp,
  onTilePointerCancel,
  isDraggingThis = false,
  onConflictClick,
}: {
  s: GridSession;
  compact?: boolean;
  multiCount?: number;
  onSelect?: ((s: GridSession) => void) | undefined;
  selected?: boolean | undefined;
  isHighlighted?: boolean;
  isProposed?: boolean;
  isDemo?: boolean;
  canDrag?: boolean;
  onTilePointerDown?: ((e: React.PointerEvent<HTMLDivElement>, session: GridSession) => void) | undefined;
  onTilePointerMove?: ((e: React.PointerEvent<HTMLDivElement>) => void) | undefined;
  onTilePointerUp?: ((e: React.PointerEvent<HTMLDivElement>) => void) | undefined;
  onTilePointerCancel?: ((e: React.PointerEvent<HTMLDivElement>) => void) | undefined;
  isDraggingThis?: boolean;
  onConflictClick?: ((s: GridSession) => void) | undefined;
}) {
  const { normType, displayType } = getSessionTypePresentation(s);

  const draggable = !isDemo && canDrag;

  const tooltipText = isDemo
    ? `${s.courseCode} — ${s.courseName}\nType: ${s.type}\nFaculty: ${s.faculty}\nRoom: ${s.room}\nBatch: ${s.batch}`
    : `${s.courseCode} — ${s.courseName}\nType: ${s.type}\nFaculty: ${s.faculty}\nRoom: ${s.room}\nBatch: ${s.batch}\nDrag to reschedule (${s.span}h)`;

  return (
    <div
      id={`session-tile-${s.key}`}
      onPointerDown={(e) => {
        if (!draggable) {
          onSelect?.(s);
          return;
        }
        onTilePointerDown?.(e, s);
      }}
      onPointerMove={onTilePointerMove}
      onPointerUp={onTilePointerUp}
      onPointerCancel={onTilePointerCancel}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect?.(s);
        }
      }}
      title={tooltipText}
      aria-label={`${s.courseName}, ${s.type}, ${s.room}${s.conflict ? ", conflict detected" : ""}`}
      style={{ touchAction: "none" }}
      className={cn(
        "tile-lift group relative flex h-full w-full overflow-hidden text-left transition-all hover:border-silver/50 hover:shadow-md select-none",
        compact ? "rounded-md border border-l-[3px] px-2 py-1 flex-col justify-center" : "rounded-lg border border-l-[3px] p-2.5 flex-col justify-between",
        typeStyle[normType] ?? "border-l-silver bg-surface-2",
        draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        s.conflict && "border-bad/60 ring-1 ring-bad/50 bg-bad/[0.04]",
        selected && "ring-2 ring-silver shadow-lg",
        isProposed && "border-ok/80 ring-2 ring-ok/60 bg-ok/[0.06] shadow-lg",
        isHighlighted && "ring-2 ring-bad shadow-[0_0_18px_rgba(239,68,68,0.7)] animate-pulse border-bad",
        isDraggingThis && "opacity-30 ring-1 ring-silver/40 scale-[0.98]"
      )}
    >
      {compact ? (
        <div className="flex h-full w-full flex-col justify-center min-w-0">
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="tnum font-mono font-bold text-silver text-[10px] tracking-tight shrink-0">
                {s.courseCode}
              </span>
              <span
                className={cn(
                  "font-semibold uppercase tracking-wider rounded border leading-none text-[8px] px-1 py-0.5 shrink-0",
                  typePill[normType] ?? "text-muted-foreground border-border"
                )}
              >
                {displayType}
              </span>
              <h4
                title={s.courseName}
                className="font-semibold text-foreground text-[11px] leading-tight truncate transition-colors group-hover:text-silver"
              >
                {s.courseName}
              </h4>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {s.conflict && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onConflictClick?.(s);
                    onSelect?.(s);
                  }}
                  className="flex items-center gap-0.5 font-bold rounded bg-bad/20 text-bad border border-bad/40 px-1 py-0.2 text-[8px] hover:bg-bad/30"
                  title="Collision flagged by validator. Click to inspect."
                >
                  <AlertTriangle className="size-2.5 shrink-0" />
                </button>
              )}
              {s.span > 1 && (
                <span
                  className="tnum flex items-center gap-0.5 font-semibold rounded bg-surface-3 text-silver border border-border/60 text-[8.5px] px-1 py-0.2"
                  title={`${s.span} consecutive periods`}
                >
                  <Clock className="size-2" />
                  {s.span}h
                </span>
              )}
              <span
                title={`Room: ${s.room}`}
                className="flex items-center gap-0.5 font-medium text-silver/90 text-[9.5px] tnum shrink-0"
              >
                <MapPin className="size-2.5 text-silver/70 shrink-0" />
                <span className="truncate max-w-[60px]">{s.room}</span>
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-1 text-[9.5px] text-muted-foreground mt-0.5 min-w-0">
            <div
              title={`Faculty: ${s.faculty}`}
              className="flex items-center gap-1 min-w-0 truncate"
            >
              <User className="size-2.5 text-subtle shrink-0" />
              <span className="truncate">{s.faculty}</span>
            </div>

            <span
              title={
                s.isElectiveCohort
                  ? s.batch
                  : s.semester && s.semester > 0
                  ? `S${s.semester}-${s.batch}`
                  : `Batch ${s.batch}`
              }
              className="shrink-0 text-subtle font-mono text-[8.5px] truncate max-w-[120px]"
            >
              {s.isElectiveCohort ? (
                <span
                  className={cn(
                    "rounded text-[8.5px] px-1 py-0",
                    s.isLab
                      ? "text-lab/90 bg-lab/10 border border-lab/20"
                      : "text-silver/70 bg-silver/10"
                  )}
                >
                  {s.batch}
                </span>
              ) : s.semester && s.semester > 0 ? (
                `S${s.semester}-${s.batch}`
              ) : (
                `Batch ${s.batch}`
              )}
            </span>
          </div>
        </div>
      ) : (
        <>
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-1 mb-1.5">
              <div className="flex items-center gap-1 min-w-0">
                {draggable && (
                  <GripVertical className="size-3 text-muted-foreground/60 shrink-0 group-hover:text-silver/80" />
                )}
                <span className="tnum font-mono font-bold text-silver tracking-tight truncate text-[11.5px]">
                  {s.courseCode}
                </span>
                <span
                  className={cn(
                    "font-semibold uppercase tracking-wider rounded border leading-none shrink-0 text-[9.5px] px-1.5 py-0.5",
                    typePill[normType] ?? "text-muted-foreground border-border"
                  )}
                >
                  {displayType}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isProposed && (
                  <span
                    className="flex items-center gap-1 text-[9px] font-bold px-1 py-0.5 rounded bg-ok/20 text-ok border border-ok/40 animate-pulse"
                    title="Candidate move proposed — validate before applying"
                  >
                    <Sparkles className="size-2.5" />
                    Proposed
                  </span>
                )}
                {s.span > 1 && (
                  <span
                    className="tnum flex items-center gap-0.5 font-semibold rounded bg-surface-3 text-silver border border-border/60 text-[10px] px-1.5 py-0.5"
                    title={`${s.span} consecutive periods (P${s.period}–P${s.period + s.span - 1})`}
                  >
                    <Clock className="size-2.5" />
                    {s.span}h
                  </span>
                )}
                {s.conflict && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onConflictClick?.(s);
                      onSelect?.(s);
                    }}
                    className="flex items-center gap-0.5 font-bold rounded bg-bad/20 text-bad border border-bad/40 hover:bg-bad/30 transition-colors text-[10px] px-1.5 py-0.5"
                    title="Collision flagged by C++ constraint validator. Click to inspect."
                  >
                    <AlertTriangle className="shrink-0 size-3" />
                    Conflict
                  </button>
                )}
              </div>
            </div>

            <h4
              title={s.courseName}
              className="font-semibold text-foreground transition-colors group-hover:text-silver text-[13px] leading-snug line-clamp-2"
            >
              {s.courseName}
            </h4>

            <div
              title={`Faculty: ${s.faculty}`}
              className="flex items-center gap-1 text-muted-foreground text-[11.5px] mt-1.5"
            >
              <User className="shrink-0 text-subtle size-3" />
              <span className="truncate">{s.faculty}</span>
            </div>
          </div>

          <div className="border-t border-border/30 flex items-center justify-between gap-1 text-subtle mt-2.5 pt-2 text-[11px]">
            <span
              title={`Room: ${s.room}`}
              className="flex items-center gap-0.5 font-medium text-silver/90 tnum truncate"
            >
              <MapPin className="text-silver/70 shrink-0 size-3" />
              <span className="truncate">{s.room}</span>
            </span>
            <span className="truncate text-right font-medium">
              {s.isElectiveCohort ? (
                <span
                  className={cn(
                    "rounded text-[9px] px-1.5 py-0.5",
                    s.isLab
                      ? "text-lab/90 bg-lab/10 border border-lab/20"
                      : "text-silver/70 bg-silver/10"
                  )}
                >
                  {s.batch}
                </span>
              ) : s.semester && s.semester > 0 ? (
                `S${s.semester}-${s.batch}`
              ) : (
                `Batch ${s.batch}`
              )}
            </span>
          </div>
        </>
      )}
    </div>
  );
});

export interface DragTarget {
  day: number;
  period: number;
  isValid: boolean;
  isSameSlot: boolean;
  invalidReason?: string | undefined;
}

interface CachedCellBox {
  day: number;
  period: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Resolves destination grid cell using fast cached rects with boundary hysteresis.
 * Falls back to document.elementFromPoint and DOM search for compatibility with dynamic scroll and tests.
 */
function resolveGridCellWithHysteresis(
  clientX: number,
  clientY: number,
  currentTarget: DragTarget | null,
  cachedBoxes: CachedCellBox[]
): { day: number; period: number } | null {
  // 1. Sticky current target (6px hysteresis buffer) to avoid boundary flicker
  if (currentTarget && cachedBoxes.length > 0) {
    const box = cachedBoxes.find(
      (b) => b.day === currentTarget.day && b.period === currentTarget.period
    );
    if (box) {
      if (
        clientX >= box.left - 6 &&
        clientX <= box.right + 6 &&
        clientY >= box.top - 6 &&
        clientY <= box.bottom + 6
      ) {
        return { day: box.day, period: box.period };
      }
    }
  }

  // 2. High-speed lookup in cached cell boxes
  for (let i = 0; i < cachedBoxes.length; i++) {
    const box = cachedBoxes[i]!;
    if (
      clientX >= box.left &&
      clientX <= box.right &&
      clientY >= box.top &&
      clientY <= box.bottom
    ) {
      return { day: box.day, period: box.period };
    }
  }

  // 3. Fallback: document.elementFromPoint (e.g. JSDOM mocks, scroll offset changes)
  if (typeof document !== "undefined" && typeof document.elementFromPoint === "function") {
    const el = document.elementFromPoint(clientX, clientY);
    const cell = el?.hasAttribute("data-grid-cell")
      ? (el as HTMLElement)
      : el?.closest<HTMLElement>("[data-grid-cell]");
    if (cell) {
      const day = Number(cell.getAttribute("data-day"));
      const period = Number(cell.getAttribute("data-period"));
      if (!isNaN(day) && !isNaN(period)) {
        return { day, period };
      }
    }
  }

  // 4. Secondary fallback: query DOM directly
  if (typeof document !== "undefined") {
    const cells = document.querySelectorAll<HTMLElement>("[data-grid-cell]");
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]!;
      const rect = cell.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        const day = Number(cell.getAttribute("data-day"));
        const period = Number(cell.getAttribute("data-period"));
        if (!isNaN(day) && !isNaN(period)) {
          return { day, period };
        }
      }
    }
  }

  return null;
}

interface TimetableCellProps {
  day: number;
  period: number;
  span: number;
  items: GridSession[];
  isTarget: boolean;
  isDropValid: boolean;
  isSame: boolean;
  isSpannedTarget: boolean;
  dragSessionSpan: number;
  dragTargetPeriod: number;
  onSelect?: ((s: GridSession) => void) | undefined;
  selectedKey?: string | undefined;
  highlightedKey?: string | null | undefined;
  proposedKey?: string | null | undefined;
  isDemo?: boolean;
  canDrag?: boolean;
  onTilePointerDown?: ((e: React.PointerEvent<HTMLDivElement>, session: GridSession) => void) | undefined;
  onTilePointerMove?: ((e: React.PointerEvent<HTMLDivElement>) => void) | undefined;
  onTilePointerUp?: ((e: React.PointerEvent<HTMLDivElement>) => void) | undefined;
  onTilePointerCancel?: ((e: React.PointerEvent<HTMLDivElement>) => void) | undefined;
  activeDragKey?: string | null | undefined;
  onConflictClick?: ((s: GridSession) => void) | undefined;
}

const TimetableCell = React.memo(function TimetableCell({
  day,
  period,
  span,
  items,
  isTarget,
  isDropValid,
  isSame,
  isSpannedTarget,
  dragSessionSpan,
  onSelect,
  selectedKey,
  highlightedKey,
  proposedKey,
  isDemo = false,
  canDrag = true,
  onTilePointerDown,
  onTilePointerMove,
  onTilePointerUp,
  onTilePointerCancel,
  activeDragKey,
  onConflictClick,
}: TimetableCellProps) {
  const k = `${day}-${period}`;
  const isMulti = items.length > 1;

  return (
    <div
      key={k}
      id={`grid-cell-${day}-${period}`}
      role="gridcell"
      data-grid-cell="true"
      data-day={day}
      data-period={period}
      className={cn(
        "flex flex-col items-stretch border-b border-l transition-colors relative select-none overflow-hidden",
        isMulti ? "gap-1 p-1" : "gap-2 p-1.5",
        items.length === 0 && "bg-surface/[0.1] hover:bg-surface/[0.25]",
        isTarget &&
          (isSame
            ? "bg-surface-2/40 border-silver/40 ring-1 ring-silver/40"
            : isDropValid
            ? "bg-ok/20 border-ok/70 ring-2 ring-ok/60 ring-inset shadow-[0_0_16px_rgba(34,197,94,0.25)]"
            : "bg-bad/20 border-bad/70 ring-2 ring-bad/60 ring-inset cursor-not-allowed"),
        !isTarget && isSpannedTarget && isDropValid && "bg-ok/10 border-ok/40 ring-1 ring-ok/30 ring-inset",
        !isTarget && isSpannedTarget && !isDropValid && "bg-bad/10 border-bad/40 ring-1 ring-bad/30 ring-inset"
      )}
      style={{
        gridColumn: day + 2,
        gridRow: `${period + 2} / span ${span}`,
      }}
    >
      {isTarget && !isSame && (
        <div className="absolute inset-0 z-30 pointer-events-none flex items-center justify-center bg-surface-1/80 backdrop-blur-[2px] rounded m-0.5 border border-dashed border-silver/40">
          <span
            className={cn(
              "text-[11px] font-bold px-2 py-0.5 rounded tracking-wide shadow-sm",
              isDropValid
                ? "bg-ok/20 text-ok border border-ok/50"
                : "bg-bad/20 text-bad border border-bad/50"
            )}
          >
            {isDropValid
              ? `Drop to move (${DAYS[day]} ${PERIOD_LABELS[period] ?? `P${period}`}${dragSessionSpan > 1 ? `–P${period + dragSessionSpan - 1}` : ""})`
              : "Invalid slot (lunch / boundary)"}
          </span>
        </div>
      )}

      {items.length === 0 ? (
        <div className="w-full h-full min-h-[50px] rounded border border-dashed border-border/20 flex items-center justify-center opacity-30 hover:opacity-70 transition-opacity pointer-events-none">
          <span className="text-[11px] text-subtle font-mono select-none">—</span>
        </div>
      ) : (
        items.map((s) => (
          <div
            key={s.key}
            className="w-full min-h-0 flex-1 min-w-0 flex flex-col"
          >
            <TimetableCourseTile
              s={s}
              compact={isMulti}
              multiCount={items.length}
              onSelect={onSelect}
              selected={selectedKey === s.key}
              isHighlighted={highlightedKey === s.key}
              isProposed={proposedKey === s.key}
              isDemo={isDemo}
              canDrag={canDrag}
              onTilePointerDown={onTilePointerDown}
              onTilePointerMove={onTilePointerMove}
              onTilePointerUp={onTilePointerUp}
              onTilePointerCancel={onTilePointerCancel}
              isDraggingThis={activeDragKey === s.key}
              onConflictClick={onConflictClick}
            />
          </div>
        ))
      )}
    </div>
  );
});

interface DragSessionInfo {
  session: GridSession;
  startX: number;
  startY: number;
  grabOffsetX: number;
  grabOffsetY: number;
  initialWidth: number;
  initialHeight: number;
  pointerId: number;
  tileEl: HTMLElement | null;
  originalRect: DOMRect | null;
}

/**
 * Focused weekly batch timetable grid.
 * Fluid pointer-driven drag-and-drop with zero-cost RAF positioning,
 * memoized cells, stable hysteresis destination highlighting, and smooth drop settling.
 */
export function TimetableGrid({
  sessions,
  onSelect,
  selectedKey,
  highlightedKey,
  proposedKey,
  showTimes = true,
  days = DAYS,
  periods = PERIOD_COUNT,
  isDemo = false,
  onSessionMove,
  onConflictInspect,
}: {
  sessions: GridSession[];
  onSelect?: ((s: GridSession) => void) | undefined;
  selectedKey?: string | undefined;
  highlightedKey?: string | null;
  proposedKey?: string | null;
  showTimes?: boolean;
  days?: readonly string[];
  periods?: number;
  isDemo?: boolean;
  onSessionMove?: (session: GridSession, targetDay: number, targetPeriod: number) => void;
  onConflictInspect?: (session: GridSession) => void;
}) {
  const dragInfoRef = useRef<DragSessionInfo | null>(null);
  const isFinishingDragRef = useRef(false);
  const cellBoxesRef = useRef<CachedCellBox[]>([]);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastTargetRef = useRef<DragTarget | null>(null);

  // Low-frequency React states
  const [activeDragSession, setActiveDragSession] = useState<GridSession | null>(null);
  const [dragTarget, setDragTarget] = useState<DragTarget | null>(null);
  const [previewLayout, setPreviewLayout] = useState<{
    width: number;
    height: number;
    initialX: number;
    initialY: number;
  } | null>(null);

  const { occupied, byStart } = useMemo(() => {
    const occ = new Set<string>();
    const bs = new Map<string, GridSession[]>();

    for (const s of sessions) {
      bs.set(`${s.day}-${s.period}`, [...(bs.get(`${s.day}-${s.period}`) ?? []), s]);
      for (let i = 1; i < s.span; i++) occ.add(`${s.day}-${s.period + i}`);
    }
    return { occupied: occ, byStart: bs };
  }, [sessions]);

  // Pointer Down on Course Tile: Capture initial click geometry & cache grid cell bounds
  const handleTilePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, s: GridSession) => {
      if (isFinishingDragRef.current) return;
      if (isDemo || !onSessionMove) {
        onSelect?.(s);
        return;
      }
      if (e.button !== undefined && e.button !== 0) return;

      const rect = e.currentTarget.getBoundingClientRect();
      const grabOffsetX = e.clientX - rect.left;
      const grabOffsetY = e.clientY - rect.top;

      // Cache cell bounding boxes for zero-cost hit-testing during drag
      const boxes: CachedCellBox[] = [];
      if (typeof document !== "undefined") {
        const cellEls = document.querySelectorAll<HTMLElement>("[data-grid-cell]");
        for (let i = 0; i < cellEls.length; i++) {
          const el = cellEls[i]!;
          const d = Number(el.getAttribute("data-day"));
          const p = Number(el.getAttribute("data-period"));
          if (!isNaN(d) && !isNaN(p)) {
            const r = el.getBoundingClientRect();
            boxes.push({
              day: d,
              period: p,
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
            });
          }
        }
      }
      cellBoxesRef.current = boxes;

      dragInfoRef.current = {
        session: s,
        startX: e.clientX,
        startY: e.clientY,
        grabOffsetX,
        grabOffsetY,
        initialWidth: rect.width,
        initialHeight: rect.height,
        pointerId: e.pointerId,
        tileEl: e.currentTarget,
        originalRect: rect,
      };
      lastTargetRef.current = null;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignore in test environments */
      }
    },
    [isDemo, onSessionMove, onSelect]
  );

  // Pointer Move: Ultra-smooth RAF position updates directly on preview DOM (No React rerenders)
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement> | PointerEvent) => {
      const cur = dragInfoRef.current;
      if (!cur) return;
      if (cur.pointerId !== undefined && e.pointerId !== undefined && cur.pointerId !== e.pointerId) return;

      const deltaX = e.clientX - cur.startX;
      const deltaY = e.clientY - cur.startY;
      const dist = Math.hypot(deltaX, deltaY);

      if (!activeDragSession) {
        if (dist < 5) return; // Drag threshold to preserve click-to-select
        setActiveDragSession(cur.session);
        setPreviewLayout({
          width: cur.initialWidth,
          height: cur.initialHeight,
          initialX: e.clientX - cur.grabOffsetX,
          initialY: e.clientY - cur.grabOffsetY,
        });
      }

      const targetX = e.clientX - cur.grabOffsetX;
      const targetY = e.clientY - cur.grabOffsetY;

      // Direct DOM update on preview layer: 0ms latency, 0 React rerenders
      if (previewRef.current) {
        previewRef.current.style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
      } else {
        if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = requestAnimationFrame(() => {
          if (previewRef.current) {
            previewRef.current.style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
          }
        });
      }

      // Resolve destination cell with hysteresis
      const cell = resolveGridCellWithHysteresis(
        e.clientX,
        e.clientY,
        lastTargetRef.current,
        cellBoxesRef.current
      );

      let newTarget: DragTarget | null = null;
      if (cell) {
        const isLab = cur.session.isLab ?? cur.session.type.toLowerCase().includes("lab");
        const isValid = isValidSlotPlacement(cell.period, cur.session.span, isLab);
        const isSame = cell.day === cur.session.day && cell.period === cur.session.period;
        newTarget = {
          day: cell.day,
          period: cell.period,
          isValid,
          isSameSlot: isSame,
          invalidReason: isValid ? undefined : "Slot exceeds boundary or straddles lunch/break",
        };
      }

      // ONLY emit React state update when destination cell actually changes
      if (
        lastTargetRef.current?.day !== newTarget?.day ||
        lastTargetRef.current?.period !== newTarget?.period ||
        lastTargetRef.current?.isValid !== newTarget?.isValid ||
        lastTargetRef.current?.isSameSlot !== newTarget?.isSameSlot
      ) {
        lastTargetRef.current = newTarget;
        setDragTarget(newTarget);
      }
    },
    [activeDragSession]
  );

  // Pointer Up: Smooth settle animation into destination slot, followed by real scheduling move
  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement> | PointerEvent) => {
      if (isFinishingDragRef.current) return;
      const cur = dragInfoRef.current;
      if (!cur) return;
      if (cur.pointerId !== undefined && e.pointerId !== undefined && cur.pointerId !== e.pointerId) return;

      // ATOMIC CONSUMPTION: consume dragInfoRef and mark isFinishingDragRef immediately
      // This guarantees no other event listener (tile bubble or window pointerup) can process this move again
      dragInfoRef.current = null;
      isFinishingDragRef.current = true;

      try {
        if (cur.tileEl && cur.tileEl.hasPointerCapture(cur.pointerId)) {
          cur.tileEl.releasePointerCapture(cur.pointerId);
        }
      } catch {
        /* ignore in test environments */
      }

      const session = cur.session;
      const wasDragging = Boolean(activeDragSession);
      let target = lastTargetRef.current;

      // Final target check at release coordinates
      if (!target && e.clientX != null && e.clientY != null) {
        const cell = resolveGridCellWithHysteresis(
          e.clientX,
          e.clientY,
          null,
          cellBoxesRef.current
        );
        if (cell) {
          const isLab = cur.session.isLab ?? cur.session.type.toLowerCase().includes("lab");
          const isValid = isValidSlotPlacement(cell.period, cur.session.span, isLab);
          const isSame = cell.day === cur.session.day && cell.period === cur.session.period;
          target = {
            day: cell.day,
            period: cell.period,
            isValid,
            isSameSlot: isSame,
            invalidReason: isValid ? undefined : "Slot exceeds boundary or straddles lunch/break",
          };
        }
      }

      const isTestEnv = typeof process !== "undefined" && process.env?.["NODE_ENV"] === "test";
      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

      const cleanup = () => {
        dragInfoRef.current = null;
        lastTargetRef.current = null;
        isFinishingDragRef.current = false;
        setActiveDragSession(null);
        setDragTarget(null);
        setPreviewLayout(null);
      };

      if (!wasDragging) {
        cleanup();
        onSelect?.(session);
        return;
      }

      if (!target || target.isSameSlot) {
        // Dropped outside grid or on original slot
        if (!isTestEnv && !prefersReducedMotion && previewRef.current && cur.originalRect) {
          previewRef.current.style.transition =
            "transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease-out";
          previewRef.current.style.transform = `translate3d(${cur.originalRect.left}px, ${cur.originalRect.top}px, 0)`;
          previewRef.current.style.opacity = "0.7";
          setTimeout(cleanup, 180);
        } else {
          cleanup();
        }
        return;
      }

      if (!target.isValid) {
        toast.error("Invalid Slot Placement — Timetable Preserved", {
          description: `A ${session.span}-period session cannot start at P${target.period} (exceeds boundary or straddles lunch/break).`,
        });
        if (!isTestEnv && !prefersReducedMotion && previewRef.current && cur.originalRect) {
          previewRef.current.style.transition =
            "transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease-out";
          previewRef.current.style.transform = `translate3d(${cur.originalRect.left}px, ${cur.originalRect.top}px, 0)`;
          setTimeout(cleanup, 180);
        } else {
          cleanup();
        }
        return;
      }

      // Valid destination slot
      const targetDay = target.day;
      const targetPeriod = target.period;

      if (isTestEnv || prefersReducedMotion || !previewRef.current) {
        cleanup();
        onSessionMove?.(session, targetDay, targetPeriod);
        return;
      }

      // Smooth settling animation into destination slot
      const targetCell = cellBoxesRef.current.find(
        (b) => b.day === targetDay && b.period === targetPeriod
      );

      if (targetCell && previewRef.current) {
        previewRef.current.style.transition =
          "transform 190ms cubic-bezier(0.16, 1, 0.3, 1), opacity 190ms ease-out";
        previewRef.current.style.transform = `translate3d(${targetCell.left + 6}px, ${targetCell.top + 6}px, 0)`;
        setTimeout(() => {
          cleanup();
          onSessionMove?.(session, targetDay, targetPeriod);
        }, 190);
      } else {
        cleanup();
        onSessionMove?.(session, targetDay, targetPeriod);
      }
    },
    [activeDragSession, onSelect, onSessionMove]
  );

  // Pointer Cancel: Cleanly restore timetable state
  const handlePointerCancel = useCallback(
    (e: React.PointerEvent<HTMLDivElement> | PointerEvent) => {
      isFinishingDragRef.current = false;
      const cur = dragInfoRef.current;
      if (!cur) return;
      try {
        if (cur.tileEl && cur.tileEl.hasPointerCapture(cur.pointerId)) {
          cur.tileEl.releasePointerCapture(cur.pointerId);
        }
      } catch {
        /* ignore */
      }
      dragInfoRef.current = null;
      lastTargetRef.current = null;
      setActiveDragSession(null);
      setDragTarget(null);
      setPreviewLayout(null);
    },
    []
  );

  // Global window listeners while dragging to guarantee zero lost pointer events
  useEffect(() => {
    if (!activeDragSession) return;

    const onWinPointerMove = (e: PointerEvent) => {
      handlePointerMove(e);
    };
    const onWinPointerUp = (e: PointerEvent) => {
      handlePointerUp(e);
    };
    const onWinPointerCancel = (e: PointerEvent) => {
      handlePointerCancel(e);
    };

    window.addEventListener("pointermove", onWinPointerMove, { passive: true });
    window.addEventListener("pointerup", onWinPointerUp);
    window.addEventListener("pointercancel", onWinPointerCancel);

    return () => {
      window.removeEventListener("pointermove", onWinPointerMove);
      window.removeEventListener("pointerup", onWinPointerUp);
      window.removeEventListener("pointercancel", onWinPointerCancel);
    };
  }, [activeDragSession, handlePointerMove, handlePointerUp, handlePointerCancel]);

  // Escape key cancels active dragging
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (dragInfoRef.current || isFinishingDragRef.current)) {
        isFinishingDragRef.current = false;
        dragInfoRef.current = null;
        lastTargetRef.current = null;
        setActiveDragSession(null);
        setDragTarget(null);
        setPreviewLayout(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div
      className="overflow-x-auto"
      style={{ userSelect: activeDragSession ? "none" : undefined }}
    >
      <div
        role="grid"
        aria-label="Weekly timetable"
        className="grid min-w-[1050px] w-full"
        style={{
          gridTemplateColumns: `76px repeat(${days.length}, minmax(195px, 1fr))`,
          gridTemplateRows: `38px repeat(${periods}, minmax(118px, auto))`,
        }}
      >
        <div className="sticky left-0 z-10 border-r border-b bg-surface" />
        {days.map((d, dIdx) => (
          <div
            key={d}
            role="columnheader"
            className="border-b border-l px-3 py-2.5 text-[12.5px] font-semibold text-silver bg-surface/40 flex items-center justify-between"
          >
            <span>{d}</span>
            <span className="text-[10px] text-muted-foreground font-normal">
              {sessions.filter((s) => s.day === dIdx).length} class
              {sessions.filter((s) => s.day === dIdx).length === 1 ? "" : "es"}
            </span>
          </div>
        ))}

        {Array.from({ length: periods }, (_, p) => (
          <Fragment key={p}>
            <div
              role="rowheader"
              className="sticky left-0 z-10 flex flex-col items-end justify-center border-r border-b bg-surface px-2.5 py-2"
              style={{ gridColumn: 1, gridRow: p + 2 }}
            >
              <span className="tnum text-[12.5px] font-semibold text-foreground">
                P{p}
              </span>
              {showTimes && (
                <span className="tnum text-[10px] text-subtle whitespace-nowrap mt-0.5">
                  {PERIOD_LABELS[p] ?? ""}
                </span>
              )}
            </div>

            {days.map((_, d) => {
              const k = `${d}-${p}`;
              if (occupied.has(k)) return null;
              const items = byStart.get(k) ?? [];
              const span = Math.max(1, ...items.map((i) => i.span));

              const isTarget = dragTarget?.day === d && dragTarget?.period === p;
              const isDropValid = Boolean(dragTarget?.isValid);
              const isSame = isTarget && Boolean(dragTarget?.isSameSlot);

              // Multi-period destination span highlighting
              const isSpannedTarget = Boolean(
                dragTarget &&
                  dragTarget.day === d &&
                  activeDragSession &&
                  p > dragTarget.period &&
                  p < dragTarget.period + activeDragSession.span
              );

              return (
                <TimetableCell
                  key={k}
                  day={d}
                  period={p}
                  span={span}
                  items={items}
                  isTarget={Boolean(isTarget)}
                  isDropValid={Boolean(isDropValid)}
                  isSame={Boolean(isSame)}
                  isSpannedTarget={isSpannedTarget}
                  dragSessionSpan={activeDragSession?.span ?? 1}
                  dragTargetPeriod={dragTarget?.period ?? p}
                  onSelect={onSelect}
                  selectedKey={selectedKey}
                  highlightedKey={highlightedKey}
                  proposedKey={proposedKey}
                  isDemo={isDemo}
                  canDrag={Boolean(onSessionMove)}
                  onTilePointerDown={handleTilePointerDown}
                  onTilePointerMove={handlePointerMove}
                  onTilePointerUp={handlePointerUp}
                  onTilePointerCancel={handlePointerCancel}
                  activeDragKey={activeDragSession?.key ?? null}
                  onConflictClick={onConflictInspect}
                />
              );
            })}
          </Fragment>
        ))}
      </div>

      {/* Floating Drag Preview Portaled to Body */}
      {activeDragSession &&
        previewLayout &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={previewRef}
            id="active-drag-preview"
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              width: `${Math.min(Math.max(previewLayout.width, 220), 320)}px`,
              minHeight: `${previewLayout.height}px`,
              transform: `translate3d(${previewLayout.initialX}px, ${previewLayout.initialY}px, 0)`,
              pointerEvents: "none",
              zIndex: 9999,
              willChange: "transform",
            }}
            className={cn(
              "rounded-lg border border-l-[3px] bg-surface-1/95 backdrop-blur-md p-2.5 shadow-2xl select-none flex flex-col justify-between",
              typeStyle[getSessionTypePresentation(activeDragSession).normType] ?? "border-silver/60",
              "ring-1 ring-silver/40"
            )}
          >
            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono text-[11.5px] font-bold text-silver">
                    {activeDragSession.courseCode}
                  </span>
                  <span
                    className={cn(
                      "text-[9.5px] font-semibold px-1.5 py-0.5 rounded border uppercase",
                      typePill[getSessionTypePresentation(activeDragSession).normType] ??
                        "bg-surface-3 text-silver border-border/50"
                    )}
                  >
                    {getSessionTypePresentation(activeDragSession).displayType}
                  </span>
                </div>
                {activeDragSession.span > 1 && (
                  <span className="tnum text-[10px] font-semibold px-1.5 py-0.5 rounded bg-surface-3 text-silver border border-border/50 flex items-center gap-1">
                    <Clock className="size-2.5" />
                    {activeDragSession.span}h
                  </span>
                )}
              </div>
              <div className="font-semibold text-[12.5px] text-foreground leading-snug line-clamp-2">
                {activeDragSession.courseName}
              </div>
              <div className="text-[11px] text-muted-foreground mt-1 truncate flex items-center gap-1">
                <User className="size-2.5 text-subtle shrink-0" />
                <span className="truncate">{activeDragSession.faculty}</span>
              </div>
            </div>

            <div className="mt-2 pt-1.5 border-t border-border/30 flex items-center justify-between text-[10.5px]">
              <span className="text-silver/80 flex items-center gap-1 font-medium">
                <MapPin className="size-2.5 text-silver/70 shrink-0" />
                {activeDragSession.room}
              </span>
              {dragTarget ? (
                <span
                  className={cn(
                    "font-bold px-1.5 py-0.5 rounded text-[10px]",
                    dragTarget.isSameSlot
                      ? "bg-surface-3 text-muted-foreground"
                      : dragTarget.isValid
                      ? "bg-ok/20 text-ok border border-ok/40"
                      : "bg-bad/20 text-bad border border-bad/40"
                  )}
                >
                  {dragTarget.isSameSlot
                    ? "Original slot"
                    : dragTarget.isValid
                    ? `Move to ${DAYS[dragTarget.day]} P${dragTarget.period}${activeDragSession.span > 1 ? `–P${dragTarget.period + activeDragSession.span - 1}` : ""}`
                    : "Invalid slot"}
                </span>
              ) : (
                <span className="text-subtle text-[10px]">Outside timetable</span>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
