/**
 * Data access for the Tips & Bonuses lottery reports (Live / Slot Lottery).
 *
 * Everything goes through guarded database functions that check sign-in,
 * casino access, the Tips & Bonuses permission and history scope. Raw ACE
 * tables are never read from the browser.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isValidRuleAmount, type LiveRules } from "@/lib/lottery-tickets";
import type { SlotSourceRow } from "@/lib/slot-lottery";

export interface LotteryRulesSaved {
  casinoId: string;
  canWrite: boolean;
  /** null = nothing saved yet for this casino (defaults apply). */
  slotHandlePerTicket: number | null;
  slotUpdatedAt: string | null;
  /** null = nothing saved yet for this casino (defaults apply). */
  live: LiveRules | null;
  liveUpdatedAt: string | null;
}

export interface SlotLotteryReport {
  casinoId: string;
  from: string;
  toExclusive: string;
  rows: SlotSourceRow[];
  /** Business dates inside the period that have ACE rows. */
  dates: string[];
  lastSourceUpdate: string | null;
  allFinal: boolean;
  businessDateToday: string | null;
}

const ERROR_TEXT: Record<string, string> = {
  not_authenticated: "You are signed out. Sign in again to view this report.",
  casino_required: "Select a casino to view this report.",
  casino_not_found: "This casino was not found.",
  casino_access_denied: "You do not have access to this casino.",
  module_view_denied: "You do not have permission to view Tips & Bonuses.",
  module_write_denied: "You have view-only access to Tips & Bonuses, so rules cannot be saved.",
  history_scope_denied: "Your role can only see the current business day. This report needs full history access.",
  invalid_period: "The selected period is not valid.",
  invalid_handle_per_ticket: "Handle per ticket must be a whole amount above 0.",
  invalid_loss_per_ticket: "Player loss per ticket must be a whole amount above 0.",
  invalid_win_per_ticket: "Player win per ticket must be a whole amount above 0.",
  invalid_round_up_from: "Round up from remainder must be above 0 and not more than either amount per ticket.",
};

/** Plain-English text for an error from the lottery functions; keeps the real message when unknown. */
export const lotteryErrorMessage = (e: unknown): string => {
  const raw = (e as { message?: string } | null)?.message ?? String(e ?? "Unknown error");
  const code = Object.keys(ERROR_TEXT).find((k) => raw.includes(k));
  return code ? ERROR_TEXT[code] : raw;
};

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return isValidRuleAmount(n) ? n : null;
};

const parseRules = (casinoId: string, json: unknown): LotteryRulesSaved => {
  const j = (json ?? {}) as Record<string, unknown>;
  if (j.casino_id !== casinoId) throw new Error("Rules were returned for a different casino.");
  const loss = num(j.live_loss_per_ticket);
  const win = num(j.live_win_per_ticket);
  const round = num(j.live_round_up_from);
  const live = loss && win && round && round <= loss && round <= win
    ? { lossPerTicket: loss, winPerTicket: win, roundUpFrom: round }
    : null;
  return {
    casinoId,
    canWrite: j.can_write === true,
    slotHandlePerTicket: num(j.slot_handle_per_ticket),
    slotUpdatedAt: (j.slot_updated_at as string | null) ?? null,
    live,
    liveUpdatedAt: (j.live_updated_at as string | null) ?? null,
  };
};

const rulesKey = (casinoId: string | null) => ["lottery-report-rules", casinoId] as const;

/** Saved rules of ONE casino. Disabled (never "all casinos") when no casino is resolved. */
export const useLotteryRules = (casinoId: string | null) =>
  useQuery({
    queryKey: rulesKey(casinoId),
    enabled: !!casinoId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("lottery_rules_get", { _casino_id: casinoId! });
      if (error) throw error;
      return parseRules(casinoId!, data);
    },
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });

export const useSaveSlotRule = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { casinoId: string; handlePerTicket: number }) => {
      const { data, error } = await supabase.rpc("lottery_slot_rules_save", {
        _casino_id: input.casinoId,
        _handle_per_ticket: input.handlePerTicket,
      });
      if (error) throw error;
      return parseRules(input.casinoId, data);
    },
    // Written under the casino the save was made for, so a casino switch
    // mid-save can never put one branch's rules into another's cache.
    onSuccess: (saved) => qc.setQueryData(rulesKey(saved.casinoId), saved),
  });
};

export const useSaveLiveRules = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { casinoId: string; rules: LiveRules }) => {
      const { data, error } = await supabase.rpc("lottery_live_rules_save", {
        _casino_id: input.casinoId,
        _loss_per_ticket: input.rules.lossPerTicket,
        _win_per_ticket: input.rules.winPerTicket,
        _round_up_from: input.rules.roundUpFrom,
      });
      if (error) throw error;
      return parseRules(input.casinoId, data);
    },
    onSuccess: (saved) => qc.setQueryData(rulesKey(saved.casinoId), saved),
  });
};

/**
 * Per-ACE-profile Handle totals for one casino and period (start inclusive,
 * end exclusive, stored business dates). One complete JSON result — no row
 * limit. Refreshes every minute while the tab is visible and on focus.
 */
export const useSlotLotteryReport = (casinoId: string | null, from: string, toExclusive: string, enabled = true) =>
  useQuery({
    queryKey: ["slot-lottery-report", casinoId, from, toExclusive],
    enabled: !!casinoId && enabled,
    queryFn: async (): Promise<SlotLotteryReport> => {
      const { data, error } = await supabase.rpc("slot_lottery_report", {
        _casino_id: casinoId!,
        _from: from,
        _to: toExclusive,
      });
      if (error) throw error;
      const j = (data ?? {}) as Record<string, unknown>;
      if (j.casino_id !== casinoId || j.from !== from || j.to_exclusive !== toExclusive) {
        throw new Error("The report returned a different casino or period than requested.");
      }
      return {
        casinoId: casinoId!,
        from,
        toExclusive,
        rows: (Array.isArray(j.rows) ? j.rows : []) as SlotSourceRow[],
        dates: (Array.isArray(j.dates) ? j.dates : []) as string[],
        lastSourceUpdate: (j.last_source_update as string | null) ?? null,
        allFinal: j.all_final === true,
        businessDateToday: (j.business_date_today as string | null) ?? null,
      };
    },
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });
