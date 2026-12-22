import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MonthlyReportPanel } from "@/components/boss/monthly-report-panel";

const { rpc, useAuth } = vi.hoisted(() => ({ rpc: vi.fn(), useAuth: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/lib/auth-context", () => ({ useAuth }));
vi.mock("@/lib/business-day", () => ({ getBusinessDate: () => "2026-12-22" }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/use-boss-report-extras", () => ({
  useBossReportExtras: () => ({}), useUpsertBossReportExtra: () => ({}), useDeleteBossReportExtra: () => ({}),
}));
vi.mock("@/hooks/use-boss-final-rows", () => ({
  useBossFinalRows: () => ({}), useSetFinalCollection: () => ({}), visibleTransactions: () => 0,
}));
vi.mock("@/components/boss/UnplannedExpensesDialog", () => ({ UnplannedExpensesDialog: () => null }));

const casinos = ["Arusha", "Dodoma", "Mbeya", "Mwanza"].map((name) => ({ id: name, name, slug: name.toLowerCase() }));
const profits = [500e6, 200e6, 150e6, 95e6];
const reportDate = "2026-12-20";

type Fixture = {
  scope?: string[];
  profit?: number[];
  closed?: Record<string, { snapshotBonus: number; overrideBonus: number }>;
  missingActuals?: string;
  costs?: boolean;
};

function mockReport({ scope, profit = profits, closed = {}, missingActuals, costs = false }: Fixture = {}) {
  rpc.mockImplementation((name, args) => {
    let data: unknown;
    if (name === "boss_monthly_report") {
      const allowed = casinos.filter((c) => args._casino_ids.includes(c.id) && (!scope || scope.includes(c.id)));
      data = {
        closed_days: [reportDate], closed_days_count: 20,
        per_casino: allowed.map((c) => ({
          casino_id: c.id, tables: profit[casinos.indexOf(c)], slots: 0, other: 0,
          estimated: costs && c.id === "Arusha" ? 7e6 : 0,
          collection: costs && c.id === "Arusha" ? 2e6 : 0,
          capex: costs && c.id === "Arusha" ? 3e6 : 0,
          manager_bonus: closed[c.id]?.snapshotBonus ?? null,
        })),
        daily: allowed.map((c) => ({ casino_id: c.id, date: reportDate, result: profit[casinos.indexOf(c)] })),
        daily_collection: costs ? [{ date: reportDate, collection: 2e6 }] : [],
        extras: costs ? [{ casino_id: "Arusha", label: "Manual extra", amount: 1e6 }] : [],
      };
    } else if (name === "fin_month_finance") {
      const saved = closed[args.p_casino_id];
      data = saved ? {
        status: "closed", snapshot: { manager_bonus: saved.snapshotBonus },
        manager_bonus_override: { new_amount: saved.overrideBonus },
      } : {
        status: "open", total_income: 999e6, expenses_actual: 0, manager_bonus: 99e6,
      };
    } else if (name === "fin_balance_snapshot" && args.p_casino_id !== missingActuals) {
      const index = casinos.findIndex((c) => c.id === args.p_casino_id);
      data = {
        incomes: { live_game: profit[index] - 3e6, slots: 4e6, bar_income: 2e6, other: 3e6, tips_bonus: 900e6 },
        expenses_total: 6e6,
        collections_total: 250e6,
      };
    }
    const result = { data, error: null };
    const request = { setHeader: vi.fn().mockReturnThis(), abortSignal: vi.fn().mockResolvedValue(result) };
    return request;
  });
}

function showReport(props: Partial<ComponentProps<typeof MonthlyReportPanel>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MonthlyReportPanel casinos={casinos} accentFor={() => "gold"} year={2026} month={12} {...props} />
    </QueryClientProvider>,
  );
}

const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent);
const bonusRow = async (name: string) => (await screen.findByRole("rowheader", { name: new RegExp(`^${name}`) })).closest("tr")!;
const totalRow = (label: string) => screen.getByText(label, { exact: true }).closest("tr")!;

beforeEach(() => {
  localStorage.clear();
  useAuth.mockReturnValue({ user: { id: "test-boss" }, session: { access_token: "synthetic" }, casinoId: null, roles: ["boss"] });
  mockReport();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Boss TV Company Report", () => {
  it("shows the full labels in TV and Desktop, with Office only in Total and each bonus deducted once", async () => {
    localStorage.setItem("cms.boss-report-view", "tv");
    showReport();
    for (const layout of ["TV", "Desktop"]) {
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${layout}$`) }));
      const managers = await bonusRow("Bonus Managers");
      const office = await bonusRow("Bonus Office");
      for (const row of [managers, office]) {
        expect(row.className).toBe("border-t border-white/5 text-[0.9em]");
        expect(within(row).getByRole("rowheader")).toHaveClass("font-normal", "text-muted-foreground");
        expect(within(row).getAllByRole("cell").at(-1)).toHaveClass("opacity-70", "text-foreground/90");
      }
      expect(within(office).getByRole("rowheader")).not.toHaveClass("truncate");
      expect(cells(managers)).toEqual(["44 400 000", "14 400 000", "9 400 000", "3 900 000", "72 100 000"]);
      expect(cells(office)).toEqual(["—", "—", "—", "—", "39 150 000"]);
      expect(cells(totalRow("Extras Total")).at(-1)).toBe("111 250 000");
      expect(cells(totalRow("Balance (current month)")).at(-1)).toBe("833 750 000");
      expect(cells(totalRow("Expected Profit")).at(-1)).toBe("1 353 500 000");
      expect(screen.getByText("Total", { selector: "tfoot td" }).closest("tr")?.lastElementChild).toHaveTextContent("833 750 000");
    }
    expect(rpc).toHaveBeenCalledWith("fin_balance_snapshot", {
      p_casino_id: "Arusha", p_period_start: "2026-12-01", p_period_end: "2026-12-22",
    });
  });

  it("keeps other display expenses and the per-city Extras Total separate", async () => {
    mockReport({ costs: true });
    showReport();
    const office = await bonusRow("Bonus Office");
    const manual = screen.getByText(/Manual extra/, { selector: "td" }).closest("tr")!;
    expect(office.className).toBe(manual.className);
    expect(office.lastElementChild?.className).toBe(manual.lastElementChild?.className);
    expect(cells(totalRow("Extras Total"))).toEqual(["Extras Total", "45 400 000", "14 400 000", "9 400 000", "3 900 000", "112 250 000"]);
    expect(cells(totalRow("Balance (current month)")).at(-1)).toBe("820 750 000");
    expect(cells(totalRow("Expected Profit")).at(-1)).toBe("1 340 500 000");
    expect(screen.getByText("Total", { selector: "tfoot td" }).closest("tr")?.lastElementChild).toHaveTextContent("820 750 000");
  });

  it("keeps rows visible when losses yield legitimate zero bonuses", async () => {
    mockReport({ profit: [-20e6, 5e6, 0, 0] });
    showReport();
    expect(cells(await bonusRow("Bonus Managers"))).toEqual(["0", "0", "0", "0", "0"]);
    expect(cells(await bonusRow("Bonus Office"))).toEqual(["—", "—", "—", "—", "0"]);
  });

  it("does not read Office inputs for an unauthorized city or deduct a partial-company bonus", async () => {
    mockReport({ scope: ["Arusha", "Dodoma", "Mbeya"] });
    showReport();
    expect(cells(await bonusRow("Bonus Office"))).toEqual(["—", "—", "—", "—", "—"]);
    expect(cells(await bonusRow("Bonus Managers"))).toEqual(["44 400 000", "14 400 000", "9 400 000", "—", "68 200 000"]);
    expect(cells(totalRow("Extras Total")).at(-1)).toBe("68 200 000");
    expect(rpc.mock.calls.some(([, args]) => args.p_casino_id === "Mwanza")).toBe(false);
  });

  it("does not pool a three-city filter even if the three reach the full-company threshold", async () => {
    showReport({ casinos: casinos.slice(0, 3) });
    expect(cells(await bonusRow("Bonus Office"))).toEqual(["—", "—", "—", "—"]);
    expect(cells(totalRow("Balance (current month)")).at(-1)).toBe("781 800 000");
  });

  it("leaves the company bonus unavailable when current actuals are incomplete", async () => {
    mockReport({ missingActuals: "Mwanza" });
    showReport();
    expect(cells(await bonusRow("Bonus Managers"))[3]).toBe("—");
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("—");
  });

  it("preserves a closed manual override including zero, without a retroactive Office estimate", async () => {
    mockReport({ closed: { Arusha: { snapshotBonus: 3e6, overrideBonus: 0 }, Dodoma: { snapshotBonus: 5e6, overrideBonus: 7e6 } } });
    showReport({ month: 11 });
    expect(cells(await bonusRow("Bonus Managers"))).toEqual(["0", "7 000 000", "—", "—", "7 000 000"]);
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("—");
    expect(rpc.mock.calls.some(([name]) => name === "fin_balance_snapshot")).toBe(false);
  });
});
