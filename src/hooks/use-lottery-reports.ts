/**
 * Data access for the Tips & Bonuses lottery reports (Live Lottery / Slot Lottery).
 *
 * Everything goes through guarded database functions that check sign-in,
 * casino access, the Tips & Bonuses permission and the report's history
 * depth. Raw slot-system and ledger tables are never read from the browser.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { LiveRules, SlotRules } from "@/lib/lottery-tickets";
import {
  LOTTERY_CONTRACT_VERSION, parseLedgerReport, parseLotteryRules,
  type LedgerReport, type LotteryKind, type LotteryRulesState,
} from "@/lib/lottery-ledger";

export type { LedgerReport, LotteryKind, LotteryRulesState } from "@/lib/lottery-ledger";

const ERROR_TEXT: Record<string, string> = {
  not_authenticated: "You are signed out. Sign in again to view this report.",
  casino_required: "Select a casino to view this report.",
  casino_not_found: "This casino was not found.",
  casino_access_denied: "You do not have access to this casino.",
  module_view_denied: "You do not have permission to view Tips & Bonuses.",
  module_write_denied: "You have view-only access to Tips & Bonuses, so the amounts cannot be changed.",
  lottery_writer_role_required: "Only a Manager or Super Admin can change the lottery amounts.",
  history_scope_denied: "This period is outside the dates you can view. Choose a later period.",
  lottery_update_required: "This screen needs the latest version of the app. Use Force update in the side menu, then open it again.",
  slot_report_update_required: "This screen needs the latest version of the app. Use Force update in the side menu, then open it again.",
  lottery_not_activated: "Lottery reports are not set up for this casino yet.",
  invalid_period: "The selected period is not valid.",
  invalid_kind: "This report is not available.",
  invalid_handle_per_ticket: "Handle per ticket must be a whole amount above 0.",
  invalid_slot_round_up_from: "Round up from remainder must be above 0 and not more than Handle per ticket.",
  invalid_loss_per_ticket: "Player loss per ticket must be a whole amount above 0.",
  invalid_win_per_ticket: "Player win per ticket must be a whole amount above 0.",
  lottery_week_closed: "This week is closed, so its days can no longer be recalculated.",
  lottery_week_not_complete: "A week can be closed only after its last day (Tuesday) has been closed.",
  invalid_round_up_from: "Round up from remainder must be above 0 and not more than either amount per ticket.",
};

/** Plain-English text for an error from the lottery functions; keeps the real message when unknown. */
export const lotteryErrorMessage = (e: unknown): string => {
  const raw = (e as { message?: string } | null)?.message ?? String(e ?? "Unknown error");
  const code = Object.keys(ERROR_TEXT).find((k) => raw.includes(k));
  return code ? ERROR_TEXT[code] : raw;
};

// The version in each key keeps results cached by an older app build (period
// totals, client-side estimates) from ever being shown as recorded days.
const rulesKey = (casinoId: string | null) => ["lottery-rules", LOTTERY_CONTRACT_VERSION, casinoId] as const;
const REPORT_KEY = "lottery-week-report";

/** Rules, start date and access of ONE casino. Disabled (never "all casinos") when no casino is resolved. */
export const useLotteryRules = (casinoId: string | null) =>
  useQuery({
    queryKey: rulesKey(casinoId),
    enabled: !!casinoId,
    queryFn: async (): Promise<LotteryRulesState> => {
      const { data, error } = await supabase.rpc("lottery_rules_get", { _casino_id: casinoId! });
      if (error) throw error;
      return parseLotteryRules(casinoId!, data);
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });

export const useScheduleSlotRules = () => {
  const qc = useQueryClient();
  return useMutation({
    // recalculate = also recalculate the recorded days of every Slot week that is not closed.
    mutationFn: async (input: { casinoId: string; rules: SlotRules; recalculate?: boolean }) => {
      const { data, error } = await supabase.rpc("lottery_slot_rules_schedule", {
        _casino_id: input.casinoId,
        _handle_per_ticket: input.rules.handlePerTicket,
        _round_up_from: input.rules.roundUpFrom,
        _recalculate_open_weeks: input.recalculate === true,
      });
      if (error) throw error;
      return { rules: parseLotteryRules(input.casinoId, data), recalculatedDays: recalculatedDaysOf(data) };
    },
    // Written under the casino the save was made for, so a casino switch
    // mid-save can never put one branch's rules into another's cache.
    onSuccess: (saved, input) => {
      qc.setQueryData(rulesKey(saved.rules.casinoId), saved.rules);
      if (input.recalculate) qc.invalidateQueries({ queryKey: [REPORT_KEY] });
    },
  });
};

const recalculatedDaysOf = (data: unknown): number => {
  const n = (data as { recalculated_days?: unknown } | null)?.recalculated_days;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0;
};

/** Recalculate the recorded days of every Slot week that is not closed with the newest saved amounts. */
export const useRecalculateSlotWeeks = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { casinoId: string }) => {
      const { data, error } = await supabase.rpc("lottery_slot_week_recalculate", { _casino_id: input.casinoId });
      if (error) throw error;
      return recalculatedDaysOf(data);
    },
    onSettled: (_d, _e, input) => {
      qc.invalidateQueries({ queryKey: rulesKey(input.casinoId) });
      qc.invalidateQueries({ queryKey: [REPORT_KEY] });
    },
  });
};

/** Close one Slot week (start = its Wednesday). A closed week is final. */
export const useCloseSlotWeek = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { casinoId: string; weekStart: string }) => {
      const { error } = await supabase.rpc("lottery_slot_week_close", {
        _casino_id: input.casinoId, _week_start: input.weekStart,
      });
      if (error) throw error;
    },
    onSettled: (_d, _e, input) => {
      qc.invalidateQueries({ queryKey: rulesKey(input.casinoId) });
      qc.invalidateQueries({ queryKey: [REPORT_KEY] });
    },
  });
};

export const useScheduleLiveRules = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { casinoId: string; rules: LiveRules }) => {
      const { data, error } = await supabase.rpc("lottery_live_rules_schedule", {
        _casino_id: input.casinoId,
        _loss_per_ticket: input.rules.lossPerTicket,
        _win_per_ticket: input.rules.winPerTicket,
        _round_up_from: input.rules.roundUpFrom,
      });
      if (error) throw error;
      return parseLotteryRules(input.casinoId, data);
    },
    onSuccess: (saved) => qc.setQueryData(rulesKey(saved.casinoId), saved),
  });
};

/** Ask the database to record waiting days now (they are also retried automatically). */
export const useRetryLotteryDays = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { casinoId: string; kind: LotteryKind; dates: string[] }) => {
      for (const date of input.dates) {
        const { error } = await supabase.rpc("lottery_day_retry", {
          _casino_id: input.casinoId, _kind: input.kind, _business_date: date,
        });
        if (error) throw error;
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [REPORT_KEY] }),
  });
};

/**
 * One complete result for a casino, report and period (start inclusive, end
 * exclusive, business dates): the recorded days, the provisional open day and
 * the historical calculation, kept apart. Refreshes every minute while visible.
 */
export const useLotteryWeekReport = (
  casinoId: string | null, kind: LotteryKind, from: string, toExclusive: string, enabled = true,
) =>
  useQuery({
    queryKey: [REPORT_KEY, LOTTERY_CONTRACT_VERSION, casinoId, kind, from, toExclusive],
    enabled: !!casinoId && enabled,
    queryFn: async (): Promise<LedgerReport> => {
      const { data, error } = await supabase.rpc("lottery_week_report", {
        _casino_id: casinoId!, _kind: kind, _from: from, _to: toExclusive,
      });
      if (error) throw error;
      return parseLedgerReport(data, { casinoId: casinoId!, kind, from, toExclusive });
    },
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });
