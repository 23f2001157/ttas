import type { ReactNode } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DemoBadge } from "@/components/app/status";

export function DetailSheet({ open, onClose, title, subtitle, demo, children }: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string | undefined;
  entity?: string;
  demo?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-[420px] sm:max-w-[420px] p-0 flex flex-col h-full max-h-screen overflow-hidden">
        <div className="shrink-0 border-b border-border/40 p-6 pr-14 bg-surface-1/40 backdrop-blur-md">
          <SheetHeader className="text-left space-y-1.5">
            {demo && <DemoBadge className="w-fit" />}
            <SheetTitle>{title}</SheetTitle>
            {subtitle && <SheetDescription>{subtitle}</SheetDescription>}
          </SheetHeader>
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-label={`${title} details`}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-6 focus:outline-none focus-visible:ring-1 focus-visible:ring-silver/40"
        >
          <dl className="divide-y divide-border/20">{children}</dl>
        </div>
      </SheetContent>
    </Sheet>
  );
}
