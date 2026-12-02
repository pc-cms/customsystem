/** Synthetic lottery report payloads for tests. No real names, IDs or amounts. */
import { addDaysIso } from "@/lib/lottery-period";

export const CASINO = "test-casino";
/** Daily records begin on Thu 03/12/2026 in every fixture. */
export const CUTOVER = "2026-12-03";

const slotRule = (effective = CUTOVER, handle = 3_000_000, round = 2_000_000) =>
  ({ id: `slot-${effective}-${handle}`, effective_business_date: effective, handle_per_ticket: handle, round_up_from: round });
const liveRule = (effective = CUTOVER) =>
  ({ id: `live-${effective}`, effective_business_date: effective, loss_per_ticket: 500_000, win_per_ticket: 500_000, round_up_from: 270_000 });

export const rulesPayload = (over: Record<string, unknown> = {}) => ({
  casino_id: CASINO, contract_version: 3, slot_report_version: 3, can_write: true,
  business_date_today: "2026-12-05", cutover_business_date: CUTOVER, next_effective_business_date: "2026-12-06",
  legacy: { slot_handle_per_ticket: 3_000_000, live_loss_per_ticket: 500_000, live_win_per_ticket: 500_000, live_round_up_from: 270_000 },
  slot: { min_date: null, depth: "all", current: slotRule(), scheduled: null },
  live: { min_date: null, depth: "all", current: liveRule(), scheduled: null },
  ...over,
});

type Cell = { date: string; state: "historical" | "closed" | "open"; amount: number | null; tickets: number | null };
const row = (key: string, name: string, ref: string | null, cells: Cell[], legacy: { tickets: number | null; amount: number | null; unknown?: boolean } | null = null) => ({
  key, name, ref, cells,
  legacy_days: cells.filter((c) => c.state === "historical").length,
  legacy_unknown: legacy?.unknown ?? false,
  legacy_amount: legacy?.amount ?? null,
  legacy_tickets: legacy?.tickets ?? null,
});

/**
 * Slot transition week Wed 02/12 – Tue 08/12/2026 seen on business day 05/12:
 * 02/12 historical, 03/12 and 04/12 closed, 05/12 open, 06–08/12 not started.
 */
export const slotTransitionPayload = () => {
  const from = "2026-12-02";
  const states = ["historical", "closed", "closed", "open", "future", "future", "future"] as const;
  return {
    contract_version: 3, casino_id: CASINO, kind: "slot", from, to_exclusive: "2026-12-09",
    business_date_today: "2026-12-05", cutover_business_date: CUTOVER, generated_at: "2026-12-05T10:00:00Z",
    open_source_as_of: "2026-12-05T09:58:00Z",
    days: states.map((state, i) => ({
      date: addDaysIso(from, i), state,
      ...(state === "closed" ? { frozen_at: "2026-12-04T04:00:01Z", source_changed: i === 2, tickets: i === 1 ? 3 : 1, profiles: i === 1 ? 3 : 1, rule: slotRule() } : {}),
      ...(state === "open" ? { rule: slotRule() } : {}),
    })),
    rows: [
      // Two profiles with the same name stay separate rows.
      row("id-a", "Same Name", "T-001", [
        { date: "2026-12-02", state: "historical", amount: 1_600_000, tickets: null },
        { date: "2026-12-03", state: "closed", amount: 1_999_999, tickets: 0 },
        { date: "2026-12-05", state: "open", amount: 9_000_000, tickets: 3 },
      ], { tickets: 0, amount: 1_600_000 }),
      row("id-b", "Same Name", "T-002", [
        { date: "2026-12-03", state: "closed", amount: 5_000_000, tickets: 2 },
        { date: "2026-12-04", state: "closed", amount: 2_000_000, tickets: 1 },
      ]),
      row("id-c", "Whole Step", "T-003", [
        { date: "2026-12-02", state: "historical", amount: 6_000_000, tickets: null },
        { date: "2026-12-03", state: "closed", amount: 3_000_000, tickets: 1 },
      ], { tickets: 2, amount: 6_000_000 }),
      row("id-d", "Open Only", "T-004", [{ date: "2026-12-05", state: "open", amount: null, tickets: null }]),
    ],
  };
};

/** Fully closed slot week Wed 09/12 – Tue 15/12/2026 seen on 16/12. */
export const slotClosedWeekPayload = () => {
  const from = "2026-12-09";
  return {
    contract_version: 3, casino_id: CASINO, kind: "slot", from, to_exclusive: "2026-12-16",
    business_date_today: "2026-12-16", cutover_business_date: CUTOVER, generated_at: "2026-12-16T10:00:00Z", open_source_as_of: null,
    days: Array.from({ length: 7 }, (_, i) => ({
      date: addDaysIso(from, i), state: "closed", frozen_at: "2026-12-10T04:00:01Z", source_changed: false,
      tickets: i === 0 ? 3 : 0, profiles: i === 0 ? 2 : 0, rule: slotRule(),
    })),
    rows: [
      row("id-a", "Bravo Player", "T-001", [{ date: from, state: "closed", amount: 3_000_000, tickets: 1 }]),
      row("id-b", "Alpha Player", "T-002", [{ date: from, state: "closed", amount: 5_000_000, tickets: 2 }]),
    ],
  };
};

/** Slot week entirely before daily records: Wed 25/11 – Tue 01/12/2026. */
export const slotHistoricalPayload = () => {
  const from = "2026-11-25";
  return {
    contract_version: 3, casino_id: CASINO, kind: "slot", from, to_exclusive: "2026-12-02",
    business_date_today: "2026-12-05", cutover_business_date: CUTOVER, generated_at: "2026-12-05T10:00:00Z", open_source_as_of: null,
    days: Array.from({ length: 7 }, (_, i) => ({ date: addDaysIso(from, i), state: "historical" })),
    rows: [
      row("id-a", "Example Player", "T-001", [
        { date: "2026-11-25", state: "historical", amount: 1_600_000, tickets: null },
        { date: "2026-11-26", state: "historical", amount: 1_600_000, tickets: null },
      ], { tickets: 1, amount: 3_200_000 }),
      row("id-e", "No Data", "T-005", [{ date: "2026-11-25", state: "historical", amount: null, tickets: null }], { tickets: null, amount: null, unknown: true }),
    ],
  };
};

/** Live current week Fri 04/12 – Thu 10/12/2026 seen on 05/12: one closed day, one open. */
export const liveWeekPayload = () => {
  const from = "2026-12-04";
  const states = ["closed", "open", "future", "future", "future", "future", "future"] as const;
  return {
    contract_version: 3, casino_id: CASINO, kind: "live", from, to_exclusive: "2026-12-11",
    business_date_today: "2026-12-05", cutover_business_date: CUTOVER, generated_at: "2026-12-05T10:00:00Z", open_source_as_of: null,
    days: states.map((state, i) => ({
      date: addDaysIso(from, i), state,
      ...(state === "closed" ? { frozen_at: "2026-12-05T04:00:01Z", source_changed: false, tickets: 2, profiles: 1, rule: liveRule() } : {}),
      ...(state === "open" ? { rule: liveRule() } : {}),
    })),
    rows: [
      row("p-1", "Player One", null, [
        { date: "2026-12-04", state: "closed", amount: -1_000_000, tickets: 2 },
        { date: "2026-12-05", state: "open", amount: 300_000, tickets: 1 },
      ]),
    ],
  };
};

/** A Friday cutover: overnight legacy play shares a UTC date with the first closed business day. */
export const liveCutoverOvernightPayload = () => {
  const from = "2026-12-04";
  return {
    contract_version: 3, casino_id: CASINO, kind: "live", from, to_exclusive: "2026-12-11",
    business_date_today: "2026-12-11", cutover_business_date: from, generated_at: "2026-12-11T10:00:00Z", open_source_as_of: null,
    days: Array.from({ length: 7 }, (_, i) => ({
      date: addDaysIso(from, i), state: "closed", frozen_at: "2026-12-11T04:00:01Z", source_changed: false,
      tickets: i === 0 ? 2 : 0, profiles: i === 0 ? 1 : 0, rule: liveRule(from),
    })),
    rows: [
      row("p-1", "Overnight Player", null, [
        { date: from, state: "historical", amount: -500_000, tickets: 1 },
        { date: from, state: "closed", amount: -1_000_000, tickets: 2 },
      ], { tickets: 1, amount: -500_000 }),
      row("p-legacy", "Earlier Player", null, [
        { date: from, state: "historical", amount: -1_000_000, tickets: 2 },
      ], { tickets: 2, amount: -1_000_000 }),
    ],
  };
};
