import { describe, expect, it } from "vitest";
import { bossManagerBonus, bossOfficeBonus, type BossBonusInput } from "@/lib/boss-manager-bonus";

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
    expect(bossOfficeBonus(inputs([usd * 2700, 0, 0, 0]))).toBe(bonus);
  });

  it("uses TZS 2,700 per USD without rounding away the threshold or fractional USD", () => {
    expect(bossOfficeBonus(inputs([404_999_999, 0, 0, 0]))).toBe(0);
    expect(bossOfficeBonus(inputs([945_001_350, 0, 0, 0]))).toBe(39_150_135);
  });

  it("pools all four actuals, including a loss", () => {
    expect(bossOfficeBonus(inputs([500e6, 200e6, 150e6, 95e6]))).toBe(39_150_000);
    expect(bossOfficeBonus(inputs([150e6, 150e6, 150e6, -45e6]))).toBe(8_100_000);
    expect(bossOfficeBonus(inputs([150e6, 150e6, 150e6, -45_000_001]))).toBe(0);
    expect(bossOfficeBonus(inputs([-945e6, 0, 0, 0]))).toBe(0);
  });

  it("requires one usable open-month input for each of the four cities", () => {
    const cities = inputs([500e6, 200e6, 150e6, 95e6]);
    expect(bossOfficeBonus(cities.slice(0, 3))).toBeNull();
    expect(bossOfficeBonus([...cities, { ...cities[0], slug: "other" }])).toBe(39_150_000);
    expect(bossOfficeBonus([...cities.slice(0, 3), cities[0]])).toBeNull();
    expect(bossOfficeBonus([...cities.slice(0, 3), { ...cities[3], slug: "other" }])).toBeNull();
    expect(bossOfficeBonus([...cities.slice(0, 3), { ...cities[3], closed: true }])).toBeNull();
    expect(bossOfficeBonus([...cities.slice(0, 3), { ...cities[3], profit_before_bonuses: null }])).toBeNull();
  });
});
