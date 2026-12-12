/**
 * Morning snapshots — Expected / Actual / Variance saved automatically at
 * 09:00 EAT per casino (table fin_morning_variance_snapshots, written only by
 * the scheduled DB job). Each snapshot also keeps every wallet's balance and
 * last counted notes (detail). Rollback (same day only) goes through the RPC
 * fin_morning_snapshot_restore, which adds new count records — never edits.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { invalidateFinance } from "@/lib/fin-invalidate";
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

export type MorningSnapshotWallet = {
  wallet_id: string;
  name: string;
  currency: string;
  actual_native: number | null;
  actual_tzs: number | null;
  /** Notes of the last physical count, denomination -> quantity. */
  denominations: Record<string, number>;
};

/** Wallet records saved inside one snapshot. Null = snapshot has no records. */
export const useFinMorningSnapshotWallets = (snapshotId: string | null) =>
  useQuery({
    queryKey: ["fin-morning-snapshot-detail", snapshotId],
    enabled: !!snapshotId,
    staleTime: Infinity,
    queryFn: async (): Promise<MorningSnapshotWallet[] | null> => {
      const { data, error } = await supabase
        .from("fin_morning_variance_snapshots")
        .select("detail")
        .eq("id", snapshotId!)
        .maybeSingle();
      if (error) throw error;
      const detail = data?.detail as any;
      if (!detail || !Array.isArray(detail.wallets)) return null;
      const counts = new Map<string, any>(
        (Array.isArray(detail.wallet_counts) ? detail.wallet_counts : []).map((c: any) => [c.wallet_id, c]),
      );
      return detail.wallets.map((w: any) => ({
        wallet_id: w.wallet_id,
        name: w.name,
        currency: w.currency || "TZS",
        actual_native: typeof w.actual_native === "number" ? w.actual_native : null,
        actual_tzs: typeof w.actual_tzs === "number" ? w.actual_tzs : null,
        denominations: (counts.get(w.wallet_id)?.denominations || {}) as Record<string, number>,
      }));
    },
  });

/** Same-day rollback of wallet balances to a morning snapshot. */
export const useRestoreMorningSnapshot = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (snapshotId: string) => {
      const { data, error } = await supabase.rpc("fin_morning_snapshot_restore", { _snapshot_id: snapshotId });
      if (error) throw error;
      return data as { restored: number; unchanged: number; skipped: number };
    },
    onSuccess: (res) => {
      invalidateFinance(qc);
      qc.invalidateQueries({ queryKey: ["wallet-last-counts"] });
      toast.success(`Rolled back ${res?.restored ?? 0} wallet(s) · ${res?.unchanged ?? 0} unchanged`);
    },
    onError: (e: any) => toast.error(e.message),
  });
};
