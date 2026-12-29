import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { useMyModulePermissions } from "@/hooks/use-module-permissions";
import { peopleRpc } from "@/components/people/people-api";

type AceStatus = { observed: string | null; machines: number; operational: number };

export function AceCollectorStatus() {
  const { user, roles } = useAuth();
  const { activeCasino } = useCasino();
  const { data: permissions } = useMyModulePermissions();
  const enabled = !!user && activeCasino?.code === "ARU" &&
    ((roles.includes("surveillance") && !!permissions?.has("cctv_dashboard")) ||
      (roles.includes("manager") && !!permissions?.has("dashboard")));
  const status = useQuery({
    queryKey: ["ace-collector-status", activeCasino?.id, user?.id, roles],
    queryFn: () => peopleRpc<AceStatus>("cms_camera_ace_status", { p_casino: activeCasino?.id }),
    enabled,
    retry: false,
    gcTime: 0,
    meta: { persist: false },
    refetchInterval: 60_000,
  });

  if (!enabled) return null;
  const data = status.data;
  const reading = status.isError ? "Unavailable" : status.isPending ? "Loading…" :
    !data?.observed ? "No readings today" :
    data.machines ? `${data.operational} operational / ${data.machines} reporting` : "Last known";
  const time = data?.observed && !status.isError
    ? new Date(data.observed).toLocaleTimeString("en-GB", { timeZone: "Africa/Dar_es_Salaam", hour: "2-digit", minute: "2-digit" })
    : null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-card px-3 py-2 text-xs" role="status">
      <strong>ACE Collector</strong>
      <span>{reading}</span>
      {time && <span className="text-muted-foreground">· {time} EAT</span>}
    </div>
  );
}