/**
 * Tips & Bonuses → Tips (ledger)
 * Ledger of tips and bonuses, split into two separate kinds:
 *   source = "tips"  → Tips
 *   source = "bonus" → Bonus
 * Direction is carried by the sign: collected (IN, positive) and paid out /
 * distributed (OUT, negative). Stored in fin_other_incomes, excluded from the
 * Transactions tab. Lives on /tips-and-bonuses?tab=tips since 2026-09-01 —
 * standalone month picker + action row (no Office shell dependency).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCasino } from "@/lib/casino-context";
import { supabase } from "@/integrations/supabase/client";
import { invalidateFinance } from "@/lib/fin-invalidate";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Plus, Minus, Pencil, Trash2 } from "lucide-react";
import { PageShell, PageSection } from "@/components/layout/PageShell";
import { useOfficePeriod } from "@/components/office/office-shell";
import { PeriodPicker } from "@/components/office/PeriodPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { FormGrid, FormField } from "@/components/ui/form-grid";
import { SmartTable, type ColumnDef } from "@/components/ui/smart-table";
import { useFinWallets } from "@/hooks/use-fin";
import {
  useOtherIncomes,
  useAddOtherIncome,
  useUpdateOtherIncome,
  useDeleteOtherIncome,
  type OtherIncomeRow,
} from "@/hooks/use-other-incomes";
import { useFinCarry } from "@/hooks/use-fin-carry";
import { carryFooterRow } from "@/components/office/carry-footer-row";
import { formatNumberSpaces } from "@/lib/currency";
import { fmtDateOnly } from "@/lib/format-date";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import { defaultPostingDate, isOutsideWindow } from "@/lib/office-posting-date";
import { toast } from "sonner";

/** Sources shown on this tab. `tips_bonus` is legacy (pre-split rows). */
const TIPS_SOURCES = ["tips", "bonus", "tips_bonus"] as const;

type Kind = "tips" | "bonus";
type Filter = "all" | Kind;

const kindOf = (r: OtherIncomeRow): Kind => (r.source === "bonus" ? "bonus" : "tips");

export default function TipsBonusTab({ belowHeader }: { belowHeader?: ReactNode }) {
  const { roles, user } = useAuth();
  const { activeCasinoId } = useCasino();
  const qc = useQueryClient();
  const manager = roles.includes("manager") &&
    !roles.some(r => ["super_admin","finance_manager","boss"].includes(r));
  const [posting, setPosting] = useState(false);
  const postingNow = useRef(false);
  const request = useRef("");
  const original = useRef<OtherIncomeRow | null>(null);
  const draftSite = useRef<string | null>(null);
  // Business midnight is 07:00 EAT (04:00 UTC). The server validates both dates.
  const businessDay = (offset = 0) =>
    new Date(Date.now() - 4 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);
  const inWindow = (d: string) => d === businessDay() || d === businessDay(-1);

  async function post(action: "add" | "edit" | "reverse", row: OtherIncomeRow | null,
    data: {business_date:string;wallet_id:string;source:string;amount:number;note:string|null}) {
    if (postingNow.current || !activeCasinoId || (row && row.casino_id !== activeCasinoId)) return false;
    postingNow.current = true;
    setPosting(true);
    try {
      const {error} = await (supabase as any).rpc("office_tip_post", {
        p_site: activeCasinoId, p_request: action === "reverse" ? crypto.randomUUID() : request.current,
        p_action: action, p_day: data.business_date, p_wallet: data.wallet_id,
        p_kind: data.source, p_amount: data.amount, p_note: data.note, p_id: row?.id ?? null,
        p_expected: row ? [row.business_date,row.wallet_id,row.source,Number(row.amount),row.note] : null,
      });
      if (error) throw error;
      void invalidateFinance(qc);
      void qc.invalidateQueries({queryKey:["other-incomes","carry","tips",activeCasinoId]});
      toast.success(action === "reverse" ? "Entry reversed" : "Entry saved");
      return true;
    } catch (error) {
      toast.error((error as {message?:string})?.message || "Check the ledger before retrying.");
      return false;
    } finally {
      postingNow.current = false;
      setPosting(false);
    }
  }
  const canWrite =
    roles.includes("super_admin") ||
    roles.includes("finance_manager") ||
    roles.includes("manager");

  // Outside the Office shell this falls back to local state — the tab owns
  // its own PeriodPicker rendered in the header row below.
  const { period, setPeriod } = useOfficePeriod();
  const range = { from: period.from, to: period.to };

  const { data: allRows = [], isLoading } = useOtherIncomes(range.from, range.to, {
    only: [...TIPS_SOURCES] as any,
  });
  const { data: wallets = [] } = useFinWallets();
  const addIncome = useAddOtherIncome();
  const updateIncome = useUpdateOtherIncome();
  const deleteIncome = useDeleteOtherIncome();

  const [filter, setFilter] = useState<Filter>("all");

  const rows = useMemo(
    () =>
      filter === "all"
        ? (allRows as OtherIncomeRow[])
        : (allRows as OtherIncomeRow[]).filter((r) => kindOf(r) === filter),
    [allRows, filter],
  );

  /** Totals per kind (in TZS) — IN, OUT and net. */
  const totals = useMemo(() => {
    const empty = () => ({ inSum: 0, outSum: 0, net: 0 });
    const acc = { tips: empty(), bonus: empty() };
    (allRows as OtherIncomeRow[]).forEach((r) => {
      if (r.reverses_id || r.reversed_by_id) return;
      const v = Number(r.amount || 0) * Number(r.fx_rate || 1);
      const bucket = acc[kindOf(r)];
      if (v >= 0) bucket.inSum += v;
      else bucket.outSum += v;
      bucket.net += v;
    });
    return { ...acc, net: acc.tips.net + acc.bonus.net };
  }, [allRows]);

  /** Tips opening balance carried from previous months (whole month only). */
  const { whole, start: tipsStart } = useFinCarry("tips", range.from, range.to);
  const tipsEnd = tipsStart + totals.tips.net;
  const showCarry = whole && filter !== "bonus";

  /** Net of the CURRENTLY VISIBLE rows (in TZS) — used by the table footer. */
  const visibleNet = useMemo(
    () =>
      (rows as OtherIncomeRow[]).reduce((s, r) => {
        if (r.reverses_id || r.reversed_by_id) return s;
        return s + Number(r.amount || 0) * Number(r.fx_rate || 1);
      }, 0),
    [rows],
  );


  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [mode, setMode] = useState<"in" | "out">("in");
  const [kind, setKind] = useState<Kind>("tips");
  const [form, setForm] = useState({
    business_date: defaultPostingDate(range),
    wallet_id: "",
    currency: "TZS",
    amount: "",
    note: "",
  });

  const activeWallet = (wallets as any[]).find((w) => w.id === form.wallet_id);
  const defaultWalletId = useMemo(() => {
    const tzs = (wallets as any[]).filter((x) => (x.currency || "TZS") === "TZS");
    return (tzs.find((x) => x.kind === "cash") || tzs[0])?.id || "";
  }, [wallets]);

  const openAdd = (m: "in" | "out") => {
    if (manager) request.current = crypto.randomUUID();
    draftSite.current = activeCasinoId ?? null;
    original.current = null;
    setEditId(null);
    setMode(m);
    setKind(filter === "bonus" ? "bonus" : "tips");
    setForm({
      business_date: manager && !isOutsideWindow(businessDay(), range) ? businessDay() : defaultPostingDate(range),
      wallet_id: defaultWalletId,
      currency: "TZS",
      amount: "",
      note: "",
    });
    setDialogOpen(true);
  };

  const openEdit = (r: OtherIncomeRow) => {
    original.current = r;
    draftSite.current = activeCasinoId ?? null;
    if (manager) request.current = crypto.randomUUID();
    setEditId(r.id);
    setMode(Number(r.amount) < 0 ? "out" : "in");
    setKind(kindOf(r));
    setForm({
      business_date: r.business_date,
      wallet_id: r.wallet_id,
      currency: r.currency,
      amount: String(Math.abs(Number(r.amount))),
      note: r.note || "",
    });
    setDialogOpen(true);
  };

  const cash = activeWallet?.kind === "cash" && activeWallet.currency === "TZS";
  const reason = !manager ? "" : draftSite.current !== activeCasinoId ? "Branch changed. Reopen the form." :
    !inWindow(form.business_date) ? "Only today and yesterday are editable (07:00 EAT)." :
    (!cash || !activeWallet?.is_active) && (editId || form.business_date !== businessDay()) ?
      "Use an active Cash TZS wallet for reconciliation." : "";
  const submit = async () => {
    if (posting || reason) return;
    if (!form.wallet_id) return toast.error("Select wallet");
    const raw = Math.abs(Number(form.amount));
    if (!raw) return toast.error("Amount must not be 0");
    const payload = {
      business_date: form.business_date,
      wallet_id: form.wallet_id,
      fin_category_id: null,
      source: kind,
      currency: activeWallet?.currency || form.currency,
      amount: mode === "out" ? -raw : raw,
      note: form.note,
    };
    if (manager && cash) {
      if (!await post(editId ? "edit" : "add", original.current, payload)) return;
    } else if (editId) await updateIncome.mutateAsync({ id: editId, ...payload });
    else await addIncome.mutateAsync(payload);
    setDialogOpen(false);
  };

  const columns: ColumnDef<OtherIncomeRow>[] = [
    {
      key: "date",
      header: "Date",
      type: "date",
      accessor: (r) => <span className="font-mono text-xs">{fmtDateOnly(r.business_date)}</span>,
      style: { width: 110 },
    },
    {
      key: "kind",
      header: "Type",
      accessor: (r) => {
        const k = kindOf(r);
        return (
          <span
            className={cn(
              "text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border",
              k === "bonus"
                ? "border-amber-500/30 bg-amber-500/10 text-amber-500"
                : "border-primary/30 bg-primary/10 text-primary",
            )}
          >
            {k === "bonus" ? "Bonus" : "Tips"}
          </span>
        );
      },
      style: { width: 90 },
    },
    {
      key: "direction",
      header: "Direction",
      accessor: (r) => (
        <span className="text-xs uppercase tracking-wider text-muted-foreground">
          {Number(r.amount) < 0 ? "Paid out" : "Collected"}
        </span>
      ),
      style: { width: 110 },
    },
    {
      key: "wallet",
      header: "Wallet",
      accessor: (r) => (
        <span>
          {r.fin_wallets?.name || "—"}{" "}
          <span className="text-[10px] text-muted-foreground">{r.currency}</span>
        </span>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      type: "money",
      accessor: (r) => {
        const v = Number(r.amount);
        return (
          <span className={cn("font-mono tabular-nums", v < 0 ? "cms-amount-negative" : "cms-amount-positive")}>
            {v < 0 ? "−" : ""}
            {formatNumberSpaces(Math.abs(v))}
          </span>
        );
      },
      style: { width: 140 },
    },
    {
      key: "note",
      header: "Note",
      accessor: (r) => (
        <span className="text-xs text-muted-foreground truncate max-w-[300px] inline-block">
          {r.note || ""}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      type: "actions",
      accessor: (r) => {
        if (r.reverses_id || r.reversed_by_id) return r.reverses_id ? "Reversal" : "Reversed";
        if (!canWrite) return null;
        if (manager && (r.created_by !== user?.id || !inWindow(r.business_date) ||
            r.source === "tips_bonus" || r.fin_category_id || r.currency !== "TZS" ||
            !wallets.some(w => w.id === r.wallet_id && w.kind === "cash" && w.is_active))) return null;
        return (
          <div className="flex items-center gap-0.5">
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(r)} aria-label="Edit">
              <Pencil className="w-3.5 h-3.5" />
            </Button>
            {manager ? <Button variant="ghost" size="sm" disabled={posting} onClick={()=>{
              if (confirm("Reverse this entry on its original business date?")) void post("reverse",r,r);
            }}>Reverse</Button> : <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-destructive"
              onClick={() => {
                if (confirm("Delete this Tips / Bonus entry? This is logged in the finance audit log.")) deleteIncome.mutate(r.id);
              }}
              aria-label="Delete"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>}
          </div>
        );
      },
      style: { width: manager ? 130 : 90 },
    },
  ];

  const FILTERS: { value: Filter; label: string }[] = [
    { value: "all", label: "All" },
    { value: "tips", label: "Tips" },
    { value: "bonus", label: "Bonuses" },
  ];

  return (
    <PageShell>
      {/* Header row: tab menu (from TipsAndBonuses) · actions · month picker. */}
      <div className="flex items-center gap-2 flex-wrap">
        {belowHeader}
        <div className="flex-1" />
        {canWrite && (
          <>
            <Button onClick={() => openAdd("out")} size="sm" variant="outline" className="h-8 text-xs">
              <Minus className="w-4 h-4" /> Payout (OUT)
            </Button>
            <Button onClick={() => openAdd("in")} size="sm" className="h-8 text-xs">
              <Plus className="w-4 h-4" /> Add Tips / Bonus
            </Button>
          </>
        )}
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>

      <div className="grid gap-3 lg:grid-cols-4">
        <div className="grid grid-cols-3 gap-3 lg:col-span-3">
          <TotalCard label="Bonuses IN" value={totals.bonus.inSum} />
          <TotalCard label="Bonuses OUT" value={totals.bonus.outSum} />
          <TotalCard label="Bonuses Net" value={totals.bonus.net} />
          <TotalCard label="Tips IN" value={totals.tips.inSum} />
          <TotalCard label="Tips OUT" value={totals.tips.outSum} />
          <TotalCard label="Tips Net" value={totals.tips.net} />
          {whole && <TotalCard label="Tips START" value={tipsStart} />}
          {whole && <TotalCard label="Tips END" value={tipsEnd} />}
        </div>
        <TotalCard label="Total Net" value={totals.net} strong className="lg:h-full lg:flex lg:flex-col lg:justify-center" />
      </div>


      <div className="flex items-center gap-1.5">
        {FILTERS.map((f) => (
          <Button
            key={f.value}
            size="sm"
            variant={filter === f.value ? "default" : "outline"}
            className="h-7 px-3 text-xs"
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>

      <PageSection card={false}>
        <SmartTable
          data={rows}
          columns={columns}
          rowKey={(r) => r.id}
          loading={isLoading}
          footerRows={[
            ...(showCarry ? [carryFooterRow("start", "Tips START", tipsStart)] : []),
            {
              key: "total",
              className: "font-bold bg-muted/40 border-t border-border",
              cell: (col, index) => {
                if (index === 0) return "Total";
                if (col.key === "amount") {
                  const neg = visibleNet < 0;
                  return (
                    <span
                      className={cn(
                        "font-mono tabular-nums",
                        neg ? "cms-amount-negative" : "cms-amount-positive",
                      )}
                    >
                      {neg ? "−" : "+"}
                      {formatNumberSpaces(Math.abs(visibleNet))}{" "}
                      <span className="text-[10px] text-muted-foreground">TZS</span>
                    </span>
                  );
                }
                return null;
              },
            },
            ...(showCarry ? [carryFooterRow("end", "Tips END", tipsEnd)] : []),
          ]}

          empty={
            <div className="text-sm text-muted-foreground text-center py-10">
              No tips or bonus entries in this period.
            </div>
          }
        />
      </PageSection>

      <ResponsiveDialog
        open={dialogOpen}
        onOpenChange={open => { if (!posting) setDialogOpen(open); }}
        title={editId ? "Edit entry" : mode === "out" ? "Payout (OUT)" : "Add Tips / Bonus (IN)"}
      >
        <FormGrid>
          <FormField span={6} label="Business Date">
            <Input
              type="date"
              value={form.business_date}
              onChange={(e) => setForm({ ...form, business_date: e.target.value })}
              className={cn(
                isOutsideWindow(form.business_date, range) &&
                  "border-amber-500 text-amber-600 dark:text-amber-400",
              )}
              title={
                isOutsideWindow(form.business_date, range)
                  ? "Date is outside the selected month window"
                  : "Posting date"
              }
            />
            {reason && <p role="status">{reason}</p>}
          </FormField>
          <FormField span={6} label="Type">
            <Select value={kind} onValueChange={(v) => setKind(v as Kind)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="tips">Tips</SelectItem>
                <SelectItem value="bonus">Bonus</SelectItem>
              </SelectContent>
            </Select>
          </FormField>

          <FormField span={6} label="Direction">
            <Select value={mode} onValueChange={(v) => setMode(v as "in" | "out")}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="in">Collected (IN)</SelectItem>
                <SelectItem value="out">Paid out (OUT)</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField span={6} label="Wallet">
            <Select
              disabled={manager && !!editId}
              value={form.wallet_id}
              onValueChange={(v) => {
                const w = (wallets as any[]).find((x) => x.id === v);
                setForm({ ...form, wallet_id: v, currency: w?.currency || form.currency });
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Select wallet…" />
              </SelectTrigger>
              <SelectContent>
                {(wallets as any[]).map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name} · {w.currency}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>

          <FormField span={6} label={`Amount (${activeWallet?.currency || form.currency})`}>
            <NumberInput
              decimals={2}
              allowNegative
              value={form.amount}
              onValueChange={(v) => setForm({ ...form, amount: v == null ? "" : String(v) })}
              placeholder="0"
            />
          </FormField>

          <FormField span={12} label="Note (optional)">
            <Textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} rows={2} />
          </FormField>
        </FormGrid>

        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" disabled={posting} onClick={() => setDialogOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={posting || !!reason || addIncome.isPending || updateIncome.isPending}>
            {posting || addIncome.isPending || updateIncome.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </ResponsiveDialog>
    </PageShell>
  );
}

const TotalCard = ({ label, value, strong, className }: { label: string; value: number; strong?: boolean; className?: string }) => (
  <div className={cn("rounded-md border border-border bg-card px-3 py-2", strong && "border-primary/40 bg-primary/5", className)}>
    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
    <p
      className={cn(
        "font-mono tabular-nums",
        strong ? "text-3xl font-bold" : "text-xl",

        value < 0 ? "cms-amount-negative" : value > 0 ? "cms-amount-positive" : "text-muted-foreground",
      )}
    >
      {value < 0 ? "−" : ""}
      {formatNumberSpaces(Math.abs(Math.round(value)))}
    </p>
  </div>
);
