import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MonthlyReportPanel } from "@/components/boss/monthly-report-panel";

const { rpc, useAuth } = vi.hoisted(() => ({ rpc: vi.fn(), useAuth: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/lib/auth-context", () => ({ useAuth }));
vi.mock("@/lib/business-day", () => ({ getBusinessDate: () => "2027-01-22" }));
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

type Fixture = {
  scope?: string[];
  profit?: number[];
  budget?: number[];
  slots?: number[];
  cards?: (number | null)[];
  unplanned?: Record<string, unknown[]>;
  frozenOffice?: number;
  closed?: Record<string, { snapshotBonus: number; overrideBonus?: number; frozenProfit?: number; snapshotIncome?: number; snapshotExpenses?: number }>;
  missingActuals?: string;
  costs?: boolean;
};

function mockReport({ scope, profit = profits, closed = {}, missingActuals, costs = false, budget, slots, cards, unplanned = {}, frozenOffice }: Fixture = {}) {
  rpc.mockImplementation((name, args) => {
    let data: unknown;
    if (name === "boss_monthly_report") {
      const reportDate = `${args._year}-${String(args._month).padStart(2, "0")}-20`;
      const allowed = casinos.filter((c) => args._casino_ids.includes(c.id) && (!scope || scope.includes(c.id)));
      data = {
        closed_days: [reportDate], closed_days_count: 20, office_bonus_snapshot_tzs: frozenOffice,
        per_casino: allowed.map((c) => ({
          casino_id: c.id, tables: profit[casinos.indexOf(c)], slots: 0, other: 0,
          estimated: budget?.[casinos.indexOf(c)] ?? (costs && c.id === "Arusha" ? 7e6 : 0),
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
        status: "closed", snapshot: {
          manager_bonus: saved.snapshotBonus, bonus_office_profit_before_bonuses: saved.frozenProfit,
          total_income: saved.snapshotIncome, expenses_actual: saved.snapshotExpenses,
          unplanned: { items: unplanned[args.p_casino_id] ?? [] },
        },
        manager_bonus_override: { new_amount: saved.overrideBonus },
      } : {
        status: "open", total_income: 999e6, expenses_actual: 0, manager_bonus: 99e6,
        unplanned: { items: unplanned[args.p_casino_id] ?? [] },
      };
    } else if (name === "fin_balance_snapshot" && args.p_casino_id !== missingActuals) {
      const index = casinos.findIndex((c) => c.id === args.p_casino_id);
      data = {
        incomes: { live_game: profit[index] - (slots?.[index] ?? 4e6), slots: slots?.[index] ?? 4e6,
          card_balance: cards ? cards[index] : 0, bar_income: 2e6, other: 3e6, tips_bonus: 900e6 },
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
      <MonthlyReportPanel casinos={casinos} accentFor={() => "gold"} year={2027} month={1} {...props} />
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
  it("omits Office once in open December 2026, including when viewed from January", async () => {
    showReport({ year: 2026, month: 12 });
    for (const layout of ["TV", "Desktop"]) {
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${layout}$`) }));
      expect(cells(await bonusRow("Bonus Managers"))).toEqual(["44 400 000", "14 400 000", "9 400 000", "3 900 000", "72 100 000"]);
      expect(screen.queryByText("Bonus Office")).toBeNull();
      expect(cells(totalRow("Extras Total")).at(-1)).toBe("72 100 000");
      expect(cells(totalRow("Balance after deductions")).at(-1)).toBe("872 900 000");
      expect(screen.getByText("Total", { selector: "tfoot td" }).closest("tr")?.lastElementChild).toHaveTextContent("872 900 000");
    }
  });

  it.each([3, 4])("keeps Office out of December 2026 with %i branches closed", async count => {
    const managers = [44.4e6, 14.4e6, 9.4e6, 3.9e6];
    const closed = Object.fromEntries(casinos.slice(0, count).map((c, i) => [
      c.id, { snapshotBonus: managers[i], frozenProfit: profits[i] },
    ]));
    mockReport({ closed, frozenOffice: count === 4 ? 39.15e6 : undefined });
    showReport({ year: 2026, month: 12 });
    expect(cells(await bonusRow("Bonus Managers"))).toEqual(["44 400 000", "14 400 000", "9 400 000", "3 900 000", "72 100 000"]);
    expect(screen.queryByText("Bonus Office")).toBeNull();
    expect(cells(totalRow("Extras Total")).at(-1)).toBe("72 100 000");
    expect(cells(totalRow("Balance after deductions")).at(-1)).toBe("872 900 000");
    expect(screen.getByText("Total", { selector: "tfoot td" }).closest("tr")?.lastElementChild).toHaveTextContent("872 900 000");
  });

  it("still deducts the saved Office bonus in closed January 2027", async () => {
    const closed = Object.fromEntries(casinos.map(c => [c.id, { snapshotBonus: 1e6, frozenProfit: 200e6 }]));
    mockReport({ closed, frozenOffice: 7e6 });
    showReport({ year: 2027, month: 1 });
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("7 000 000");
    expect(cells(totalRow("Balance after deductions")).at(-1)).toBe("934 000 000");
  });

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
      expect(cells(totalRow("Balance after deductions")).at(-1)).toBe("833 750 000");
      expect(cells(totalRow("Expected Profit")).at(-1)).toBe("1 353 500 000");
      expect(screen.getByText("Total", { selector: "tfoot td" }).closest("tr")?.lastElementChild).toHaveTextContent("833 750 000");
    }
    expect(rpc).toHaveBeenCalledWith("fin_balance_snapshot", {
      p_casino_id: "Arusha", p_period_start: "2027-01-01", p_period_end: "2027-01-22",
    });
  });

  it("keeps other display expenses and the per-city Extras Total separate", async () => {
    mockReport({ costs: true });
    showReport();
    const office = await bonusRow("Bonus Office");
    const manual = screen.getByText(/Manual extra/, { selector: "td" }).closest("tr")!;
    expect(office.className).toBe(manual.className);
    expect(office.lastElementChild?.className).toBe(manual.lastElementChild?.className);
    expect(cells(totalRow("Extras Total"))).toEqual(["Extras Total", "44 700 000", "14 400 000", "9 400 000", "3 900 000", "110 850 000"]);
    expect(cells(totalRow("Balance after deductions")).at(-1)).toBe("822 150 000");
    expect(cells(totalRow("Expected Profit")).at(-1)).toBe("1 341 900 000");
    expect(screen.getByText("Total", { selector: "tfoot td" }).closest("tr")?.lastElementChild).toHaveTextContent("822 150 000");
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
    expect(cells(totalRow("Balance after deductions")).at(-1)).toBe("781 800 000");
  });

  it("leaves the company bonus unavailable when current actuals are incomplete", async () => {
    mockReport({ missingActuals: "Mwanza" });
    showReport();
    expect(cells(await bonusRow("Bonus Managers"))[3]).toBe("—");
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("—");
  });

  it("preserves a closed manual override including zero, without a retroactive Office estimate", async () => {
    mockReport({ closed: { Arusha: { snapshotBonus: 3e6, overrideBonus: 0 }, Dodoma: { snapshotBonus: 5e6, overrideBonus: 7e6 } } });
    showReport({ year: 2026, month: 11 });
    expect(cells(await bonusRow("Bonus Managers"))).toEqual(["0", "7 000 000", "—", "—", "7 000 000"]);
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("—");
    expect(rpc.mock.calls.some(([name]) => name === "fin_balance_snapshot")).toBe(false);
  });
  it("uses Table and Slot, with signed Card Balance only in the company bonus", async () => {
    mockReport({
      profit: [168169448, 218230123, 227002142, 539793977],
      slots: [103522448, 77443123, 105580142, 469921477],
      cards: [-151949, 49260, 146140, -89140],
      budget: [186644400, 157580800, 120706500, 138258300],
    });
    showReport();
    expect(cells(await bonusRow("Bonus Managers"))).toEqual(["0", "0", "5 029 564", "34 553 568", "39 583 132"]);
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("12 648 000");
  });

  it("uses only the full plan even when posted Unplanned entries exist", async () => {
    const posting = { amount_tzs: 5e6, business_date: "2027-01-10", paid_business_date: "2027-01-11", paid: true, expense_id: "paid-unplanned" };
    mockReport({ budget: [10e6, 0, 0, 0], unplanned: { Arusha: [posting, posting, { ...posting, paid: false, expense_id: "unpaid" }] } });
    showReport();
    expect(cells(await bonusRow("Bonus Managers"))).toEqual(["43 400 000", "14 400 000", "9 400 000", "3 900 000", "71 100 000"]);
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("38 150 000");
  });

  it("shows a provisional mixed group using closed actuals and preserves the override", async () => {
    mockReport({
      closed: { Mbeya: { snapshotBonus: 5e6, overrideBonus: 0, frozenProfit: 100e6 } },
      unplanned: { Mbeya: [{ amount_tzs: 50e6, paid: true, wallet_tx_id: "standalone" }] },
    });
    showReport();
    const office = await bonusRow("Bonus Office");
    expect(within(office).getByText("Provisional")).toBeVisible();
    expect(cells(office).at(-1)).toBe("34 150 000");
    expect(cells(await bonusRow("Bonus Managers"))[2]).toBe("0");
  });

  it("keeps manager bonuses when Card Balance is missing for one branch", async () => {
    mockReport({ cards: [0, 0, null, 0] });
    showReport();
    expect(cells(await bonusRow("Bonus Managers"))[2]).toBe("9 400 000");
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("—");
  });

  it("does not use legacy total income for a mixed group without a saved Office basis", async () => {
    mockReport({ closed: { Mbeya: { snapshotBonus: 5e6, snapshotIncome: 140e6, snapshotExpenses: 40e6 } } });
    showReport();
    expect(cells(await bonusRow("Bonus Managers"))[2]).toBe("5 000 000");
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("—");
  });

  it("shows only a stored Office amount when all four branches have closed", async () => {
    const closed = Object.fromEntries(casinos.map((c) => [c.id, { snapshotBonus: 1e6, frozenProfit: 200e6 }]));
    mockReport({ closed, frozenOffice: 0 });
    showReport();
    expect(cells(await bonusRow("Bonus Office")).at(-1)).toBe("0");
    expect(cells(await bonusRow("Bonus Managers")).at(-1)).toBe("4 000 000");
  });

});
