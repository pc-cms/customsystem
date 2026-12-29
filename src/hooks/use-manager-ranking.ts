import {fetchPaged} from "@/lib/fetch-paged";
import type {ShiftFact} from "@/components/reports/manager-days";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { RankingDay } from "@/lib/manager-ranking";

export function useManagerRanking(casinoIds: string[], from: string, to: string, enabled: boolean) {
  return useQuery({
    queryKey: ["manager-ranking-facts", casinoIds.slice().sort().join(","), from, to],
    enabled: enabled && casinoIds.length > 0,
    queryFn: async () => {
      const days=await fetchPaged<RankingDay>((a,b)=>(supabase as any).rpc("manager_day_ranking",
        {_casino_ids:casinoIds,_from:from,_to:to}).order("casino_id").order("business_date").range(a,b));
      const facts=new Map<string,ShiftFact[]>();
      await Promise.all([...new Set(days.map(d=>d.casino_id))].map(async id=>{
        facts.set(id,await fetchPaged<ShiftFact>((a,b)=>(supabase as any).rpc("office_shift_facts",
          {p_site:id,p_from:from,p_to:to}).order("id").range(a,b)));
      }));
      return {days,facts};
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
