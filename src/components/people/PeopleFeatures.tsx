import { useEffect, useState } from "react";
import { useCasino } from "@/lib/casino-context";
import { useAuth } from "@/lib/auth-context";
import { PEOPLE_BUILD_ENABLED, peopleRpc } from "./people-api";
import { StaffPresencePanel } from "./StaffPresencePanel";
import { StaffPresencePanel as PreviousStaffDesk } from "./legacy773/StaffPresencePanel";
import { CaseQueuePanel } from "./CaseQueuePanel";

type IncidentChoice = { id: string; incident_date: string; incident_time: string };
export function ReceptionStaffFeature({ unavailable, standalone = false }: { unavailable?: React.ReactNode; standalone?: boolean } = {}) {
  const { casinoId, user, roles } = useAuth();
  const { activeCasino } = useCasino();
  const Desk = activeCasino?.id === casinoId && activeCasino?.code === "ARU" ? StaffPresencePanel : PreviousStaffDesk;
  if (!PEOPLE_BUILD_ENABLED || !casinoId || !user || !roles.some(r => ["reception","manager","hr","super_admin"].includes(r))) return unavailable ?? null;
  return <Enabled key={casinoId + user.id} casinoId={casinoId} area="presence" fallback={unavailable} previous={<Desk casinoId={casinoId} standalone={standalone}/>}><StaffPresencePanel actual casinoId={casinoId} standalone={standalone} /></Enabled>;
}
export function DisciplinaryCasesFeature({ incidents, unavailable, embedded = false }: { incidents: IncidentChoice[]; unavailable?: React.ReactNode; embedded?: boolean }) {
  const { casinoId, user, roles } = useAuth();
  if (!PEOPLE_BUILD_ENABLED || !casinoId || !user || !roles.some(r => ["surveillance","manager","hr","super_admin"].includes(r))) return unavailable ?? null;
  return <Enabled key={casinoId + user.id} casinoId={casinoId} area="intake" fallback={unavailable}><CaseQueuePanel casinoId={casinoId} incidents={incidents} embedded={embedded} canRead={roles.some(r => ["manager","hr","super_admin"].includes(r))} /></Enabled>;
}
function Enabled({ casinoId, area, children, fallback, previous }: { previous?: React.ReactNode; casinoId: string; area: string; children: React.ReactNode; fallback?: React.ReactNode }) {
  const [access, setAccess] = useState<Record<string,boolean> | null>(null);
  useEffect(() => {
    let live = true;
    peopleRpc<Record<string,boolean>>("cms_people_capabilities", { p_casino: casinoId })
      .then(r => { if (live) setAccess(r??{}); }).catch(() => { if (live) setAccess({}); });
    return () => { live = false; };
  }, [casinoId, area]);
  if (!access) return null;
  if (access[area] !== true) return fallback ?? null;
  if (area === "presence" && access.staff_actual !== true) return previous ?? null;
  return children;
}
