import {getBusinessDate} from "@/lib/business-day";
import { useIsMobile } from "@/hooks/use-mobile";
/**
 * Office → Collections
 * Ledger of cash collections (money taken out of the casino) and returns.
 * Stored in fin_other_incomes with source = "collection", signed:
 *   negative → collected (money OUT of the wallet)
 *   positive → returned  (money back IN)
 * Never income. Nets into the Collections group of the Monthly Report.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Plus, Pencil, Trash2 } from "lucide-react";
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
import { useFinWallets, useFinCategories } from "@/hooks/use-fin";
import {
  useOtherIncomes,
  useAddOtherIncome,
  useUpdateOtherIncome,
  useDeleteOtherIncome,
  type OtherIncomeRow,
} from "@/hooks/use-other-incomes";
import { Link } from "react-router-dom";
import { formatNumberSpaces } from "@/lib/currency";
import { fmtDateOnly } from "@/lib/format-date";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { cn } from "@/lib/utils";
import { defaultPostingDate, isOutsideWindow } from "@/lib/office-posting-date";
import {useBossFinalRows} from "@/hooks/use-boss-final-rows";
import { toast } from "sonner";



/** One line of the ledger — either a signed entry of this tab, or a legacy expense row. */
type Row = {
  id: string;
  origin: "entry" | "expense";
  business_date: string;
  category: string;
  /** Explicit classification from fin_categories.bucket. */
  bucket: "collection" | "capex";
  wallet: string;
  currency: string;
  /** Signed: negative = collected (money out), positive = returned (money in). */
  amount: number;
  amount_tzs: number;
  note: string;
  raw?: OtherIncomeRow;

  source?: string;

};

/** Collected (OUT), returned (IN) and net collected, in TZS. */
const sumRows = (list: Row[]) => {
  let outSum = 0;
  let inSum = 0;
  list.forEach((r) => {
    if (r.amount_tzs < 0) outSum += Math.abs(r.amount_tzs);
    else inSum += r.amount_tzs;
  });
  return { outSum, inSum, net: outSum - inSum };
};


export default function CollectionsTab() {
  const desktop = !useIsMobile();
  const { roles } = useAuth();
  const { period } = useOfficePeriod();
  const workday=getBusinessDate();
  const managerOnly=roles.includes("manager")&&!roles.includes("finance_manager")&&!roles.includes("super_admin");
  const canWrite =
    roles.includes("super_admin") ||
    roles.includes("finance_manager") ||
    (managerOnly && period.from<=workday && period.to>=workday);
  const range = { from: period.from, to: period.to };
  const { activeCasinoId } = useCasino();


  const { data: allEntries = [], isLoading } = useOtherIncomes(range.from, range.to, {
    only: ["collection"],
  });
  const { data: wallets = [] } = useFinWallets();
  const { data: categories = [] } = useFinCategories();
  const addIncome = useAddOtherIncome();
  const updateIncome = useUpdateOtherIncome();
  const deleteIncome = useDeleteOtherIncome();

  const qc = useQueryClient();

  /**
   * Collections tab shows BOTH buckets: `collection` and `capex`.
   * Classification comes from fin_categories.bucket — never from the name.
   */
  const bucketOf = (name?: string | null): "collection" | "capex" => {
    const cat = (categories as any[]).find(
      (c) => (c.name || "").trim().toUpperCase() === (name || "").trim().toUpperCase(),
    );
    return cat?.bucket === "capex" ? "capex" : "collection";
  };
  const [year,month]=range.from.split("-").map(Number);
  const link=useBossFinalRows(activeCasinoId?[activeCasinoId]:[],year,month);
  const marked=link.data?.[0]?.entry_id;
  const toggleFinal=async (row:Row)=>{
    const next=marked!==row.id;
    if(!confirm((next?"Use this payment as Final Collection":"Restore as ordinary Collection")+"? The wallet stays unchanged.")) return;
    const {error}=await (supabase as any).rpc(row.origin==="expense"?"office_mark_final_expense":"office_mark_final",{p_site:activeCasinoId,p_entry:row.id,p_amount:row.amount,p_final:next});
    if(error) return toast.error(error.message);
    await qc.invalidateQueries({queryKey:["boss-final-rows"]});
  };
  const collectionCats = useMemo(
    () =>
      (categories as any[]).filter(
        (c) => c.is_active && (c.bucket === "collection" || c.bucket === "capex"),
      ),
    [categories],
  );
  const collectionCatIds = useMemo(
    () =>
      (categories as any[])
        .filter((c) => c.bucket === "collection" || c.bucket === "capex")
        .map((c) => c.id),
    [categories],
  );

  // Historical collections were (and still are) booked as expenses in the
  // Collections categories. Linked Office rows use a separate atomic edit.
  const { data: legacy = [], isLoading: loadingLegacy } = useQuery({
    queryKey: ["collections-expenses", activeCasinoId, range.from, range.to, collectionCatIds.length],
    enabled: !!activeCasinoId && collectionCatIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("expenses")
        .select(
          "id, source, business_date, amount, amount_tzs, currency, description, fin_category_id, wallet_id, voided_at, fin_categories(name), fin_wallets(name)",
        )
        .eq("casino_id", activeCasinoId!)
        .in("fin_category_id", collectionCatIds)
        .gte("business_date", range.from)
        .lte("business_date", range.to)
        .is("voided_at", null)
        .order("business_date", { ascending: false });

      if (error) throw error;
      return data || [];
    },
  });

  const [walletFilter, setWalletFilter] = useState<string>("all");
  const [bucketFilter, setBucketFilter] = useState<"all" | "collection" | "capex">("all");

  const allRows: Row[] = useMemo(() => {
    const entries: Row[] = (allEntries as OtherIncomeRow[]).map((r) => ({
      id: r.id,
      origin: "entry",
      business_date: r.business_date,
      category: r.fin_categories?.name || "Collection",
      bucket: bucketOf(r.fin_categories?.name),
      wallet: r.fin_wallets?.name || "—",
      currency: r.currency,
      amount: Number(r.amount || 0),
      amount_tzs: Number(r.amount || 0) * Number(r.fx_rate || 1),
      note: r.note || "",
      raw: r,
    }));
    // Expenses are stored positive = money leaving → shown as collected (negative).
    // A negative expense amount means the cash came back → shown as returned (+).
    const old: Row[] = (legacy as any[]).map((e) => ({
      id: e.id,
      origin: "expense",
      business_date: e.business_date,
      category: e.fin_categories?.name || "—",
      bucket: bucketOf(e.fin_categories?.name),
      wallet: e.fin_wallets?.name || "—",
      currency: e.currency || "TZS",
      amount: -Number(e.amount || 0),
      amount_tzs: -Number(e.amount_tzs ?? e.amount ?? 0),
      note: e.description || "",
      source: e.source,

    }));
    return [...entries, ...old].sort((a, b) => b.business_date.localeCompare(a.business_date));
  }, [allEntries, legacy, categories]);

  const rows = useMemo(
    () =>
      allRows.filter((r) => {
        if (walletFilter !== "all" && r.wallet !== walletFilter) return false;
        if (bucketFilter !== "all" && r.bucket !== bucketFilter) return false;
        return true;
      }),
    [allRows, walletFilter, bucketFilter],
  );

  /** Distinct values for the filter selectors (from the loaded period). */
  const walletOptions = useMemo(
    () => Array.from(new Set(allRows.map((r) => r.wallet))).sort(),
    [allRows],
  );

  /** Totals in TZS of the CURRENT selection — collected (OUT), returned (IN), net. */
  const totals = useMemo(() => sumRows(rows), [rows]);

  /** CAPEX total of the period (net, TZS) — shown as its own tile. */
  const capexTotal = useMemo(
    () =>
      allRows
        .filter((r) => r.bucket === "capex")
        .reduce((s, r) => s + Math.abs(Number(r.amount_tzs || 0)) * (r.amount_tzs < 0 ? 1 : -1), 0),
    [allRows],
  );




  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [mode, setMode] = useState<"out" | "in">("out");
  const [form, setForm] = useState({
    business_date: managerOnly?workday:defaultPostingDate(range),
    wallet_id: "",
    fin_category_id: "",
    currency: "TZS",
    amount: "",
    note: "",
  });

  const activeWallet = (wallets as any[]).find((w) => w.id === form.wallet_id);
  const defaultWalletId = useMemo(() => {
    const tzs = (wallets as any[]).filter((x) => (x.currency || "TZS") === "TZS");
    return (tzs.find((x) => x.kind === "cash") || tzs[0])?.id || "";
  }, [wallets]);
  const defaultCategoryId = useMemo(
    () => collectionCats.find((c) => c.name === "Collection")?.id || collectionCats[0]?.id || "",
    [collectionCats],
  );

  const [linked,setLinked] = useState<{id:string;site:string;revision:string}|null>(null);
  const [busy,setBusy] = useState(false);
  const openLinked = async (r:Row) => {
    if (!activeCasinoId || busy) return;
    setBusy(true);
    try {
      const {data,error} = await (supabase as any).rpc("office_collection_edit", {
        p_site:activeCasinoId, p_expense:r.id, p_revision:null, p_patch:null,
      });
      if (error || !data?.revision) return toast.error(error?.message || "Refresh the expense");
      setLinked({site:activeCasinoId,id:r.id,revision:data.revision});
      setMode(data.amount > 0 ? "out" : "in");
      setEditId(null);
      setForm({business_date:data.day,wallet_id:data.wallet,fin_category_id:data.category,
        currency:"TZS",amount:String(Math.abs(data.amount)),note:data.note ?? ""});
      setDialogOpen(true);
    } finally { setBusy(false); }
  };
  const expenseAction = (r:Row) => {
    if (r.source !== "office") return <Link to="/expenses" className="underline">{r.source==="slots"?"Slots":"Cashier"}</Link>;
    if (managerOnly) return <span className="text-xs">Finance review</span>;
    return <Button variant="ghost" size="icon" aria-label="Edit linked expense" title="Edit linked expense"
      disabled={busy} onClick={()=>openLinked(r)}><Pencil className="w-3.5 h-3.5" /></Button>;
  };

  const openAdd = (m: "out" | "in") => {
    setLinked(null);
    setEditId(null);
    setMode(m);
    setForm({
      business_date: managerOnly?workday:defaultPostingDate(range),
      wallet_id: defaultWalletId,
      fin_category_id: defaultCategoryId,
      currency: "TZS",
      amount: "",
      note: "",
    });
    setDialogOpen(true);
  };

  const openEdit = (r: OtherIncomeRow) => {
    setLinked(null);
    setEditId(r.id);
    setMode(Number(r.amount) < 0 ? "out" : "in");
    setForm({
      business_date: r.business_date,
      wallet_id: r.wallet_id,
      fin_category_id: r.fin_category_id || "",
      currency: r.currency,
      amount: String(Math.abs(Number(r.amount))),
      note: r.note || "",
    });
    setDialogOpen(true);
  };

  const submit = async () => {
    if (managerOnly && form.business_date !== getBusinessDate()) {
      return toast.error("Business day changed. Reopen the form.");
    }
    if (!form.wallet_id) return toast.error("Select wallet");
    const raw = Math.abs(Number(form.amount));
    if (!raw) return toast.error("Amount must not be 0");
    if (linked) {
      if (busy) return;
      if (linked.site!==activeCasinoId) return toast.error("Branch changed. Reopen the expense.");
      setBusy(true);
      try {
        const {error} = await (supabase as any).rpc("office_collection_edit",{
          p_site:linked.site,p_expense:linked.id,p_revision:linked.revision,
          p_patch:{amount:mode==="out"?raw:-raw,category:form.fin_category_id,note:form.note},
        });
        if (error) return toast.error(error.message);
        for (const key of ["collections-expenses","expenses","daily-expenses","fin-expenses","fin-monthly-report",
          "fin-wallet-tx","fin-wallet-balances","boss-final-rows","boss-monthly-report","fin-audit-log","expenses-slots"]) void qc.invalidateQueries({queryKey:[key]});
        setDialogOpen(false);
        toast.success("Expense and wallet updated");
      } finally { setBusy(false); }
      return;
    }
    const payload = {
      business_date: form.business_date,
      wallet_id: form.wallet_id,
      fin_category_id: form.fin_category_id || null,
      source: "collection" as const,
      currency: activeWallet?.currency || form.currency,
      amount: mode === "out" ? -raw : raw,
      note: form.note,
    };
    if (editId) await updateIncome.mutateAsync({ id: editId, ...payload });
    else await addIncome.mutateAsync(payload);
    setDialogOpen(false);
  };

  const columns: ColumnDef<Row>[] = [
    {
      key: "date",
      header: "Date",
      type: "date",
      accessor: (r) => <span className="font-mono text-xs">{fmtDateOnly(r.business_date)}</span>,
      sortValue: (r) => r.business_date,
      style: { width: 110 },
    },
    {
      key: "direction",
      header: "Direction",
      accessor: (r) => {
        const out = r.amount < 0;
        return (
          <span
            className={cn(
              "text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border",
              out
                ? "border-primary/30 bg-primary/10 text-primary"
                : "border-warning/40 bg-warning/10 text-warning",
            )}
            title={out ? "Cash collected — leaves the wallet" : "Cash returned — comes back into the wallet"}
          >
            {out ? "Collected" : "Returned"}
          </span>
        );
      },
      sortValue: (r) => (r.amount < 0 ? "Collected" : "Returned"),
      style: { width: 110 },
    },
    {
      key: "type",
      header: "Type",
      accessor: (r) => (
        <span
          className={cn(
            "text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border",
            r.bucket === "capex"
              ? "border-accent/40 bg-accent/10 text-accent-foreground"
              : "border-border bg-muted/40 text-muted-foreground",
          )}
          title={r.bucket === "capex" ? "Capital expenditure" : "Owner collection"}
        >
          {marked===r.id?"Final":r.bucket === "capex" ? "CAPEX" : "Collection"}
        </span>
      ),
      sortValue: (r) => r.bucket,
      style: { width: 100 },
    },
    {
      key: "category",
      header: "Category",
      accessor: (r) => (
        <span className="text-xs uppercase tracking-wider text-muted-foreground">
          {r.category}
          {r.origin === "expense" && (
            <span
              className="ml-1.5 rounded border border-border px-1 py-0.5 text-[9px] tracking-wider"
              title="Booked as an expense"
            >
              EXP
            </span>
          )}
        </span>
      ),
      sortValue: (r) => r.category,
      style: { width: 170 },
    },
    {
      key: "wallet",
      header: "Wallet",
      accessor: (r) => (
        <span>
          {r.wallet} <span className="text-[10px] text-muted-foreground">{r.currency}</span>
        </span>
      ),
      sortValue: (r) => r.wallet,
    },
    {
      key: "amount",
      header: "Amount",
      type: "money",
      accessor: (r) => (
        <span
          className={cn(
            "font-mono tabular-nums",
            r.amount < 0 ? "cms-amount-negative" : "cms-amount-positive",
          )}
        >
          {r.amount < 0 ? "−" : ""}
          {formatNumberSpaces(Math.abs(r.amount))}
        </span>
      ),
      sortValue: (r) => r.amount_tzs,
      style: { width: 140 },
    },
    {
      key: "note",
      header: "Note",
      accessor: (r) => (
        <span className="text-xs text-muted-foreground truncate max-w-[300px] inline-block">{r.note}</span>
      ),
    },
    {
      key: "actions",
      header: "",
      type: "actions",
      accessor: (r) => {
        if (!canWrite || (managerOnly && r.business_date!==workday)) return null;
        const canMark=roles.includes("super_admin")||roles.includes("finance_manager");
        if(marked===r.id) return canMark&&!link.data?.[0]?.month_closed?<Button size="sm" variant="outline" onClick={()=>toggleFinal(r)}>Unmark</Button>:null;
        if (r.origin === "expense" && canMark && !!link.data?.length && !marked && !link.data[0].month_closed && r.amount<0 && r.bucket==="collection" && r.business_date.slice(0,7)===range.from.slice(0,7)) {
          return <div className="flex gap-1"><Button size="sm" variant="outline" onClick={()=>toggleFinal(r)}>Final</Button>{expenseAction(r)}</div>
        }
        if (r.origin === "expense") return expenseAction(r);
        if (managerOnly || !r.raw) return null;
        const raw = r.raw;
        return (
          <div className="flex items-center gap-0.5">
            {canMark && !!link.data?.length && !marked && !link.data[0].month_closed && r.amount<0 && r.bucket==="collection" && raw.business_date.slice(0,7)===range.from.slice(0,7) && <Button size="sm" variant="outline" className="h-7 px-2" onClick={()=>toggleFinal(r)}>Final</Button>}
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(raw)} aria-label="Edit">
              <Pencil className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-destructive"
              onClick={() => {
                if (confirm("Delete this collection entry? This is logged in the finance audit log."))
                  deleteIncome.mutate(raw.id);
              }}
              aria-label="Delete"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        );
      },
      style: { width: 144 },
    },
  ];

  const table = (data: Row[]) => {
    const signedTotal = data.reduce((s, r) => s + Number(r.amount_tzs || 0), 0);
    return (
    <SmartTable
      data={data}
      columns={columns}
      rowKey={(r) => r.id}
      defaultSort={{ key: "date", dir: "desc" }}
      loading={isLoading || loadingLegacy}
      totalsAbove={desktop}
      footerRows={[
        {
          key: "total",
          className: "font-bold bg-muted/40 border-t border-border",
          cell: (col, index) => {
            if (index === 0) return "Total";
            if (col.key === "amount") {
              const neg = signedTotal < 0;
              return (
                <span
                  className={cn(
                    "font-mono tabular-nums",
                    neg ? "cms-amount-negative" : "cms-amount-positive",
                  )}
                >
                  {neg ? "−" : "+"}
                  {formatNumberSpaces(Math.abs(signedTotal))}{" "}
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
          No collections in this period.
        </div>
      }
    />
    );
  };


  return (
    <PageShell>
      {canWrite && (
        <OfficeHeaderActions>
          <Button onClick={() => openAdd("out")} size="sm" title={managerOnly ? "Managers can add entries for the current business day. Contact Finance to edit or delete collection entries." : undefined}>
            <Plus className="w-4 h-4" /> Add Collection
          </Button>
        </OfficeHeaderActions>
      )}

      <div className="grid gap-3 lg:grid-cols-4">
        <div className="grid grid-cols-3 gap-3 lg:col-span-3">
          <TotalCard label="Collected (OUT)" value={totals.outSum} />
          <TotalCard label="Returned (IN)" value={totals.inSum} />
          <TotalCard label="CAPEX" value={capexTotal} />
        </div>
        <TotalCard
          label="Net Collected"
          value={totals.net}
          strong
          className="lg:h-full lg:flex lg:flex-col lg:justify-center"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Select value={bucketFilter} onValueChange={(v) => setBucketFilter(v as any)}>
          <SelectTrigger className="h-7 w-[150px] text-xs">
            <SelectValue placeholder="Type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="collection">Collection</SelectItem>
            <SelectItem value="capex">CAPEX</SelectItem>
          </SelectContent>
        </Select>
        <Select value={walletFilter} onValueChange={setWalletFilter}>
          <SelectTrigger className="h-7 w-[170px] text-xs">
            <SelectValue placeholder="Wallet" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All wallets</SelectItem>
            {walletOptions.map((w) => (
              <SelectItem key={w} value={w}>
                {w}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>


      <PageSection card={false}>{table(rows)}</PageSection>


      <ResponsiveDialog
        open={dialogOpen}
        onOpenChange={open=>{if (!busy) setDialogOpen(open)}}
        title={linked ? "Edit linked Office expense" : editId ? "Edit collection" : "Add Collection"}
      >
        <FormGrid>
          <FormField span={6} label="Business Date">
            <Input
              type="date"
              disabled={managerOnly || !!linked}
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
          <FormField span={6} label="Direction">
            <Select value={mode} onValueChange={(v) => setMode(v as "out" | "in")}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="out">Collected — money out (−)</SelectItem>
                <SelectItem value="in">Returned — money in (+)</SelectItem>
              </SelectContent>
            </Select>
          </FormField>

          <FormField span={6} label="Category">
            <Select
              value={form.fin_category_id}
              onValueChange={(v) => setForm({ ...form, fin_category_id: v })}
            >
              <SelectTrigger>
                <SelectValue placeholder="Select category…" />
              </SelectTrigger>
              <SelectContent>
                {collectionCats.map((c: any) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField span={6} label="Wallet">
            <Select
              disabled={!!linked}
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
          <Button variant="outline" disabled={busy} onClick={() => setDialogOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || addIncome.isPending || updateIncome.isPending}>
            {addIncome.isPending || updateIncome.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </ResponsiveDialog>
    </PageShell>
  );
}

const TotalCard = ({
  label,
  value,
  strong,
  className,
}: {
  label: string;
  value: number;
  strong?: boolean;
  className?: string;
}) => (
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
