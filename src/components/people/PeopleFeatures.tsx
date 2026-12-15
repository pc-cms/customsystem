import {staffUiAtSite} from "@/components/hr/aruDirectory";
import { useEffect, useState } from "react";
import { useCasino } from "@/lib/casino-context";
import { StaffPresencePanel as PreviousStaffDesk } from "./legacy773/StaffPresencePanel";
import { useAuth } from "@/lib/auth-context";
import { PEOPLE_BUILD_ENABLED, peopleRpc } from "./people-api";
import { StaffPresencePanel } from "./StaffPresencePanel";
import { CaseQueuePanel } from "./CaseQueuePanel";

type IncidentChoice = { id: string; incident_date: string; incident_time: string };
export function ReceptionStaffFeature({ unavailable, standalone = false }: { unavailable?: React.ReactNode; standalone?: boolean } = {}) {
  const { casinoId, user, roles } = useAuth();
  const { activeCasino } = useCasino();
  // Presentation only. The existing server still checks role and location for each operation.
  const Desk = staffUiAtSite(activeCasino,casinoId) ? StaffPresencePanel : PreviousStaffDesk;
  if (!PEOPLE_BUILD_ENABLED || !casinoId || !user || !roles.some(r => ["reception","manager","hr","super_admin"].includes(r))) return unavailable ?? null;
  return <Enabled key={casinoId + user.id} casinoId={casinoId} area="presence" fallback={unavailable} pilot={<StaffPresencePanel actual casinoId={casinoId} standalone={standalone} />}><Desk casinoId={casinoId} standalone={standalone} /></Enabled>;
}
export function DisciplinaryCasesFeature({ incidents, unavailable, embedded = false }: { incidents: IncidentChoice[]; unavailable?: React.ReactNode; embedded?: boolean }) {
  const { casinoId, user, roles } = useAuth();
  if (!PEOPLE_BUILD_ENABLED || !casinoId || !user || !roles.some(r => ["surveillance","manager","hr","super_admin"].includes(r))) return unavailable ?? null;
  return <Enabled key={casinoId + user.id} casinoId={casinoId} area="intake" fallback={unavailable}><CaseQueuePanel casinoId={casinoId} incidents={incidents} embedded={embedded} canRead={roles.some(r => ["manager","hr","super_admin"].includes(r))} /></Enabled>;
}
function Enabled({ casinoId, area, children, fallback, pilot }: { casinoId: string; area: string; children: React.ReactNode; fallback?: React.ReactNode; pilot?:React.ReactNode }) {
  const [actual,setActual]=useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    peopleRpc<Record<string,boolean>>("cms_people_capabilities", { p_casino: casinoId })
      .then(r => { if (live) {setActual(!!r.staff_actual);setEnabled(r[area] === true);} }).catch(() => { if (live) setEnabled(false); });
    return () => { live = false; };
  }, [casinoId, area]);
  return enabled === true ? actual&&pilot?pilot:children : enabled === false ? fallback ?? null : null;
}
