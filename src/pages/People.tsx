import { Navigate, useInRouterContext, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { StaffCorrectionsFeature } from "@/components/people/StaffCorrectionsPage";
import { StaffView } from "@/components/hr/staff-view";
import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { DisciplinaryCasesFeature, ReceptionStaffFeature } from "@/components/people/PeopleFeatures";
const CORRECTIONS = "/people/staff/corrections";
function RouteView({ children, corrections = false }: { children: React.ReactNode; corrections?: boolean }) {
  return useInRouterContext() ? <Routed corrections={corrections}>{children}</Routed> : <>{children}</>;
}
function Routed({ children, corrections }: { children: React.ReactNode; corrections: boolean }) {
  const [params, set] = useSearchParams();
  const navigate = useNavigate();
  const { casinoId } = useAuth();
  const { activeCasino } = useCasino();
  // Corrections have their own page wherever the staff workspace is on.
  const page = corrections && !!casinoId && activeCasino?.id===casinoId;
  if (page && params.get("view") === "confirmations") return <Navigate to={CORRECTIONS} replace />;
  return (
    <StaffView.Provider
      value={{
        view: params.get("view") || "",
        change: (view) => {
          if (page && view === "confirmations") return navigate(CORRECTIONS);
          const next = new URLSearchParams(params);
          if (view === "desk" || view === "cases") next.delete("view");
          else next.set("view", view);
          set(next);
        },
      }}
    >
      {children}
    </StaffView.Provider>
  );
}
export function StaffCorrectionsPage() {
  return (
    <PageShell>
      <StaffCorrectionsFeature
        unavailable={
          <>
            <PageHeader title="Attendance corrections" />
            <p role="status">Staff attendance is unavailable for this location or role.</p>
          </>
        }
      />
    </PageShell>
  );
}
export function StaffPresencePage() {
  return (
    <RouteView corrections>
      <PageShell>
        <ReceptionStaffFeature
          standalone
          unavailable={
            <>
              <PageHeader title="Staff Check-in" />
              <p role="status">Staff attendance is unavailable for this location or role.</p>
            </>
          }
        />
      </PageShell>
    </RouteView>
  );
}
export function DisciplinaryCasesPage() {
  const { activeCasino } = useCasino();
  const { casinoId, roles } = useAuth();
  const [params] = useSearchParams();
  const view = params.get("view");
  if (activeCasino?.code === "ARU" && activeCasino.id === casinoId &&
    roles.some(role=>["surveillance","manager","hr","super_admin"].includes(role))) {
    if (view === "hr") return <Navigate to="/incidents?cctv=HR" replace />;
    if (view === "inbox") return <Navigate to="/incidents?cctv=History" replace />;
  }
  return (
    <RouteView>
      <PageShell className="space-y-0">
        <h1 className="sr-only">Disciplinary Cases</h1>
        <DisciplinaryCasesFeature
          incidents={[]}
          unavailable={<p role="status">Disciplinary cases are unavailable for this location or role.</p>}
        />
      </PageShell>
    </RouteView>
  );
}
