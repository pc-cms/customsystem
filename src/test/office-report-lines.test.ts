import { it, expect } from "vitest";
import { businessDateOf } from "@/lib/business-day";
import { currentBalance, cardTotal, addClosedVariance, emptyClosedVariance, sumClosedVariances, canEditWithDayAggregates, canEditWithDayClosingSources, dayClosingScopeKey } from "@/lib/office-report-lines";
it("uses signed transactions, including the open month", () => {
  expect(
    currentBalance(300, 200, { transactions_total: -100, expenses_total: 220 }),
  ).toBe(180);
  expect(
    currentBalance(300, 200, { transactions_total: 100, expenses_total: 220 }),
  ).toBe(380);
});
it("does not invent a balance when the frozen expense is missing", () => {
  expect(
    currentBalance(200, 30, { transactions_total: 0, expenses_total: null }),
  ).toBeNull();
});
it("sums all signed daily card figures, including zero", () => {
  expect(
    cardTotal(
      [12, -8, 0, 5].map((players_card_balance) => ({
        existing: { players_card_balance },
      })),
    ),
  ).toBe(9);
});

it("adds signed closed shift balances, including multiple shifts and a genuine zero", () => {
  const day = "2026-12-31";
  const initial = emptyClosedVariance();
  const plus = addClosedVariance(initial, { status: "closed", balance: 687 }, day);
  const minus = addClosedVariance(plus, { status: "closed", balance: -200 }, day);
  expect(minus).toEqual({ amount: 487, missing: 0 });
  expect(addClosedVariance(initial, { status: "closed", balance: 0 }, day)).toEqual({ amount: 0, missing: 0 });
});
it("never includes open, submitted, or pre-December shifts", () => {
  const initial = emptyClosedVariance();
  for (const status of ["draft", "open", "ready_for_review", "approved", "reversed"]) {
    expect(addClosedVariance(initial, { status, balance: 999999 }, "2026-12-31")).toBe(initial);
  }
  expect(addClosedVariance(initial, { status: "closed", balance: 42 }, "2026-11-30")).toBe(initial);
});
it("keeps unknown closed shift values separate instead of inventing zero", () => {
  const day = "2027-01-01";
  const missing = addClosedVariance(emptyClosedVariance(), { status: "closed", balance: null }, day);
  expect(missing).toEqual({ amount: null, missing: 1 });
  expect(addClosedVariance(missing, { status: "closed", balance: 2414 }, day)).toEqual({ amount: 2414, missing: 1 });
  expect(addClosedVariance(missing, { status: "closed", balance: Number.NaN }, day)).toEqual({ amount: null, missing: 2 });
});
it("sums monthly recorded values with missing counts and retains sign", () => {
  expect(sumClosedVariances([])).toEqual({ amount: null, missing: 0 });
  expect(sumClosedVariances([
    { amount: 687, missing: 0 }, { amount: -900, missing: 1 }, { amount: null, missing: 1 },
  ])).toEqual({ amount: -213, missing: 2 });
  expect(sumClosedVariances([{ amount: 687, missing: 0 }, { amount: -687, missing: 0 }])).toEqual({ amount: 0, missing: 0 });
});

it("assigns Live Game variance by the 07:00 EAT business-day boundary, not calendar close date", () => {
  expect(businessDateOf("2027-01-01T03:59:59.999Z")).toBe("2026-12-31");
  expect(businessDateOf("2027-01-01T04:00:00.000Z")).toBe("2027-01-01");
  expect(businessDateOf("2026-12-31T15:00:00Z")).toBe("2026-12-31");
});

it("blocks Day Closing edits until selected cashier aggregates loaded successfully", () => {
  expect(canEditWithDayAggregates(false, false)).toBe(false); // initial load
  expect(canEditWithDayAggregates(false, true)).toBe(false); // query failure
  expect(canEditWithDayAggregates(true, true)).toBe(false); // failed refetch with cached data
  expect(canEditWithDayAggregates(true, false)).toBe(true);
});

it("does not infer an unlocked row when aggregates finish while persisted records or locks are unavailable", () => {
  const ready = {loaded:true, fetching:false, failed:false};
  const delay = {loaded:false, fetching:true, failed:false};
  const error = {loaded:false, fetching:false, failed:true};
  expect(canEditWithDayClosingSources(delay,ready,ready)).toBe(false);
  expect(canEditWithDayClosingSources(error,ready,ready)).toBe(false);
  expect(canEditWithDayClosingSources(ready,ready,delay)).toBe(false);
  expect(canEditWithDayClosingSources(ready,ready,error)).toBe(false);
  expect(canEditWithDayClosingSources({...ready,fetching:true},ready,ready)).toBe(false);
  expect(canEditWithDayClosingSources(ready,ready,ready)).toBe(true);
});
it("branch or month switches remount all local drafts, unlocks and dialog state", () => {
  expect(dayClosingScopeKey("site-a",2026,12)).not.toBe(dayClosingScopeKey("site-b",2026,12));
  expect(dayClosingScopeKey("site-a",2026,12)).not.toBe(dayClosingScopeKey("site-a",2027,1));
  expect(dayClosingScopeKey("site-b",2026,12)).not.toBe(dayClosingScopeKey("site-b",2026,11));
});
