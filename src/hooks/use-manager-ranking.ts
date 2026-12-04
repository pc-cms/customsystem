import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { RankingDay } from "@/lib/manager-ranking";

export function useManagerRanking(casinoIds: string[], from: string, to: string, enabled: boolean) {
  return useQuery({
    queryKey: ["manager-ranking", casinoIds.slice().sort().join(","), from, to],
    enabled: enabled && casinoIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("manager_day_ranking" as any, { _casino_ids: casinoIds, _from: from, _to: to });
      if (error) throw error;
      return (data ?? []) as unknown as RankingDay[];
    },
  });
}

/** Managers on shift per business date for one casino (Management Rota, absentees excluded). */
export function useDayShiftManagers(casinoId: string | null | undefined, from: string, to: string) {
  return useQuery({
    queryKey: ["day-shift-managers", casinoId, from, to],
    enabled: !!casinoId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("day_shift_managers" as any, { _casino_id: casinoId, _from: from, _to: to });
      if (error) throw error;
      const m = new Map<string, RankingDay["managers"]>();
      ((data ?? []) as unknown as { business_date: string; managers: RankingDay["managers"] }[])
        .forEach((r) => m.set(r.business_date, r.managers || []));
      return m;
    },
  });
}
