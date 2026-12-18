import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GlassSidebar } from "@/components/app/GlassSidebar";

import { TooltipProvider } from "@/components/ui/tooltip";

let mockPath = "/";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, className, "data-nav-key": navKey, "aria-label": ariaLabel, "aria-current": ariaCurrent }: any) => (
    <a href={to} data-nav-key={navKey} aria-label={ariaLabel} aria-current={ariaCurrent} className={className}>
      {children}
    </a>
  ),
  useRouterState: ({ select }: any) => select({ location: { pathname: mockPath } }),
}));

let mockActiveWsName = "Fall 2026 Timetable";

vi.mock("@/services/scheduler/queries", () => ({
  activeWorkspaceQuery: {
    queryKey: ["activeWorkspace"],
    queryFn: () => Promise.resolve({
      status: "success",
      data: { id: "ws_fall2026", name: mockActiveWsName },
    }),
    initialData: () => ({
      status: "success",
      data: { id: "ws_fall2026", name: mockActiveWsName },
    }),
  },
}));

function renderSidebar(expanded = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <GlassSidebar expanded={expanded} onToggle={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

describe("Sidebar Active Indicator & Branding", () => {
  beforeEach(() => {
    mockPath = "/";
    mockActiveWsName = "Fall 2026 Timetable";
    vi.clearAllMocks();
  });

  describe("Application Branding & Header", () => {
    it("does not render any C logo or Cadence wordmark in the sidebar header", () => {
      renderSidebar(true);

      // Verify no "Cadence" text exists in the sidebar
      expect(screen.queryByText("Cadence")).not.toBeInTheDocument();

      // Verify no initial C logo box exists
      const links = screen.getAllByRole("link");
      const hasCLogo = links.some((l) => l.textContent === "C");
      expect(hasCLogo).toBe(false);
    });

    it("displays the active workspace name in the header when expanded", async () => {
      mockActiveWsName = "Spring 2027 Timetable";
      renderSidebar(true);

      expect(await screen.findByText("Spring 2027 Timetable")).toBeInTheDocument();
      expect(screen.getByLabelText("Active workspace: Spring 2027 Timetable")).toBeInTheDocument();
    });

    it("displays compact workspace indicator without C logo in collapsed mode", async () => {
      mockActiveWsName = "Engineering Faculty 2026";
      renderSidebar(false);

      expect(screen.queryByText("Cadence")).not.toBeInTheDocument();
      expect(screen.queryByText("C")).not.toBeInTheDocument();
      expect(await screen.findByLabelText("Active workspace: Engineering Faculty 2026")).toBeInTheDocument();
    });
  });

  describe("Active Indicator Alignment & Resources Submenu", () => {
    it("targets the active route item when on a primary route like Reports", () => {
      mockPath = "/reports";
      const { container } = renderSidebar(true);

      const reportsLink = container.querySelector('[data-nav-key="/reports"]');
      expect(reportsLink).toBeInTheDocument();
      expect(reportsLink?.getAttribute("aria-current")).toBe("page");
    });

    it("opening Resources does not change the active route indicator from Reports", () => {
      mockPath = "/reports";
      const { container } = renderSidebar(true);

      const resourcesBtn = container.querySelector('[data-nav-key="Resources"]');
      expect(resourcesBtn).toBeInTheDocument();

      // Click Resources button to open submenu
      fireEvent.click(resourcesBtn!);

      // Reports remains the active page
      const reportsLink = container.querySelector('[data-nav-key="/reports"]');
      expect(reportsLink?.getAttribute("aria-current")).toBe("page");
    });

    it("targets the child item when on Courses & Faculty and Resources is open", () => {
      mockPath = "/resources/courses-faculty";
      const { container } = renderSidebar(true);

      const childLink = container.querySelector('[data-nav-key="/resources/courses-faculty"]');
      expect(childLink).toBeInTheDocument();
      expect(childLink?.getAttribute("aria-current")).toBe("page");
    });

    it("targets the parent Resources group when on Courses & Faculty and Resources is collapsed", () => {
      mockPath = "/resources/courses-faculty";
      const { container } = renderSidebar(true);

      const resourcesBtn = container.querySelector('[data-nav-key="Resources"]');
      expect(resourcesBtn).toBeInTheDocument();

      // Click Resources to toggle it closed
      fireEvent.click(resourcesBtn!);

      // Resources button retains active styling when collapsed
      expect(resourcesBtn?.className).toContain("bg-foreground/[0.09]");
    });

    it("targets the parent Resources group in collapsed rail mode", () => {
      mockPath = "/resources/courses-faculty";
      const { container } = renderSidebar(false);

      const resourcesBtn = container.querySelector('[data-nav-key="Resources"]');
      expect(resourcesBtn).toBeInTheDocument();
      expect(resourcesBtn?.className).toContain("bg-foreground/[0.09]");
    });
  });
});
