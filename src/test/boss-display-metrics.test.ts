import { describe, expect, it } from "vitest";
import {
  deriveDisplayedToday,
  deriveDisplayedMonthly,
  sumDisplayedToday,
  closedDaySlotsResult,
  sumClosedSlotsResult,
  type AceLiveSlots,
} from "@/lib/boss-display-metrics";
import type { CasinoDay } from "@/hooks/use-boss-dashboard";

const day = (over: Partial<CasinoDay> = {}): CasinoDay => ({
  casinoId: "c1",
  live: { drop: 100_000_000, result: 20_000_000, headCount: 0, hold: 20 },
  // Closed-day slots: drop_slots / net_win from fin_day_closing.
  slots: { drop: 10_000_000, result: 1_000_000, headCount: 0, hold: 10 },
  slotsAvailable: true,
  total: { drop: 110_000_000, result: 21_000_000, headCount: 42, hold: 19.09 },
  mtd: { drop: 0, result: 0, hold: 0 },
  mtdTables: { drop: 900_000_000, result: 150_000_000, headCount: 0, hold: 16.67 },
  mtdSlots: { drop: 300_000_000, result: -20_000_000, headCount: 0, hold: -6.67 },
  ...over,
  mtdSlotsAvailable: over.mtdSlotsAvailable ?? true,
});

const ace = (over: Partial<AceLiveSlots> = {}): AceLiveSlots => ({
  fresh: true,
  totalDrop: 50_000_000,
  netWin: 8_000_000, // system figure — must never be used for the displayed result
  winCashdesk: 12_000_000,
  activeCredits: 3_000_000,
  cashlessDiff: 1_000_000,
  ageMs: 60_000,
  periodLabel: "Live",
  ...over,
});

describe("deriveDisplayedToday", () => {
  it("uses fresh ACE win_cashdesk minus active_credits (never net_win)", () => {
    const d = deriveDisplayedToday(day(), ace())!;
    expect(d.usesAce).toBe(true);
    expect(d.slots.result).toBe(8_000_000); // 12M cashdesk win − 3M credits − 1M cashless
    expect(d.slots.drop).toBe(50_000_000);
  });

  it("falls back to the closed-day result when ACE is stale", () => {
    const d = deriveDisplayedToday(
      day(),
      ace({ fresh: false, totalDrop: null, netWin: null, winCashdesk: null, activeCredits: null, cashlessDiff: null }),
    )!;
    expect(d.usesAce).toBe(false);
    expect(d.slots.drop).toBe(10_000_000);
    expect(d.slots.result).toBe(1_000_000);
    expect(d.total.drop).toBe(110_000_000);
    expect(d.total.result).toBe(21_000_000);
  });

  it("falls back to the closed-day result when ACE live has no win_cashdesk", () => {
    const d = deriveDisplayedToday(day(), ace({ winCashdesk: null }))!;
    expect(d.slots.result).toBe(1_000_000);
  });

  it("marks slots unavailable when there is no source at all", () => {
    const d = deriveDisplayedToday(
      day({ slotsAvailable: false, slots: { drop: 0, result: 0, headCount: 0, hold: 0 } }),
      null,
    )!;
    expect(d.slotsDropAvailable).toBe(false);
    expect(d.slotsResultAvailable).toBe(false);
    expect(d.slotsAvailable).toBe(false);
    // Total is strictly the displayed tables figure.
    expect(d.total.drop).toBe(100_000_000);
    expect(d.total.result).toBe(20_000_000);
  });

  it("never double-counts Slots Drop when ACE replaces a closed-day figure", () => {
    const d = deriveDisplayedToday(day(), ace())!;
    // tables 100M + ACE slots 50M — the closed-day 10M must NOT be added.
    expect(d.total.drop).toBe(150_000_000);
    expect(d.total.result).toBe(28_000_000); // 20M tables + 8M slots
    expect(d.total.hold).toBeCloseTo((28 / 150) * 100, 6);
  });

  it("computes hold only when drop > 0", () => {
    const zero = { drop: 0, result: 0, headCount: 0, hold: 0 };
    const d = deriveDisplayedToday(day({ live: zero, slots: zero, slotsAvailable: true }), null)!;
    expect(d.total.hold).toBe(0);
  });
});

describe("sumDisplayedToday", () => {
  it("equals the sum of the values displayed on the casino cards", () => {
    const a = deriveDisplayedToday(day(), ace());
    const b = deriveDisplayedToday(day({ casinoId: "c2" }), null);
    const sum = sumDisplayedToday([a, b, null]);
    expect(sum.drop).toBe(a!.total.drop + b!.total.drop);
    expect(sum.result).toBe(a!.total.result + b!.total.result);
    expect(sum.headCount).toBe(84);
    expect(sum.hold).toBeCloseTo((sum.result / sum.drop) * 100, 6);
  });
});

describe("deriveDisplayedMonthly", () => {
  it("splits Tables / Slots from closed Day Closing figures (no ACE)", () => {
    const d = deriveDisplayedMonthly(day())!;
    expect(d.tables.drop).toBe(900_000_000);
    expect(d.slots.result).toBe(-20_000_000);
    expect(d.total.drop).toBe(1_200_000_000);
    expect(d.total.result).toBe(130_000_000);
    expect(d.total.hold).toBeCloseTo((130 / 1200) * 100, 6);
    expect(d.slotsAvailable).toBe(true);
    expect(d.usesAce).toBe(false);
  });

  it("marks slots unavailable when Statistics has no monthly slots data", () => {
    const zero = { drop: 0, result: 0, headCount: 0, hold: 0 };
    expect(
      deriveDisplayedMonthly(day({ mtdSlots: zero, mtdSlotsAvailable: false }))!.slotsAvailable,
    ).toBe(false);
  });

  it("treats a CLOSED zero as data (0 and 0.0%), not as unavailable", () => {
    const zero = { drop: 0, result: 0, headCount: 0, hold: 0 };
    const d = deriveDisplayedMonthly(day({ mtdSlots: zero, mtdSlotsAvailable: true }))!;
    expect(d.slotsAvailable).toBe(true);
    expect(d.slotsDropAvailable).toBe(true);
    expect(d.slotsResultAvailable).toBe(true);
    expect(d.slots.drop).toBe(0);
    expect(d.slots.result).toBe(0);
    expect(d.slots.hold).toBe(0);
  });

  it("company monthly total = sum of displayed monthly cards", () => {
    const a = deriveDisplayedMonthly(day());
    const b = deriveDisplayedMonthly(day({ casinoId: "c2" }));
    const sum = sumDisplayedToday([a, b]);
    expect(sum.drop).toBe(2_400_000_000);
    expect(sum.result).toBe(260_000_000);
  });
});

describe("closed-day slots result (cashdesk_win − card balance)", () => {
  it("uses cashdesk_win minus players_card_balance, never net_win and never a second cashless subtraction", () => {
    expect(
      closedDaySlotsResult({ cashdesk_win: 12_000_000, players_card_balance: 2_000_000 }),
    ).toBe(10_000_000);
  });

  it("supports a negative result and null fields", () => {
    expect(closedDaySlotsResult({ cashdesk_win: 1_000, players_card_balance: 4_000 })).toBe(-3_000);
    expect(closedDaySlotsResult({})).toBe(0);
    expect(closedDaySlotsResult({ cashdesk_win: null, players_card_balance: null })).toBe(0);
  });

  it("MTD sums the formula over several closed days", () => {
    const rows = [
      { cashdesk_win: 10_000_000, players_card_balance: 1_000_000 },
      { cashdesk_win: 5_000_000, players_card_balance: 7_000_000 },
      { cashdesk_win: 0, players_card_balance: 0 },
    ];
    expect(sumClosedSlotsResult(rows)).toBe(7_000_000);
  });

  it("a closed zero day is data (0), not missing", () => {
    const d = deriveDisplayedToday(
      day({ slots: { drop: 0, result: 0, headCount: 0, hold: 0 }, slotsAvailable: true }),
      null,
    )!;
    expect(d.slotsResultAvailable).toBe(true);
    expect(d.slots.result).toBe(0);
    expect(d.slots.hold).toBe(0);
  });
});

it("keeps an explicitly retained ACE value labelled until manager close",()=>{
 const previous=ace({fresh:false,retained:true,ageMs:1200000});
 const open=deriveDisplayedToday(day({slotsAvailable:false}),previous)!;
 expect(open.slots.result).toBe(8000000);
 expect(open.aceHint).toContain("Last ACE reading");
 expect(deriveDisplayedToday(day({finalized:true}),previous)!.slots.result).toBe(1000000);
 expect(deriveDisplayedToday(day({finalized:true}),ace())!.usesAce).toBe(false);
});
