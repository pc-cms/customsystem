/**
 * Lottery daily ledger — the client-side model of the Live Lottery and Slot
 * Lottery reports (Tips & Bonuses).
 *
 * The database records every completed business day once and returns one
 * result per period. Nothing here calculates official tickets: this file only
 * validates that result and adds the historical ticket calculation to the
 * recorded daily tickets. The historical calculation remains itemized, and
 * the open day is provisional and excluded from the official total.
 */
import { formatNumberSpaces } from "@/lib/currency";
import { addDaysIso, daysInclusive, isIsoDate } from "@/lib/lottery-period";

export const LOTTERY_UPDATE_REQUIRED = "lottery_update_required";
export const LOTTERY_CONTRACT_VERSION = 3;
/** Longest period one report may cover (mirrors the database). */
export const MAX_REPORT_DAYS = 92;

export type LotteryKind = "slot" | "live";
export type DayState = "historical" | "closed" | "pending" | "incomplete" | "open" | "future";
export type CellState = "historical" | "closed" | "open";
export type PeriodMode = "historical" | "ledger" | "transition";

export interface LotteryRule {
  id: string;
  effectiveBusinessDate: string;
  /** Slot only. */
  handlePerTicket: number | null;
  /** Live only. */
  lossPerTicket: number | null;
  winPerTicket: number | null;
  roundUpFrom: number;
  /** Null for the standard amounts set when daily records began. */
  savedAt: string | null;
}

export interface KindRules {
  /** Earliest date this user may open; null = no limit. */
  minDate: string | null;
  depth: "week" | "30d" | "all";
  /** Rule in effect on the current business day; null before daily records begin. */
  current: LotteryRule | null;
  /** Saved rule that starts on a later business day. */
  scheduled: LotteryRule | null;
}

export interface LegacyRules {
  slotHandlePerTicket: number;
  liveLossPerTicket: number;
  liveWinPerTicket: number;
  liveRoundUpFrom: number;
}

/** A Slot week (Wednesday–Tuesday) that is not closed yet: its recorded days can still be recalculated. */
export interface SlotOpenWeek {
  start: string;
  end: string;
  /** Days of this week that already have a daily record. */
  recordedDays: number;
}

/** Status of exactly one Slot week; null for any other period and for Live. */
export interface SlotWeekStatus {
  start: string;
  state: "open" | "closed";
  closedAt: string | null;
  closedMode: "manual" | "auto" | null;
  closedBy: string | null;
  canClose: boolean;
  canRecalculate: boolean;
}

export interface LotteryRulesState {
  casinoId: string;
  canWrite: boolean;
  businessDateToday: string;
  /** First business day with daily records. */
  cutover: string;
  /** Business day from which amounts saved now would apply. */
  nextEffective: string;
  legacy: LegacyRules;
  /** Slot weeks that are not closed, oldest first. */
  slotOpenWeeks: SlotOpenWeek[];
  slot: KindRules;
  live: KindRules;
}

export interface LedgerDay {
  date: string;
  state: DayState;
  frozenAt: string | null;
  sourceAsOf: string | null;
  sourceChanged: boolean;
  reason: string | null;
  tickets: number | null;
  profiles: number | null;
  rule: LotteryRule | null;
}

export interface LedgerCell {
  date: string;
  state: CellState;
  amount: number | null;
  tickets: number | null;
}

export interface LedgerSourceRow {
  key: string;
  name: string;
  ref: string | null;
  cells: LedgerCell[];
  legacyDays: number;
  legacyUnknown: boolean;
  legacyAmount: number | null;
  legacyTickets: number | null;
}

export interface LedgerReport {
  casinoId: string;
  kind: LotteryKind;
  from: string;
  toExclusive: string;
  businessDateToday: string;
  cutover: string;
  generatedAt: string | null;
  openSourceAsOf: string | null;
  week: SlotWeekStatus | null;
  days: LedgerDay[];
  rows: LedgerSourceRow[];
}

// ── parsing ──────────────────────────────────────────────────────────
const rec = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const updateRequired = (): never => { throw new Error(LOTTERY_UPDATE_REQUIRED); };
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const amountOrNull = (v: unknown): number | null | undefined => {
  if (v === null || v === undefined) return null;
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const positiveInt = (v: unknown): number | null => {
  const n = amountOrNull(v);
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 1 ? n : null;
};
const countOrNull = (v: unknown): number | null | undefined => {
  if (v === null || v === undefined) return null;
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;
};

/** Add known whole ticket counts without allowing a rounded JavaScript total. */
export const sumTicketCounts = (counts: Iterable<number | null>): number => {
  let total = 0;
  for (const count of counts) {
    if (count === null) continue;
    if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(total + count)) return updateRequired();
    total += count;
  }
  return total;
};

const parseRule = (kind: LotteryKind, json: unknown): LotteryRule | null => {
  if (json === null || json === undefined) return null;
  const j = rec(json);
  const round = positiveInt(j.round_up_from);
  const handle = positiveInt(j.handle_per_ticket);
  const loss = positiveInt(j.loss_per_ticket);
  const win = positiveInt(j.win_per_ticket);
  if (!str(j.id) || !isIsoDate(j.effective_business_date) || round === null) return updateRequired();
  if (kind === "slot" ? handle === null || round > handle : loss === null || win === null || round > loss || round > win) {
    return updateRequired();
  }
  return {
    id: j.id as string,
    effectiveBusinessDate: j.effective_business_date,
    handlePerTicket: kind === "slot" ? handle : null,
    lossPerTicket: kind === "live" ? loss : null,
    winPerTicket: kind === "live" ? win : null,
    roundUpFrom: round,
    savedAt: str(j.saved_at),
  };
};

const parseKindRules = (kind: LotteryKind, json: unknown): KindRules => {
  const j = rec(json);
  // A missing limit must never read as "no limit": the depth has to say so.
  if (!["week", "30d", "all"].includes(j.depth as string)) return updateRequired();
  if (j.depth === "all" ? j.min_date !== null : !isIsoDate(j.min_date)) return updateRequired();
  return {
    minDate: (j.min_date as string | null) ?? null,
    depth: j.depth as KindRules["depth"],
    current: parseRule(kind, j.current),
    scheduled: parseRule(kind, j.scheduled),
  };
};

const parseOpenWeeks = (json: unknown): SlotOpenWeek[] => {
  if (json === null || json === undefined) return [];
  if (!Array.isArray(json)) return updateRequired();
  return json.map((value) => {
    const w = rec(value);
    const recorded = countOrNull(w.recorded_days);
    if (!isIsoDate(w.start) || !isIsoDate(w.end) || w.end !== addDaysIso(w.start, 6) || recorded == null) return updateRequired();
    return { start: w.start, end: w.end, recordedDays: recorded };
  });
};

const parseWeekStatus = (json: unknown, from: string): SlotWeekStatus | null => {
  if (json === null || json === undefined) return null;
  const w = rec(json);
  const closed = w.state === "closed";
  if (w.start !== from || (!closed && w.state !== "open")) return updateRequired();
  if (closed && (!str(w.closed_at) || (w.closed_mode !== "manual" && w.closed_mode !== "auto"))) return updateRequired();
  return {
    start: from,
    state: closed ? "closed" : "open",
    closedAt: closed ? str(w.closed_at) : null,
    closedMode: closed ? (w.closed_mode as "manual" | "auto") : null,
    closedBy: closed ? str(w.closed_by) : null,
    // A closed week can never be recalculated or closed again, whatever was returned.
    canClose: !closed && w.can_close === true,
    canRecalculate: !closed && w.can_recalculate === true,
  };
};

export function parseLotteryRules(casinoId: string, json: unknown): LotteryRulesState {
  const j = rec(json);
  if (j.casino_id !== casinoId) throw new Error("Rules were returned for a different casino.");
  const legacy = rec(j.legacy);
  const slotLegacy = positiveInt(legacy.slot_handle_per_ticket);
  const loss = positiveInt(legacy.live_loss_per_ticket);
  const win = positiveInt(legacy.live_win_per_ticket);
  const round = positiveInt(legacy.live_round_up_from);
  if (
    j.contract_version !== LOTTERY_CONTRACT_VERSION ||
    !isIsoDate(j.business_date_today) || !isIsoDate(j.cutover_business_date) || !isIsoDate(j.next_effective_business_date) ||
    slotLegacy === null || loss === null || win === null || round === null
  ) return updateRequired();
  return {
    casinoId,
    canWrite: j.can_write === true,
    businessDateToday: j.business_date_today,
    cutover: j.cutover_business_date,
    nextEffective: j.next_effective_business_date,
    legacy: { slotHandlePerTicket: slotLegacy, liveLossPerTicket: loss, liveWinPerTicket: win, liveRoundUpFrom: round },
    slotOpenWeeks: parseOpenWeeks(j.slot_open_weeks),
    slot: parseKindRules("slot", j.slot),
    live: parseKindRules("live", j.live),
  };
}

const DAY_STATES: DayState[] = ["historical", "closed", "pending", "incomplete", "open", "future"];
const CELL_STATES: CellState[] = ["historical", "closed", "open"];

/** Validate the whole result before anything is shown; a partial or older shape is refused. */
export function parseLedgerReport(
  json: unknown,
  expected: { casinoId: string; kind: LotteryKind; from: string; toExclusive: string },
): LedgerReport {
  const j = rec(json);
  if (
    j.casino_id !== expected.casinoId || j.kind !== expected.kind ||
    j.from !== expected.from || j.to_exclusive !== expected.toExclusive
  ) throw new Error("The report returned a different casino, report or period than requested.");
  if (
    j.contract_version !== LOTTERY_CONTRACT_VERSION || !isIsoDate(j.business_date_today) ||
    !isIsoDate(j.cutover_business_date) || !Array.isArray(j.days) || !Array.isArray(j.rows)
  ) return updateRequired();

  const length = daysInclusive(expected.from, expected.toExclusive) - 1;
  if (j.days.length !== length) return updateRequired();
  const days: LedgerDay[] = j.days.map((value, i) => {
    const d = rec(value);
    const tickets = countOrNull(d.tickets), profiles = countOrNull(d.profiles);
    const state = d.state as DayState;
    if (d.date !== addDaysIso(expected.from, i) || !DAY_STATES.includes(state) || tickets === undefined || profiles === undefined) {
      return updateRequired();
    }
    // A closed day always carries its totals and its rule; a day before the start never has a record.
    if (state === "closed" && (tickets === null || profiles === null || d.rule == null)) return updateRequired();
    if ((state === "historical") !== ((d.date as string) < (j.cutover_business_date as string))) return updateRequired();
    return {
      date: d.date as string, state,
      frozenAt: str(d.frozen_at), sourceAsOf: str(d.source_as_of),
      sourceChanged: d.source_changed === true, reason: str(d.reason),
      tickets, profiles, rule: parseRule(expected.kind, d.rule),
    };
  });
  const closedDates = new Set(days.filter((d) => d.state === "closed").map((d) => d.date));
  const openDates = new Set(days.filter((d) => d.state === "open").map((d) => d.date));

  const seen = new Set<string>();
  const rows: LedgerSourceRow[] = j.rows.map((value) => {
    const r = rec(value);
    const legacyDays = countOrNull(r.legacy_days);
    const legacyAmount = amountOrNull(r.legacy_amount);
    const legacyTickets = countOrNull(r.legacy_tickets);
    if (
      typeof r.key !== "string" || !r.key || seen.has(r.key) || typeof r.name !== "string" ||
      (r.ref !== null && r.ref !== undefined && typeof r.ref !== "string") || !Array.isArray(r.cells) || r.cells.length === 0 ||
      legacyDays === null || legacyDays === undefined || legacyAmount === undefined || legacyTickets === undefined ||
      typeof r.legacy_unknown !== "boolean"
    ) return updateRequired();
    seen.add(r.key);
    const cellKeys = new Set<string>();
    const cells: LedgerCell[] = r.cells.map((cv) => {
      const c = rec(cv);
      const amount = amountOrNull(c.amount), tickets = countOrNull(c.tickets);
      const state = c.state as CellState;
      const id = `${c.date}|${state}`;
      if (!isIsoDate(c.date) || !CELL_STATES.includes(state) || amount === undefined || tickets === undefined || cellKeys.has(id)) {
        return updateRequired();
      }
      cellKeys.add(id);
      // Recorded figures are always complete, and only belong to a recorded day.
      if (state === "closed" && (amount === null || tickets === null || !closedDates.has(c.date))) return updateRequired();
      if (state === "open" && !openDates.has(c.date)) return updateRequired();
      return { date: c.date, state, amount, tickets };
    });
    if (cells.filter((c) => c.state === "historical").length !== legacyDays) return updateRequired();
    return {
      key: r.key, name: r.name.trim() || "—", ref: (r.ref as string | null) ?? null, cells,
      legacyDays, legacyUnknown: r.legacy_unknown, legacyAmount, legacyTickets,
    };
  });

  // Each closed day's stored totals must match the rows that were returned.
  for (const day of days) {
    if (day.state !== "closed") continue;
    const dayCells = rows.flatMap((r) => r.cells.filter((c) => c.state === "closed" && c.date === day.date));
    if (dayCells.length !== day.profiles || sumTicketCounts(dayCells.map((c) => c.tickets)) !== day.tickets) return updateRequired();
  }

  const report: LedgerReport = {
    ...expected,
    businessDateToday: j.business_date_today,
    cutover: j.cutover_business_date,
    generatedAt: str(j.generated_at),
    openSourceAsOf: str(j.open_source_as_of),
    week: expected.kind === "slot" ? parseWeekStatus(j.week, expected.from) : null,
    days, rows,
  };
  // Reject unsafe subject/period totals inside the query parser, before the
  // report enters the cache or a component tries to render or print it.
  summarizeLedger(buildLedgerRows(report));
  return report;
}

// ── report rows ──────────────────────────────────────────────────────
export interface LedgerRow {
  key: string;
  name: string;
  /** ACE ID for Slot; empty for Live. */
  aceId: string;
  /** Official figures: historical tickets plus closed daily tickets; never the open day. */
  amount: number | null;
  tickets: number | null;
  /** Open business day estimate — never part of the official figures. */
  openAmount: number | null;
  openTickets: number | null;
  hasOpen: boolean;
  /** Historical contribution, itemized and already included in the official figures. */
  legacyAmount: number | null;
  legacyTickets: number | null;
  hasLegacy: boolean;
  cells: LedgerCell[];
}

export const periodMode = (days: LedgerDay[], rows: LedgerSourceRow[] = []): PeriodMode => {
  const historicalDays = days.filter((d) => d.state === "historical").length;
  // Legacy Live cells use their entry's UTC date. An overnight entry from the
  // preceding business day can therefore sit on the first ledger date.
  const hasLegacy = historicalDays > 0 || rows.some((r) => r.cells.some((c) => c.state === "historical"));
  return historicalDays === days.length ? "historical" : hasLegacy ? "transition" : "ledger";
};

/** Tickets desc, then amount desc, then name and ACE ID for a stable order. Unknown sorts last. */
export const compareLedgerDefault = (a: LedgerRow, b: LedgerRow): number =>
  (b.tickets ?? -1) - (a.tickets ?? -1) ||
  (b.amount ?? -Infinity) - (a.amount ?? -Infinity) ||
  a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
  a.aceId.localeCompare(b.aceId, "en", { numeric: true }) ||
  a.key.localeCompare(b.key);

export const buildLedgerRows = (report: LedgerReport): LedgerRow[] => {
  return report.rows
    .map((r): LedgerRow => {
      const closed = r.cells.filter((c) => c.state === "closed");
      const open = r.cells.filter((c) => c.state === "open");
      const hasLegacy = r.cells.some((c) => c.state === "historical");
      const legacyIncomplete = hasLegacy && (r.legacyUnknown || r.legacyTickets === null || r.legacyAmount === null);
      const closedTickets = sumTicketCounts(closed.map((c) => c.tickets));
      // Add already-calculated tickets, never pool Handle or daily Live results
      // for a new calculation. A missing historical part makes the whole row
      // unknown rather than presenting its closed-day subtotal as complete.
      const official = {
        amount: legacyIncomplete ? null : closed.reduce((s, c) => s + (c.amount ?? 0), 0) + (hasLegacy ? r.legacyAmount ?? 0 : 0),
        tickets: legacyIncomplete ? null : sumTicketCounts([closedTickets, hasLegacy ? r.legacyTickets : 0]),
      };
      return {
        key: r.key, name: r.name, aceId: r.ref ?? "",
        ...official,
        hasOpen: open.length > 0,
        openAmount: open.length ? open[0].amount : null,
        openTickets: open.length ? open[0].tickets : null,
        hasLegacy,
        legacyAmount: hasLegacy && !legacyIncomplete ? r.legacyAmount : null,
        legacyTickets: hasLegacy && !legacyIncomplete ? r.legacyTickets : null,
        cells: r.cells,
      };
    })
    .sort(compareLedgerDefault);
};

export interface LedgerTotals {
  profiles: number;
  eligible: number;
  tickets: number;
  amount: number;
  /** Profiles whose complete period figure is unknown, including any missing historical part. */
  unknownProfiles: number;
  openTickets: number;
  openEligible: number;
  openUnknown: number;
  legacyTickets: number;
  legacyEligible: number;
  legacyUnknown: number;
}

export const summarizeLedger = (rows: LedgerRow[]): LedgerTotals => ({
  profiles: rows.length,
  eligible: rows.filter((r) => (r.tickets ?? 0) >= 1).length,
  tickets: sumTicketCounts(rows.map((r) => r.tickets)),
  amount: rows.reduce((s, r) => s + (r.amount ?? 0), 0),
  unknownProfiles: rows.filter((r) => r.tickets === null).length,
  openTickets: sumTicketCounts(rows.map((r) => r.openTickets)),
  openEligible: rows.filter((r) => (r.openTickets ?? 0) >= 1).length,
  openUnknown: rows.filter((r) => r.hasOpen && r.openTickets === null).length,
  legacyTickets: sumTicketCounts(rows.map((r) => r.legacyTickets)),
  legacyEligible: rows.filter((r) => (r.legacyTickets ?? 0) >= 1).length,
  legacyUnknown: rows.filter((r) => r.hasLegacy && r.legacyTickets === null).length,
});

export interface LedgerStatus {
  mode: PeriodMode;
  days: number;
  closedDays: number;
  waitingDays: LedgerDay[];
  openDay: LedgerDay | null;
  futureDays: number;
  historicalDays: number;
  changedDays: LedgerDay[];
  /** Every day of the period is recorded, none before daily records began. */
  final: boolean;
  /** Short status for the screen. */
  label: string;
  /** Status printed with the ticket list — never "final" unless it is. */
  printLabel: string;
}

export const ledgerStatus = (report: LedgerReport): LedgerStatus => {
  const { days } = report;
  const mode = periodMode(days, report.rows);
  const count = (s: DayState) => days.filter((d) => d.state === s).length;
  const closedDays = count("closed");
  const final = mode === "ledger" && closedDays === days.length;
  const part = `${closedDays} of ${days.length} days closed`;
  return {
    mode, days: days.length, closedDays,
    waitingDays: days.filter((d) => d.state === "pending" || d.state === "incomplete"),
    openDay: days.find((d) => d.state === "open") ?? null,
    futureDays: count("future"),
    historicalDays: count("historical"),
    changedDays: days.filter((d) => d.sourceChanged),
    final,
    label: mode === "historical" ? "Historical calculation" : final ? "Closed" : part,
    printLabel: mode === "historical" ? "Historical calculation" : final ? "Final — all days closed"
      : `Not final — ${part}${mode === "transition" ? "; includes historical calculation" : ""}`,
  };
};

export interface LedgerView {
  report: LedgerReport;
  rows: LedgerRow[];
  totals: LedgerTotals;
  status: LedgerStatus;
  /** Positive official tickets, complete figures, and no closed day still waiting to be recorded. */
  printable: boolean;
}

export const buildLedgerView = (report: LedgerReport): LedgerView => {
  const rows = buildLedgerRows(report);
  const totals = summarizeLedger(rows);
  const status = ledgerStatus(report);
  return { report, rows, totals, status, printable: totals.eligible > 0 && totals.unknownProfiles === 0 && status.waitingDays.length === 0 };
};

/** Name / ACE ID search plus the "tickets ≥ 1" filter. Unknown figures always stay visible. */
export const filterLedgerRows = (rows: LedgerRow[], opts: { search: string; showZero: boolean }): LedgerRow[] => {
  const q = opts.search.trim().toLowerCase();
  return rows.filter((r) => {
    const anyTicket = r.tickets === null || r.tickets >= 1 ||
      (r.hasOpen && (r.openTickets === null || r.openTickets >= 1)) ||
      (r.hasLegacy && (r.legacyTickets === null || r.legacyTickets >= 1));
    if (!opts.showZero && !anyTicket) return false;
    if (!q) return true;
    return r.name.toLowerCase().includes(q) || r.aceId.toLowerCase().includes(q);
  });
};

export type LedgerSortKey = "name" | "amount" | "tickets" | "open" | "legacy";

/** The order chosen in the table, applied to the complete list (search does not narrow a printout). */
export const sortLedgerRows = (rows: LedgerRow[], sort: { key: string; dir: "asc" | "desc" } | null): LedgerRow[] => {
  if (!sort) return rows;
  const dir = sort.dir === "asc" ? 1 : -1;
  const value = (r: LedgerRow): number | string | null =>
    sort.key === "name" ? r.name
    : sort.key === "amount" ? r.amount
    : sort.key === "open" ? r.openTickets
    : sort.key === "legacy" ? r.legacyTickets
    : r.tickets;
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    // Match SmartTable's comparator, including the browser locale, nulls and
    // stable ties. Both lists start from the same default-ordered rows.
    const cmp = x === null && y === null ? 0 : x === null ? -1 : y === null ? 1
      : typeof x === "string" && typeof y === "string"
      ? x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" })
      : (x as number) - (y as number);
    return dir * cmp;
  });
};

/** Official rows for the printed list, zero rows left out. */
export const printableRows = (rows: LedgerRow[]): Array<{ key: string; name: string; tickets: number }> =>
  rows.filter((r): r is LedgerRow & { tickets: number } => r.tickets !== null && r.tickets >= 1)
    .map((r) => ({ key: r.key, name: r.name, tickets: r.tickets }));

// ── wording ──────────────────────────────────────────────────────────
const n = (v: number | null) => (v == null ? "—" : formatNumberSpaces(v));

export const describeRule = (kind: LotteryKind, rule: LotteryRule): string =>
  kind === "slot"
    ? `1 ticket per ${n(rule.handlePerTicket)} TZS Handle per day · round up from ${n(rule.roundUpFrom)}`
    : `1 ticket per ${n(rule.lossPerTicket)} TZS lost or ${n(rule.winPerTicket)} TZS won per day · round up from ${n(rule.roundUpFrom)}`;

export const describeLegacyRule = (kind: LotteryKind, legacy: LegacyRules): string =>
  kind === "slot"
    ? `1 ticket per ${n(legacy.slotHandlePerTicket)} TZS of the period's total Handle · no round-up`
    : `1 ticket per ${n(legacy.liveLossPerTicket)} TZS lost or ${n(legacy.liveWinPerTicket)} TZS won per calendar day · round up from ${n(legacy.liveRoundUpFrom)}`;

export const DAY_STATE_LABEL: Record<DayState, string> = {
  historical: "Historical",
  closed: "Closed",
  open: "Provisional",
  pending: "Waiting",
  incomplete: "Needs review",
  future: "Not started",
};

export const waitingReasonText = (reason: string | null): string =>
  reason === "no_source" ? "No slot data has been received for this day yet"
  : reason === "invalid_source" ? "A recorded Handle is missing or not valid"
  : reason === "error" ? "The day could not be recorded; it is retried automatically"
  : "The day is closed and is being recorded";

/** True when the user may open this period (from the first allowed date on). */
export const isPeriodAllowed = (minDate: string | null, from: string): boolean => minDate === null || from >= minDate;
