/**
 * Review-only cashdesk variance recognition plan. Does not post, reverse or
 * alter Finance balances. A missing decision is a hold, not automatic income.
 */
export type CashdeskModule = "LG" | "Slots";
export type ShiftSnapshot = {
  id: string; site: string; day: string; module: CashdeskModule;
  status: string; balance: number | null;
};
export type CounterSnapshot = {
  id: string; site: string; day: string; amount: number; source: string;
  note: string | null; wallet: string; mirrorId: string;
  currency: string; fx: number; active: boolean; monthOpen: boolean;
  walletValid: boolean; posted: boolean;
  mirror: {
    id: string; site: string; day: string; wallet: string; kind: string;
    amount: number; amountTzs: number; currency: string; fx: number;
    refTable: string; refId: string;
  };
};
export type CounterApproval = Pick<CounterSnapshot, "id" | "day" | "amount" | "source" | "note" | "wallet" | "mirrorId">;
export type ShiftApproval = {
  shift: Pick<ShiftSnapshot, "id" | "site" | "day" | "module" | "balance">;
  decision: "recognize" | "replace" | "hold";
  reason: string;
  counters: CounterApproval[];
};
export type ReviewPeriod = { from: string; to: string };
export type RecognitionRow = {
  shift: ShiftSnapshot;
  decision: ShiftApproval["decision"] | "unreviewed";
  reason: string;
  recognized: number;
  replacement: number;
  expectedDelta: number;
  counterIds: string[];
};
export type RecognitionTotals = {
  raw: number; recognized: number; replacement: number; expectedDelta: number;
  held: number; unknown: number;
};

const MAX_SMALL_TZS = 100_000;
const inPeriod = ({ from, to }: ReviewPeriod, day: string) => day >= from && day <= to;
const isTzs = (value: number) => Number.isSafeInteger(value);
const fail = (message: string): never => { throw new Error(message); };
const unique = <T extends { id: string }>(rows: T[], label: string) => {
  const result = new Map<string, T>();
  for (const row of rows) {
    if (result.has(row.id)) fail(`Duplicate ${label}: ${row.id}`);
    result.set(row.id, row);
  }
  return result;
};

function verifiedCounter(
  actual: CounterSnapshot | undefined, reviewed: CounterApproval, site: string, period: ReviewPeriod,
): CounterSnapshot {
  if (!actual) return fail("Reviewed counter-entry not found");
  if (actual.site !== site || !inPeriod(period, actual.day) || !actual.active ||
      !actual.monthOpen || !actual.walletValid || !actual.posted ||
      actual.currency !== "TZS" || actual.fx !== 1 ||
      !["other", "commission"].includes(actual.source) ||
      !isTzs(actual.amount) || actual.amount === 0 ||
      Math.abs(actual.amount) > MAX_SMALL_TZS) fail("Counter-entry is not eligible");
  if (actual.day !== reviewed.day || actual.amount !== reviewed.amount ||
      actual.source !== reviewed.source || actual.note !== reviewed.note ||
      actual.wallet !== reviewed.wallet || actual.mirrorId !== reviewed.mirrorId) {
    fail("Reviewed counter-entry changed");
  }
  const m = actual.mirror;
  if (m.id !== actual.mirrorId || m.site !== site || m.day !== actual.day ||
      m.wallet !== actual.wallet || m.kind !== "income" || m.amount !== actual.amount ||
      m.amountTzs !== actual.amount || m.currency !== "TZS" || m.fx !== 1 ||
      m.refTable !== "fin_other_incomes" || m.refId !== actual.id) fail("Counter-entry mirror mismatch");
  return actual;
}

export function previewCashdeskRecognition(
  period: ReviewPeriod, shifts: ShiftSnapshot[], counters: CounterSnapshot[], approvals: ShiftApproval[],
): RecognitionRow[] {
  if (period.from > period.to || period.from.slice(0, 7) !== period.to.slice(0, 7)) fail("Review one month at a time");
  const shiftById = unique(shifts, "shift");
  const counterById = unique(counters, "counter-entry");
  const approvalById = unique(approvals.map(a => ({ ...a, id: a.shift.id })), "shift approval");
  const usedCounters = new Set<string>();
  for (const a of approvals) {
    const s = shiftById.get(a.shift.id);
    if (!s || s.status !== "closed" || !inPeriod(period, s.day) ||
        s.site !== a.shift.site || s.day !== a.shift.day || s.module !== a.shift.module ||
        s.balance !== a.shift.balance || !a.reason.trim()) fail("Reviewed shift changed or is not closed");
    if (a.decision !== "replace" && a.counters.length !== 0) fail("Counter-entry only allowed for replacement");
    if (a.decision !== "hold" && (s.balance == null || !isTzs(s.balance) ||
        Math.abs(s.balance) > MAX_SMALL_TZS)) fail("Variance needs explicit exception review");
  }
  return shifts.filter(s => s.status === "closed" && inPeriod(period, s.day)).map(shift => {
    const a = approvalById.get(shift.id);
    const decision = a?.decision ?? "unreviewed";
    let recognized = 0, replacement = 0;
    const counterIds: string[] = [];
    if (a?.decision === "recognize" || a?.decision === "replace") recognized = shift.balance!;
    if (a?.decision === "replace") {
      if (!a.counters.length) fail("Replacement requires reviewed counter-entry");
      let gross = 0;
      for (const c of a.counters) {
        if (usedCounters.has(c.id)) fail("Counter-entry counted twice");
        usedCounters.add(c.id);
        const actual = verifiedCounter(counterById.get(c.id), c, shift.site, period);
        replacement += actual.amount;
        gross += Math.abs(actual.amount);
        counterIds.push(actual.id);
      }
      if (replacement !== recognized || gross > MAX_SMALL_TZS) fail("Counter-entry group does not exactly match reviewed variance");
    }
    return {
      shift, decision, reason: a?.reason ?? "Awaiting explicit review",
      recognized, replacement, expectedDelta: recognized - replacement, counterIds,
    };
  });
}

export function totalCashdeskRecognition(rows: RecognitionRow[]): RecognitionTotals {
  return rows.reduce<RecognitionTotals>((a, r) => ({
    raw: a.raw + (r.shift.balance ?? 0),
    recognized: a.recognized + r.recognized,
    replacement: a.replacement + r.replacement,
    expectedDelta: a.expectedDelta + r.expectedDelta,
    held: a.held + (r.decision === "hold" || r.decision === "unreviewed" ? 1 : 0),
    unknown: a.unknown + (r.shift.balance == null ? 1 : 0),
  }), { raw: 0, recognized: 0, replacement: 0, expectedDelta: 0, held: 0, unknown: 0 });
}
