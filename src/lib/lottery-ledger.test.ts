import { describe, expect, it } from "vitest";
import {
  buildLedgerView, filterLedgerRows, isPeriodAllowed, LOTTERY_UPDATE_REQUIRED, parseLedgerReport, parseLotteryRules,
  printableRows, sortLedgerRows,
} from "./lottery-ledger";
import {
  CASINO, liveCutoverOvernightPayload, liveWeekPayload, rulesPayload, slotClosedWeekPayload, slotHistoricalPayload, slotTransitionPayload,
} from "./lottery-ledger.fixture";

const slotExpected = (p: { from: string; to_exclusive: string }) =>
  ({ casinoId: CASINO, kind: "slot" as const, from: p.from, toExclusive: p.to_exclusive });
const transition = () => { const p = slotTransitionPayload(); return buildLedgerView(parseLedgerReport(p, slotExpected(p))); };

describe("lottery rules contract", () => {
  it("reads current and scheduled amounts, start date and access", () => {
    const rules = parseLotteryRules(CASINO, rulesPayload({
      can_write: false,
      slot: {
        min_date: "2026-11-06", depth: "30d",
        current: { id: "a", effective_business_date: "2026-12-03", handle_per_ticket: 3_000_000, round_up_from: 2_000_000 },
        scheduled: { id: "b", effective_business_date: "2026-12-06", handle_per_ticket: 1_000_000, round_up_from: 500_000, saved_at: "2026-12-05T08:00:00Z" },
      },
    }));
    expect(rules.canWrite).toBe(false);
    expect(rules.cutover).toBe("2026-12-03");
    expect(rules.slot.minDate).toBe("2026-11-06");
    expect(rules.slot.current?.handlePerTicket).toBe(3_000_000);
    expect(rules.slot.scheduled).toMatchObject({ effectiveBusinessDate: "2026-12-06", handlePerTicket: 1_000_000, roundUpFrom: 500_000 });
    expect(rules.live.current).toMatchObject({ lossPerTicket: 500_000, winPerTicket: 500_000, roundUpFrom: 270_000 });
  });

  it("refuses older or incomplete shapes instead of guessing", () => {
    for (const bad of [
      rulesPayload({ contract_version: 2 }),
      rulesPayload({ cutover_business_date: undefined }),
      // a missing limit must not read as unlimited history
      rulesPayload({ slot: { depth: "week", min_date: null, current: null, scheduled: null } }),
      rulesPayload({ live: { depth: "all", min_date: null, current: { id: "x", effective_business_date: "2026-12-03", loss_per_ticket: 500_000, win_per_ticket: 200_000, round_up_from: 270_000 }, scheduled: null } }),
    ]) expect(() => parseLotteryRules(CASINO, bad)).toThrow(LOTTERY_UPDATE_REQUIRED);
    expect(() => parseLotteryRules("another-casino", rulesPayload())).toThrow(/different casino/);
  });

  it("allows a period only from the first permitted date, never a shortened one", () => {
    expect(isPeriodAllowed(null, "2020-01-01")).toBe(true);
    expect(isPeriodAllowed("2026-11-06", "2026-11-06")).toBe(true);
    expect(isPeriodAllowed("2026-11-06", "2026-11-05")).toBe(false);
  });
});

describe("lottery report contract", () => {
  it("refuses a report for another casino, kind or period", () => {
    const p = slotClosedWeekPayload();
    expect(() => parseLedgerReport(p, { ...slotExpected(p), casinoId: "other" })).toThrow(/different/);
    expect(() => parseLedgerReport(p, { ...slotExpected(p), kind: "live" })).toThrow(/different/);
  });

  it("refuses older shapes, gaps in the days, and totals that do not match the rows", () => {
    const base = slotClosedWeekPayload();
    const cases: Array<(p: typeof base) => void> = [
      (p) => { p.contract_version = 2; },
      (p) => { p.days.pop(); },
      (p) => { p.days[0].tickets = 99; },
      (p) => { p.rows[0].cells[0].tickets = null; },
      (p) => { p.rows[1].key = p.rows[0].key; },
      (p) => { p.rows[0].cells.push({ ...p.rows[0].cells[0] }); },
      // a recorded figure on a day that is not recorded
      (p) => { p.days[1].state = "pending"; p.rows[0].cells[0].date = p.days[1].date; },
    ];
    for (const mutate of cases) {
      const p = JSON.parse(JSON.stringify(base));
      mutate(p);
      expect(() => parseLedgerReport(p, slotExpected(base))).toThrow(LOTTERY_UPDATE_REQUIRED);
    }
  });
});

describe("transition week: historical plus closed tickets, with the open day apart", () => {
  it("adds the existing historical ticket count to closed daily tickets without pooling amounts", () => {
    const { rows, totals, status } = transition();
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    // 1 600 000 before the start and 1 999 999 after are never pooled into one calculation
    expect(byKey["id-a"]).toMatchObject({ tickets: 0, amount: 3_599_999, legacyTickets: 0, openTickets: 3 });
    expect(byKey["id-b"]).toMatchObject({ tickets: 3, amount: 7_000_000, hasOpen: false, hasLegacy: false });
    expect(byKey["id-c"]).toMatchObject({ tickets: 3, amount: 9_000_000, legacyTickets: 2 });
    expect(totals).toMatchObject({ profiles: 4, tickets: 6, eligible: 2, openTickets: 3, legacyTickets: 2, unknownProfiles: 0, openUnknown: 1 });
    expect(status).toMatchObject({ mode: "transition", closedDays: 2, days: 7, futureDays: 3, historicalDays: 1, final: false });
    expect(status.openDay?.date).toBe("2026-12-05");
    expect(status.changedDays.map((d) => d.date)).toEqual(["2026-12-04"]);
    expect(status.printLabel).toBe("Not final — 2 of 7 days closed; includes historical calculation");
  });

  it("profiles with the same name are never merged", () => {
    const { rows } = transition();
    expect(rows.filter((r) => r.name === "Same Name").map((r) => [r.aceId, r.tickets])).toEqual([["T-002", 3], ["T-001", 0]]);
  });

  it("prints historical plus closed tickets, with zero and open-only rows excluded", () => {
    const { rows } = transition();
    expect(printableRows(rows)).toEqual([
      { key: "id-c", name: "Whole Step", tickets: 3 },
      { key: "id-b", name: "Same Name", tickets: 3 },
    ]);
  });

  it("an unknown open-day Handle stays unknown and visible", () => {
    const { rows } = transition();
    const openOnly = rows.find((r) => r.key === "id-d")!;
    expect(openOnly).toMatchObject({ tickets: 0, hasOpen: true, openTickets: null, openAmount: null });
    expect(filterLedgerRows(rows, { search: "", showZero: false }).map((r) => r.key)).toContain("id-d");
    expect(transition().printable).toBe(true);
  });

  it("a missing historical ticket count makes the full row unknown and blocks printing", () => {
    const p = slotTransitionPayload();
    p.rows[2].legacy_tickets = null;
    const v = buildLedgerView(parseLedgerReport(p, slotExpected(p)));
    expect(v.rows.find((r) => r.key === "id-c")).toMatchObject({ tickets: null, amount: null, legacyTickets: null });
    expect(v.totals).toMatchObject({ tickets: 3, unknownProfiles: 1 });
    expect(v.printable).toBe(false);
  });
});

describe("closed week", () => {
  const view = () => { const p = slotClosedWeekPayload(); return buildLedgerView(parseLedgerReport(p, slotExpected(p))); };

  it("is final only when every day is recorded", () => {
    expect(view().status).toMatchObject({ mode: "ledger", final: true, label: "Closed", printLabel: "Final — all days closed" });
    expect(view().printable).toBe(true);
  });

  it.each(["pending", "incomplete"])("a %s day blocks printing even when the other days have eligible players", (state) => {
    const p = slotClosedWeekPayload();
    Object.assign(p.days[6], { state, reason: "no_source" });
    const v = buildLedgerView(parseLedgerReport(p, slotExpected(p)));
    expect(v.status.final).toBe(false);
    expect(v.status.waitingDays.map((d) => d.reason)).toEqual(["no_source"]);
    expect(v.status.printLabel).toBe("Not final — 6 of 7 days closed");
    expect(v.totals.eligible).toBe(2);
    expect(v.printable).toBe(false);
  });

  it("printing follows the table order and ignores the search", () => {
    const { rows } = view();
    expect(printableRows(sortLedgerRows(rows, { key: "name", dir: "asc" })).map((r) => r.name)).toEqual(["Alpha Player", "Bravo Player"]);
    expect(printableRows(sortLedgerRows(rows, { key: "tickets", dir: "asc" })).map((r) => r.tickets)).toEqual([1, 2]);
    expect(filterLedgerRows(rows, { search: "t-001", showZero: false }).map((r) => r.key)).toEqual(["id-a"]);
  });
});

describe("historical period", () => {
  const view = () => { const p = slotHistoricalPayload(); return buildLedgerView(parseLedgerReport(p, slotExpected(p))); };

  it("shows the earlier period-total calculation, labelled, and never as final", () => {
    const v = view();
    expect(v.status).toMatchObject({ mode: "historical", final: false, label: "Historical calculation", printLabel: "Historical calculation", closedDays: 0 });
    expect(v.rows.find((r) => r.key === "id-a")).toMatchObject({ tickets: 1, amount: 3_200_000 });
  });

  it("a missing Handle is unknown, is left out of totals and stops printing", () => {
    const v = view();
    expect(v.rows.find((r) => r.key === "id-e")).toMatchObject({ tickets: null, amount: null });
    expect(v.totals).toMatchObject({ tickets: 1, unknownProfiles: 1 });
    expect(v.printable).toBe(false);
  });
});

describe("live week", () => {
  it("adds recorded days and keeps the open day apart", () => {
    const p = liveWeekPayload();
    const v = buildLedgerView(parseLedgerReport(p, { casinoId: CASINO, kind: "live", from: p.from, toExclusive: p.to_exclusive }));
    expect(v.rows[0]).toMatchObject({ tickets: 2, amount: -1_000_000, openTickets: 1, openAmount: 300_000 });
    expect(v.totals).toMatchObject({ tickets: 2, openTickets: 1 });
    expect(v.status.printLabel).toBe("Not final — 1 of 7 days closed");
  });

  it("includes overnight legacy cells on the cutover date and never labels the mixed total as final", () => {
    const p = liveCutoverOvernightPayload();
    const v = buildLedgerView(parseLedgerReport(p, { casinoId: CASINO, kind: "live", from: p.from, toExclusive: p.to_exclusive }));
    expect(v.status).toMatchObject({ mode: "transition", historicalDays: 0, closedDays: 7, final: false });
    expect(v.status.printLabel).toBe("Not final — 7 of 7 days closed; includes historical calculation");
    expect(v.rows.find((r) => r.key === "p-1")).toMatchObject({ tickets: 3, amount: -1_500_000, legacyTickets: 1 });
    expect(v.totals).toMatchObject({ tickets: 5, legacyTickets: 3, eligible: 2 });
    expect(v.printable).toBe(true);
    expect(printableRows(v.rows)).toContainEqual({ key: "p-legacy", name: "Earlier Player", tickets: 2 });
  });
});

describe("exact whole ticket counts", () => {
  it.each([Number.MAX_SAFE_INTEGER + 1, Infinity, 1.5, -1])("rejects an unsupported individual ticket count: %s", (tickets) => {
    const p = slotClosedWeekPayload();
    p.rows[0].cells[0].tickets = tickets;
    expect(() => parseLedgerReport(p, slotExpected(p))).toThrow(LOTTERY_UPDATE_REQUIRED);
  });

  it("rejects a period sum above the safe integer range even when every day is individually safe", () => {
    const p = slotClosedWeekPayload();
    p.rows[0].cells[0].tickets = Number.MAX_SAFE_INTEGER;
    p.rows[1].cells[0].date = p.days[1].date;
    p.rows[1].cells[0].tickets = 1;
    Object.assign(p.days[0], { tickets: Number.MAX_SAFE_INTEGER, profiles: 1 });
    Object.assign(p.days[1], { tickets: 1, profiles: 1 });
    expect(() => parseLedgerReport(p, slotExpected(p))).toThrow(LOTTERY_UPDATE_REQUIRED);
  });

  it("rejects overflow when safe historical and closed ticket counts are combined for one profile", () => {
    const p = slotTransitionPayload();
    p.rows[2].legacy_tickets = Number.MAX_SAFE_INTEGER;
    expect(() => parseLedgerReport(p, slotExpected(p))).toThrow(LOTTERY_UPDATE_REQUIRED);
  });

  it("rejects an unsafe provisional subtotal while leaving valid unknown figures supported", () => {
    const p = slotTransitionPayload();
    p.rows[0].cells[2].tickets = Number.MAX_SAFE_INTEGER;
    Object.assign(p.rows[3].cells[0], { amount: 3_000_000, tickets: 1 });
    expect(() => parseLedgerReport(p, slotExpected(p))).toThrow(LOTTERY_UPDATE_REQUIRED);
  });
});
