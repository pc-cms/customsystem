import { describe, it, expect } from "vitest";
import { bossManagerBonus } from "@/lib/boss-manager-bonus";

describe("Dashboard TV manager bonus", () => {
  it("closed month uses the bonus fixed in Office, even when the TV formula gives 0", () => {
    // Arusha, November 2026
    expect(bossManagerBonus(196_079_895, 203_016_228, 2_321_913.9515)).toBe(2_321_913.9515);
  });
  it("open month stays 5% of Result − Estimated Expenses, never below zero", () => {
    expect(bossManagerBonus(1_000_000, 400_000, null)).toBe(30_000);
    expect(bossManagerBonus(400_000, 1_000_000, undefined)).toBe(0);
  });
});
