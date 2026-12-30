/**
 * Finance Manager edit of an existing expense.
 *
 * Single mutation that patches `expenses` directly — relies on existing RLS
 * (manager/finance_manager/super_admin can UPDATE any row in their casino) and
 * the DB trigger `expenses_set_amount_tzs` that recomputes `amount_tzs` from
 * `amount + currency + business_date` via `fin_daily_rates`.
 *
 * Audit is written authoritatively by the database trigger.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { toast } from "sonner";

export type EditExpensePatch = {
  id: string;
  fin_category_id?: string | null;
  wallet_id?: string | null;
  amount?: number;
  currency?: "TZS" | "USD" | "EUR" | "GBP" | "KES";
  description?: string;
  player_id?: string | null;
  player_name?: string;
  noteOnly?: { expected: string | null };
  /** Retained for edit-form compatibility; database audit captures the full row. */
  before?: Record<string, any>;
};

export const useEditExpense = () => {
  const qc = useQueryClient();
  const { casinoId, roles } = useAuth();
  return useMutation({
    mutationFn: async (patch: EditExpensePatch) => {
      const isFinance =
        roles.includes("finance_manager") ||
        roles.includes("super_admin");
      const isManager =
        roles.includes("manager") ||
        roles.includes("shift_manager") ||
        roles.includes("general_manager");
      if (!isFinance && !isManager) throw new Error("Manager or Finance Manager role required");
      if (!casinoId) throw new Error("No casino");

      if (patch.noteOnly) {
        const { error } = await (supabase as any).rpc("edit_office_expense_note", {
          p_site: casinoId,
          p_expense_id: patch.id,
          p_expected: patch.noteOnly.expected,
          p_note: patch.description,
        });
        if (error) throw error;
        return;
      }

      const update: Record<string, any> = {};
      if (patch.fin_category_id !== undefined) update.fin_category_id = patch.fin_category_id;
      if (patch.wallet_id !== undefined) update.wallet_id = patch.wallet_id;
      if (patch.amount !== undefined) update.amount = patch.amount;
      if (patch.currency !== undefined) update.currency = patch.currency;
      if (patch.description !== undefined) update.description = patch.description;
      if (patch.player_id !== undefined) update.player_id = patch.player_id;
      if (patch.player_name !== undefined) update.player_name = patch.player_name;

      if (Object.keys(update).length === 0) return;

      if (!isFinance) {
        // Managers edit through the audited RPC: current business day only,
        // and the expense loses its approval so finance re-approves it.
        const { error } = await (supabase as any).rpc("edit_expense_as_manager", {
          p_expense_id: patch.id,
          p_patch: update,
        });
        if (error) throw error;
        return;
      }

      const { error } = await (supabase as any)
        .from("expenses")
        .update(update)
        .eq("id", patch.id);
      if (error) throw error;
    },

    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["expenses"] });
      qc.invalidateQueries({ queryKey: ["expenses-slots"] });
      qc.invalidateQueries({ queryKey: ["daily-expenses"] });
      qc.invalidateQueries({ queryKey: ["fin-expenses"] });
      qc.invalidateQueries({ queryKey: ["fin-audit-log"] });
      qc.invalidateQueries({ queryKey: ["fin-monthly-report"] });
      qc.invalidateQueries({ queryKey: ["fin-wallet-tx"] });
      qc.invalidateQueries({ queryKey: ["fin-wallet-balances"] });
      toast.success("Expense updated");
    },
    onError: (e: any) => toast.error(e?.message || "Failed to update expense"),
  });
};
