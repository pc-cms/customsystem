export function bossManagerBonus(profitBeforeBonuses: number): number {
  if (profitBeforeBonuses < 80_000_000) return 0;
  return 2_400_000 + (profitBeforeBonuses - 80_000_000) * 0.10;
}

const OFFICE_CASINOS = ["arusha", "dodoma", "mbeya", "mwanza"];
const OFFICE_BONUS_TZS_PER_USD = 2700;

export type BossBonusInput = {
  slug: string | null;
  closed: boolean;
  profit_before_bonuses: number | null;
  saved_manager_bonus: number | null;
};

/** Office has no close snapshot. Only a complete, current-month view can show an estimate. */
export function bossOfficeBonus(inputs: BossBonusInput[]): number | null {
  let profitTzs = 0;
  for (const slug of OFFICE_CASINOS) {
    const branches = inputs.filter((input) => input.slug === slug);
    const [branch] = branches;
    if (branches.length !== 1 || branch.closed || branch.profit_before_bonuses === null || !Number.isFinite(branch.profit_before_bonuses)) {
      return null;
    }
    profitTzs += branch.profit_before_bonuses;
  }

  const profitUsd = profitTzs / OFFICE_BONUS_TZS_PER_USD;
  if (profitUsd < 150_000) return 0;
  const bonusUsd = 150_000 * 0.02
    + Math.min(profitUsd - 150_000, 50_000) * 0.03
    + Math.min(Math.max(profitUsd - 200_000, 0), 100_000) * 0.05
    + Math.max(profitUsd - 300_000, 0) * 0.10;
  return bonusUsd * OFFICE_BONUS_TZS_PER_USD;
}
