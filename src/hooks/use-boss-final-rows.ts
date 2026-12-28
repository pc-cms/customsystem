/**
 * Final Collection (Office link or legacy manual value) and Transactions total
 * (Office → Transactions, visible only after month closure) for the
 * Dashboard TV Monthly Report. Presentation-only: never feeds Balance.
 */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type BossFinalRow = {
  casino_id: string;
  expenses_total: number | null;
  entry_id: string | null;
  final_collection: number | null;
  transactions_total: number | null;
  month_closed: boolean;
};

/** Transactions value is shown only once the month is closed. */
export const visibleTransactions = (r: Pick<BossFinalRow, "month_closed" | "transactions_total"> | undefined): number =>
  r && r.month_closed ? Number(r.transactions_total || 0) : 0;

export const useBossFinalRows = (casinoIds: string[], year: number, month: number) =>
  useQuery({
    queryKey: ["boss-final-rows", [...casinoIds].sort().join(","), year, month],
    enabled: casinoIds.length > 0,
    refetchInterval: 60_000,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("office_report_lines", {
        p_sites: casinoIds, p_year: year, p_month: month,
      });
      if (error) throw error;
      return (data || []) as BossFinalRow[];
    },
  });

export const useSetFinalCollection = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { casinoId: string; year: number; month: number; amount: number }) => {
      const { error } = await (supabase as any).rpc("set_month_final_collection", {
        _casino_id: v.casinoId, _year: v.year, _month: v.month, _amount: v.amount,
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["boss-final-rows"] }),
  });
};
