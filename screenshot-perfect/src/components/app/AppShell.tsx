import { useEffect, useState, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { GlassSidebar } from "./GlassSidebar";
import { IntegrationStatusPill } from "./IntegrationStatus";
import { usePreferences } from "./preferences";
import { PageTransition } from "./PageTransition";
import { cn } from "@/lib/utils";

const NARROW_QUERY = "(max-width: 1023px)";

export function AppShell({ children }: { children: ReactNode }) {
  const { prefs, set } = usePreferences();
  const [narrow, setNarrow] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    const mq = window.matchMedia(NARROW_QUERY);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  useEffect(() => setOverlayOpen(false), [path, narrow]);
  useEffect(() => {
    if (!overlayOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOverlayOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlayOpen]);

  const expanded = narrow ? overlayOpen : prefs.sidebarExpanded;
  const toggle = () => (narrow ? setOverlayOpen((o) => !o) : set({ sidebarExpanded: !prefs.sidebarExpanded }));
  // Workspace offset follows the sidebar on desktop; on narrow windows the expanded panel overlays instead.
  const offset = narrow || !prefs.sidebarExpanded ? "var(--sidebar-rail)" : "var(--sidebar-full)";

  return (
    <div className={cn("relative min-h-screen overflow-x-hidden", prefs.ambient && "ambient")}>
      <GlassSidebar expanded={expanded} onToggle={toggle} overlay={narrow && overlayOpen} />
      {narrow && (
        <div
          aria-hidden
          onClick={() => setOverlayOpen(false)}
          className={cn("fixed inset-0 z-40 bg-background/50 transition-opacity duration-[var(--dur-base)]", overlayOpen ? "opacity-100" : "pointer-events-none opacity-0")}
        />
      )}
      <div
        className="transition-[padding-left] duration-[var(--dur-sidebar)] ease-[var(--ease-sidebar)] motion-reduce:transition-none"
        style={{ paddingLeft: `calc(${offset} + 12px)` }}
      >
        <header className="mx-auto flex w-full max-w-[1480px] items-center justify-end px-5 pt-4 lg:px-8">
          <IntegrationStatusPill />
        </header>
        <main className="mx-auto w-full max-w-[1480px] px-5 pt-2 pb-14 lg:px-8">
          <PageTransition>{children}</PageTransition>
        </main>
      </div>
    </div>
  );
}
