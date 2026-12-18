import type { ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";

/** Fade + small rise when the route changes. Keyed on pathname only, so filters and search don't replay it. */
export function PageTransition({ children }: { children: ReactNode }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return <div key={path} className="page-enter">{children}</div>;
}
