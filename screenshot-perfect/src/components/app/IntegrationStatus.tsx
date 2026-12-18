import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FlaskConical, Loader2, PlugZap, Unplug } from "lucide-react";
import { statusQuery } from "@/services/scheduler/queries";

export function IntegrationStatusPill() {
  const { data, isLoading } = useQuery(statusQuery);
  let icon = <Loader2 className="size-3.5 animate-spin" />;
  let label = "Checking";
  let tone = "text-muted-foreground";
  if (!isLoading && data) {
    if (data.status === "success" && data.data.mode === "demo") { icon = <FlaskConical className="size-3.5" />; label = "Demo mode"; tone = "text-warn"; }
    else if (data.status === "success" && data.data.connected) { icon = <PlugZap className="size-3.5" />; label = "Connected"; tone = "text-ok"; }
    else { icon = <Unplug className="size-3.5" />; label = "Not connected"; tone = "text-muted-foreground"; }
  }
  return (
    <Link
      to="/settings"
      aria-label={`Scheduler status: ${label}. Open settings`}
      className={`inline-flex h-8 items-center gap-1.5 rounded-full border bg-surface-2/70 px-3 text-[11.5px] font-medium hover:bg-surface-3 ${tone}`}
    >
      {icon}<span className="hidden sm:inline">{label}</span>
    </Link>
  );
}
