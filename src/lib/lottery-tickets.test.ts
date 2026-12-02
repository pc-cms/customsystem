import { describe, it, expect } from "vitest";
import {
  DEFAULT_LIVE_RULES,
  DEFAULT_SLOT_HANDLE_PER_TICKET,
  isValidLiveRules,
  parseRuleAmount,
  slotTickets,
  ticketsForDays,
  ticketsForResult,
  validateLiveRules,
} from "./lottery-tickets";
import { buildSlotRows, filterLotteryRows, summarizeSlot } from "./slot-lottery";
import {
  addDaysIso,
  daysInclusive,
  latestCompleteWeekStart,
  LIVE_WEEK_START,
  SLOT_WEEK_START,
  weekStartOnOrBefore,
} from "./lottery-period";

describe("live lottery tickets (defaults 500 000 / 500 000 / round up from 270 000)", () => {
  it("defaults have no multiplier", () =>
    expect(DEFAULT_LIVE_RULES).toEqual({ lossPerTicket: 500_000, winPerTicket: 500_000, roundUpFrom: 270_000 }));
  it("0 gives 0", () => expect(ticketsForResult(0)).toBe(0));
  it("win of 269 999 gives 0", () => expect(ticketsForResult(269_999)).toBe(0));
  it("win of 300 000 gives 1", () => expect(ticketsForResult(300_000)).toBe(1));
  it("win of 770 000 gives 2", () => expect(ticketsForResult(770_000)).toBe(2));
  it("losing day of 1 000 000 gives 2, not 4", () => expect(ticketsForResult(-1_000_000)).toBe(2));
  it("week sums days independently", () => expect(ticketsForDays([-1_000_000, 300_000])).toBe(3));
  it("wins and losses are not netted before the rule", () =>
    expect(ticketsForDays([-1_000_000, 1_000_000])).toBe(4));

  it("uses separate loss and win amounts", () => {
    const rules = { lossPerTicket: 250_000, winPerTicket: 1_000_000, roundUpFrom: 200_000 };
    expect(ticketsForResult(-1_000_000, rules)).toBe(4);
    expect(ticketsForResult(1_000_000, rules)).toBe(1);
    expect(ticketsForResult(-450_000, rules)).toBe(2);
    expect(ticketsForResult(1_199_999, rules)).toBe(1);
    expect(ticketsForResult(1_200_000, rules)).toBe(2);
  });

  it("invalid rules never produce NaN or infinity", () => {
    for (const bad of [
      { lossPerTicket: 0, winPerTicket: 500_000, roundUpFrom: 270_000 },
      { lossPerTicket: 500_000, winPerTicket: -1, roundUpFrom: 270_000 },
      { lossPerTicket: 500_000, winPerTicket: 500_000, roundUpFrom: 600_000 },
      { lossPerTicket: NaN, winPerTicket: 500_000, roundUpFrom: 270_000 },
    ]) {
      expect(isValidLiveRules(bad)).toBe(false);
      expect(ticketsForResult(-1_000_000, bad)).toBe(0);
    }
    expect(ticketsForResult(NaN)).toBe(0);
  });

  it("round-up amount may not exceed either rate", () => {
    expect(validateLiveRules({ lossPerTicket: 500_000, winPerTicket: 200_000, roundUpFrom: 270_000 }).roundUpFrom).toBeTruthy();
    expect(validateLiveRules({ lossPerTicket: 500_000, winPerTicket: 500_000, roundUpFrom: 500_000 })).toEqual({});
    expect(validateLiveRules({ lossPerTicket: null, winPerTicket: 500_000, roundUpFrom: 270_000 }).lossPerTicket).toBeTruthy();
  });
});

describe("rule amount input", () => {
  it("accepts spaced whole amounts", () => expect(parseRuleAmount("3 000 000")).toBe(3_000_000));
  it("rejects blank, zero, negative, fractional and text", () => {
    for (const bad of ["", "   ", "0", "-5", "1.5", "1,5", "abc", "1e6", "Infinity", null, undefined, 0, -1, 2.5, NaN, Infinity]) {
      expect(parseRuleAmount(bad)).toBeNull();
    }
  });
});

describe("slot lottery tickets", () => {
  const rate = DEFAULT_SLOT_HANDLE_PER_TICKET;
  it("default is 3 000 000 per ticket", () => expect(rate).toBe(3_000_000));
  it("2 999 999 gives 0", () => expect(slotTickets(2_999_999, rate)).toBe(0));
  it("3 000 000 gives 1", () => expect(slotTickets(3_000_000, rate)).toBe(1));
  it("two daily 1 600 000 amounts give 1 after the period sum", () => {
    expect(slotTickets(1_600_000, rate) + slotTickets(1_600_000, rate)).toBe(0);
    expect(slotTickets(1_600_000 + 1_600_000, rate)).toBe(1);
  });
  it("changing the rate changes the result", () => {
    expect(slotTickets(9_000_000, 3_000_000)).toBe(3);
    expect(slotTickets(9_000_000, 1_000_000)).toBe(9);
  });
  it("missing handle and bad rates give 0, never NaN", () => {
    expect(slotTickets(null, rate)).toBe(0);
    expect(slotTickets(5_000_000, 0)).toBe(0);
    expect(slotTickets(5_000_000, NaN)).toBe(0);
    expect(slotTickets(-5_000_000, rate)).toBe(0);
  });

  const source = [
    { identity_id: "a", ace_id: "TEST-001", name: "Duplicate Example", handle: 135_000_000, days: 7 },
    { identity_id: "b", ace_id: "TEST-002", name: "Duplicate Example", handle: 36_000_000, days: 3 },
    { identity_id: "c", ace_id: "TEST-003", name: "Duplicate Example", handle: 15_000_000, days: 2 },
    { identity_id: "d", ace_id: "TEST-004", name: "Zero Player", handle: 2_999_999, days: 1 },
    { identity_id: "e", ace_id: "TEST-005", name: "No Data", handle: null, days: 1 },
  ];
  it("keeps same-name profiles separate and totals per-profile floors", () => {
    const rows = buildSlotRows(source, rate);
    expect(rows.filter((r) => r.name === "Duplicate Example").map((r) => r.tickets)).toEqual([45, 12, 5]);
    const t = summarizeSlot(rows);
    expect(t).toEqual({ profiles: 5, eligible: 3, handle: 188_999_999, tickets: 62, missingHandle: 1 });
  });
  it("hides zero tickets by default and searches by name or ACE ID", () => {
    const rows = buildSlotRows(source, rate);
    expect(filterLotteryRows(rows, { search: "", showZero: false })).toHaveLength(3);
    expect(filterLotteryRows(rows, { search: "", showZero: true })).toHaveLength(5);
    expect(filterLotteryRows(rows, { search: "TEST-002", showZero: false }).map((r) => r.key)).toEqual(["b"]);
    expect(filterLotteryRows(rows, { search: "nobody", showZero: true })).toHaveLength(0);
  });
});

describe("lottery periods", () => {
  it("slot week is Wednesday to Tuesday; latest complete week before Wed 02/12/2026", () => {
    const start = latestCompleteWeekStart("2026-12-02", SLOT_WEEK_START);
    expect(start).toBe("2026-11-25");
    expect(addDaysIso(start, 6)).toBe("2026-12-01");
    expect(addDaysIso(start, 7)).toBe("2026-12-02");
  });
  it("a Tuesday is still inside the running week", () => {
    expect(weekStartOnOrBefore("2026-12-01", SLOT_WEEK_START)).toBe("2026-11-25");
    expect(latestCompleteWeekStart("2026-12-01", SLOT_WEEK_START)).toBe("2026-11-18");
  });
  it("live week is Friday to Thursday", () => {
    expect(weekStartOnOrBefore("2026-12-02", LIVE_WEEK_START)).toBe("2026-11-27");
    expect(weekStartOnOrBefore("2026-11-27", LIVE_WEEK_START)).toBe("2026-11-27");
  });
  it("date math crosses months and years without timezone drift", () => {
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIso("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysInclusive("2026-11-25", "2026-12-01")).toBe(7);
  });
});
