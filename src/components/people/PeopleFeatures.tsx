import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { PEOPLE_BUILD_ENABLED, peopleRpc } from "./people-api";
import { StaffPresencePanel } from "./StaffPresencePanel";
import { StaffCardPanel } from "./StaffCardPanel";
import { StaffCorrectionPanel } from "./StaffCorrectionPanel";
import { CaseQueuePanel } from "./CaseQueuePanel";

type IncidentChoice = { id: string; incident_date: string; incident_time: string };
export function ReceptionStaffFeature() {
  const { casinoId, user, roles } = useAuth();
  if (!PEOPLE_BUILD_ENABLED || !casinoId || !user || !roles.some(r => ["reception","manager","hr","super_admin"].includes(r))) return null;
  return <Enabled key={casinoId + user.id} casinoId={casinoId} area="presence"><StaffPresencePanel casinoId={casinoId} /><StaffCorrectionPanel casinoId={casinoId}/>{roles.some(r=>["manager","hr","super_admin"].includes(r))&&<StaffCardPanel casinoId={casinoId}/>}</Enabled>;
}
export function DisciplinaryCasesFeature({ incidents }: { incidents: IncidentChoice[] }) {
  const { casinoId, user, roles } = useAuth();
  if (!PEOPLE_BUILD_ENABLED || !casinoId || !user || !roles.some(r => ["surveillance","manager","hr","super_admin"].includes(r))) return null;
  return <Enabled key={casinoId + user.id} casinoId={casinoId} area="intake"><CaseQueuePanel casinoId={casinoId} incidents={incidents} canRead={roles.some(r => ["manager","hr","super_admin"].includes(r))} /></Enabled>;
}
function Enabled({ casinoId, area, children }: { casinoId: string; area: string; children: React.ReactNode }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    peopleRpc<Record<string,boolean>>("cms_people_capabilities", { p_casino: casinoId })
      .then(r => { if (live) setEnabled(r[area] === true); }).catch(() => { if (live) setEnabled(false); });
    return () => { live = false; };
  }, [casinoId, area]);
  return enabled ? children : null;
}
