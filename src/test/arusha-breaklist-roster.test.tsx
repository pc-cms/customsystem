import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import BreaklistGrid from "@/components/pit/BreaklistGrid";

const { fixture } = vi.hoisted(() => {
  const employee = (id: string, name: string, position: string, is_pit_boss = false) =>
    ({ id, name, position, is_active: true, category: position === "Inspector" ? "inspector" : "dealer", is_pit_boss, photo_url: null as string|null });
  return {
    fixture: {
      casinoCode: "ARU",
      dealers: [
        employee("training", "Training inspector", "Inspector"),
        employee("boss-title", "Pit boss by title", " pit boss "),
        employee("boss-flag", "Pit boss by flag", "Dealer", true),
        employee("dealer", "Working dealer", "Dealer"),
        employee("inspector", "Working inspector", "Inspector"),
        employee("absent", "Absent dealer", "Dealer"),
        employee("off", "Off dealer", "Dealer"),
      ],
      rota: [
        { dealer_id: "training", shift: " t " },
        { dealer_id: "boss-title", shift: "M" },
        { dealer_id: "boss-flag", shift: "M" },
        { dealer_id: "dealer", shift: "M" },
        { dealer_id: "inspector", shift: "N" },
        { dealer_id: "absent", shift: "M" },
        { dealer_id: "off", shift: "O" },
      ],
    },
  };
});

vi.mock("@/lib/casino-context", () => ({
  useCasino: () => ({ activeCasinoId: fixture.casinoCode, activeCasino: { code: fixture.casinoCode } }),
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ roles: ["pit"], isManager: false }) }));
vi.mock("@/hooks/use-casino-data", () => {
  const mutation = () => ({ mutate: vi.fn() });
  return {
    useDealers: () => ({ data: fixture.dealers }),
    usePitRotaRange: () => ({ data: fixture.rota }),
    useDealerAttendance: () => ({ data: [{ dealer_id: "absent", value: "A" }] }),
    useBreaklistData: () => ({
      data: [{ dealer_id: "inspector", time_slot: "18:00", role: "ARi", table_id: "table1" }],
    }),
    useGamingTables: () => ({ data: [{ id: "table1", name: "American Roulette", status: "open" }] }),
    useSetBreaklistCell: mutation,
    useLockBreaklistCell: mutation,
    useClearBreaklistCell: mutation,
    useSetDealerAttendance: mutation,
  };
});
vi.mock("@/hooks/use-shift-codes", () => ({
  useShiftCodes: () => ({ data: [] }),
  sortShiftsByTime: (codes: string[]) => codes,
}));
vi.mock("@/hooks/use-table-lifecycle", () => ({
  useCasinoInfo: () => ({ data: { name: "Test casino", shift_end: "06:00" } }),
}));
vi.mock("@/hooks/use-live-start", () => ({ useLiveStart: () => ({ startHour: 18 }) }));
vi.mock("@/hooks/use-business-day-closure", () => ({
  useEffectiveBusinessDate: () => ({ data: "2026-12-23" }),
}));
vi.mock("@/hooks/use-staff-warnings", () => ({
  useUpsertWarningCommentByKey: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/use-scroll-memory", () => ({
  useScrollMemory: () => ({ ref: { current: null }, onScroll: () => {}, hasSaved: false }),
}));

vi.mock("@/components/SignedImage",()=>({SignedImage:({alt}:{alt:string})=><img src="/synthetic.jpg" alt={alt}/> }));
afterEach(()=>{
  cleanup();
  fixture.dealers.forEach(d=>d.photo_url=null);
  fixture.dealers.find(d=>d.id==="dealer")!.position="Dealer";
  fixture.dealers.find(d=>d.id==="inspector")!.category="inspector";
});

function renderBreaklist(casinoCode: string, reportView = false) {
  fixture.casinoCode = casinoCode;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <BreaklistGrid date="2026-12-23" reportView={reportView} />
    </QueryClientProvider>,
  );
}

describe("PIT Break List Arusha", () => {
  it.each([["ARU",false,"I","T"],["DOD",false,"D","D"],["MBY",false,"D","D"],["MWZ",false,"D","D"],["ARU",true,"D","D"]] as const)(
    "uses the saved position only for live Arusha category display: %s report %s",
    (site,report,inspectorLabel,traineeLabel)=>{
      // The shared dealer mapper defaults a missing category to dealer.
      fixture.dealers.find(d=>d.id==="inspector")!.category="dealer";
      fixture.dealers.find(d=>d.id==="dealer")!.position="Trainee";
      renderBreaklist(site,report);
      const inspector=screen.getByTitle("Working inspector").closest("tr")!;
      const trainee=screen.getByTitle("Working dealer").closest("tr")!;
      expect(within(inspector).getByText(inspectorLabel,{exact:true})).toBeInTheDocument();
      expect(within(trainee).getByText(traineeLabel,{exact:true})).toBeInTheDocument();
      expect(within(inspector).getByTitle("ARi @ American Roulette")).toBeInTheDocument();
    },
  );
  it("shows the scoped employee photo beside the eligible dealer without changing the roster",()=>{
    fixture.dealers.find(d=>d.id==="dealer")!.photo_url="dealer/portrait.jpg";
    fixture.dealers.find(d=>d.id==="training")!.photo_url="training/portrait.jpg";
    renderBreaklist("ARU");
    const row=screen.getByTitle("Working dealer").closest("tr")!;
    expect(within(row).getByRole("img",{name:"Working dealer"})).toBeInTheDocument();
    expect(within(row).getByLabelText("Photo preview for Working dealer")).toBeInTheDocument();
    expect(screen.queryByRole("img",{name:"Training inspector"})).toBeNull();
    expect(screen.queryByRole("figure")).toBeNull();
  });
  it("excludes T Training, Pit Boss by profile or flag, and keeps regular shifts and table roles", () => {
    renderBreaklist("ARU");
    for (const name of ["Training inspector", "Pit boss by title", "Pit boss by flag", "Absent dealer", "Off dealer"]) {
      expect(screen.queryByTitle(name)).not.toBeInTheDocument();
    }
    expect(screen.getByTitle("Working dealer")).toHaveTextContent(/^Working d$/);
    expect(screen.getByTitle("Working inspector")).toHaveTextContent(/^Working i$/);
    const inspector = screen.getByTitle("Working inspector").closest("tr")!;
    expect(within(inspector).getByText("I")).toBeInTheDocument();
    expect(within(inspector).getByTitle("ARi @ American Roulette")).toBeInTheDocument();
  });

  it.each([["DOD", false], ["MBY", false], ["MWZ", false], ["ARU", true]] as const)(
    "keeps the existing roster at %s with report view %s",
    (casinoCode, reportView) => {
      renderBreaklist(casinoCode, reportView);
      expect(screen.getByTitle("Training inspector")).toBeInTheDocument();
      expect(screen.getByTitle("Pit boss by title")).toBeInTheDocument();
      expect(screen.queryByTitle("Pit boss by flag")).not.toBeInTheDocument();
    },
  );
});
