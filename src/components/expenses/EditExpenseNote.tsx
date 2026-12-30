import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { StickyNote } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { Textarea } from "@/components/ui/textarea";

type Props = { site: string; expenseId: string; description: string | null };

export function EditExpenseNote({ site, expenseId, description }: Props) {
  const [draft, setDraft] = useState<{ original: string | null; note: string } | null>(null);
  const cache = useQueryClient();
  const save = useMutation({
    mutationFn: async ({ original, note }: NonNullable<typeof draft>) => {
      const { error } = await (supabase as any).rpc("edit_office_expense_note", {
        p_site: site,
        p_expense_id: expenseId,
        p_expected: original,
        p_note: note,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const key of ["expenses", "daily-expenses", "fin-expenses", "fin-audit-log"]) {
        void cache.invalidateQueries({ queryKey: [key] });
      }
      setDraft(null);
      toast.success("Expense note saved");
    },
    onError: (error: { message?: string }) => toast.error(error.message ?? "Could not save expense note"),
  });

  return (
    <>
      <Button
        type="button" variant="ghost" size="icon" className="h-7 w-7 p-0"
        title="Edit note" aria-label="Edit note"
        onClick={() => setDraft({ original: description, note: description ?? "" })}
      >
        <StickyNote className="h-3.5 w-3.5" />
      </Button>
      <ResponsiveDialog
        open={draft !== null}
        onOpenChange={(open) => { if (!open && !save.isPending) setDraft(null); }}
        title="Edit expense note"
        description="Update the description for this expense."
      >
        {draft && (
          <form onSubmit={(event) => { event.preventDefault(); if (!save.isPending) save.mutate(draft); }}>
            <Textarea
              aria-label="Expense note" value={draft.note} maxLength={1000} disabled={save.isPending}
              onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            />
            <Button type="submit" className="mt-3" disabled={save.isPending || draft.note === (draft.original ?? "")}>
              Save note
            </Button>
          </form>
        )}
      </ResponsiveDialog>
    </>
  );
}
