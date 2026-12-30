/**
 * EditExpenseDialog — universal Manager/Finance Manager edit of any expense.
 *
 * Opens from any surface that displays an expense row. Reads the latest values
 * straight from the row prop, lets the manager change Category (fin_category),
 * Amount + Currency, Description and Target (Casino/Player), and persists via
 * `useEditExpense`. The DB trigger recomputes `amount_tzs` from the new
 * amount/currency, so Monthly Report stays in sync automatically.
 *
 * Footer: Cancel · OK (single primary).
 */
import { useEffect, useState } from "react";
import { ResponsiveDialog, ResponsiveDialogFooter } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Textarea } from "@/components/ui/textarea";
import { FormGrid, FormField } from "@/components/ui/form-grid";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CategoryCombobox } from "./CategoryCombobox";
import { PlayerNameAutocomplete } from "@/components/PlayerNameAutocomplete";
import { useEditExpense } from "@/hooks/use-edit-expense";
import { useAuth } from "@/lib/auth-context";
import { useFinWallets } from "@/hooks/use-fin";

type Currency = "TZS" | "USD" | "EUR" | "GBP" | "KES";
const CURRENCIES: Currency[] = ["TZS", "USD", "EUR", "GBP", "KES"];

export interface EditableExpense {
  id: string;
  fin_category_id?: string | null;
  wallet_id?: string | null;
  amount: number;
  approved?: boolean;
  currency?: string | null;
  description?: string | null;
  player_id?: string | null;
  player_name?: string | null;
  source?: string | null;
}

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  expense: EditableExpense | null;
}

export const EditExpenseDialog = ({ open, onOpenChange, expense }: Props) => {
  const edit = useEditExpense();
  const { roles } = useAuth();
  const isFinance = roles.includes("finance_manager") || roles.includes("super_admin");
  const { data: wallets = [] } = useFinWallets();
  const [finCatId, setFinCatId] = useState<string>("");
  const [walletId, setWalletId] = useState<string>("");
  const [amount, setAmount] = useState<string>("");
  const [currency, setCurrency] = useState<Currency>("TZS");
  const [description, setDescription] = useState("");
  const [target, setTarget] = useState<"casino" | "player">("casino");
  const [playerName, setPlayerName] = useState("");

  useEffect(() => {
    if (!expense) return;
    setFinCatId(expense.fin_category_id || "");
    setWalletId(expense.wallet_id || "");
    setAmount(String(expense.amount ?? ""));
    setCurrency(((expense.currency as Currency) || "TZS"));
    setDescription(expense.description || "");
    const hasPlayer = !!(expense.player_id || (expense.player_name && expense.player_name.trim()));
    setTarget(hasPlayer ? "player" : "casino");
    setPlayerName(expense.player_name || "");
  }, [expense?.id, open]);

  if (!expense) return null;

  const isOffice = (expense.source || "").toLowerCase() === "office";

  const handleSave = () => {
    const amt = Number(amount);
    if (!amt) return;
    if (amt < 0 && !(isFinance && isOffice)) return;
    const patch = {
      id: expense.id,
      fin_category_id: finCatId || null,
      wallet_id: walletId || null,
      amount: amt,
      currency,
      description: description.trim(),
      player_id: target === "player" ? expense.player_id ?? null : null,
      player_name: target === "player" ? playerName.trim() : "",
    };
    const originalTarget = expense.player_id || expense.player_name?.trim() ? "player" : "casino";
    const sameNonNoteFields = patch.fin_category_id === (expense.fin_category_id || null)
      && patch.wallet_id === (expense.wallet_id || null)
      && patch.amount === Number(expense.amount)
      && patch.currency === (expense.currency || "TZS")
      && target === originalTarget
      && patch.player_id === (expense.player_id || null)
      && patch.player_name === (expense.player_name ?? "").trim();

    if (isOffice && expense.approved === true && sameNonNoteFields) {
      if (patch.description === (expense.description ?? "").trim()) {
        onOpenChange(false);
        return;
      }

      edit.mutate({
        id: expense.id,
        description: patch.description,
        noteOnly: { expected: expense.description ?? null },
      }, { onSuccess: () => onOpenChange(false) });
      return;
    }

    edit.mutate(patch, { onSuccess: () => onOpenChange(false) });
  };

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Edit expense"
      description={
        isFinance
          ? "Finance Manager edit. Audited."
          : "Manager edit — current business day only. Changes to expense details may require Finance to approve again."
      }
      size="form"
    >
      <FormGrid>
        <FormField label="Category" span={12}>
          <CategoryCombobox value={finCatId} onChange={setFinCatId} />
        </FormField>

        <FormField label="Wallet" span={12}>
          <Select value={walletId || "none"} onValueChange={(v) => setWalletId(v === "none" ? "" : v)}>
            <SelectTrigger><SelectValue placeholder="Pick wallet" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">— No wallet —</SelectItem>
              {(wallets as any[]).map((w) => (
                <SelectItem key={w.id} value={w.id}>
                  {w.name} <span className="text-muted-foreground">({w.currency})</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        {!isOffice && (
          <>
            <FormField label="Target">
              <Select value={target} onValueChange={(v) => setTarget(v as any)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="casino">Casino</SelectItem>
                  <SelectItem value="player">Player</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Player">
              <PlayerNameAutocomplete
                value={playerName}
                onChange={setPlayerName}
                disabled={target !== "player"}
                placeholder={target === "player" ? "Player name" : "—"}
              />
            </FormField>
          </>
        )}

        <FormField label="Amount">
          <NumberInput
            value={amount}
            onChange={setAmount}
            decimals={2}
            allowNegative={isFinance && isOffice}
            placeholder="0"
          />
        </FormField>
        <FormField label="Currency">
          <Select value={currency} onValueChange={(v) => setCurrency(v as Currency)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>

        <FormField label="Description" span={12}>
          <Textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe the expense"
          />
        </FormField>
      </FormGrid>

      <ResponsiveDialogFooter>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button
          onClick={handleSave}
          disabled={edit.isPending || !finCatId || !Number(amount)}
        >
          OK
        </Button>
      </ResponsiveDialogFooter>
    </ResponsiveDialog>
  );
};

export default EditExpenseDialog;
