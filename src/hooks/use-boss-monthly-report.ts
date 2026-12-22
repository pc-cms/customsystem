/**
 * useBossMonthlyReport — monthly financial rollup across selected casinos.
 *
 * Casino scope and the existing report come from `boss_monthly_report`.
 *
 * Sources:
 *   - Result (Live+Slots):   fin_day_closing.tables_result + slots_result,
 *                            CLOSED business days only (business_day_closures).
 *                            NOTE: the Day Closings padlock (fin_day_closing.locked_at)
 *                            is NEVER a condition here — a closed day always counts.
 *                            `close_business_day` seeds the fin_day_closing row for
 *                            every closed day so no casino can fall out of the report.
 *   - Slots:                 slots_result − players_card_balance (cash desk win minus money on the cards)
 *   - Players Card Balance:  kept in data but no longer shown as a separate Boss report row
 *   - Other incomes:         fin_other_incomes.amount * fx_rate (→ TZS)
 *   - Collection:            expenses in fin_categories.group_code = 'collections'
 *                            EXCLUDING the CAPEX category, plus Office → Collections
 *                            entries (fin_other_incomes.source = 'collection').
 *                            Same rule as the Office Monthly Report.
 *   - CAPEX:                  the CAPEX category of the same group, shown separately
 *   - Estimated Expenses:    fin_budget.planned_amount converted with dated FX
 *   - Extra Expenses:        boss_report_extras (manual per casino / month)
 *   - Bonuses:               current actual income less full budget and posted extras, or closed snapshots.
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getBusinessDate } from "@/lib/business-day";
import { useAuth } from "@/lib/auth-context";
import { forecastCostBase } from "@/lib/finance-formulas";
import { BOSS_BONUS_POLICY_START, bossManagerBonus, bossOfficeBonus, postedBossUnplanned, type BossBonusInput } from "@/lib/boss-manager-bonus";

export type CasinoRef = { id: string; name: string; slug: string | null };

export type DailyRow = {
  date: string; // YYYY-MM-DD
  perCasino: Record<string, number>; // casino_id -> Live+Slots result
  jcResult: number;                  // sum across all
  collection: number;                // sum across all
  balance: number;                   // running (JC - Collection - fixed costs)
  closed: boolean;                   // whether any casino closed this business day
};

export type ExtraBucket = {
  key: string;
  label: string;
  perCasino: Record<string, number | null>;
  total: number | null;
  editable?: boolean;
  hint?: string;
  statusLabel?: string;
};

export type Summary = {
  estimated:  Record<string, number>; // per casino
  result:     Record<string, number>;
  tables:     Record<string, number>;
  slots:      Record<string, number>;
  /** Players Card Balance (latest entry of the month), informational only. */
  playersCards: Record<string, number>;
  other:      Record<string, number>;
  collection: Record<string, number>;
  capex:      Record<string, number>;
  extras:     ExtraBucket[];
  extrasTotal: Record<string, number>;
  managerBonus: Record<string, number | null>;
  officeBonus: number | null;
  totals: {
    estimated: number; result: number; other: number; collection: number; capex: number;
    tables: number; slots: number; playersCards: number;
    extras: number; managerBonus: number | null;
    expectedProfit: number; balance: number; total: number; dailyBalance: number;
    daysElapsed: number; daysInMonth: number; forecastResult: number;
  };
};

export type BossMonthlyReport = {
  summary: Summary;
  daily: DailyRow[];
  monthStart: string;
  today: string;
  year: number;
  month: number;
};

const enumerateDays = (fromISO: string, toISO: string): string[] => {
  const out: string[] = [];
  const start = new Date(fromISO);
  const end = new Date(toISO);
  for (const d = start; d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
};

type RpcPayload = {
  from: string;
  to: string;
  closed_days: string[];
  closed_days_count: number;
  office_bonus_snapshot_tzs?: number | null;
  per_casino: Array<{
    casino_id: string; tables: number; slots: number; players_cards: number;
    other: number; collection: number; capex?: number; estimated: number;
    manager_bonus?: number | null;
  }>;
  daily: Array<{ date: string; casino_id: string; result: number }>;
  daily_collection: Array<{ date: string; collection: number }>;
  extras: Array<{ casino_id: string; label: string; amount: number; sort_order: number }>;
};

type BonusPeriod = {
  year: number;
  month: number;
  from: string;
  end: string;
  actualsThrough: string | null;
};

const readAmount = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

async function readBonusInput(
  casino: CasinoRef,
  scoped: RpcPayload["per_casino"][number],
  period: BonusPeriod,
  accessToken: string,
  signal: AbortSignal,
): Promise<BossBonusInput | null> {
  const savedBonus = readAmount(scoped.manager_bonus);
  // An Office close and an override can both occur while this report is open.
  // Ask Office for the latest state instead of inferring closure from a nonzero bonus.
  const monthRequest = supabase.rpc("fin_month_finance", {
    p_casino_id: casino.id, p_year: period.year, p_month: period.month,
  }).setHeader("Authorization", `Bearer ${accessToken}`).abortSignal(signal);
  const actualsRequest = period.actualsThrough && savedBonus === null
    ? supabase.rpc("fin_balance_snapshot", {
        p_casino_id: casino.id, p_period_start: period.from, p_period_end: period.actualsThrough,
      }).setHeader("Authorization", `Bearer ${accessToken}`).abortSignal(signal)
    : null;
  const [finance, actuals] = await Promise.all([monthRequest, actualsRequest]);
  if (finance.error || !finance.data || typeof finance.data !== "object" || Array.isArray(finance.data)) {
    return savedBonus === null ? null : { slug: casino.slug, closed: true, profit_before_bonuses: null, saved_manager_bonus: savedBonus };
  }

  type RegisteredExpenses = { items?: Parameters<typeof postedBossUnplanned>[0] };
  const monthData = finance.data as {
    status?: unknown;
    unplanned?: RegisteredExpenses;
    manager_bonus_override?: { new_amount?: unknown } | null;
    snapshot?: {
      manager_bonus?: unknown;
      bonus_profit_before_bonuses?: unknown;
      total_income?: unknown;
      expenses_actual?: unknown;
      unplanned?: RegisteredExpenses;
    } | null;
  };
  if (monthData.status === "closed") {
    const frozen = monthData.snapshot;
    let profit = readAmount(frozen?.bonus_profit_before_bonuses);
    if (profit === null && period.actualsThrough) {
      // A legacy close in a mixed group still supplies its recorded actuals.
      // This basis is only provisional; it never replaces an approved manager bonus.
      const income = readAmount(frozen?.total_income);
      const expenses = readAmount(frozen?.expenses_actual);
      const items = frozen?.unplanned?.items;
      const extras = Array.isArray(items) ? postedBossUnplanned(items, period.from, period.end, true) : null;
      if (income !== null && expenses !== null && extras !== null) profit = income - expenses - extras;
    }
    return {
      slug: casino.slug, closed: true, profit_before_bonuses: profit,
      saved_manager_bonus: readAmount(monthData.manager_bonus_override?.new_amount)
        ?? readAmount(frozen?.manager_bonus) ?? savedBonus,
    };
  }
  if (monthData.status !== "open") return null;

  let profit: number | null = null;
  const estimated = readAmount(scoped.estimated);
  const registered = monthData.unplanned?.items;
  if (actuals?.data && !actuals.error && period.actualsThrough && estimated !== null && Array.isArray(registered)) {
    const snapshot = actuals.data as {
      incomes?: Partial<Record<"live_game" | "slots" | "bar_income" | "other", number>>;
    };
    // Same income components as fin_month_finance, bounded by the EAT business date.
    const incomeParts = [snapshot.incomes?.live_game, snapshot.incomes?.slots, snapshot.incomes?.bar_income, snapshot.incomes?.other].map(readAmount);
    // The report's Estimated Expenses already carry forward the full monthly plan.
    // Approved actual expenses in budget lines are not a second deduction.
    const unplannedTotal = postedBossUnplanned(registered, period.from, period.actualsThrough, false);
    if (unplannedTotal !== null && incomeParts.every((part): part is number => part !== null)) {
      const costs = forecastCostBase({ budget: estimated, unplannedTotal, liabilitiesClosing: 0 });
      profit = incomeParts.reduce((total, part) => total + part, 0) - costs;
    }
  }
  return { slug: casino.slug, closed: false, profit_before_bonuses: profit, saved_manager_bonus: null };
}

async function readCompanyReport(
  casinos: CasinoRef[], period: BonusPeriod, accessToken: string, signal: AbortSignal,
): Promise<{ payload: RpcPayload; bonusInputs: Map<string, BossBonusInput> }> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 25_000);
  try {
    // Reuse the server's Boss report scope before issuing any Office reads.
    // Keep both steps on the same session if the browser switches accounts mid-request.
    const { data, error } = await supabase.rpc("boss_monthly_report", {
      _casino_ids: casinos.map((casino) => casino.id), _year: period.year, _month: period.month,
    }).setHeader("Authorization", `Bearer ${accessToken}`).abortSignal(controller.signal);
    if (error) throw error;
    const payload = (data || {}) as RpcPayload;
    const scopedCasinos = new Map((payload.per_casino ?? []).map((row) => [row.casino_id, row]));
    const bonusInputs = new Map<string, BossBonusInput>();
    await Promise.all(casinos.map(async (casino) => {
      const scoped = scopedCasinos.get(casino.id);
      if (!scoped) return;
      const input = await readBonusInput(casino, scoped, period, accessToken, controller.signal);
      if (input) bonusInputs.set(casino.id, input);
    }));
    return { payload, bonusInputs };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

export function useBossMonthlyReport(casinos: CasinoRef[], opts?: { year?: number; month?: number }) {
  const { user, session, casinoId, roles } = useAuth();
  const accessToken = session?.access_token;
  const today = getBusinessDate();
  const [currentYear, currentMonth] = today.split("-").map(Number);
  const year = opts?.year ?? currentYear;
  const month = opts?.month ?? currentMonth;
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const monthEnd = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const isCurrentMonth = from.slice(0, 7) === today.slice(0, 7);
  const to = isCurrentMonth ? today : monthEnd;
  const bonusThrough = from >= BOSS_BONUS_POLICY_START && from <= today ? to : null;
  const ids = casinos.map(c => c.id).sort().join(",");

  return useQuery({
    queryKey: ["boss-monthly-report", "company-budget-bonuses", user?.id, casinoId, [...roles].sort(), ids, year, month, today],
    enabled: Boolean(user && accessToken) && casinos.length > 0,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    staleTime: 30_000,
    // Fail fast instead of hanging on "Loading…" for minutes.
    retry: 1,
    retryDelay: 2_000,
    queryFn: async ({ signal }): Promise<BossMonthlyReport> => {
      if (!accessToken) throw new Error("Sign in to load the company report.");
      const casinoIds = casinos.map(c => c.id);
      const zeroPer = (): Record<string, number> =>
        Object.fromEntries(casinoIds.map(id => [id, 0]));

      const { payload, bonusInputs } = await readCompanyReport(
        casinos, { year, month, from, end: monthEnd, actualsThrough: bonusThrough }, accessToken, signal,
      );

      const estimated = zeroPer();
      const result = zeroPer();
      const tables = zeroPer();
      const slots = zeroPer();
      const playersCards = zeroPer();
      const other = zeroPer();
      const collection = zeroPer();
      const capex = zeroPer();

      for (const p of payload.per_casino || []) {
        const id = p.casino_id;
        tables[id] = Number(p.tables || 0);
        // CANON: Slot Result = Σ per closed day (CashDesk Win − Card Balance),
        // computed server-side. `players_cards` is the monthly sum, shown for
        // reference only — never subtracted again here.
        playersCards[id] = Number(p.players_cards || 0);
        slots[id] = Number(p.slots || 0);

        other[id] = Number(p.other || 0);
        collection[id] = Number(p.collection || 0);
        capex[id] = Number(p.capex || 0);
        estimated[id] = Number(p.estimated || 0);
        result[id] = tables[id] + slots[id];
      }

      // Daily rows
      const closedDays = new Set<string>((payload.closed_days || []).map(String));
      const dailyMap = new Map<string, DailyRow>();
      for (const d of enumerateDays(from, to)) {
        dailyMap.set(d, {
          date: d,
          perCasino: zeroPer(),
          jcResult: 0,
          collection: 0,
          balance: 0,
          closed: closedDays.has(d),
        });
      }
      for (const r of payload.daily || []) {
        const row = dailyMap.get(String(r.date));
        if (!row) continue;
        const v = Number(r.result || 0);
        row.perCasino[r.casino_id] = (row.perCasino[r.casino_id] || 0) + v;
        row.jcResult += v;
      }
      for (const r of payload.daily_collection || []) {
        const row = dailyMap.get(String(r.date));
        if (row) row.collection += Number(r.collection || 0);
      }

      // Manual extras grouped by label
      const labelMap = new Map<string, Record<string, number>>();
      for (const r of payload.extras || []) {
        const label = r.label || "Extra";
        if (!labelMap.has(label)) labelMap.set(label, zeroPer());
        const bucket = labelMap.get(label)!;
        bucket[r.casino_id] = (bucket[r.casino_id] || 0) + Number(r.amount || 0);
      }

      const managerBonus: Record<string, number | null> = {};
      for (const id of casinoIds) {
        const input = bonusInputs.get(id);
        const profit = input?.profit_before_bonuses;
        let amount = input?.saved_manager_bonus ?? null;
        if (bonusThrough && !input?.closed && profit != null) amount = bossManagerBonus(profit);
        managerBonus[id] = amount;
      }

      // For a filtered view or a user without all four casinos, the company
      // amount is unavailable and must not be charged against the subtotal.
      const office = bossOfficeBonus([...bonusInputs.values()], readAmount(payload.office_bonus_snapshot_tzs));
      const officeBonus = office.amount;

      const extrasTotal = zeroPer();
      const extras: ExtraBucket[] = Array.from(labelMap.entries()).map(([label, per]) => {
        for (const id of casinoIds) extrasTotal[id] = (extrasTotal[id] || 0) + (per[id] || 0);
        return {
          key: `extra:${label}`, label, perCasino: per,
          total: Object.values(per).reduce((a, b) => a + b, 0),
          editable: true,
        };
      });
      const managerAmounts = Object.values(managerBonus).filter((amount): amount is number => amount !== null);
      const managerTotal = managerAmounts.length ? managerAmounts.reduce((total, amount) => total + amount, 0) : null;
      for (const id of casinoIds) extrasTotal[id] += managerBonus[id] ?? 0;
      extras.push(
        {
          key: "manager-bonus", label: "Bonus Managers", perCasino: managerBonus, total: managerTotal,
          hint: "Open month: actual income through the business date less the full monthly budget and posted unplanned expenses. Closed months use the saved amount, including approved overrides.",
        },
        {
          key: "office-bonus", label: "Bonus Office", perCasino: {}, total: officeBonus,
          statusLabel: office.status === "provisional" ? "Provisional" : undefined,
          hint: "All four casinos at TZS 2,700 per USD. Open casinos use the monthly budget and posted unplanned expenses. Closed casinos use recorded actuals. The company bonus is final only when saved after all four casinos close.",
        },
      );

      const sumRec = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
      const tEstimated = sumRec(estimated);
      const tResult = sumRec(result);
      const tOther = sumRec(other);
      const tCollection = sumRec(collection);
      const tCapex = sumRec(capex);
      const tExtras = sumRec(extrasTotal) + (officeBonus ?? 0);
      const balance = tResult - tEstimated - tExtras - tCollection - tCapex;

      // Forecast: average of CLOSED business days only
      const daysInMonth = lastDay;
      const daysElapsed = Math.max(1, Number(payload.closed_days_count || 0));
      const forecastResult = (tResult / daysElapsed) * daysInMonth;
      const expectedProfit = forecastResult - tEstimated - tExtras - tCollection - tCapex;

      // Daily balance: fixed costs (and CAPEX) charged once on the first row
      const days = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
      let running = -(tEstimated + tExtras + tCapex);
      for (const d of days) {
        running += d.jcResult - d.collection;
        d.balance = running;
      }

      return {
        monthStart: from,
        today: isCurrentMonth ? today : monthEnd,
        year,
        month,
        summary: {
          estimated, result, tables, slots, playersCards, other, collection, capex, extras, extrasTotal, managerBonus, officeBonus,
          totals: {
            estimated: tEstimated, result: tResult, other: tOther, collection: tCollection, capex: tCapex,
            tables: sumRec(tables), slots: sumRec(slots), playersCards: sumRec(playersCards),
            extras: tExtras, managerBonus: managerTotal,
            expectedProfit, balance, total: balance,
            dailyBalance: days.length ? days[days.length - 1].balance : 0,
            daysElapsed, daysInMonth, forecastResult,
          },
        },
        daily: days,
      };
    },
  });
}
