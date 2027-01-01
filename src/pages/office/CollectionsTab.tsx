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
  type OtherIncomeRow,
} from "@/hooks/use-other-incomes";
import { Link } from "react-router-dom";
import { formatNumberSpaces } from "@/lib/currency";
import { fmtDateOnly } from "@/lib/format-date";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { cn } from "@/lib/utils";
import { defaultPostingDate, isOutsideWindow, todayEatIso } from "@/lib/office-posting-date";
import { useMonthOpenings, monthStatusOf } from "@/hooks/use-fin-month-opening";
import { useMonthClosures } from "@/hooks/use-fin-month-closures";
import { useMonthFinance } from "@/hooks/use-fin-month-finance";
import { managerTransactionWindow, managerTransactionDateAllowed } from "@/lib/manager-transaction-date";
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
  walletId: string;
  categoryId: string;
  currency: string;
  /** Signed: negative = collected (money out), positive = returned (money in). */
  amount: number;
  amount_tzs: number;
  note: string;
  raw?: OtherIncomeRow;

  source?: string;
  approved?: boolean;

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
  const openings=useMonthOpenings(), closures=useMonthClosures();
  const postingYear=Number(range.from.slice(0,4)),postingMonth=Number(range.from.slice(5,7));
  const monthFinance=useMonthFinance(activeCasinoId,postingYear,postingMonth);
  const selectedMonthOpen=range.from.slice(0,7)===range.to.slice(0,7) &&
    openings.isSuccess && closures.isSuccess && monthFinance.isSuccess &&
    monthStatusOf(openings.data ?? [],closures.data ?? [],postingYear,postingMonth)==="open" && monthFinance.data?.status==="open";
  const addWindow=selectedMonthOpen
    ? managerTransactionWindow(range,managerOnly?workday:todayEatIso(),true,false) : null;
  const canAdd=!!addWindow && (roles.includes("super_admin") || roles.includes("finance_manager") ||
    (managerOnly && !roles.includes("shift_manager")));
  const [newSite,setNewSite]=useState<string|null>(null);


  const { data: allEntries = [], isLoading } = useOtherIncomes(range.from, range.to, {
    only: ["collection"],
  });
  const { data: wallets = [] } = useFinWallets();
  const { data: categories = [] } = useFinCategories();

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
          "id, source, approved, business_date, amount, amount_tzs, currency, description, fin_category_id, wallet_id, voided_at, fin_categories(name), fin_wallets(name)",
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
    const entries: Row[] = (allEntries as OtherIncomeRow[]).filter(r=>!r.reverses_id && !r.reversed_by_id).map((r) => ({
      id: r.id,
      origin: "entry",
      business_date: r.business_date,
      category: r.fin_categories?.name || "Collection",
      bucket: bucketOf(r.fin_categories?.name),
      walletId: r.wallet_id, categoryId: r.fin_category_id,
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
      walletId: e.wallet_id, categoryId: e.fin_category_id,
      wallet: e.fin_wallets?.name || "—",
      currency: e.currency || "TZS",
      amount: -Number(e.amount || 0),
      amount_tzs: -Number(e.amount_tzs ?? e.amount ?? 0),
      note: e.description || "",
      source: e.source, approved: e.approved,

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
  const [finalDialog, setFinalDialog] = useState<{scope:string; pick:string} | null>(null);
  const finalMonth = range.from.slice(0,7);
  const scope = JSON.stringify([activeCasinoId, range.from, range.to, marked]);
  const canMark = canWrite && !managerOnly && !!activeCasinoId && !!link.data?.length &&
    !link.data[0].month_closed && !link.isError && !isLoading && !loadingLegacy;
  const choices = finalDialog && canMark ? allRows.filter(r => marked ? r.id === marked :
    r.amount < 0 && r.bucket === "collection" && r.category.trim().toUpperCase() !== "CAPEX" &&
    r.business_date.startsWith(finalMonth) && (r.origin === "expense" ?
      r.approved && r.amount_tzs < 0 : Number(r.raw?.fx_rate) > 0)) : [];
  const choiceKey = (r:Row) => JSON.stringify([r.origin,r.id,r.business_date,r.amount,r.walletId,r.note]);
  const picked = choices.find(r => choiceKey(r) === finalDialog?.pick);
  async function confirmFinal(){
    if (!canMark || !picked || busy || finalDialog?.scope !== scope) return;
    setBusy(true);
    try {
      const {error} = await (supabase as any).rpc(picked.origin === "expense" ? "office_mark_final_expense" : "office_mark_final", {
        p_site:activeCasinoId, p_entry:picked.id, p_amount:picked.amount, p_final:!marked
      });
      if (error) return toast.error(error.message);
      setFinalDialog(null);
      await qc.invalidateQueries({queryKey:["boss-final-rows"]});
    } finally { setBusy(false); }
  }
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
      selectRow(null);
      setForm({business_date:data.day,wallet_id:data.wallet,fin_category_id:data.category,
        currency:"TZS",amount:String(Math.abs(data.amount)),note:data.note ?? ""});
      setDialogOpen(true);
    } finally { setBusy(false); }
  };

  const isCage = (r:Row) => r.origin==="expense" && (r.source==="live_game" || r.source==="slots");
  type Selection = {mismatch?:boolean;site:string;row:Row;revision:string;action:"edit"|"move"|"delete";category:string};
  const [selected,selectRow] = useState<Selection|null>(null);
  const cageEdit = !!selected && selected.action==="edit" && isCage(selected.row);
  const [reviewed,setReviewed] = useState(false);
  const warning = selected?.mismatch && (
    <label className="flex items-start gap-2 py-2 text-sm text-amber-600 dark:text-amber-400">
      <input type="checkbox" className="mt-1" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>
      {selected.action==="delete" ? "Category or note differs. Reverse this exact posting and void the source expense." :
        "Wallet category or note differs. Use the expense details and selected category for this posting."}
    </label>
  );
  const [target,setTarget] = useState("");
  const [destination,setDestination] = useState("expense");
  function refreshLedger() {
    for(const key of ["collections-expenses","expenses","daily-expenses","fin-expenses","fin-monthly-report",
      "fin-wallet-tx","fin-wallet-balances","boss-final-rows","boss-monthly-report","fin-audit-log","expenses-slots",
      "fin-other-incomes","fin-balance-snapshot","fin-wallets","fin-day-closing-list"]) void qc.invalidateQueries({queryKey:[key]});
  }
  async function choose(row:Row,action:Selection["action"]) {
    if (!activeCasinoId || busy) return;
    const cage=isCage(row);
    if (action==="edit" && row.origin==="expense" && !cage) return openLinked(row);
    setBusy(true);
    try {
      const {data,error}=await (supabase as any).rpc(cage?"office_cage_collection":"office_collection_action",{
        p_site:activeCasinoId,p_id:row.id,p_origin:cage?row.source:row.origin,p_action:"preview",p_revision:null,p_patch:null
      });
      if(error || !data?.revision) return toast.error(error?.message || "Reopen this entry");
      if(Number(data.amount)!==row.amount || data.day!==row.business_date ||
         (!cage && row.walletId!==data.wallet) || row.categoryId!==data.category) {
        refreshLedger();
        return toast.error("Entry changed. Refresh and reopen");
      }
      setLinked(null);
      setReviewed(false);
      selectRow({site:activeCasinoId,row:cage?{...row,wallet:data.walletName}:row,mismatch:data.mismatch,revision:data.revision,action,category:data.category});
      setTarget(""); setDestination("expense");
      if(action==="edit"){
        setMode(data.amount<0?"out":"in");
        setForm({business_date:data.day,wallet_id:data.wallet,fin_category_id:data.category,
          currency:row.currency,amount:String(Math.abs(data.amount)),note:data.note??""});
        setDialogOpen(true);
      }
    } finally {setBusy(false)}
  }
  async function confirmAction(){
    if(!selected || busy || (selected.mismatch && !reviewed)) return;
    const {site,row,revision,action}=selected;
    if(site!==activeCasinoId) return toast.error("Branch changed. Reopen the entry.");
    const patch=action==="move"?{category:target}:action==="edit"?{
      amount:(mode==="out"?-1:1)*Math.abs(Number(form.amount)),day:form.business_date,
      wallet:form.wallet_id,category:form.fin_category_id,note:form.note
    }:null;
    setBusy(true);
    try {
      const {error}=await (supabase as any).rpc(isCage(row)?"office_cage_collection":"office_collection_action",{
        p_site:site,p_id:row.id,p_origin:isCage(row)?row.source:row.origin,p_revision:revision,p_action:action,
        p_patch:isCage(row)?{...patch,ack:reviewed}:patch
      });
      if(error) return toast.error(error.message);
      refreshLedger();
      if (isCage(row)) for (const key of ["shifts","shift","cage-slots-shift","cage-slots-expenses","shift-balance"]) void qc.invalidateQueries({queryKey:[key]});
      selectRow(null); setDialogOpen(false);
      toast.success(action==="delete"?"Collection reversed":action==="move"?"Entry moved":"Collection updated");
    } finally {setBusy(false)}
  }
  const openAdd = (m: "out" | "in") => {
    if (!canAdd || !activeCasinoId) return;
    setNewSite(activeCasinoId);
    setLinked(null);
    selectRow(null);
    setMode(m);
    setForm({
      business_date: managerOnly?(addWindow?.max ?? workday):defaultPostingDate(range),
      wallet_id: defaultWalletId,
      fin_category_id: defaultCategoryId,
      currency: "TZS",
      amount: "",
      note: "",
    });
    setDialogOpen(true);
  };

  const submit = async () => {
    if (managerOnly && (selected || linked || cageEdit) && form.business_date !== getBusinessDate()) {
      return toast.error("Business day changed. Reopen the form.");
    }
    if (!form.wallet_id) return toast.error("Select wallet");
    const raw = Math.abs(Number(form.amount));
    if (!raw) return toast.error("Amount must not be 0");
    if(selected) return confirmAction();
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
        refreshLedger();
        setDialogOpen(false);
        toast.success("Expense and wallet updated");
      } finally { setBusy(false); }
      return;
    }
    if (busy || !canAdd || newSite!==activeCasinoId ||
        !managerTransactionDateAllowed(form.business_date,addWindow)) {
      return toast.error("Select a date in an open accounting month");
    }
    setBusy(true);
    try {
      const {error}=await (supabase as any).rpc("cms_add_office_collection",{
        p_site:activeCasinoId,p_day:form.business_date,p_wallet:form.wallet_id,
        p_category:form.fin_category_id,p_currency:activeWallet?.currency || form.currency,
        p_amount:mode==="out"?-raw:raw,p_note:form.note,
      });
      if(error) return toast.error(error.message);
      refreshLedger();
      toast.success("Collection added");
      setDialogOpen(false);
    } finally {setBusy(false)}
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
          {isCage(r) ? <Link to="/expenses" className="ml-2 text-[10px] underline" title="Open Expenses">
            {r.source==="slots"?"Slots":"Cashier"} ↗</Link> : r.origin === "expense" && (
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
        if(!canWrite || (managerOnly && r.business_date!==workday)) return null;
        const finance=!managerOnly;
        const closed=link.data?.[0]?.month_closed && r.business_date.slice(0,7)===range.from.slice(0,7);
        if(marked===r.id) return null;
        if(closed) return <span className="text-xs text-muted-foreground">Month closed</span>;
        if(!finance) return <span className="text-xs">Finance review</span>;
        const editLabel=r.origin==="expense"?"Edit linked expense":"Edit";
        return <div className="flex items-center justify-end gap-0.5 whitespace-nowrap">
            <Button variant="ghost" size="icon" className="h-7 w-7" title={editLabel} aria-label={editLabel} disabled={busy} onClick={()=>choose(r,"edit")}><Pencil className="w-3.5 h-3.5"/></Button>
            <Button variant="outline" size="sm" className="h-7 px-2" title="Move" disabled={busy} onClick={()=>choose(r,"move")}>Move</Button>
            <Button variant="ghost" size="icon" className="h-7 w-7" title="Delete" aria-label="Delete" disabled={busy} onClick={()=>choose(r,"delete")}><Trash2 className="w-3.5 h-3.5"/></Button>
        </div>;
      },
      style: { width: 148 },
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
      {(canWrite || canAdd) && (
        <>
        <OfficeHeaderActions besideMonth>
          {canWrite && !managerOnly && <Button size="sm" variant="outline" disabled={!canMark || busy}
            title={link.data?.[0]?.month_closed ? "Month closed" : "Final Collection for the monthly report"}
            onClick={()=>setFinalDialog({scope,pick:""})}>Final</Button>}
        </OfficeHeaderActions>
        <OfficeHeaderActions>
          <Button onClick={() => openAdd("out")} size="sm" disabled={!canAdd}
            title={!canAdd ? "Select an open accounting month" : managerOnly ? "Managers can add entries in an open month. Contact Finance to edit or delete previous entries." : undefined}>
            <Plus className="w-4 h-4" /> Add Collection
          </Button>
        </OfficeHeaderActions>
        </>
      )}

      <div className="grid gap-3 lg:grid-cols-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-3 lg:col-span-3">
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


      {canMark && finalDialog?.scope === scope &&
        <ResponsiveDialog open title={`Final Collection · ${finalMonth}`} onOpenChange={open=>{if (!busy && !open) setFinalDialog(null)}}>
          <p className="text-sm">{marked ? "Select the marked entry to restore it as an ordinary collection." :
            "Select one outgoing collection for the monthly TV report."} The wallet balance stays unchanged.</p>
          <div className="my-3 max-h-[45vh] overflow-y-auto">
            {!choices.length && <p>{marked ? "Open the full month to find the marked entry." : "No eligible collections in this period."}</p>}
            {choices.map(r=><label key={r.origin+r.id} className="flex items-start gap-3 border-b py-2 cursor-pointer">
              <input type="radio" className="mt-1" name="final-entry" disabled={busy} checked={picked===r}
                onChange={()=>setFinalDialog({scope,pick:choiceKey(r)})}/>
              <span className="min-w-0 break-words text-sm">
                {r.business_date} · <strong>{r.currency} {formatNumberSpaces(Math.abs(r.amount))}</strong>
                <span className="block text-muted-foreground">{r.wallet} · {r.note || r.category} · {r.id.slice(-6)}</span>
              </span>
            </label>)}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={()=>setFinalDialog(null)}>Cancel</Button>
            <Button disabled={!picked || busy} onClick={confirmFinal}>{marked?"Confirm removal":"Confirm selection"}</Button>
          </div>
        </ResponsiveDialog>}

      {selected && selected.action!=="edit" && selected.site===activeCasinoId &&
        <ResponsiveDialog open title={selected.action==="move"?"Move collection":"Delete collection?"}
          onOpenChange={open=>{if(!busy&&!open)selectRow(null)}}>
          <p className="break-words">{selected.row.business_date} · {selected.row.wallet} · {selected.row.category}</p>
          <p className="font-mono my-2">{selected.row.amount<0?"OUT":"IN"} · {selected.row.currency} {formatNumberSpaces(Math.abs(selected.row.amount))}</p>
          {warning}
          {selected.action==="move"?<>
            <label>Move to
              <select value={destination} disabled={busy} className="block w-full rounded border bg-background h-10 mb-2" onChange={e=>{setDestination(e.target.value);setTarget("")}}>
                <option value="expense">Expenses</option>
                {selected.row.bucket!=="collection"&&<option value="collection">Collection</option>}
                {selected.row.bucket!=="capex"&&<option value="capex">CAPEX</option>}
              </select>
            </label>
            <select aria-label="Category" className="block w-full rounded border bg-background h-10" value={target} disabled={busy} onChange={e=>setTarget(e.target.value)}>
              <option value="">Choose category</option>
              {(categories as any[]).filter(c=>c.is_active&&!c.is_income&&c.bucket===destination&&c.id!==selected.category)
                .sort((a,b)=>a.name.localeCompare(b.name)).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <p className="my-3 text-sm">Wallet balance, date and exchange rate stay unchanged. This move cannot be undone here.</p>
          </>:<p className="my-3 text-sm">This will reverse the wallet movement and keep the original entry in the audit history.</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={()=>selectRow(null)}>Cancel</Button>
            <Button variant={selected.action==="delete"?"destructive":"default"} disabled={busy|| (!!selected.mismatch && !reviewed) ||(selected.action==="move"&&!target)} onClick={confirmAction}>
              {selected.action==="move"?"Confirm move":"Confirm delete"}
            </Button>
          </div>
        </ResponsiveDialog>}
      <ResponsiveDialog
        open={dialogOpen && (!selected || selected.site===activeCasinoId) && (!linked || linked.site===activeCasinoId)}
        onOpenChange={open=>{if (!busy) setDialogOpen(open)}}
        title={cageEdit ? "Edit cashier expense" : linked ? "Edit linked Office expense" : selected ? "Edit collection" : "Add Collection"}
      >
        {cageEdit && warning}
        <FormGrid>
          <FormField span={6} label="Business Date">
            <Input
              type="date"
              disabled={!!linked || cageEdit || (!!selected && managerOnly)}
              min={!selected && !linked ? addWindow?.min : undefined}
              max={!selected && !linked ? addWindow?.max : undefined}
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
            <Select disabled={cageEdit} value={mode} onValueChange={(v) => setMode(v as "out" | "in")}>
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
                {collectionCats.filter(c=>!selected || selected.row.origin==="entry" || c.bucket===selected.row.bucket).map((c: any) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField span={6} label="Wallet">
            <Select
              disabled={!!linked || cageEdit}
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
          <Button onClick={submit} disabled={busy || (!!selected?.mismatch && !reviewed) ||
            (!selected && !linked && (!canAdd || !managerTransactionDateAllowed(form.business_date,addWindow)))}>
            {busy ? "Saving…" : "Save"}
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
  <div className={cn("max-sm:flex max-sm:items-center max-sm:justify-between max-sm:flex-wrap rounded-md border border-border bg-card px-3 py-2", strong && "border-primary/40 bg-primary/5", className)}>
    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
    <p
      className={cn(
        "font-mono tabular-nums",
        strong ? "text-lg sm:text-3xl font-bold" : "text-sm sm:text-xl",
        value < 0 ? "cms-amount-negative" : value > 0 ? "cms-amount-positive" : "text-muted-foreground",
      )}
    >
      {value < 0 ? "−" : ""}
      {formatNumberSpaces(Math.abs(Math.round(value)))}
    </p>
  </div>
);
