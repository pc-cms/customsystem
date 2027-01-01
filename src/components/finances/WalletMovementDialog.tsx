/**
 * Wallet Movement — Add money / Take money / Transfer.
 *
 * Add money / Take money are ACTUAL-only corrections: they behave exactly like
 * a physical recount (Actual 100 000 + 10 → Actual 100 010). They are NOT an
 * income, NOT an expense and they never move Expected. A `kind = 'adjustment'`
 * row is written purely for audit (excluded from the Expected ledger sum).
 *
 * Transfer (inside the casino) works the same way: two Actual recounts
 * (source −amount, destination +amount). Expected is never touched.
 */


import { invalidateFinance } from "@/lib/fin-invalidate";
import { useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight } from "lucide-react";
import { ResponsiveDialog, ResponsiveDialogFooter } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import CashDenomInput, { cashSum } from "@/components/cage/CashDenomInput";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { formatNumberSpaces, CASH_DENOMS, COIN_KEY } from "@/lib/currency";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { getBusinessDate } from "@/lib/business-day";
import { defaultPostingDate, todayEatIso } from "@/lib/office-posting-date";
import { useMonthOpenings, monthStatusOf } from "@/hooks/use-fin-month-opening";
import { useMonthClosures } from "@/hooks/use-fin-month-closures";
import { useMonthFinance } from "@/hooks/use-fin-month-finance";

const CASH_LIKE_KINDS = new Set(["cash", "safe", "cage"]);

export type MovementMode = "in" | "out" | "transfer";

const MODES: { id: MovementMode; label: string; icon: any; tone: string }[] = [
  { id: "in", label: "Add money", icon: ArrowDownLeft, tone: "cms-amount-positive" },
  { id: "out", label: "Take money", icon: ArrowUpRight, tone: "cms-amount-negative" },
  { id: "transfer", label: "Transfer", icon: ArrowLeftRight, tone: "text-foreground" },
];

function denomNote(vals: Record<number, number>, currency: string) {
  const coinKey = COIN_KEY(currency);
  const parts = Object.entries(vals)
    .filter(([, q]) => Number(q) > 0)
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .filter(([d]) => Number(d) !== coinKey)
    .map(([d, q]) => `${formatNumberSpaces(Number(d))}×${q}`);
  const coins = Number(vals[coinKey]) || 0;
  if (coins > 0) parts.push(`coins ${coins}`);
  return parts.join(" · ");
}

export default function WalletMovementDialog({
  open,
  onOpenChange,
  wallets,
  defaultWalletId,
  defaultMode = "in",
  minDate,
  maxDate,
  windowFrom,
  windowTo,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  wallets: any[];
  defaultWalletId?: string;
  defaultMode?: MovementMode;
  minDate?: string;
  maxDate?: string;
  /** Selected Office month window. Managers post within it. */
  windowFrom?: string;
  windowTo?: string;
}) {
  const { user, roles } = useAuth();
  const { activeCasinoId } = useCasino();
  const qc = useQueryClient();

  const managerOnly = roles.includes("manager") && !roles.some(r => ["finance_manager","super_admin","boss"].includes(r));
  const dateCap = managerOnly ? getBusinessDate() : todayEatIso();
  const min = minDate || (managerOnly ? windowFrom : undefined);
  const max = [maxDate, managerOnly ? windowTo : undefined, dateCap].filter((v): v is string => !!v).sort()[0];
  const defaultDate = () => {
    const selected = windowFrom && windowTo ? defaultPostingDate({from:windowFrom,to:windowTo}) : dateCap;
    return max && selected>max ? max : min && selected<min ? min : selected;
  };

  const [mode, setMode] = useState<MovementMode>(defaultMode);
  const [walletId, setWalletId] = useState<string>(defaultWalletId || "");
  const [toWalletId, setToWalletId] = useState<string>("");
  const [date, setDate] = useState<string>(defaultDate);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const openings = useMonthOpenings();
  const closures = useMonthClosures();
  const year = Number(date.slice(0,4)), month = Number(date.slice(5,7));
  const report = useMonthFinance(open && !!date ? activeCasinoId : null, year, month);
  const dateBlocked = !date || (!!min && date<min) || (!!max && date>max)
    || !openings.isSuccess || !closures.isSuccess || !report.isSuccess
    || monthStatusOf(openings.data ?? [], closures.data ?? [], year, month)!=="open"
    || report.data?.status==="closed";
  /** Backdating outside the selected month window is allowed but flagged. */
  const outsideWindow =
    !!date && !!((windowFrom && date < windowFrom) || (windowTo && date > windowTo));
  const [denoms, setDenoms] = useState<Record<number, number>>({});
  const [amountInput, setAmountInput] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode(defaultMode);
    setWalletId(defaultWalletId || "");
    setToWalletId("");
    setDate(defaultDate());
    setRequestId(crypto.randomUUID());
    setDenoms({});
    setAmountInput("");
    setNote("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultWalletId, defaultMode, activeCasinoId, windowFrom, windowTo]);

  const wallet = useMemo(() => wallets.find((w) => w.id === walletId && w.is_active !== false), [wallets, walletId]);
  const toWallet = useMemo(() => wallets.find((w) => w.id === toWalletId && w.is_active !== false), [wallets, toWalletId]);
  const useDenoms = !!wallet && CASH_LIKE_KINDS.has(wallet.kind);
  const currency = wallet?.currency || "TZS";
  const denomList = CASH_DENOMS[currency] || CASH_DENOMS.TZS;
  const amount = useDenoms ? Math.round((cashSum(denoms)+Number.EPSILON)*100)/100 : Number(amountInput || 0);

  const transferTargets = useMemo(
    () => wallets.filter((w) => w.id !== walletId && w.currency === currency && w.is_active !== false),
    [wallets, walletId, currency],
  );

  const [actualNow, setActualNow] = useState<number | null>(null);
  const [actualReady, setActualReady] = useState(false);


  /**
   * Actual comes from the SAME source as the Wallets table — RPC
   * `fin_balance_snapshot`. No local re-derivation, so the dialog can never
   * disagree with the balance shown in the grid.
   */
  const fetchActual = async (w: { id: string }) => {
    const monthStart = `${date.slice(0, 7)}-01`;
    const { data, error } = await (supabase as any).rpc("fin_balance_snapshot", {
      p_casino_id: activeCasinoId,
      p_period_start: monthStart,
      p_period_end: date,
    });
    if (error) throw error;
    const row = (data?.wallets || []).find((r: any) => r.wallet_id === w.id);
    return row?.actual_native == null ? null : Number(row.actual_native);
  };


  useEffect(() => {
    let cancelled = false;
    setActualNow(null);
    setActualReady(false);
    if (!open || !wallet || dateBlocked) return;
    (async () => {
      try {
        const v = await fetchActual(wallet);
        if (!cancelled) { setActualNow(v); setActualReady(true); }
      } catch { /* Save remains disabled until the selected Actual is loaded. */ }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, wallet?.id, date, activeCasinoId, dateBlocked]);

  const resultingActual =
    actualNow == null ? null : mode === "out" ? actualNow - amount : actualNow + amount;



  const save = async () => {
    if (!user || !activeCasinoId) return toast.error("Not authorised");
    if (!wallet) return toast.error("Select a wallet");
    if (mode === "transfer" && !toWallet) return toast.error("Select destination wallet");
    if (!(amount > 0) || !Number.isFinite(amount)) return toast.error("Enter amount");
    if (dateBlocked) return toast.error("Select a date in an open accounting month");
    if (!actualReady) return toast.error("Loading wallet balance, try again");
    if (mode !== "in" && actualNow == null) return toast.error("Record an Actual balance before taking money");

    const breakdown = useDenoms ? denomNote(denoms, currency) : "";
    // Structured per-note breakdown so the next physical count can show
    // expected notes per denomination (all currencies, not just TZS).
    const denomJson = useDenoms
      ? Object.fromEntries(Object.entries(denoms).filter(([, v]) => Number(v) > 0))
      : null;
    const baseNote = [note.trim(), breakdown].filter(Boolean).join(" · ");
    setSaving(true);
    try {
      // Both legs (if transferring), balance, rate and audit are enforced atomically by the server.
      const { data, error } = await (supabase as any).rpc("cms_post_wallet_movement", {
        p_site: activeCasinoId,
        p_day: date,
        p_wallet: wallet.id,
        p_to_wallet: mode==="transfer" ? toWallet!.id : null,
        p_mode: mode,
        p_amount: amount,
        p_currency: currency,
        p_denominations: denomJson,
        p_note: baseNote,
        p_request: requestId,
      });
      if (error) throw error;
      if (mode==="transfer") toast.success(`Transferred ${formatNumberSpaces(amount)} ${currency} (Actual only)`);
      else if (data?.actual != null) toast.success(`Actual · ${wallet.name} → ${formatNumberSpaces(Number(data.actual))} ${currency}`);
      else toast.success("Wallet movement saved");
      invalidateFinance(qc);
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message || e?.details || "Could not save movement");
    } finally {
      setSaving(false);
    }
  };



  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Wallet Movement"
      description="Add / Take money corrects the Actual balance only (like a recount). Transfer moves money between wallets."
      size="table"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={cn(
                "rounded-md border px-2 py-2 text-xs flex flex-col items-center gap-1 transition-colors",
                mode === m.id
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border bg-card text-muted-foreground hover:bg-muted/50",
              )}
            >
              <m.icon className={cn("w-4 h-4", mode === m.id && m.tone)} />
              {m.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
              {mode === "transfer" ? "From wallet" : "Wallet"}
            </div>
            <Select value={walletId} onValueChange={setWalletId}>
              <SelectTrigger>
                <SelectValue placeholder="Select wallet" />
              </SelectTrigger>
              <SelectContent>
                {wallets.filter(w=>w.is_active!==false).map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name} · {w.currency}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {mode === "transfer" ? (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                To wallet ({currency})
              </div>
              <Select value={toWalletId} onValueChange={setToWalletId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select destination" />
                </SelectTrigger>
                <SelectContent>
                  {transferTargets.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name} · {w.currency}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Date</div>
              <Input
                type="date"
                value={date}
                min={min}
                max={max}
                onChange={(e) => setDate(e.target.value)}
                className={cn(outsideWindow && "border-amber-500 text-amber-600 dark:text-amber-400",dateBlocked && "border-destructive")}
                title={outsideWindow ? "Date is outside the selected month window" : "Posting date"}
              />
            </div>
          )}
        </div>

        {mode === "transfer" && (
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Date</div>
            <Input
                type="date"
                value={date}
                min={min}
                max={max}
                onChange={(e) => setDate(e.target.value)}
                className={cn(outsideWindow && "border-amber-500 text-amber-600 dark:text-amber-400",dateBlocked && "border-destructive")}
                title={outsideWindow ? "Date is outside the selected month window" : "Posting date"}
              />
          </div>
        )}

        {wallet && (
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-2">
              {useDenoms ? `Denominations · ${currency}` : `Amount · ${currency}`}
            </div>
            {useDenoms ? (
              <CashDenomInput
                values={denoms}
                onChange={setDenoms}
                denoms={denomList}
                currency={currency}
                size="sm"
              />
            ) : (
              <NumberInput
                decimals={2}
                placeholder={`Amount (${currency})`}
                value={amountInput}
                onValueChange={(v) => setAmountInput(v == null ? "" : String(v))}
                className="font-mono"
              />
            )}
          </div>
        )}

        <Textarea
          placeholder="Reason / reference (e.g. cash from Cage, office purchase)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
        />

        {mode === "transfer" ? (
          <div className="rounded-md border border-border bg-card p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Moves</span>
              <span className="font-mono tabular-nums text-lg font-semibold">
                {formatNumberSpaces(amount)} {currency}
              </span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              Actual only — source −{formatNumberSpaces(amount)}, destination +{formatNumberSpaces(amount)}.
              Same as two physical recounts. Expected stays unchanged on both wallets.
            </div>
          </div>
        ) : (

          <div className="rounded-md border border-border bg-card p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Actual now</span>
              <span className="font-mono tabular-nums text-sm">
                {actualNow == null ? (actualReady ? "Not counted" : "—") : `${formatNumberSpaces(actualNow)} ${currency}`}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">
                Actual becomes ({mode === "in" ? "+" : "−"}
                {formatNumberSpaces(amount)})
              </span>
              <span
                className={cn(
                  "font-mono tabular-nums text-lg font-semibold",
                  mode === "in" ? "cms-amount-positive" : "cms-amount-negative",
                )}
              >
                {resultingActual == null ? "—" : `${formatNumberSpaces(resultingActual)} ${currency}`}
              </span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              Affects Actual only — same as a physical recount. Not income, not expense, Expected stays unchanged.
            </div>
          </div>
        )}


        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || !(amount > 0) || dateBlocked || !actualReady || (mode!=="in" && actualNow==null) || (mode==="transfer" && !toWallet)} title={dateBlocked ? "Select an open accounting date" : undefined}>
            {saving ? "Saving…" : "Save Movement"}
          </Button>
        </ResponsiveDialogFooter>
      </div>
    </ResponsiveDialog>
  );
}
