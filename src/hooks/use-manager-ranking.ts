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
