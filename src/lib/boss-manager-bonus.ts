export const BOSS_BONUS_POLICY_START = "2026-12-01";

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

type OfficeBonus = { amount: number | null; status: "estimate" | "provisional" | "final" | "unavailable" };

/** A mixed group uses closed branches' actual snapshots, and remains provisional. */
export function bossOfficeBonus(inputs: BossBonusInput[], frozenAmount: number | null = null): OfficeBonus {
  const unavailable: OfficeBonus = { amount: null, status: "unavailable" };
  const company: BossBonusInput[] = [];
  for (const slug of OFFICE_CASINOS) {
    const branches = inputs.filter((input) => input.slug === slug);
    if (branches.length !== 1) return unavailable;
    company.push(branches[0]);
  }
  if (company.every((input) => input.closed)) {
    return frozenAmount == null ? unavailable : { amount: frozenAmount, status: "final" };
  }

  let profitTzs = 0;
  for (const input of company) {
    if (input.profit_before_bonuses === null || !Number.isFinite(input.profit_before_bonuses)) return unavailable;
    profitTzs += input.profit_before_bonuses;
  }
  const status = company.some((input) => input.closed) ? "provisional" : "estimate";
  const profitUsd = profitTzs / OFFICE_BONUS_TZS_PER_USD;
  if (profitUsd < 150_000) return { amount: 0, status };
  const bonusUsd = 150_000 * 0.02
    + Math.min(profitUsd - 150_000, 50_000) * 0.03
    + Math.min(Math.max(profitUsd - 200_000, 0), 100_000) * 0.05
    + Math.max(profitUsd - 300_000, 0) * 0.10;
  return { amount: bonusUsd * OFFICE_BONUS_TZS_PER_USD, status };
}
