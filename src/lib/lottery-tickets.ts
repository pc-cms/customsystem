/**
 * Pure rules for the analytical lottery reports in Tips & Bonuses
 * (Live and Slot Lottery). No I/O — safe to unit-test.
 *
 * These are NOT the Club lottery (sold tickets); that module is separate.
 */

/** Default Live step: one ticket per 500 000 of a day's player result. */
export const TICKET_UNIT = 500_000;
/** Default Live round-up: a leftover of at least this much adds one ticket. */
export const ROUNDUP_THRESHOLD = 270_000;
/** Default Slot rule: one ticket per 3 000 000 of a business day's Handle. */
export const DEFAULT_SLOT_HANDLE_PER_TICKET = 3_000_000;
/** Default Slot round-up: a leftover of at least this much adds one ticket. */
export const DEFAULT_SLOT_ROUND_UP_FROM = 2_000_000;
/** Upper bound mirrored by the database constraint. */
export const MAX_RULE_AMOUNT = 1_000_000_000_000;

export interface LiveRules {
  /** TZS of player loss per ticket (day result < 0). */
  lossPerTicket: number;
  /** TZS of player win per ticket (day result > 0). */
  winPerTicket: number;
  /** A leftover of at least this many TZS adds one more ticket. */
  roundUpFrom: number;
}

export const DEFAULT_LIVE_RULES: LiveRules = {
  lossPerTicket: TICKET_UNIT,
  winPerTicket: TICKET_UNIT,
  roundUpFrom: ROUNDUP_THRESHOLD,
};

/** True for a positive whole TZS amount within the allowed range. */
export const isValidRuleAmount = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && Number.isInteger(n) && n >= 1 && n <= MAX_RULE_AMOUNT;

/**
 * Parse a user-typed amount ("3 000 000") into a positive whole number.
 * Returns null for blank, zero, negative, fractional or non-numeric input.
 */
export const parseRuleAmount = (raw: unknown): number | null => {
  if (typeof raw === "number") return isValidRuleAmount(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const s = raw.replace(/[\s\u00a0\u202f]/g, "");
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return isValidRuleAmount(n) ? n : null;
};

export type LiveRuleDraft = { [K in keyof LiveRules]: number | null };
export type LiveRuleErrors = Partial<Record<keyof LiveRules, string>>;

/** Field-level problems of a Live rule draft; empty object = valid. */
export const validateLiveRules = (r: LiveRuleDraft): LiveRuleErrors => {
  const e: LiveRuleErrors = {};
  if (!isValidRuleAmount(r.lossPerTicket)) e.lossPerTicket = "Enter a whole amount above 0";
  if (!isValidRuleAmount(r.winPerTicket)) e.winPerTicket = "Enter a whole amount above 0";
  if (!isValidRuleAmount(r.roundUpFrom)) {
    e.roundUpFrom = "Enter a whole amount above 0";
  } else if (
    (isValidRuleAmount(r.lossPerTicket) && r.roundUpFrom > r.lossPerTicket) ||
    (isValidRuleAmount(r.winPerTicket) && r.roundUpFrom > r.winPerTicket)
  ) {
    e.roundUpFrom = "Cannot be more than either amount per ticket";
  }
  return e;
};

export const isValidLiveRules = (r: LiveRuleDraft): r is LiveRules =>
  Object.keys(validateLiveRules(r)).length === 0;

/**
 * Tickets for ONE day's result (player perspective: negative = player lost,
 * positive = player won). One ticket per full step of the matching rate,
 * plus one more when the leftover reaches the round-up amount. No multiplier.
 */
export const ticketsForResult = (result: number, rules: LiveRules = DEFAULT_LIVE_RULES): number => {
  if (!Number.isFinite(result) || !isValidLiveRules(rules)) return 0;
  const amount = Math.abs(result);
  if (amount === 0) return 0;
  const unit = result < 0 ? rules.lossPerTicket : rules.winPerTicket;
  const full = Math.floor(amount / unit);
  const remainder = amount - full * unit;
  return full + (remainder >= rules.roundUpFrom ? 1 : 0);
};

/** Weekly tickets = sum of independent daily tickets (wins and losses are never netted). */
export const ticketsForDays = (dailyResults: number[], rules: LiveRules = DEFAULT_LIVE_RULES): number =>
  dailyResults.reduce((s, r) => s + ticketsForResult(r, rules), 0);

export interface SlotRules {
  /** TZS of Handle per ticket, per ACE profile per business day. */
  handlePerTicket: number;
  /** A leftover of at least this many TZS adds one more ticket. */
  roundUpFrom: number;
}

export const DEFAULT_SLOT_RULES: SlotRules = {
  handlePerTicket: DEFAULT_SLOT_HANDLE_PER_TICKET,
  roundUpFrom: DEFAULT_SLOT_ROUND_UP_FROM,
};

export type SlotRuleDraft = { [K in keyof SlotRules]: number | null };
export type SlotRuleErrors = Partial<Record<keyof SlotRules, string>>;

/** Field-level problems of a Slot rule draft; empty object = valid. */
export const validateSlotRules = (r: SlotRuleDraft): SlotRuleErrors => {
  const e: SlotRuleErrors = {};
  if (!isValidRuleAmount(r.handlePerTicket)) e.handlePerTicket = "Enter a whole amount above 0";
  if (!isValidRuleAmount(r.roundUpFrom)) {
    e.roundUpFrom = "Enter a whole amount above 0";
  } else if (isValidRuleAmount(r.handlePerTicket) && r.roundUpFrom > r.handlePerTicket) {
    e.roundUpFrom = "Cannot be more than Handle per ticket";
  }
  return e;
};

export const isValidSlotRules = (r: SlotRuleDraft): r is SlotRules =>
  Object.keys(validateSlotRules(r)).length === 0;

/**
 * Slot tickets for ONE ACE profile on ONE business day: whole steps of the
 * day's Handle, plus one more when the leftover reaches the round-up amount.
 * A missing or negative Handle is unknown (null), never zero. Weekly tickets
 * are the sum of these daily figures. The database applies the same rule when
 * a day is recorded; this copy documents and tests it.
 */
export const slotDayTickets = (dayHandle: number | null | undefined, rules: SlotRules = DEFAULT_SLOT_RULES): number | null => {
  if (dayHandle == null || !Number.isFinite(dayHandle) || dayHandle < 0) return null;
  if (!isValidSlotRules(rules)) return null;
  const full = Math.floor(dayHandle / rules.handlePerTicket);
  const remainder = dayHandle - full * rules.handlePerTicket;
  return full + (remainder >= rules.roundUpFrom ? 1 : 0);
};
