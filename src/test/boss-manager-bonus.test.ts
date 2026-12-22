import { describe, expect, it } from "vitest";
import { bossManagerBonus, bossOfficeBonus, postedBossUnplanned, type BossBonusInput } from "@/lib/boss-manager-bonus";

const inputs = (profits: number[]) => ["arusha", "dodoma", "mbeya", "mwanza"].map<BossBonusInput>((slug, index) => ({
  slug, closed: false, saved_manager_bonus: null, profit_before_bonuses: profits[index],
}));

describe("Bonus Managers", () => {
  it.each([
    [-1, 0], [0, 0], [79_999_999, 0], [80_000_000, 2_400_000], [100_000_000, 4_400_000],
  ])("calculates profit of %d TZS as %d TZS", (profit, bonus) => {
    expect(bossManagerBonus(profit)).toBe(bonus);
  });
});

describe("Bonus Office", () => {
  it.each([
    [149_999, 0], [150_000, 8_100_000], [200_000, 12_150_000], [300_000, 25_650_000], [350_000, 39_150_000],
  ])("pools an equivalent of %d USD into %d TZS of bonus", (usd, bonus) => {
    expect(bossOfficeBonus(inputs([usd * 2700, 0, 0, 0])).amount).toBe(bonus);
  });

  it("uses TZS 2,700 per USD without rounding away the threshold or fractional USD", () => {
    expect(bossOfficeBonus(inputs([404_999_999, 0, 0, 0])).amount).toBe(0);
    expect(bossOfficeBonus(inputs([945_001_350, 0, 0, 0])).amount).toBe(39_150_135);
  });

  it("pools all four actuals, including a loss", () => {
    expect(bossOfficeBonus(inputs([500e6, 200e6, 150e6, 95e6])).amount).toBe(39_150_000);
    expect(bossOfficeBonus(inputs([150e6, 150e6, 150e6, -45e6])).amount).toBe(8_100_000);
    expect(bossOfficeBonus(inputs([150e6, 150e6, 150e6, -45_000_001])).amount).toBe(0);
    expect(bossOfficeBonus(inputs([-945e6, 0, 0, 0])).amount).toBe(0);
  });

  it("requires all four cities and a usable basis for each", () => {
    const cities = inputs([500e6, 200e6, 150e6, 95e6]);
    expect(bossOfficeBonus(cities.slice(0, 3)).amount).toBeNull();
    expect(bossOfficeBonus([...cities, { ...cities[0], slug: "other" }]).amount).toBe(39_150_000);
    expect(bossOfficeBonus([...cities.slice(0, 3), cities[0]]).amount).toBeNull();
    expect(bossOfficeBonus([...cities.slice(0, 3), { ...cities[3], slug: "other" }]).amount).toBeNull();
    expect(bossOfficeBonus([...cities.slice(0, 3), { ...cities[3], closed: true }])).toEqual({ amount: 39_150_000, status: "provisional" });
    expect(bossOfficeBonus([...cities.slice(0, 3), { ...cities[3], profit_before_bonuses: null }]).amount).toBeNull();
  });
});

it("uses a company freeze only after all four branches have closed", () => {
  const cityInputs = inputs([500e6, 200e6, 150e6, 95e6]);
  const mixed = cityInputs.map((branch, index) => ({ ...branch, closed: index !== 0 }));
  const closed = mixed.map((branch) => ({ ...branch, closed: true }));
  expect(bossOfficeBonus(mixed, 8e6)).toEqual({ amount: 39_150_000, status: "provisional" });
  expect(bossOfficeBonus(closed)).toEqual({ amount: null, status: "unavailable" });
  expect(bossOfficeBonus(closed, 0)).toEqual({ amount: 0, status: "final" });
});

it("includes unique posted Unplanned expenses and excludes items already in closing actuals", () => {
  const posting = { paid: true, business_date: "2026-12-10", paid_business_date: "2026-12-11" };
  const linked = { ...posting, amount_tzs: 3e6, expense_id: "e" };
  const cash = { ...posting, amount_tzs: 2e6, wallet_tx_id: "w" };
  const items = [linked, linked, cash, cash,
    { ...cash, wallet_tx_id: "unpaid", paid: false },
    { ...cash, wallet_tx_id: "future", paid_business_date: "2026-12-28" },
    { ...cash, wallet_tx_id: "reversal", reversal_of: "original" },
    { ...cash, wallet_tx_id: "void", voided_at: "2026-12-20" },
    { ...cash, wallet_tx_id: null },
  ];
  expect(postedBossUnplanned(items, "2026-12-01", "2026-12-22", false)).toBe(5e6);
  expect(postedBossUnplanned(items, "2026-12-01", "2026-12-22", true)).toBe(2e6);
  expect(postedBossUnplanned([linked, { ...linked, amount_tzs: 4e6 }], "2026-12-01", "2026-12-22", false)).toBeNull();
});
