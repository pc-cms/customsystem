import { describe, it, expect } from "vitest";
import {
  DEFAULT_LIVE_RULES,
  DEFAULT_SLOT_RULES,
  isValidLiveRules,
  parseRuleAmount,
  slotDayTickets,
  ticketsForDays,
  ticketsForResult,
  validateLiveRules,
  validateSlotRules,
} from "./lottery-tickets";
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

describe("slot lottery tickets (per ACE profile, per business day)", () => {
  it("defaults are 3 000 000 per ticket with round-up from 2 000 000", () =>
    expect(DEFAULT_SLOT_RULES).toEqual({ handlePerTicket: 3_000_000, roundUpFrom: 2_000_000 }));
  it("0 gives 0", () => expect(slotDayTickets(0)).toBe(0));
  it("1 999 999 gives 0", () => expect(slotDayTickets(1_999_999)).toBe(0));
  it("2 000 000 gives 1", () => expect(slotDayTickets(2_000_000)).toBe(1));
  it("3 000 000 gives 1", () => expect(slotDayTickets(3_000_000)).toBe(1));
  it("5 000 000 gives 2", () => expect(slotDayTickets(5_000_000)).toBe(2));
  it("days are counted on their own, never pooled", () => {
    expect(slotDayTickets(1_600_000)! + slotDayTickets(1_600_000)!).toBe(0);
    expect(slotDayTickets(2_000_000)! + slotDayTickets(2_000_000)!).toBe(2);
  });
  it("a changed rule changes the result", () => {
    expect(slotDayTickets(9_000_000, { handlePerTicket: 1_000_000, roundUpFrom: 500_000 })).toBe(9);
    expect(slotDayTickets(1_500_000, { handlePerTicket: 1_000_000, roundUpFrom: 500_000 })).toBe(2);
  });
  it("missing or negative Handle is unknown, never zero", () => {
    expect(slotDayTickets(null)).toBeNull();
    expect(slotDayTickets(undefined)).toBeNull();
    expect(slotDayTickets(NaN)).toBeNull();
    expect(slotDayTickets(-1)).toBeNull();
  });
  it("round-up must be a positive whole amount not above Handle per ticket", () => {
    expect(validateSlotRules({ handlePerTicket: 3_000_000, roundUpFrom: 3_000_000 })).toEqual({});
    expect(validateSlotRules({ handlePerTicket: 3_000_000, roundUpFrom: 3_000_001 }).roundUpFrom).toBeTruthy();
    expect(validateSlotRules({ handlePerTicket: 3_000_000, roundUpFrom: null }).roundUpFrom).toBeTruthy();
    expect(validateSlotRules({ handlePerTicket: null, roundUpFrom: 2_000_000 }).handlePerTicket).toBeTruthy();
    expect(slotDayTickets(5_000_000, { handlePerTicket: 3_000_000, roundUpFrom: 4_000_000 })).toBeNull();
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
