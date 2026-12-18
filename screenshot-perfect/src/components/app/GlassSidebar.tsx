import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { activeWorkspaceQuery } from "@/services/scheduler/queries";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isGroup, primaryNav, settingsNav, type NavGroup, type NavLeaf, type NavPath } from "@/config/navigation";
import { cn } from "@/lib/utils";

const rowBase =
  "group/item relative flex h-10 w-full items-center rounded-xl text-[13px] font-medium text-muted-foreground outline-none transition-[background-color,color,box-shadow] duration-[160ms] hover:bg-foreground/[0.06] hover:text-foreground hover:shadow-[inset_0_0_0_1px_var(--glass-border)] focus-visible:ring-2 focus-visible:ring-ring";
const rowActive = "bg-foreground/[0.09] text-foreground shadow-[inset_0_1px_0_0_oklch(1_0_0/0.10),inset_0_0_0_1px_var(--glass-border)]";

/** Label that fades in after the width has grown, and out before it shrinks. */
function Label({ expanded, children, className }: { expanded: boolean; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "min-w-0 truncate whitespace-nowrap transition-[opacity,transform] motion-reduce:transition-none",
        expanded ? "translate-x-0 opacity-100 delay-[110ms] duration-[200ms]" : "pointer-events-none -translate-x-1 opacity-0 duration-[90ms]",
        className,
      )}
    >
      {children}
    </span>
  );
}

function IconBox({ icon: Icon }: { icon: NavLeaf["icon"] }) {
  return (
    <span className="grid h-10 w-[52px] shrink-0 place-items-center">
      <Icon className="size-[18px] transition-transform duration-[160ms] group-hover/item:scale-[1.06] motion-reduce:transform-none" aria-hidden />
    </span>
  );
}

function WithTooltip({ show, label, children }: { show: boolean; label: string; children: ReactNode }) {
  if (!show) return <>{children}</>;
  return (
    <Tooltip delayDuration={250}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={14} collisionPadding={8}>{label}</TooltipContent>
    </Tooltip>
  );
}

function SidebarNavItem({ item, active, expanded, navKey, indent }: { item: NavLeaf; active: boolean; expanded: boolean; navKey: string; indent?: boolean }) {
  return (
    <WithTooltip show={!expanded} label={item.label}>
      <Link
        to={item.to}
        data-nav-key={navKey}
        aria-label={expanded ? undefined : item.label}
        aria-current={active ? "page" : undefined}
        className={cn(rowBase, active && rowActive, indent && "h-9 text-[12.5px]")}
      >
        {indent ? <span className="w-[52px] shrink-0" aria-hidden /> : <IconBox icon={item.icon} />}
        {indent && <item.icon className="mr-2 size-4 shrink-0" aria-hidden />}
        <Label expanded={expanded}>{item.label}</Label>
      </Link>
    </WithTooltip>
  );
}

function ResourcesGroup({
  group,
  expanded,
  isActive,
  open,
  onToggle,
  onLayout,
}: {
  group: NavGroup;
  expanded: boolean;
  isActive: (p: NavPath) => boolean;
  open: boolean;
  onToggle: () => void;
  onLayout: () => void;
}) {
  const childActive = group.children.some((c) => isActive(c.to));
  const [popOpen, setPopOpen] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => setPopOpen(false), [path]);

  if (!expanded) {
    return (
      <Popover open={popOpen} onOpenChange={setPopOpen}>
        <Tooltip delayDuration={250}>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                type="button"
                data-nav-key={group.label}
                aria-label={group.label}
                aria-haspopup="menu"
                aria-expanded={popOpen}
                className={cn(rowBase, childActive && rowActive)}
              >
                <IconBox icon={group.icon} />
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={14}>{group.label}</TooltipContent>
        </Tooltip>
        <PopoverContent side="right" align="start" sideOffset={14} collisionPadding={12} className="w-60 rounded-2xl p-1.5">
          <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-subtle uppercase">{group.label}</div>
          {group.children.map((c) => (
            <Link
              key={c.to}
              to={c.to}
              aria-current={isActive(c.to) ? "page" : undefined}
              className={cn(
                "press flex items-start gap-2.5 rounded-xl px-2.5 py-2 outline-none hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring",
                isActive(c.to) && "bg-foreground/[0.09]"
              )}
            >
              <c.icon className="mt-0.5 size-4 text-silver" aria-hidden />
              <span>
                <span className="block text-[12.5px] font-medium text-foreground">{c.label}</span>
                {c.description && <span className="block text-[11.5px] text-muted-foreground">{c.description}</span>}
              </span>
            </Link>
          ))}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <div>
      <button
        type="button"
        data-nav-key={group.label}
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          rowBase,
          childActive && !open && rowActive,
          childActive && "text-foreground"
        )}
      >
        <IconBox icon={group.icon} />
        <Label expanded={expanded} className="flex-1 text-left">{group.label}</Label>
        <ChevronDown
          className={cn("mr-3 size-3.5 opacity-60 transition-transform duration-[200ms]", open && "rotate-180")}
          aria-hidden
        />
      </button>
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-[220ms] ease-[var(--ease-out)] motion-reduce:transition-none",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
        )}
        onTransitionEnd={onLayout}
      >
        <div className="overflow-hidden">
          <div className="relative mt-0.5 grid grid-cols-1 gap-0.5">
            <span aria-hidden className="absolute top-1 bottom-1 left-[26px] w-px bg-border" />
            {group.children.map((c) => (
              <SidebarNavItem key={c.to} item={c} active={isActive(c.to)} expanded={expanded} navKey={c.to} indent />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function GlassSidebar({ expanded, onToggle, overlay }: { expanded: boolean; onToggle: () => void; overlay?: boolean }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const isActive = (to: NavPath) => (to === "/" ? path === "/" : path.startsWith(to));
  const navRef = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ top: number; height: number } | null>(null);

  const { data: wsRes } = useQuery(activeWorkspaceQuery);
  const activeWsData = wsRes?.status === "success" ? wsRes.data : null;
  const hasActiveWs = Boolean(activeWsData?.id);
  const activeWsName = activeWsData?.id ? activeWsData.name : "No Workspace Selected";

  // Resources submenu expansion state
  const isResourcesChildActive = (group: NavGroup) => group.children.some((c) => isActive(c.to));
  const resourcesGroup = primaryNav.find(isGroup);
  const [resourcesOpen, setResourcesOpen] = useState(() =>
    resourcesGroup ? isResourcesChildActive(resourcesGroup) : false
  );

  // Auto-expand Resources when navigating to one of its child routes
  useEffect(() => {
    if (resourcesGroup && isResourcesChildActive(resourcesGroup)) {
      setResourcesOpen(true);
    }
  }, [path]);

  const measure = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;

    const allLeaves = [...primaryNav.flatMap((i) => (isGroup(i) ? i.children : [i])), settingsNav];
    const leaf = allLeaves.find((d) => isActive(d.to));
    if (!leaf) {
      setBar(null);
      return;
    }

    const group = primaryNav.find((i) => isGroup(i) && i.children.includes(leaf));
    // If the active item is inside a group and the submenu is collapsed (or sidebar is in rail mode),
    // the indicator must point to the parent group rather than an invisible child.
    const targetKey = group && (!expanded || !resourcesOpen) ? group.label : leaf.to;

    const el = nav.querySelector<HTMLElement>(`[data-nav-key="${targetKey}"]`);
    if (!el) {
      setBar(null);
      return;
    }

    const navRect = nav.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();

    if (elRect.height === 0 && elRect.width === 0) {
      return;
    }

    const height = Math.max(16, elRect.height - 20);
    const top = elRect.top - navRect.top + (elRect.height - height) / 2;
    setBar({ top, height });
  }, [path, expanded, resourcesOpen]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  // Continuously track layout positions during CSS height/grid transitions
  useEffect(() => {
    let frameId: number;
    const start = performance.now();
    const duration = 260;

    const step = () => {
      measure();
      if (performance.now() - start < duration) {
        frameId = requestAnimationFrame(step);
      }
    };
    frameId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frameId);
  }, [path, expanded, resourcesOpen, measure]);

  // Window resize and DOM resize tracking
  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const ro = new ResizeObserver(() => {
      measure();
    });
    ro.observe(nav);
    const navList = nav.querySelector("nav");
    if (navList) ro.observe(navList);

    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  return (
    <aside
      aria-label="Primary navigation"
      className={cn(
        "glass fixed top-3 bottom-3 left-3 z-40 flex flex-col overflow-hidden rounded-[22px] px-3 py-3",
        "transition-[width] duration-[var(--dur-sidebar)] ease-[var(--ease-sidebar)] motion-reduce:transition-none",
        overlay && "z-50",
      )}
      style={{ width: expanded ? "var(--sidebar-full)" : "var(--sidebar-rail)" }}
      onScroll={(e) => { e.currentTarget.scrollLeft = 0; }}
    >
      {/* Workspace Identity (No logo, only active workspace name) */}
      {expanded ? (
        <div className="mb-2.5 px-0.5">
          <Tooltip delayDuration={300}>
            <TooltipTrigger asChild>
              <Link
                to="/workspaces"
                search={{}}
                className="group/ws flex h-10 w-full items-center gap-2 rounded-xl border border-border/50 bg-foreground/[0.04] px-3 text-[13px] font-medium text-foreground outline-none transition-[background-color,border-color] hover:bg-foreground/[0.07] hover:border-border/80 focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Active workspace: ${activeWsName}`}
              >
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    hasActiveWs
                      ? "bg-ok shadow-[0_0_6px_0_oklch(0.7_0.2_145)]"
                      : "bg-muted-foreground/40"
                  )}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate tracking-tight text-silver">
                  {activeWsName}
                </span>
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={12}>
              Workspace: {activeWsName}
            </TooltipContent>
          </Tooltip>
        </div>
      ) : (
        <div className="mb-2.5 grid place-items-center">
          <WithTooltip show={true} label={`Workspace: ${activeWsName}`}>
            <Link
              to="/workspaces"
              search={{}}
              aria-label={`Active workspace: ${activeWsName}`}
              className="grid h-10 w-[52px] place-items-center rounded-xl outline-none hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                className={cn(
                  "size-2.5 rounded-full transition-transform duration-150 hover:scale-125",
                  hasActiveWs
                    ? "bg-ok shadow-[0_0_8px_0_oklch(0.7_0.2_145)]"
                    : "bg-muted-foreground/40"
                )}
                aria-hidden
              />
            </Link>
          </WithTooltip>
        </div>
      )}

      <div className="mx-1 mb-2.5 h-px bg-border/60" />

      <div ref={navRef} className="relative flex min-w-0 flex-1 flex-col">
        {bar && (
          <span
            aria-hidden
            className="absolute -left-3 w-[3px] rounded-r-full bg-silver shadow-[0_0_10px_0_oklch(0.9_0.01_275/0.5)] transition-[top,height] duration-[260ms] ease-[var(--ease-out)] motion-reduce:transition-none"
            style={{ top: bar.top, height: bar.height }}
          />
        )}
        <nav className="grid min-w-0 grid-cols-1 gap-1">
          {primaryNav.map((item) =>
            isGroup(item) ? (
              <ResourcesGroup
                key={item.label}
                group={item}
                expanded={expanded}
                isActive={isActive}
                open={resourcesOpen}
                onToggle={() => setResourcesOpen((o) => !o)}
                onLayout={measure}
              />
            ) : (
              <SidebarNavItem key={item.to} item={item} active={isActive(item.to)} expanded={expanded} navKey={item.to} />
            ),
          )}
        </nav>

        <div className="mt-auto grid min-w-0 grid-cols-1 gap-1 pt-3">
          <div className="mx-1 mb-2 h-px bg-border" />
          <SidebarNavItem item={settingsNav} active={isActive(settingsNav.to)} expanded={expanded} navKey={settingsNav.to} />
          <WithTooltip show={!expanded} label="Expand sidebar">
            <button
              type="button"
              onClick={onToggle}
              aria-label={expanded ? "Collapse sidebar" : "Expand sidebar"}
              aria-expanded={expanded}
              className={cn(rowBase, "press")}
            >
              <span className="grid h-10 w-[52px] shrink-0 place-items-center">
                {expanded ? <PanelLeftClose className="size-[18px]" aria-hidden /> : <PanelLeftOpen className="size-[18px]" aria-hidden />}
              </span>
              <Label expanded={expanded}>Collapse</Label>
            </button>
          </WithTooltip>
        </div>
      </div>
    </aside>
  );
}
