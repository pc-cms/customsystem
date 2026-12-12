/**
 * Morning snapshots — Expected / Actual / Variance saved automatically at
 * 09:00 EAT per casino (table fin_morning_variance_snapshots, written only by
 * the scheduled DB job). Read-only here.
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCasino } from "@/lib/casino-context";

export type MorningSnapshot = {
  id: string;
  snapshot_date: string;
  taken_at: string;
  period_start: string;
  period_end: string;
  expected_tzs: number;
  actual_tzs: number;
  variance_tzs: number;
  usd_rate: number | null;
};

export const useFinMorningSnapshots = (enabled: boolean) => {
  const { activeCasinoId } = useCasino();
  return useQuery({
    queryKey: ["fin-morning-snapshots", activeCasinoId],
    enabled: enabled && !!activeCasinoId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("fin_morning_variance_snapshots")
        .select("id,snapshot_date,taken_at,period_start,period_end,expected_tzs,actual_tzs,variance_tzs,usd_rate")
        .eq("casino_id", activeCasinoId!)
        .order("snapshot_date", { ascending: false })
        .limit(400);
      if (error) throw error;
      return (data ?? []).map((r) => ({
        ...r,
        expected_tzs: Number(r.expected_tzs),
        actual_tzs: Number(r.actual_tzs),
        variance_tzs: Number(r.variance_tzs),
        usd_rate: r.usd_rate == null ? null : Number(r.usd_rate),
      })) as MorningSnapshot[];
    },
  });
};
