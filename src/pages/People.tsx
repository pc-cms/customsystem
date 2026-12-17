import { useInRouterContext, useSearchParams } from "react-router-dom";
import { StaffView } from "@/components/hr/staff-view";
import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { DisciplinaryCasesFeature, ReceptionStaffFeature } from "@/components/people/PeopleFeatures";
function RouteView({ children }: { children: React.ReactNode }) {
  return useInRouterContext() ? <Routed>{children}</Routed> : <>{children}</>;
}
function Routed({ children }: { children: React.ReactNode }) {
  const [params, set] = useSearchParams();
  return (
    <StaffView.Provider
      value={{
        view: params.get("view") || "",
        change: (view) => {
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
export function StaffPresencePage() {
  return (
    <RouteView>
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
