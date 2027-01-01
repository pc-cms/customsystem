import { useEffect, useMemo, useState } from "react";
import { useSessionState } from "@/hooks/use-session-state";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Receipt, CheckCircle, Plus, X, Trash2, ExternalLink, Printer, Calendar as CalendarIcon } from "lucide-react";
import { CardSkeleton, TableSkeleton } from "@/components/LoadingSkeletons";
import { useExpenses, useCreateExpense, useApproveExpense, useDeleteExpense } from "@/hooks/use-casino-data";
import { useCreateSlotsExpense, useCancelExpenseAsManager } from "@/hooks/use-expenses";
import { useCreateOfficeExpense } from "@/hooks/use-expense-categories";
import { useFinCategories, useFinWallets } from "@/hooks/use-fin";
import { useFinDailyRate, useFinDailyRatesForDate } from "@/hooks/use-fin-daily-rates";
import { useMonthClosures } from "@/hooks/use-fin-month-closures";
import { useMonthOpenings } from "@/hooks/use-fin-month-opening";

import { useActiveShift } from "@/hooks/use-shift";
import { useActiveCageSlotsShift } from "@/hooks/use-cage-slots";
import { useExpenseAnalytics, type ExpenseStatus, type ExpenseTarget, type ExpenseSourceFilter, type ExpenseBucket, type CurrencyTotals } from "@/hooks/use-expenses-analytics";
import { useAuth } from "@/lib/auth-context";
import { getBusinessDate } from "@/lib/business-day";
import { useEffectiveBusinessDate } from "@/hooks/use-business-day-closure";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/PageHeader";
import { DateRangePresets, type DatePreset } from "@/components/ui/date-range-presets";
import { fmtDateOnly } from "@/lib/format-date";
import { ExpenseHistoryTable } from "@/components/expenses/ExpenseHistoryTable";
import { useCasino } from "@/lib/casino-context";
import { CategoryCombobox } from "@/components/expenses/CategoryCombobox";
import { EditExpenseDialog, type EditableExpense } from "@/components/expenses/EditExpenseDialog";
import { Pencil } from "lucide-react";

import { PlayerNameAutocomplete } from "@/components/PlayerNameAutocomplete";
import { formatCurrency, formatCurrencyExact, formatNumberSpaces } from "@/lib/currency";
import { hasExpenseManagementAccess, isExpenseSourceLocked } from "@/lib/expense-access";
import { defaultPostingDate, todayEatIso } from "@/lib/office-posting-date";
import { officeExpenseDateBlocked } from "@/lib/office-expense-date";
import type { ColumnDef, SortState } from "@/components/ui/smart-table";
import { filterExpensePrintRows } from "@/lib/expense-print-source";

type SourceVal = "live_game" | "slots" | "office";

// Legacy hard-coded categories retained only for color mapping (CAT_COLORS).
// The Category filter now uses CategoryCombobox over fin_categories.

const CAT_COLORS: Record<string, string> = {
  food: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400",
  alcohol: "bg-purple-100 text-purple-700 dark:bg-purple-500/15 dark:text-purple-400",
  taxi: "bg-yellow-100 text-yellow-700 dark:bg-yellow-500/15 dark:text-yellow-400",
  hotel: "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400",
  flight: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400",
  other: "bg-muted text-muted-foreground",
  pos_comp: "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-400",
  bar_charge: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-400",
};

const SRC_COLORS: Record<SourceVal, string> = {
  live_game: "bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400",
  slots:     "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-400",
  office:    "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400",
};

const SRC_LABEL: Record<SourceVal, string> = {
  live_game: "Live",
  slots: "Slots",
  office: "Office",
};

/** Currency breakdown line (shown only when more than one currency is present). */
// Wrap currency groups between amounts, not between their thousands.
const currencyGroup = (code: string, amount: number) =>
  [code, formatNumberSpaces(amount)].join(" ").replace(/ /g, "\u00a0");

const CurrencyLine = ({ t }: { t?: CurrencyTotals }) => {
  const keys = Object.keys(t?.byCurrency || {}).filter((c) => Number(t!.byCurrency[c]) !== 0);
  if (keys.length < 2) return null;
  const order = ["TZS", "USD", "EUR", "GBP", "KES"];
  const rank = (c: string) => (order.indexOf(c) < 0 ? 99 : order.indexOf(c));
  keys.sort((a, b) => rank(a) - rank(b));

  return (
    <span className="block text-[10px] text-muted-foreground font-normal leading-tight">
      {keys.map((c) => currencyGroup(c, t!.byCurrency[c])).join(" · ")}
    </span>
  );
};



const resolveSource = (e: any): SourceVal => {
  const s = (e.source || "").toLowerCase();
  if (s === "office" || s === "slots" || s === "live_game") return s as SourceVal;
  if (e.cage_slots_shift_id || e.cage_type === "slots") return "slots";
  return "live_game";
};

interface DraftRow {
  uid: string;
  source: SourceVal;
  target: "casino" | "player" | "";
  player_name: string;
  /** Selected fin_categories.id — the single source of truth for category. */
  fin_category_id: string;
  amount: string;
  description: string;
  /** Office source only: wallet the money is taken from (direct debit). */
  wallet_id: string;
  /** Office source only: posting (business) date — manager+ can backdate. */
  business_date: string;
}

const newDraft = (defaultSource: SourceVal, date = ""): DraftRow => ({
  uid: Math.random().toString(36).slice(2),
  source: defaultSource,
  target: "",
  player_name: "",
  fin_category_id: "",
  amount: "",
  description: "",
  wallet_id: "",
  business_date: date,
});



interface ExpensesProps {
  /** When true, render without page header, without "New entries" form,
   *  and hide row Approve/Cancel actions (used inside Reports tab). */
  embedded?: boolean;
  /** Office tab: keep the full cashier interface, but let the shared Office
   *  month selector own the visible date range. */
  officeEmbedded?: boolean;
  periodFrom?: string;
  periodTo?: string;
}

const Expenses = ({
  embedded = false,
  officeEmbedded = false,
  periodFrom,
  periodTo,
}: ExpensesProps = {}) => {
  const { roles, casinoId, managerOverride } = useAuth();
  const { activeCasino } = useCasino();
  const isCashierLive = roles.includes("cashier") && !roles.includes("cashier_slots");
  const isCashierSlots = roles.includes("cashier_slots") && !roles.includes("cashier");
  // Management roles always win over secondary cashier roles. Super Admin
  // accounts commonly also carry cashier, pit and reception roles.
  const isManagerView = hasExpenseManagementAccess(roles, managerOverride.active);

  // Default source per role (governs both the filter and new-row defaults).
  const roleDefaultSource: SourceVal = isCashierSlots ? "slots" : "live_game";
  // Cashier roles cannot pick a different source.
  const sourceLocked = isExpenseSourceLocked(roles, managerOverride.active);

  const { data: serverBusinessDate } = useEffectiveBusinessDate();
  const businessDate = serverBusinessDate || getBusinessDate();
  const effectiveDate = businessDate;
  // Closed months block backdated office postings (server enforces it too).
  const closures = useMonthClosures();
  const openings = useMonthOpenings();
  const monthClosures = closures.data ?? [];
  const openedMonthKeys = new Set((openings.data ?? []).map(o => `${o.year}-${o.month}`));
  const closedMonthKeys = useMemo(
    () => new Set((monthClosures as any[]).map((c) => `${c.year}-${c.month}`)),
    [monthClosures],
  );

  // Office expenses are debited directly from a wallet (no cage involvement).
  const { data: allWallets = [] } = useFinWallets();
  const wallets = useMemo(
    () => (allWallets as any[]).filter((w) => w.is_active !== false),
    [allWallets],
  );
  const { data: dailyRates } = useFinDailyRatesForDate(businessDate);


  // ── Filters ──────────────────────────────────────────────
  const [from, setFrom] = useSessionState<string>("from", businessDate);
  const [to, setTo] = useSessionState<string>("to", businessDate);
  const [datePreset, setDatePreset] = useSessionState<DatePreset>("expensesDatePreset", "day");
  const [finCategoryFilter, setFinCategoryFilter] = useSessionState<string>("finCategoryFilter", "");
  const [target, setTarget] = useSessionState<ExpenseTarget>("target", "all");
  const [status, setStatus] = useSessionState<ExpenseStatus>("status", "all");
  // A fresh view starts at All. Never restore a different role's source or
  // reset a manager's explicit selection immediately after a filter change.
  const [selectedSource, setSource] = useState<ExpenseSourceFilter>("all");
  const source = sourceLocked ? roleDefaultSource : selectedSource;
  const [search, setSearch] = useSessionState<string>("search", "");
  const selectedFrom = officeEmbedded && periodFrom ? periodFrom : from;
  const selectedTo = officeEmbedded && periodTo ? periodTo : to;
  const financeOffice = roles.some(role => ["finance_manager", "super_admin", "general_manager"].includes(role));
  const managerOffice = roles.includes("manager") && !roles.includes("shift_manager") && !financeOffice;
  const canBackdateOffice = financeOffice || managerOffice;
  const managerDay = getBusinessDate();
  const officeDateCap = managerOffice ? managerDay : todayEatIso();
  const officeWindow = officeEmbedded && periodFrom && periodTo ? { from: periodFrom, to: periodTo } : null;
  const isPostingDateBlocked = (iso: string) => {
    const d = new Date(iso + "T00:00:00");
    const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
    return officeExpenseDateBlocked(iso, officeDateCap, officeWindow, closedMonthKeys.has(key),
      managerOffice, managerDay, businessDate,
      openings.isSuccess && closures.isSuccess && openedMonthKeys.has(key));
  };
  const draftDefaultDate = officeWindow
    ? (managerOffice && managerDay >= officeWindow.from && managerDay <= officeWindow.to
      ? managerDay : defaultPostingDate(officeWindow))
    : managerOffice ? managerDay : businessDate;

  // Snap stale persisted date range forward after a business-day rollover so
  // newly-created expenses always show up on first paint.
  useEffect(() => {
    if (!businessDate) return;
    if (to < businessDate) {
      setFrom(businessDate);
      setTo(businessDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessDate]);

  const [sort, setSort] = useSessionState<SortState | null>("expensesSort", { key: "date", dir: "desc" });



  const isSingleDay = selectedFrom === selectedTo;
  const { data: liveShift } = useActiveShift();
  const { data: slotsShift } = useActiveCageSlotsShift();

  // Query: when source filter is "all" → fetch all sources (managers).
  // When locked to live/slots/office → fetch only that source via DB filter.
  const querySource: "all" | SourceVal = source;
  const { data: expenses = [], isLoading: loadingExpenses } = useExpenses(
    isSingleDay ? selectedFrom : undefined,
    "live_game", // ignored when options.source is set
    isSingleDay ? undefined : { from: selectedFrom, to: selectedTo },
    { source: querySource },
  );

  const create = useCreateExpense();
  const createSlots = useCreateSlotsExpense();
  const createOffice = useCreateOfficeExpense();
  const approve = useApproveExpense();
  const del = useDeleteExpense();
  const cancelAsManager = useCancelExpenseAsManager();
  const { data: allFinCats = [] } = useFinCategories();
  const finCatById = useMemo(() => {
    const m: Record<string, any> = {};
    (allFinCats || []).forEach((c: any) => { m[c.id] = c; });
    return m;
  }, [allFinCats]);
  const [editingExpense, setEditingExpense] = useState<EditableExpense | null>(null);
  const [showEntries,setShowEntries]=useState(true);
  const [drafts, setDrafts] = useState<DraftRow[]>([
    newDraft(officeEmbedded ? "office" : roleDefaultSource, draftDefaultDate),
  ]);

  // With no casino selected (super_admin / finance on the summary domain) the
  // query stays disabled — TanStack v5 keeps `isLoading` true forever, which
  // used to freeze this page on the skeleton. Treat that as "no casino".
  const isLoading = !!casinoId && loadingExpenses;

  const filters = useMemo(
    () => ({
      finCategoryIds: finCategoryFilter ? [finCategoryFilter] : undefined,
      target,
      status,
      source,
      search,
    }),
    [finCategoryFilter, target, status, source, search],
  );
  /** Accounting bucket of a row — same rule as the monthly report (fin_categories.bucket). */
  const bucketOf = useMemo(
    () => (e: any): ExpenseBucket => {
      const b = finCatById[e.fin_category_id]?.bucket;
      return b === "collection" || b === "capex" || b === "transfer" ? b : "expense";
    },
    [finCatById],
  );
  // Apply the same source boundary to the screen, printed rows and totals.
  const scopedExpenses = useMemo(
    () => source === "all" ? expenses : filterExpensePrintRows(expenses, source),
    [expenses, source],
  );
  const analytics = useExpenseAnalytics(scopedExpenses as any, filters, bucketOf);


  const resetFilters = () => {
    if (!officeEmbedded) {
      setFrom(businessDate);
      setTo(businessDate);
      setDatePreset("day");
    } else {
      setDatePreset("month");
    }
    setFinCategoryFilter("");
    setTarget("all");
    setStatus("all");
    setSource(sourceLocked ? roleDefaultSource : "all");
    setSearch("");
  };


  const columns: ColumnDef<any>[] = useMemo(
    () => [
      {
        key: "date",
        header: "Date",
        type: "date",
        sortValue: (r) => r.business_date || r.created_at,
        accessor: (r) => (
          <span className="font-mono text-xs text-muted-foreground">
            {fmtDateOnly(r.business_date || r.created_at)}
          </span>
        ),
      },
      {
        key: "time",
        header: "Time",
        accessor: (r) => (
          <span className="font-mono text-xs text-muted-foreground">
            {new Date(r.created_at).toLocaleTimeString("en-GB", {
              timeZone: "Africa/Dar_es_Salaam",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        ),
      },
      {
        key: "source",
        header: sourceLocked ? (
          <span className="text-[10px] uppercase tracking-wider">Source</span>
        ) : (
          <Select value={source} onValueChange={(v) => setSource(v as ExpenseSourceFilter)}>
            <SelectTrigger
              className={cn(
                "h-7 text-xs w-full bg-transparent border-0 px-0 shadow-none",
                source !== "all" && "ring-1 ring-primary",
              )}
            >
              <SelectValue placeholder="Source" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sources</SelectItem>
              <SelectItem value="live_game">Live Game</SelectItem>
              <SelectItem value="slots">Slots</SelectItem>
              <SelectItem value="office">Office</SelectItem>
            </SelectContent>
          </Select>
        ),
        accessor: (r) => {
          const src = resolveSource(r);
          return (
            <span className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded ${SRC_COLORS[src]}`}>
              {SRC_LABEL[src]}
            </span>
          );
        },
      },
      {
        key: "category",
        header: (
          <div className="flex items-center gap-1">
            <CategoryCombobox
              size="sm"
              value={finCategoryFilter}
              onChange={setFinCategoryFilter}
              placeholder="Category"
              className={cn(
                "h-7 text-xs bg-transparent border-0 px-0 shadow-none flex-1",
                finCategoryFilter && "ring-1 ring-primary",
              )}
            />
            {finCategoryFilter && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0"
                onClick={() => setFinCategoryFilter("")}
                title="Clear category"
              >
                <X className="h-3 w-3" />
              </Button>
            )}
          </div>
        ),
        accessor: (r) => (
          <span
            className="text-[11px] truncate max-w-[200px] inline-block"
            title={r.fin_category_id ? (finCatById[r.fin_category_id]?.name || "—") : "Unassigned"}
          >
            {r.fin_category_id ? (
              finCatById[r.fin_category_id]?.name || "—"
            ) : (
              <span className="text-amber-600 dark:text-amber-400 italic">Unassigned</span>
            )}
          </span>
        ),
      },
      {
        key: "target",
        header: (
          <Select value={target} onValueChange={(v) => setTarget(v as ExpenseTarget)}>
            <SelectTrigger
              className={cn(
                "h-7 text-xs w-full bg-transparent border-0 px-0 shadow-none",
                target !== "all" && "ring-1 ring-primary",
              )}
            >
              <SelectValue placeholder="Target / Player" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All targets</SelectItem>
              <SelectItem value="casino">Casino</SelectItem>
              <SelectItem value="player">Player</SelectItem>
            </SelectContent>
          </Select>
        ),
        accessor: (r) => {
          const playerName = r.players
            ? `${r.players.first_name} ${r.players.last_name}`
            : r.player_name || "Casino";
          return r.player_id ? (
            <Link
              to={`/players/${r.player_id}`}
              className="text-primary hover:underline inline-flex items-center gap-1 text-sm"
            >
              {playerName}
              <ExternalLink className="w-3 h-3 opacity-60" />
            </Link>
          ) : (
            <span className="text-muted-foreground text-sm">{playerName}</span>
          );
        },
      },
      {
        key: "amount",
        header: "Amount",
        type: "money",
        sortValue: (r) => Number(r.amount_tzs ?? r.amount ?? 0),
        accessor: (r) => (
          <div className="text-right">
            <div className="font-mono text-sm cms-amount-negative">
              {formatCurrencyExact(Number(r.amount), r.currency || "TZS")}
            </div>
            {(r.currency || "TZS") !== "TZS" && (
              <div className="text-[10px] text-muted-foreground font-normal">
                ≈ {formatNumberSpaces(Number(r.amount_tzs ?? 0))} TZS
              </div>
            )}
          </div>
        ),
      },
      {
        key: "description",
        header: (
          <Input
            placeholder="Search…"
            aria-label="Search expense history"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={cn(
              "h-7 text-xs bg-transparent border-0 px-0 shadow-none placeholder:text-muted-foreground/70",
              search && "ring-1 ring-primary",
            )}
          />
        ),
        accessor: (r) => <span className="text-xs text-muted-foreground">{r.description || "—"}</span>,
      },
      {
        key: "status",
        header: (
          <Select value={status} onValueChange={(v) => setStatus(v as ExpenseStatus)}>
            <SelectTrigger
              className={cn(
                "h-7 text-xs w-full bg-transparent border-0 px-0 shadow-none",
                status !== "all" && "ring-1 ring-primary",
              )}
            >
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
            </SelectContent>
          </Select>
        ),
        accessor: (r) =>
          r.approved ? (
            <span className="cms-status-active text-xs">
              <CheckCircle className="w-3 h-3 inline mr-0.5" /> Approved
            </span>
          ) : (
            <Badge variant="secondary" className="text-[10px]">Pending</Badge>
          ),
      },
      ...(!embedded
        ? [
            {
              key: "actions",
              header: "",
              type: "actions" as const,
              accessor: (r: any) => {
                const src = resolveSource(r);
                return (
                  <div className="inline-flex gap-1 justify-end">
                    {!r.approved && isManagerView && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-xs h-7"
                        onClick={() => approve.mutate(r.id)}
                        disabled={approve.isPending}
                      >
                        Approve
                      </Button>
                    )}
                    {isManagerView && r.category !== "bar_charge" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0"
                        onClick={() =>
                          setEditingExpense({
                            id: r.id,
                            fin_category_id: r.fin_category_id,
                            wallet_id: r.wallet_id,
                            approved: r.approved,
                            amount: Number(r.amount),
                            currency: r.currency || "TZS",
                            description: r.description,
                            player_id: r.player_id,
                            player_name: r.player_name,
                            source: src,
                          })
                        }
                        title="Edit expense (manager)"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                    )}
                    {isManagerView ? (
                      r.category !== "bar_charge" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                          onClick={() => {
                            const label = r.approved ? "approved expense" : "expense";
                            const reason = window.prompt(
                              `Cancel this ${label} of ${formatCurrency(Number(r.amount))}?\nEnter a reason (logged to audit):`,
                              "",
                            );
                            if (reason === null) return;
                            cancelAsManager.mutate({
                              id: r.id,
                              amount: Number(r.amount),
                              category: r.category,
                              approved: !!r.approved,
                              reason: reason.trim(),
                            });
                          }}
                          disabled={cancelAsManager.isPending}
                          title={r.approved ? "Cancel approved expense (audited)" : "Cancel expense"}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )
                    ) : (
                      !r.approved &&
                      r.category !== "bar_charge" &&
                      src !== "office" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                          onClick={() =>
                            del.mutate({ id: r.id, amount: Number(r.amount), category: r.category })
                          }
                          title="Cancel expense"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )
                    )}
                  </div>
                );
              },
            },
          ]
        : []),
    ],
    [
      sourceLocked,
      source,
      finCategoryFilter,
      target,
      status,
      search,
      finCatById,
      isManagerView,
      embedded,
      approve.isPending,
      cancelAsManager.isPending,
      setEditingExpense,
      approve.mutate,
      cancelAsManager.mutate,
      del.mutate,
    ],
  );


  const updateDraft = (uid: string, patch: Partial<DraftRow>) =>
    setDrafts((d) => d.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));

  const removeDraft = (uid: string) =>
    setDrafts((d) => (d.length > 1 ? d.filter((r) => r.uid !== uid) : d));

  const submitDraft = async (uid: string, selectedRate?: number | null) => {
    const row = drafts.find((r) => r.uid === uid);
    if (!row) return;
    if (row.source !== "office" && !row.target) return toast.error("Choose target");
    if (row.source !== "office" && row.target === "player" && !row.player_name.trim())
      return toast.error("Enter player name");
    if (row.source === "office" && !row.wallet_id) return toast.error("Choose wallet");
    if (!row.fin_category_id) return toast.error("Choose category");
    const amt = Number(row.amount);
    // Collections (owner withdrawal / CAPEX / transfers) may be negative:
    // a returned collection reduces the withdrawn amount.
    // Finance Manager / Super Admin may post negative office amounts in ANY category.
    const allowsNegative =
      row.source === "office" &&
      (finCatById[row.fin_category_id]?.group_code === "collections" ||
        roles.includes("finance_manager") ||
        roles.includes("super_admin"));


    if (!amt || (!allowsNegative && amt <= 0))
      return toast.error(allowsNegative ? "Amount cannot be 0" : "Amount must be > 0");


    // Single unified category list: we drive everything off fin_category_id.
    // The operational `category_code` field stays as a constant 'other'
    // (legacy required field) — Monthly Report reads only fin_category_id.
    const opCategory = "other";

    try {
      if (row.source === "office") {
        if (!canBackdateOffice || isPostingDateBlocked(row.business_date))
          return toast.error("Select a posting date in an open month");
        const wallet = wallets.find((w: any) => w.id === row.wallet_id);
        const cur = wallet?.currency || "TZS";
        const rate = cur === "TZS" ? 1 : Number(row.business_date === businessDate ? dailyRates?.[cur] : selectedRate) || 0;
        if (cur !== "TZS" && !rate)
          return toast.error(`No ${cur} rate set in Office → Rates for ${row.business_date}`);
        await createOffice.mutateAsync({
          category_code: opCategory,
          amount: amt,
          description: row.description,
          fin_category_id: row.fin_category_id,
          wallet_id: row.wallet_id,
          currency: cur,
          exchange_rate: rate,
          business_date: row.business_date || effectiveDate || null,
        });
      } else if (row.source === "slots") {

        if (!slotsShift?.id) return toast.error("No open Slots shift");
        await createSlots.mutateAsync({
          slots_shift_id: slotsShift.id,
          category: opCategory,
          amount: amt,
          description: row.description,
          player_id: null,
          player_name: row.target === "player" ? row.player_name.trim() : "",
          fin_category_id: row.fin_category_id,
        });
      } else {
        if (!liveShift?.id) return toast.error("No open Live Game shift");
        await new Promise<void>((resolve, reject) => {
          create.mutate(
            {
              category: opCategory,
              amount: amt,
              description: row.description,
              player_id: null,
              player_name: row.target === "player" ? row.player_name.trim() : "",
              shift_id: liveShift.id,
              fin_category_id: row.fin_category_id,
            },
            { onSuccess: () => resolve(), onError: (e: any) => reject(e) },
          );
        });
      }
      setDrafts((d) => [...d.filter((r) => r.uid !== uid), newDraft(row.source, draftDefaultDate)]);
    } catch {
      /* toast handled */
    }
  };

  if (!casinoId) {
    return (
      <div className="space-y-6">
        {!embedded && !officeEmbedded && (
          <PageHeader icon={Receipt} title="Expenses" subtitle="No casino selected" />
        )}
        <div className="cms-panel p-8 text-center text-sm text-muted-foreground">
          Expenses are per-casino. Pick a casino in the switcher to view or create entries.
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        {!officeEmbedded && <PageHeader icon={Receipt} title="Expenses" subtitle="Loading…" />}
        <CardSkeleton count={3} />
        <TableSkeleton rows={5} cols={6} />
      </div>
    );
  }

  return (
    <div className={embedded ? undefined : "expenses-workspace"}>
      {!embedded && !officeEmbedded && (
        <PageHeader
          icon={Receipt}
          title="Expenses"
          subtitle={`Immutable · ${analytics.filtered.length} of ${expenses.length} records · ${analytics.pendingCount} pending`}
        />
      )}

      {/* KPI cards */}
      <div className="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-4 gap-3 mb-3 [overflow-wrap:anywhere]">
        <button
          type="button"
          onClick={() => {
            // Reset to All sources + all categories/targets/statuses (keep date range).
            setSource(sourceLocked ? roleDefaultSource : "all");
            setFinCategoryFilter("");
            setTarget("all");
            setStatus("all");
          }}
          className="cms-panel p-3 text-left transition hover:bg-muted/40"
          title="Show all sources"
        >
          <p className="text-[10px] uppercase text-muted-foreground tracking-wider">Total Expenses</p>
          <p className="font-mono text-lg font-bold text-card-foreground">
            {formatCurrency(analytics.byBucket.expense.tzs)}
          </p>
          <CurrencyLine t={analytics.byBucket.expense} />
        </button>
        <div className="cms-panel p-3">
          <p className="text-[10px] uppercase text-muted-foreground tracking-wider">Approved</p>
          <p className="font-mono text-lg font-bold cms-amount-positive">{formatCurrency(analytics.approvedTotals.tzs)}</p>
          <CurrencyLine t={analytics.approvedTotals} />
        </div>

        <div className="cms-panel p-3">
          <p className="text-[10px] uppercase text-muted-foreground tracking-wider">Pending</p>
          <p className="font-mono text-lg font-bold text-accent">{analytics.pendingCount}</p>
        </div>
        <div className="cms-panel p-3">
          <p className="text-[10px] uppercase text-muted-foreground tracking-wider">CAPEX</p>
          <p className="font-mono text-lg font-bold text-card-foreground">
            {formatCurrency(analytics.byBucket.capex.tzs)}
            <span className="ml-2 text-xs text-muted-foreground font-normal">· {analytics.byBucket.capex.count}</span>
          </p>
          <CurrencyLine t={analytics.byBucket.capex} />
        </div>
      </div>

      {/* By-source mini summary (managers only) */}
      {!sourceLocked && (
        <div className="grid grid-cols-1 min-[380px]:grid-cols-2 md:grid-cols-3 gap-3 mb-4 min-[380px]:max-md:[&>*:last-child]:col-span-2 [overflow-wrap:anywhere]">
          {(["live_game", "slots", "office"] as SourceVal[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSource((cur) => (cur === s ? "all" : s))}
              className={`cms-panel p-3 text-left transition hover:bg-muted/40 ${source === s ? "ring-1 ring-primary" : ""}`}
            >
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{SRC_LABEL[s]}</p>
              <p className="font-mono text-base font-bold text-card-foreground">
                {formatCurrency(analytics.bySourceTotals?.[s]?.tzs ?? 0)}
                <span className="ml-2 text-xs text-muted-foreground font-normal">· {analytics.bySourceTotals?.[s]?.count ?? 0}</span>
              </p>
              <CurrencyLine t={analytics.bySourceTotals?.[s]} />
            </button>
          ))}
        </div>
      )}

      {analytics.byBucket.transfer.count > 0 && (
        <div className="cms-panel flex flex-wrap items-center gap-2 px-3 py-2 mb-4 [overflow-wrap:anywhere]">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Transfers</span>
          <span className="font-mono text-base font-bold text-card-foreground">{formatCurrency(analytics.byBucket.transfer.tzs)}</span>
          <span className="text-xs text-muted-foreground">· {analytics.byBucket.transfer.count}</span>
          <CurrencyLine t={analytics.byBucket.transfer} />
        </div>
      )}

      {/* Entry table — every OK adds a fresh row (hidden in embedded/read-only mode) */}
      {!embedded && (
        <div className="cms-panel overflow-visible mb-6 expense-entry">
          <div className="px-4 py-2 border-b border-border flex items-center justify-between">
            <h3 className="text-sm font-semibold text-card-foreground"><span className="md:hidden">New entries</span>
              <button className="hidden md:inline-flex items-center gap-2" type="button" aria-expanded={showEntries} onClick={()=>setShowEntries(v=>!v)}>
                New entries {showEntries?"▴":"▾"}
              </button></h3>
            <Button size="sm" variant="outline" onClickCapture={()=>setShowEntries(true)} onClick={() => setDrafts((d) => [...d, newDraft(officeEmbedded ? "office" : roleDefaultSource, draftDefaultDate)])} className="h-8 gap-1.5">
              <Plus className="w-3.5 h-3.5" /> Row
            </Button>
          </div>
          <div role="region" aria-label="New entries" tabIndex={0}
            className={showEntries ? "overflow-x-auto" : "overflow-x-auto md:hidden"}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                {isManagerView && <th className="text-left px-3 py-2 w-[110px]">Source</th>}
                <th className="text-left px-3 py-2">Target</th>
                <th className="text-left px-3 py-2">Player</th>
                <th className="text-left px-3 py-2">Category</th>
                
                <th className="text-right px-3 py-2">Amount (TZS)</th>
                <th className="text-left px-3 py-2 min-w-[168px]">Description</th>
                <th className="text-left px-3 py-2 w-[130px]">Date</th>
                <th className="text-center px-3 py-2 w-[140px]">Action</th>
              </tr>
            </thead>
            <tbody>
              {drafts.map((d) => (
                <DraftRowView
                  key={d.uid}
                  draft={d}
                  isManagerView={isManagerView}
                  liveShift={liveShift}
                  slotsShift={slotsShift}
                  wallets={wallets}
                  businessDate={businessDate}
                  canBackdate={canBackdateOffice}
                  isPostingDateBlocked={isPostingDateBlocked}

                  onChange={(patch) => updateDraft(d.uid, patch)}
                  onRemove={() => removeDraft(d.uid)}
                  onSubmit={(rate) => submitDraft(d.uid, rate)}
                  canRemove={drafts.length > 1}
                  isPending={create.isPending || createSlots.isPending || createOffice.isPending}
                />
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* History — SmartTable with inline filters */}
      {(() => {
        const totalTzs = analytics.filtered.reduce(
          (s: number, e: any) => s + Number(e.amount_tzs ?? e.amount ?? 0),
          0,
        );
        const byCurrency = analytics.filtered.reduce(
          (m: Record<string, number>, e: any) => {
            const c = e.currency || "TZS";
            m[c] = (m[c] || 0) + Number(e.amount || 0);
            return m;
          },
          {} as Record<string, number>,
        );
        const currencyKeys = Object.keys(byCurrency);

        return (
          <div className="cms-panel overflow-hidden">
            <div className="px-4 py-2 border-b border-border flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-card-foreground">
                History · {analytics.filtered.length} {analytics.filtered.length === 1 ? "record" : "records"}
              </h3>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {!officeEmbedded && (
                  <DateRangePresets
                    className="max-md:grid max-md:grid-cols-[auto_1fr_auto] max-md:w-full [&>div]:flex-wrap max-md:[&>div:first-of-type]:justify-center max-md:[&>div:last-child:not(:first-of-type)]:col-span-full max-md:[&>div>button]:px-2"
                    preset={datePreset}
                    from={from}
                    to={to}
                    onChange={({ preset: p, from: f, to: t }) => {
                      setDatePreset(p);
                      setFrom(f);
                      setTo(t);
                    }}
                  />
                )}
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={resetFilters}>
                  Reset
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5"
                  onClick={() => window.print()}
                  title="Print current view"
                >
                  <Printer className="w-3.5 h-3.5" /> Print
                </Button>
              </div>
            </div>
            <ExpenseHistoryTable
              casinoName={activeCasino?.name || "Casino"}
              from={selectedFrom}
              to={selectedTo}
              data={analytics.filtered as any[]}
              columns={columns}
              rowKey={(r) => r.id}
              sort={sort}
              onSortChange={setSort}
              footerRows={[
                {
                  key: "total-expenses",
                  className: "font-bold border-t-2 border-border bg-muted/30",
                  cell: (col, index) => {
                    if (index === 0)
                      return <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Total Expenses</span>;
                    if (col.key === "amount") {
                      return (
                        <div className="text-right font-mono text-sm font-semibold cms-amount-negative">
                          <div>{formatNumberSpaces(analytics.byBucket.expense.tzs)} TZS</div>
                          <CurrencyLine t={analytics.byBucket.expense} />
                        </div>
                      );
                    }
                    return null;
                  },
                },
                ...(["collection", "capex", "transfer"] as ExpenseBucket[])
                  .filter((b) => analytics.byBucket[b].count > 0)
                  .map((b) => ({
                    key: `total-${b}`,
                    className: "border-t border-border bg-muted/10",
                    cell: (col: ColumnDef<any>, index: number) => {
                      if (index === 0)
                        return (
                          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            {b === "collection" ? "Collections" : b === "capex" ? "CAPEX" : "Transfers"}
                          </span>
                        );
                      if (col.key === "amount") {
                        return (
                          <div className="text-right font-mono text-sm text-muted-foreground">
                            <div>{formatNumberSpaces(analytics.byBucket[b].tzs)} TZS</div>
                            <CurrencyLine t={analytics.byBucket[b]} />
                          </div>
                        );
                      }
                      return null;
                    },
                  })),
                ...((["collection", "capex", "transfer"] as ExpenseBucket[]).some(
                  (b) => analytics.byBucket[b].count > 0,
                )
                  ? [
                      {
                        key: "total-all",
                        className: "font-bold border-t border-border bg-muted/30",
                        cell: (col: ColumnDef<any>, index: number) => {
                          if (index === 0)
                            return <span className="text-[10px] uppercase tracking-wider text-muted-foreground">All rows</span>;
                          if (col.key === "amount") {
                            return (
                              <div className="text-right font-mono text-sm font-semibold text-card-foreground">
                                <div>{formatNumberSpaces(totalTzs)} TZS</div>
                                {currencyKeys.length > 1 && (
                                  <div className="text-[10px] text-muted-foreground font-normal">
                                    {currencyKeys.map((c) => currencyGroup(c, byCurrency[c])).join(" · ")}
                                  </div>
                                )}
                              </div>
                            );
                          }
                          return null;
                        },
                      },
                    ]
                  : []),
              ]}

              empty={
                <div className="text-sm text-muted-foreground text-center py-8">
                  No expenses match the filters
                </div>
              }
            />
          </div>
        );
      })()}


      <EditExpenseDialog
        open={!!editingExpense}
        onOpenChange={(o) => { if (!o) setEditingExpense(null); }}
        expense={editingExpense}
      />
    </div>

  );
};

export default Expenses;

// ──────────────────────────────────────────────────────────
// Draft row (per-source dynamic categories)
// ──────────────────────────────────────────────────────────
const DraftRowView = ({
  draft, isManagerView, liveShift, slotsShift, wallets, businessDate, canBackdate, isPostingDateBlocked,
  onChange, onRemove, onSubmit, canRemove, isPending,
}: {
  draft: DraftRow;
  isManagerView: boolean;
  liveShift: any;
  slotsShift: any;
  wallets: any[];
  businessDate: string;
  canBackdate: boolean;
  isPostingDateBlocked: (iso: string) => boolean;
  onChange: (patch: Partial<DraftRow>) => void;
  onRemove: () => void;
  onSubmit: (selectedRate?: number | null) => void;
  canRemove: boolean;
  isPending: boolean;
}) => {
  const { roles: rowRoles } = useAuth();
  const isOffice = draft.source === "office";
  const canPostNegative =
    isOffice && (rowRoles.includes("finance_manager") || rowRoles.includes("super_admin"));

  const shiftMissing =
    (draft.source === "live_game" && !liveShift?.id) ||
    (draft.source === "slots" && !slotsShift?.id);
  const postingDate = draft.business_date || businessDate;
  const isBackdated = isOffice && postingDate !== businessDate;
  const dateBlocked = isOffice && isPostingDateBlocked(postingDate);
  const currency = wallets.find(w => w.id === draft.wallet_id)?.currency;
  const { data: selectedRate } = useFinDailyRate(
    isOffice && !dateBlocked && postingDate !== businessDate ? postingDate : undefined,
    currency,
  );


  return (
    <tr className="border-b border-border last:border-0">
      {isManagerView && (
        <td className="px-2 py-1.5">
          <Select
            value={draft.source}
            onValueChange={(v) => onChange({ source: v as SourceVal, fin_category_id: "", target: v === "office" ? "casino" : draft.target })}
          >
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="live_game">Live Game{liveShift ? "" : " (no shift)"}</SelectItem>
              <SelectItem value="slots">Slots{slotsShift ? "" : " (no shift)"}</SelectItem>
              {canBackdate &&
                <SelectItem value="office">Office (wallet)</SelectItem>}
            </SelectContent>
          </Select>
        </td>
      )}
      <td className="px-2 py-1.5">
        {isOffice ? (
          <Select
            value={draft.wallet_id}
            onValueChange={(v) => onChange({ wallet_id: v })}
          >
            <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Wallet" /></SelectTrigger>
            <SelectContent>
              {wallets.map((w) => (
                <SelectItem key={w.id} value={w.id}>
                  {w.name} · {w.currency}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Select
            value={draft.target}
            onValueChange={(v) => onChange({ target: v as "casino" | "player", player_name: "" })}
          >
            <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Target" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="casino">Casino</SelectItem>
              <SelectItem value="player">Player</SelectItem>
            </SelectContent>
          </Select>
        )}

      </td>
      <td className="px-2 py-1.5">
        <PlayerNameAutocomplete
          placeholder={!isOffice && draft.target === "player" ? "Player name" : "—"}
          value={draft.player_name}
          onChange={(v) => onChange({ player_name: v })}
          disabled={isOffice || draft.target !== "player"}
        />
      </td>
      <td className="px-2 py-1.5">
        <CategoryCombobox
          value={draft.fin_category_id}
          onChange={(v) => onChange({ fin_category_id: v })}
          size="sm"
        />
      </td>
      <td className="px-2 py-1.5">
        <NumberInput placeholder="0" decimals={2} allowNegative={canPostNegative} value={draft.amount} onChange={(v) => onChange({ amount: v })} className="h-8 text-xs text-right" />
      </td>
      <td className="px-2 py-1.5">
        <Input placeholder="Description" value={draft.description} onChange={(e) => onChange({ description: e.target.value })} className="h-8 text-xs" />
      </td>
      <td className="px-2 py-1.5">
        {isOffice && canBackdate ? (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                className={cn(
                  "h-8 w-full justify-start text-left text-xs font-normal",
                  isBackdated && "border-amber-500 text-amber-600 dark:text-amber-400",
                  dateBlocked && "border-destructive text-destructive",
                )}
                title={dateBlocked ? "Date unavailable for posting" : isBackdated ? `Backdated to ${fmtDateOnly(postingDate)}` : "Posting date"}
              >
                <CalendarIcon className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                {fmtDateOnly(postingDate)}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                selected={new Date(postingDate + "T00:00:00")}
                onSelect={(d) => {
                  if (!d) return;
                  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
                  if (isPostingDateBlocked(iso)) {
                    toast.error("Select a posting date in an open month");
                    return;
                  }
                  onChange({ business_date: iso });
                }}
                disabled={(d) => isPostingDateBlocked(
                  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
                )}
                initialFocus
                className={cn("p-3 pointer-events-auto")}
              />
            </PopoverContent>
          </Popover>
        ) : (
          <span className="text-xs text-muted-foreground font-mono">
            {isOffice ? fmtDateOnly(postingDate) : "·"}
          </span>
        )}
      </td>
      <td className="px-2 py-1.5 text-center">
        <div className="inline-flex gap-1">
          <Button size="sm" className="h-8 px-3" onClick={() => onSubmit(selectedRate)} disabled={isPending || shiftMissing || dateBlocked} title={dateBlocked ? "Date unavailable for posting" : shiftMissing ? "No open shift" : undefined}>
            OK
          </Button>

          {canRemove && (
            <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={onRemove}>
              <X className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
};
