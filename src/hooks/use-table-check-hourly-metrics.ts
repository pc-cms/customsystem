import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { liveQueryOptions } from "@/lib/live-query-options";

export type TableCheckHourlyMetric = {
  time_slot: string;
  head_count: number | null;
  fill: number | null;
  credit: number | null;
  cutoff_at: string | null;
  has_check: boolean;
};

export const useTableCheckHourlyMetrics = (date: string) => {
  const { casinoId } = useAuth();

  return useQuery({
    queryKey: ["table-check-hourly-metrics", casinoId, date],
    queryFn: async () => {
      if (!casinoId || !date) return [] as TableCheckHourlyMetric[];
      const { data, error } = await supabase.rpc("table_check_hourly_metrics", {
        _casino_id: casinoId,
        _business_date: date,
      });
      if (error) throw error;
      return (data ?? []) as TableCheckHourlyMetric[];
    },
    enabled: !!casinoId && !!date,
    ...liveQueryOptions(),
  });
};
