import { addDaysIso, daysInclusive, isIsoDate, latestCompleteWeekStart, SLOT_WEEK_START } from "./lottery-period";
import type { SlotSourceRow } from "./slot-lottery";

export const SLOT_REPORT_UPDATE_REQUIRED = "slot_report_update_required";

export interface SlotAccess {
  businessDateToday: string;
  financialScope: "all" | "shift" | "none";
  dayHorizon: "today" | "7d" | "30d" | "all";
  minDate: string | null;
  maxDateExclusive: string | null;
}

export interface SlotLotteryReport {
  casinoId: string;
  from: string;
  toExclusive: string;
  rows: SlotSourceRow[];
  dates: string[];
  lastSourceUpdate: string | null;
  allFinal: boolean;
  businessDateToday: string;
  sourceRows: number;
  nullHandleCount: number;
  negativeHandleCount: number;
}

export interface SlotPeriod { from: string; to: string }

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** Missing/old metadata must never be interpreted as unrestricted access. */
export function parseSlotAccess(json: unknown): SlotAccess | null {
  const j = record(json);
  const scope = j.slot_financial_scope;
  const horizon = j.slot_day_horizon;
  if (
    j.slot_report_version !== 2 || !isIsoDate(j.business_date_today) ||
    !["all", "shift", "none"].includes(scope as string) ||
    !["today", "7d", "30d", "all"].includes(horizon as string)
  ) return null;

  const today = j.business_date_today;
  const min = j.slot_min_date;
  const max = j.slot_max_date_exclusive;
  // Check the complete contract, including the intersection of history and
  // financial scope. An incomplete response cannot accidentally lift limits.
  if (horizon === "all") {
    if (scope !== "all" || min !== null || max !== null) return null;
  } else {
    if ((scope === "shift" || scope === "none") && horizon !== "today") return null;
    const expectedMin = addDaysIso(today, horizon === "7d" ? -6 : horizon === "30d" ? -29 : 0);
    if (min !== expectedMin || max !== addDaysIso(today, 1)) return null;
  }
  return {
    businessDateToday: today,
    financialScope: scope as SlotAccess["financialScope"],
    dayHorizon: horizon as SlotAccess["dayHorizon"],
    minDate: min as string | null,
    maxDateExclusive: max as string | null,
  };
}

export const isValidSlotPeriod = ({ from, to }: SlotPeriod): boolean =>
  isIsoDate(from) && isIsoDate(to) && from <= to && daysInclusive(from, to) <= 366;

/** Never clamp a requested week to the allowed dates and call it a full week. */
export function isSlotPeriodAllowed(access: SlotAccess, period: SlotPeriod): boolean {
  return access.financialScope !== "none" && isValidSlotPeriod(period) &&
    (access.minDate === null || period.from >= access.minDate) &&
    (access.maxDateExclusive === null || period.to < access.maxDateExclusive);
}

export function defaultSlotPeriod(access: SlotAccess): SlotPeriod {
  const from = latestCompleteWeekStart(access.businessDateToday, SLOT_WEEK_START);
  const week = { from, to: addDaysIso(from, 6) };
  return isSlotPeriodAllowed(access, week)
    ? week : { from: access.businessDateToday, to: access.businessDateToday };
}

/** Validate the versioned quality contract before any tickets are calculated. */
export function parseSlotReport(
  json: unknown,
  expected: { casinoId: string; from: string; toExclusive: string },
): SlotLotteryReport {
  const j = record(json);
  if (j.casino_id !== expected.casinoId || j.from !== expected.from || j.to_exclusive !== expected.toExclusive) {
    throw new Error("The report returned a different casino or period than requested.");
  }
  const updateRequired = () => { throw new Error(SLOT_REPORT_UPDATE_REQUIRED); };
  if (j.source_quality_version !== 1) return updateRequired();
  const sourceRows = count(j.source_rows);
  const nullHandleCount = count(j.null_handle_count);
  const negativeHandleCount = count(j.negative_handle_count);
  if (
    sourceRows === null || nullHandleCount === null || negativeHandleCount === null ||
    nullHandleCount + negativeHandleCount > sourceRows || !isIsoDate(j.business_date_today) ||
    !Array.isArray(j.rows) || !Array.isArray(j.dates) ||
    !j.dates.every((d) => isIsoDate(d) && d >= expected.from && d < expected.toExclusive)
  ) return updateRequired();

  const seen = new Set<string>();
  const rows: SlotSourceRow[] = j.rows.map((value) => {
    const r = record(value);
    const n = count(r.source_rows), missing = count(r.null_handle_count), negative = count(r.negative_handle_count);
    const days = count(r.days);
    const handle = r.handle === null ? null
      : (typeof r.handle === "number" || typeof r.handle === "string") && String(r.handle).trim() !== ""
        ? Number(r.handle) : NaN;
    if (
      typeof r.identity_id !== "string" || !r.identity_id || seen.has(r.identity_id) ||
      (r.ace_id !== null && typeof r.ace_id !== "string") ||
      (r.name !== null && typeof r.name !== "string") ||
      n === null || n === 0 || missing === null || negative === null || missing + negative > n ||
      days === null || days === 0 || days > n ||
      (missing + negative > 0 ? handle !== null : handle === null || !Number.isFinite(handle) || handle < 0)
    ) return updateRequired();
    seen.add(r.identity_id);
    return {
      identity_id: r.identity_id, ace_id: r.ace_id as string | null, name: r.name as string | null,
      handle, days, source_rows: n, null_handle_count: missing, negative_handle_count: negative,
    };
  });
  if (
    rows.reduce((sum, row) => sum + row.source_rows, 0) !== sourceRows ||
    rows.reduce((sum, row) => sum + row.null_handle_count, 0) !== nullHandleCount ||
    rows.reduce((sum, row) => sum + row.negative_handle_count, 0) !== negativeHandleCount
  ) return updateRequired();

  return {
    ...expected, rows, dates: j.dates as string[],
    lastSourceUpdate: typeof j.last_source_update === "string" ? j.last_source_update : null,
    allFinal: j.all_final === true,
    businessDateToday: j.business_date_today,
    sourceRows, nullHandleCount, negativeHandleCount,
  };
}
