/**
 * Slot Lottery — turns the server's per-ACE-profile Handle totals into
 * report rows. Each ACE profile stays its own row: profiles are never merged
 * by name, and tickets come from the period total, not from daily counts.
 */
import { slotTickets } from "@/lib/lottery-tickets";

export interface SlotSourceRow {
  identity_id: string;
  ace_id: string | null;
  name: string | null;
  /** Period Handle total; null when the source has no handle figure at all. */
  handle: number | null;
  days: number;
  source_rows: number;
  null_handle_count: number;
  negative_handle_count: number;
}

export interface SlotRow {
  key: string;
  aceId: string;
  name: string;
  handle: number | null;
  /** Unknown when any source Handle is missing or negative. Never a silent zero. */
  tickets: number | null;
  nullHandleCount: number;
  negativeHandleCount: number;
}

export interface SlotTotals {
  profiles: number;
  eligible: number;
  handle: number;
  tickets: number;
  unknownProfiles: number;
  complete: boolean;
}

/** Tickets desc, then Handle desc, then name and ACE ID for a stable order. */
export const compareSlotDefault = (a: SlotRow, b: SlotRow): number =>
  (b.tickets ?? -1) - (a.tickets ?? -1) ||
  (b.handle ?? -1) - (a.handle ?? -1) ||
  a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
  a.aceId.localeCompare(b.aceId, "en", { numeric: true }) ||
  a.key.localeCompare(b.key);

export const buildSlotRows = (source: SlotSourceRow[], handlePerTicket: number): SlotRow[] =>
  source
    .map((r) => {
      const complete = r.null_handle_count === 0 && r.negative_handle_count === 0 &&
        r.handle != null && Number.isFinite(Number(r.handle)) && Number(r.handle) >= 0;
      const handle = complete ? Number(r.handle) : null;
      return {
        key: r.identity_id,
        aceId: r.ace_id ?? "",
        name: (r.name ?? "").trim() || "—",
        handle,
        tickets: complete ? slotTickets(handle, handlePerTicket) : null,
        nullHandleCount: r.null_handle_count,
        negativeHandleCount: r.negative_handle_count,
      };
    })
    .sort(compareSlotDefault);

export const summarizeSlot = (rows: SlotRow[]): SlotTotals => ({
  profiles: rows.length,
  eligible: rows.filter((r) => r.tickets != null && r.tickets >= 1).length,
  handle: rows.reduce((s, r) => s + (r.handle ?? 0), 0),
  tickets: rows.reduce((s, r) => s + (r.tickets ?? 0), 0),
  unknownProfiles: rows.filter((r) => r.tickets == null).length,
  complete: rows.every((r) => r.tickets != null),
});

/** Name / ACE ID search plus the "tickets ≥ 1" filter. */
export const filterLotteryRows = <T extends { name: string; tickets: number | null; aceId?: string }>(
  rows: T[],
  opts: { search: string; showZero: boolean },
): T[] => {
  const q = opts.search.trim().toLowerCase();
  return rows.filter((r) => {
    // Keep unknowns visible so a missing source cannot disappear as a zero.
    if (!opts.showZero && r.tickets !== null && r.tickets < 1) return false;
    if (!q) return true;
    return r.name.toLowerCase().includes(q) || (r.aceId ?? "").toLowerCase().includes(q);
  });
};
