import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { DisciplinaryCasesFeature, ReceptionStaffFeature } from "@/components/people/PeopleFeatures";
export function StaffPresencePage() {
  return <PageShell><PageHeader title="Staff Presence" subtitle="Planned shifts, explicit card actions and confirmed corrections" />
    <ReceptionStaffFeature unavailable={<p role="status">Staff attendance is unavailable for this location or role.</p>} />
  </PageShell>;
}
export function DisciplinaryCasesPage() {
  return <PageShell><PageHeader title="Disciplinary Cases" subtitle="Assigned manager inbox and independent HR review" />
    <p>CCTV and managers link source incidents from the existing Incidents journal. This screen reviews assigned matters and the HR policy.</p>
    <DisciplinaryCasesFeature incidents={[]} unavailable={<p role="status">Disciplinary cases are unavailable for this location or role.</p>} />
  </PageShell>;
}
