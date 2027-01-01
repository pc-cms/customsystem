import {getBusinessDate} from "@/lib/business-day";
import {supabase} from "@/integrations/supabase/client";
import { useIsMobile } from "@/hooks/use-mobile";
/**
 * Office → Other Incomes (transactions)
 * SmartTable список immutable-транзакций + диалог Add Income (manager+).
 * Reversal вместо редактирования.
 */
import { useMemo, useState } from "react";
import { Coins, Plus, Trash2, Pencil } from "lucide-react";
import { PageShell, PageSection } from "@/components/layout/PageShell";
import { OfficeHeaderActions, useOfficePeriod } from "@/components/office/office-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { FormGrid, FormField } from "@/components/ui/form-grid";
import { SmartTable, type ColumnDef } from "@/components/ui/smart-table";
import { useSessionState } from "@/hooks/use-session-state";
import {
  DateRangePresets,
  type DatePreset,
  presetRange,
} from "@/components/ui/date-range-presets";
import { useFinWallets, useFinCategories } from "@/hooks/use-fin";
import { monthStatusOf, useMonthOpenings } from "@/hooks/use-fin-month-opening";
import { useMonthClosures } from "@/hooks/use-fin-month-closures";
import { managerTransactionWindow, managerTransactionDateAllowed } from "@/lib/manager-transaction-date";
import {
  useOtherIncomes,
  useAddOtherIncome,
  useDeleteOtherIncome,
  useUpdateOtherIncome,
  OTHER_INCOME_SOURCES,
  ALL_INCOME_SOURCES,
  type OtherIncomeRow,
  type OtherIncomeSource,
} from "@/hooks/use-other-incomes";
import { formatNumberSpaces } from "@/lib/currency";
import { fmtDateOnly } from "@/lib/format-date";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import { defaultPostingDate, isOutsideWindow } from "@/lib/office-posting-date";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {useCasino} from "@/lib/casino-context";
import { toast } from "sonner";

const SOURCE_LABEL: Record<OtherIncomeSource, string> = ALL_INCOME_SOURCES.reduce(
  (acc, s) => {
    acc[s.value] = s.label;
    return acc;
  },
  {} as Record<OtherIncomeSource, string>,
);

export default function OtherIncomesTab() {
  const desktop = !useIsMobile();
  const { roles } = useAuth();
  const { period } = useOfficePeriod();
  const workday=getBusinessDate();
  const managerOnly=roles.includes("manager")&&!roles.includes("finance_manager")&&!roles.includes("super_admin");
  const {activeCasinoId}=useCasino();
  const openings=useMonthOpenings();
  const closures=useMonthClosures();
  const report=useQuery({
    queryKey:["fin-transaction-month-frozen",activeCasinoId,period.year,period.month],
    enabled:managerOnly && !!activeCasinoId,
    refetchInterval:60_000,
    queryFn:async()=>{
      const {data,error}=await supabase.rpc("fin_month_report_is_closed",{
        p_casino_id:activeCasinoId!,p_year:period.year,p_month:period.month,
      });
      if(error)throw error;
      return data;
    },
  });
  const monthStatus=monthStatusOf(openings.data??[],closures.data??[],period.year,period.month);
  const monthOpen=period.mode==="month" && openings.isSuccess && closures.isSuccess &&
    report.isSuccess && report.data===false && monthStatus==="open";
  const window=managerTransactionWindow(period,workday,monthOpen,
    monthStatus==="closed" || report.data===true);
  const managerCanAdd=managerOnly && !roles.includes("shift_manager") && window!==null;
  const canWrite =
    roles.includes("super_admin") ||
    roles.includes("finance_manager") ||
    managerCanAdd;
  const range = { from: period.from, to: period.to };

  // JP, Tips, Bonuses and Collections live on their own Office tabs — keep them out of this list.
  const { data: incomes = [], isLoading } = useOtherIncomes(range.from, range.to, {
    exclude: ["jp", "tips", "bonus", "tips_bonus", "collection", "inter_casino_transfer"],
  });


  const { data: wallets = [] } = useFinWallets();
  const { data: categories = [] } = useFinCategories();
  const addIncome = useAddOtherIncome();
  const deleteIncome = useDeleteOtherIncome();
  const updateIncome = useUpdateOtherIncome();

  // Transactions hold real incomes only — Collection / CAPEX / Transfer categories
  // are entered on the Collections tab and in Inter-Casino, never here.
  const incomeCats = useMemo(
    () =>
      (categories || []).filter(
        (c: any) => c.is_income && (c.bucket || "expense") === "expense",
      ),
    [categories],
  );

  /** Footer total in TZS: each row converted by its own fx rate, storno pairs excluded. */
  const total = useMemo(
    () =>
      incomes.reduce((sum, r: any) => {
        if (r.reverses_id || r.reversed_by_id) return sum;
        const rate = r.currency === "TZS" ? 1 : Number(r.fx_rate || 1);
        return sum + Number(r.amount || 0) * rate;
      }, 0),
    [incomes],
  );


  const [moving,move]=useState<OtherIncomeRow|null>(null);
  const [bucket,setBucket]=useState("expense");
  const [target,setTarget]=useState("");
  const [pending,busy]=useState(false);
  const qc=useQueryClient();
  const destinations=categories.filter(c=>c.is_active&&!c.is_income&&["expense","collection","capex"].includes(c.bucket));
  async function postMove(){
    if(!moving||pending||moving.casino_id!==activeCasinoId||!target)return;
    busy(true);
    try{
      const {error}=await (supabase as any).rpc("office_move_income",{p_site:activeCasinoId,p_id:moving.id,p_category:target,p_expected:moving});
      if(error)return toast.error(error.message);
      move(null);toast.success("Transaction moved");
      await qc.invalidateQueries({predicate:q=>/^(fin-|boss-|collections|expenses)/.test(String(q.queryKey[0]))});
    }finally{busy(false)}
  }
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [formCasinoId,setFormCasinoId]=useState(activeCasinoId);
  const [form, setForm] = useState<{
    business_date: string;
    wallet_id: string;
    fin_category_id: string;
    source: OtherIncomeSource;
    currency: string;
    amount: string;
    note: string;
  }>({
    business_date: managerOnly?(window?.max ?? workday):defaultPostingDate(range),
    wallet_id: "",
    fin_category_id: "",
    source: "commission",
    currency: "TZS",
    amount: "",
    note: "",
  });

  const activeWallet = wallets.find((w: any) => w.id === form.wallet_id);

  const openAdd = (source: OtherIncomeSource = "commission") => {
    setEditId(null);
    setFormCasinoId(activeCasinoId);
    setForm({
      business_date: managerOnly?(window?.max ?? workday):defaultPostingDate(range),
      wallet_id: "",
      fin_category_id: "",
      source,
      currency: "TZS",
      amount: "",
      note: "",
    });
    setDialogOpen(true);
  };

  const openEdit = (r: OtherIncomeRow) => {
    setEditId(r.id);
    setForm({
      business_date: r.business_date,
      wallet_id: r.wallet_id,
      fin_category_id: r.fin_category_id || "",
      source: r.source,
      currency: r.currency,
      amount: String(r.amount),
      note: r.note || "",
    });
    setDialogOpen(true);
  };

  const submit = async () => {
    if (managerOnly && (!managerCanAdd || editId || formCasinoId!==activeCasinoId ||
        !managerTransactionDateAllowed(form.business_date,managerTransactionWindow(period,getBusinessDate(),monthOpen,
          monthStatus==="closed" || report.data===true)))) {
      return toast.error("Choose a business date in an open month. Refresh and reopen the form.");
    }
    if (!form.wallet_id) return toast.error("Select wallet");
    const amt = Number(form.amount);
    if (!amt) return toast.error("Amount must not be 0");
    const payload = {
      business_date: form.business_date,
      wallet_id: form.wallet_id,
      fin_category_id: form.fin_category_id || null,
      source: form.source,
      currency: activeWallet?.currency || form.currency,
      amount: amt,
      note: form.note,
    };
    if (editId) {
      await updateIncome.mutateAsync({ id: editId, ...payload });
    } else {
      await addIncome.mutateAsync(payload);
    }
    setDialogOpen(false);
  };

  const columns: ColumnDef<OtherIncomeRow>[] = [
    {
      key: "date",
      header: "Date",
      type: "date",
      accessor: (r) => (
        <span className="font-mono text-xs">{fmtDateOnly(r.business_date)}</span>
      ),
      style: { width: 110 },
    },
    {
      key: "source",
      header: "Source",
      accessor: (r) => (
        <span className="text-xs uppercase tracking-wider">{SOURCE_LABEL[r.source] || r.source}</span>
      ),
      style: { width: 160 },
    },
    {
      key: "category",
      header: "Category",
      accessor: (r) => (
        <span className="text-xs">{r.fin_categories?.name || "—"}</span>
      ),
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
        const isReversal = !!r.reverses_id;
        const isReversed = !!r.reversed_by_id;
        const neg = Number(r.amount) < 0 || isReversal;
        return (
          <span
            className={cn(
              "font-mono tabular-nums",
              isReversal || isReversed
                ? "line-through text-muted-foreground"
                : neg
                  ? "cms-amount-negative"
                  : "cms-amount-positive",
            )}
          >
            {neg ? "−" : ""}
            {formatNumberSpaces(Math.abs(Number(r.amount)))}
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
        if (!canWrite || managerOnly) return null;
        return (
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => openEdit(r)}
              aria-label="Edit"
            >
              <Pencil className="w-3.5 h-3.5" />
            </Button>
            {(roles.includes("super_admin")||roles.includes("finance_manager"))&&!r.reverses_id&&!r.reversed_by_id&&["commission","agent_commission","fee","investment","office","other"].includes(r.source)&&<Button variant="outline" size="sm" className="h-7 px-2" onClick={()=>{setBucket("expense");setTarget("");move(r)}}>Move</Button>}
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => {
                if (confirm("Delete this entry? This is logged in the finance audit log.")) deleteIncome.mutate(r.id);
              }}
              aria-label="Delete"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
            
          </div>
        );
      },
      style: { width: 148 },
    },
  ];

  return (
    <PageShell>
      {canWrite && (
        <OfficeHeaderActions>
          <Button onClick={() => openAdd()} size="sm" title={managerOnly ? "Managers can add entries in an open month. Contact Finance to edit or delete transactions." : undefined}>
            <Plus className="w-4 h-4" /> Add Transaction
          </Button>
        </OfficeHeaderActions>
      )}


      <PageSection card={false}>
        <SmartTable
          data={incomes}
          columns={columns}
          rowKey={(r) => r.id}
          loading={isLoading}
          totalsAbove={desktop}
          footerRows={[
            {
              key: "total",
              className: "font-bold bg-muted/40 border-t border-border",
              cell: (col, index) => {
                if (index === 0) return "Total";
                if (col.key === "amount") {
                  const neg = total < 0;
                  return (
                    <span
                      className={cn(
                        "font-mono tabular-nums",
                        neg ? "cms-amount-negative" : "cms-amount-positive",
                      )}
                    >
                      {neg ? "−" : "+"}
                      {formatNumberSpaces(Math.abs(total))}{" "}
                      <span className="text-[10px] text-muted-foreground">TZS</span>

                    </span>
                  );
                }
                return null;
              },
            },
          ]}
          empty={
            <div className="text-sm text-muted-foreground text-center py-10">
              No transactions for this period.
            </div>
          }
        />
      </PageSection>

      {moving && moving.casino_id===activeCasinoId && <ResponsiveDialog title="Move transaction" open onOpenChange={v=>{if(!v&&!pending)move(null)}}>
        <p>{moving.business_date} · {moving.fin_wallets?.name} · {moving.note}</p>
        <p className="font-mono my-2">{moving.currency} {formatNumberSpaces(moving.amount)} → {formatNumberSpaces(-moving.amount)}</p>
        <label className="block mb-2">Move to
          <select className="h-10 rounded border bg-background w-full" value={bucket} disabled={pending} onChange={e=>{setBucket(e.target.value);setTarget("")}}>
            <option value="expense">Expenses</option><option value="collection">Collection</option><option value="capex">CAPEX</option>
          </select>
        </label>
        <select className="h-10 rounded border bg-background w-full" disabled={pending} aria-label="Category" value={target} onChange={e=>setTarget(e.target.value)}>
          <option value="">Choose category</option>
          {destinations.filter(c=>c.bucket===bucket).sort((a,b)=>a.name.localeCompare(b.name)).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <p className="my-3 text-sm">The original transaction will move once. Wallet balance, date and exchange rate stay unchanged. This cannot be undone here.</p>
        <Button disabled={pending||!target} onClick={postMove}>Confirm move</Button>
      </ResponsiveDialog>}
      {/* ADD / EDIT DIALOG */}
      <ResponsiveDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editId ? "Edit Transaction" : "Add Transaction"}
      >
        <FormGrid>
          <FormField span={6} label="Business Date">
            <Input
              type="date"
              disabled={managerOnly && (!monthOpen || Boolean(editId))}
              min={managerOnly ? window?.min : undefined}
              max={managerOnly ? window?.max : undefined}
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
          </FormField>
          <FormField span={6} label="Source">
            <Select
              value={form.source}
              onValueChange={(v) => setForm({ ...form, source: v as OtherIncomeSource })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OTHER_INCOME_SOURCES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>

          <FormField span={6} label="Wallet">
            <Select
              value={form.wallet_id}
              onValueChange={(v) => {
                const w = wallets.find((x: any) => x.id === v);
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
          <FormField span={6} label="Category (optional)">
            <Select
              value={form.fin_category_id || "__none__"}
              onValueChange={(v) =>
                setForm({ ...form, fin_category_id: v === "__none__" ? "" : v })
              }
            >
              <SelectTrigger>
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">—</SelectItem>
                {incomeCats.map((c: any) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.group_name} · {c.name}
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
              placeholder="0 (use minus for deduction)"
            />
          </FormField>
          <FormField span={6} label="Note (optional)">
            <Textarea
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              rows={2}
            />
          </FormField>
        </FormGrid>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setDialogOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={addIncome.isPending || updateIncome.isPending}>
            {addIncome.isPending || updateIncome.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </ResponsiveDialog>
    </PageShell>
  );
}
