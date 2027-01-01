import { describe, expect, it } from "vitest";
import {
  previewCashdeskRecognition, totalCashdeskRecognition,
  type ShiftSnapshot, type CounterSnapshot, type CounterApproval, type ShiftApproval,
} from "@/lib/day-closing-reconciliation";

const period = { from: "2026-12-01", to: "2026-12-31" };
const shift: ShiftSnapshot = { id: "s1", site: "demo-site", day: "2026-12-03", module: "Slots", status: "closed", balance: 1200 };
const counter: CounterSnapshot = {
  id: "c1", site: shift.site, day: "2026-12-04", amount: 1200, source: "other",
  note: "Synthetic reviewed cashier variance", wallet: "demo-wallet", mirrorId: "m1",
  currency: "TZS", fx: 1, active: true, monthOpen: true, walletValid: true, posted: true,
  mirror: { id: "m1", site: shift.site, day: "2026-12-04", wallet: "demo-wallet",
    kind: "income", amount: 1200, amountTzs: 1200, currency: "TZS", fx: 1,
    refTable: "fin_other_incomes", refId: "c1" },
};
const reviewedCounter: CounterApproval = {
  id: counter.id, day: counter.day, amount: counter.amount, source: counter.source,
  note: counter.note, wallet: counter.wallet, mirrorId: counter.mirrorId,
};
const approval: ShiftApproval = { shift, decision: "replace", reason: "Reviewed exact counterpart", counters: [reviewedCounter] };

describe("review-only variance recognition", () => {
  it("holds unreviewed and future shifts, not auto-recognizing small amounts", () => {
    const rows = previewCashdeskRecognition(period, [shift, { ...shift, id: "next", day: "2027-01-01" }], [], []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ decision: "unreviewed", recognized: 0, expectedDelta: 0 });
  });
  it("replaces an exact same-month signed entry without changing Expected twice", () => {
    const rows = previewCashdeskRecognition(period, [shift], [counter], [approval]);
    expect(rows[0]).toMatchObject({ recognized: 1200, replacement: 1200, expectedDelta: 0, counterIds: ["c1"] });
  });
  it("uses signed amounts including negatives and holds large/null raw values", () => {
    const negative = { ...shift, id: "s2", module: "LG" as const, balance: -675 };
    const large = { ...shift, id: "s3", balance: 155000 };
    const missing = { ...shift, id: "s4", balance: null };
    const rows = previewCashdeskRecognition(period, [negative, large, missing], [], [
      { shift: negative, decision: "recognize", reason: "Reviewed no counterpart", counters: [] },
      { shift: large, decision: "hold", reason: "Large exception", counters: [] },
      { shift: missing, decision: "hold", reason: "Unrecorded", counters: [] },
    ]);
    expect(totalCashdeskRecognition(rows)).toEqual({ raw: 154325, recognized: -675, replacement: 0, expectedDelta: -675, held: 2, unknown: 1 });
  });
  it("rejects stale shift or approval on a non-closed shift", () => {
    for (const bad of [{ ...shift, balance: 1201 }, { ...shift, status: "approved" }, { ...shift, site: "different" }]) {
      expect(() => previewCashdeskRecognition(period, [bad], [counter], [approval])).toThrow(/Reviewed shift changed/);
    }
  });
  it("rejects unreviewed larger amounts and missing balances", () => {
    for (const balance of [100001, -100001, null]) {
      const bad = { ...shift, balance };
      expect(() => previewCashdeskRecognition(period, [bad], [], [{ shift: bad, decision: "recognize", reason: "x", counters: [] }])).toThrow(/exception review/);
    }
  });
  it("rejects an inactive counter, wrong month/site, real fee, or invalid wallet", () => {
    for (const bad of [
      { ...counter, active: false }, { ...counter, monthOpen: false }, { ...counter, site: "other-site" },
      { ...counter, source: "fee" }, { ...counter, walletValid: false }, { ...counter, posted: false },
      { ...counter, currency: "USD" }, { ...counter, fx: 2 }, { ...counter, day: "2027-01-01" },
    ]) expect(() => previewCashdeskRecognition(period, [shift], [bad], [approval])).toThrow();
  });
  it("rejects altered note, amount, wallet, mirror or duplicate counter ID", () => {
    for (const bad of [
      { ...counter, note: "Changed" }, { ...counter, amount: -1200 }, { ...counter, wallet: "other" },
      { ...counter, mirror: { ...counter.mirror, refId: "other" } },
      { ...counter, mirror: { ...counter.mirror, amountTzs: 2 } },
    ]) expect(() => previewCashdeskRecognition(period, [shift], [bad], [approval])).toThrow();
    expect(() => previewCashdeskRecognition(period, [shift], [counter, counter], [approval])).toThrow(/Duplicate counter-entry/);
  });
  it("rejects reusing a single counterpart on two shifts or duplicate approval", () => {
    const s2 = { ...shift, id: "s2" };
    expect(() => previewCashdeskRecognition(period, [shift, s2], [counter], [approval, { ...approval, shift: s2 }])).toThrow(/counted twice/);
    expect(() => previewCashdeskRecognition(period, [shift], [counter], [approval, approval])).toThrow(/Duplicate shift approval/);
  });
  it("requires exact signed sum and a gross group no greater than 100k", () => {
    const bad = { ...shift, balance: 1201 };
    expect(() => previewCashdeskRecognition(period, [bad], [counter], [{ ...approval, shift: bad }])).toThrow(/group does not exactly match/);
    const co = (id: string, amount: number): CounterSnapshot => ({
      ...counter, id, amount, mirrorId: id + "m",
      mirror: { ...counter.mirror, id: id + "m", amount, amountTzs: amount, refId: id },
    });
    const c1 = co("x", 80000), c2 = co("y", -78800);
    expect(() => previewCashdeskRecognition(period, [shift], [c1,c2], [{ ...approval, counters: [c1,c2] }])).toThrow(/group does not exactly match/);
  });
});
