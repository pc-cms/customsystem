/**
 * SlotLotteryTab — analytical "Slot Lottery" report inside Tips & Bonuses.
 *
 * Source: ACE daily Handle per ACE profile (server-side aggregation through
 * the guarded `slot_lottery_report` function). Handle is summed for the whole
 * period per ACE profile first; tickets = whole steps of the configured
 * "Handle per ticket". Profiles are never merged by name.
 *
 * Read-only analytics: nothing is issued, paid or written except the saved
 * per-casino rule.
 */
import { ReactNode, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Printer, RefreshCw, Save, Search, Ticket, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { SmartTable, type ColumnDef, type SortState } from "@/components/ui/smart-table";
import { PageShell, PageSection } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { useCasino } from "@/lib/casino-context";
import { fmtDateOnly, fmtDateTime } from "@/lib/format-date";
import { formatNumberSpaces } from "@/lib/currency";
import { useDebouncedValue } from "@/hooks/use-debounce";
import { useLotteryRuleDraft } from "@/hooks/use-lottery-rule-draft";
import { DEFAULT_SLOT_HANDLE_PER_TICKET, parseRuleAmount } from "@/lib/lottery-tickets";
import { buildSlotRows, filterLotteryRows, summarizeSlot, type SlotRow } from "@/lib/slot-lottery";
import {
  addDaysIso, daysInclusive, latestCompleteWeekStart, SLOT_WEEK_START, weekdayOfIso, weekStartOnOrBefore,
} from "@/lib/lottery-period";
import { defaultSlotPeriod, isSlotPeriodAllowed, isValidSlotPeriod, type SlotAccess } from "@/lib/slot-lottery-report";
import {
  lotteryErrorMessage, useLotteryRules, useSaveSlotRule, useSlotLotteryReport, type LotteryRulesSaved,
} from "@/hooks/use-lottery-reports";
import {
  LotteryLoading, LotteryNotice, LotteryRuleField, LotteryStat, RuleStatus, type RuleState,
} from "@/components/lottery/LotteryParts";
import { LotteryPrint } from "@/components/lottery/LotteryPrint";

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayLabel = (iso: string) => `${WD[weekdayOfIso(iso)]} ${fmtDateOnly(iso)}`;
const DEFAULT_SORT: SortState = { key: "tickets", dir: "desc" };
const sameRate = (a: string, b: string) => {
  const amount = parseRuleAmount(a);
  return amount !== null && amount === parseRuleAmount(b);
};

export default function SlotLotteryTab({ belowHeader }: { belowHeader?: ReactNode }) {
  const { activeCasinoId, activeCasino } = useCasino();
  const rules = useLotteryRules(activeCasinoId);

  let body: ReactNode;
  if (!activeCasinoId) {
    body = <LotteryNotice title="Select a casino to view Slot Lottery">This report is always for one casino.</LotteryNotice>;
  } else if (rules.isError && !rules.data) {
    body = (
      <LotteryNotice tone="error" title="Could not load the lottery rules" onRetry={() => rules.refetch()}>
        {lotteryErrorMessage(rules.error)}
      </LotteryNotice>
    );
  } else if (!rules.data || rules.data.casinoId !== activeCasinoId) {
    body = <LotteryLoading label="Loading rules…" />;
  } else if (!rules.data.slotAccess) {
    body = (
      <LotteryNotice title="Slot Lottery needs a database update" onRetry={() => rules.refetch()}>
        The server has not supplied the current access and business-date information. Refresh after the update is installed.
      </LotteryNotice>
    );
  } else if (rules.data.slotAccess.financialScope === "none") {
    body = <LotteryNotice title="Slot Lottery access is not available">Your role does not have access to Slot financial reports.</LotteryNotice>;
  } else {
    body = (
      <>
        {rules.isError && (
          <LotteryNotice tone="error" title="Could not refresh the lottery rules" onRetry={() => rules.refetch()}>
            {lotteryErrorMessage(rules.error)} Your unsaved edits have been kept. Saving and printing are paused until the rules refresh.
          </LotteryNotice>
        )}
        <SlotReport
          key={activeCasinoId}
          casinoId={activeCasinoId}
          casinoName={activeCasino?.name ?? ""}
          saved={rules.data}
          access={rules.data.slotAccess}
          rulesRefreshing={rules.isFetching}
          rulesUnavailable={rules.isError}
        />
      </>
    );
  }

  return (
    <PageShell>
      <PageHeader
        icon={Ticket}
        title="Slot Lottery"
        subtitle="Tickets from ACE Handle per profile · report only, nothing is issued or paid"
        belowHeader={belowHeader}
      />
      {body}
    </PageShell>
  );
}

function SlotReport({ casinoId, casinoName, saved, access, rulesRefreshing, rulesUnavailable }: {
  casinoId: string; casinoName: string; saved: LotteryRulesSaved; access: SlotAccess;
  rulesRefreshing: boolean; rulesUnavailable: boolean;
}) {
  const today = access.businessDateToday;
  const [period, setPeriod] = useState(() => defaultSlotPeriod(access));
  const { from, to } = period;

  const savedRate = saved.slotHandlePerTicket ?? DEFAULT_SLOT_HANDLE_PER_TICKET;
  const { draft: rateText, setDraft: setRateText, resetDraft } = useLotteryRuleDraft(
    formatNumberSpaces(savedRate), saved.slotUpdatedAt, sameRate,
  );
  const draftRate = parseRuleAmount(rateText);
  const dirty = draftRate !== savedRate;
  const ruleState: RuleState = draftRate == null ? "invalid" : dirty ? "draft" : saved.slotHandlePerTicket != null ? "saved" : "default";

  const [searchText, setSearchText] = useState("");
  const search = useDebouncedValue(searchText, 220);
  const [showZero, setShowZero] = useState(false);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);

  const periodValid = isValidSlotPeriod(period);
  const periodAllowed = isSlotPeriodAllowed(access, period);
  const toExclusive = periodValid ? addDaysIso(to, 1) : to;
  const report = useSlotLotteryReport(casinoId, from, toExclusive, periodAllowed);
  const save = useSaveSlotRule();

  const allRows = useMemo(
    () => (report.data && draftRate != null ? buildSlotRows(report.data.rows, draftRate) : []),
    [report.data, draftRate],
  );
  const totals = useMemo(() => summarizeSlot(allRows), [allRows]);
  const shown = useMemo(() => filterLotteryRows(allRows, { search, showZero }), [allRows, search, showZero]);
  const shownTotals = useMemo(() => summarizeSlot(shown), [shown]);

  const weekAllowed = (start: string) => isSlotPeriodAllowed(access, { from: start, to: addDaysIso(start, 6) });
  const setWeek = (start: string) => { if (weekAllowed(start)) setPeriod({ from: start, to: addDaysIso(start, 6) }); };
  const shiftedPeriod = (n: number) => ({ from: addDaysIso(from, n), to: addDaysIso(to, n) });
  const canShift = (n: number) => periodValid && isSlotPeriodAllowed(access, shiftedPeriod(n));
  const shift = (n: number) => { if (canShift(n)) setPeriod(shiftedPeriod(n)); };
  const latestStart = latestCompleteWeekStart(today, SLOT_WEEK_START);
  const currentStart = weekStartOnOrBefore(today, SLOT_WEEK_START);
  const days = periodValid ? daysInclusive(from, to) : 0;
  const inProgress = periodValid && to >= (report.data?.businessDateToday ?? today);
  const maxDate = access.maxDateExclusive ? addDaysIso(access.maxDateExclusive, -1) : undefined;
  const allowedRange = access.minDate && maxDate ? `${fmtDateOnly(access.minDate)} – ${fmtDateOnly(maxDate)}` : "all dates";

  const onSave = async () => {
    if (draftRate == null || !saved.canWrite || save.isPending || rulesUnavailable) return;
    try {
      await save.mutateAsync({ casinoId, handlePerTicket: draftRate });
      toast.success("Slot Lottery rule saved");
    } catch (e) {
      toast.error(lotteryErrorMessage(e));
    }
  };

  const onSortChange = (next: SortState | null) =>
    setSort(next ?? (sort.key === "tickets" && sort.dir === "desc" ? { key: "tickets", dir: "asc" } : DEFAULT_SORT));

  const columns: ColumnDef<SlotRow>[] = useMemo(() => [
    { key: "idx", header: "#", type: "int", accessor: (_r, i) => <span className="text-muted-foreground">{i + 1}</span> },
    {
      key: "name", header: "Name", type: "text", sortValue: (r) => r.name,
      accessor: (r) => (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="font-medium cursor-default">
              {r.name}
              <span className="ml-2 text-[10px] font-mono text-muted-foreground">#{r.aceId || "—"}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent>ACE ID {r.aceId || "unknown"} — each ACE profile is counted on its own</TooltipContent>
        </Tooltip>
      ),
    },
    {
      key: "handle", header: "Handle (TZS)", type: "money", sortValue: (r) => r.handle,
      accessor: (r) => r.handle == null
        ? <span className="text-amber-600 dark:text-amber-400" title="At least one source Handle is missing or invalid">unknown</span>
        : formatNumberSpaces(r.handle),
    },
    {
      key: "tickets", header: "Tickets", type: "int", sortValue: (r) => r.tickets,
      accessor: (r) => r.tickets === null
        ? <span className="text-amber-600 dark:text-amber-400">unknown</span>
        : <span className={r.tickets >= 1 ? "font-bold" : "text-muted-foreground"}>{r.tickets}</span>,
    },
  ], []);

  const periodLabel = periodValid ? `${fmtDateOnly(from)} – ${fmtDateOnly(to)}` : "";
  const canPrint = periodAllowed && draftRate != null && !!report.data && !report.isError &&
    !report.isFetching && !rulesRefreshing && !rulesUnavailable && totals.complete && totals.eligible > 0;
  const printRows = allRows.filter((r): r is SlotRow & { tickets: number } => r.tickets !== null);

  return (
    <TooltipProvider delayDuration={200}>
      {/* Period */}
      <PageSection>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Previous week" onClick={() => shift(-7)} disabled={!canShift(-7)}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <div className="px-2 text-center min-w-[250px]" data-testid="slot-period">
              <div className="text-sm font-mono font-semibold">
                {periodValid ? `${dayLabel(from)} – ${dayLabel(to)}` : "Choose a valid period"}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {periodValid ? `${days} business day${days === 1 ? "" : "s"}, both dates included` : "From must not be after To (max 366 days)"}
              </div>
            </div>
            <Button variant="outline" size="icon" aria-label="Next week" onClick={() => shift(7)} disabled={!canShift(7)}>
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button variant={from === latestStart && days === 7 ? "secondary" : "outline"} size="sm" onClick={() => setWeek(latestStart)} disabled={!weekAllowed(latestStart)}>
              Last complete week
            </Button>
            <Button variant={from === currentStart && days === 7 ? "secondary" : "outline"} size="sm" onClick={() => setWeek(currentStart)} disabled={!weekAllowed(currentStart)}>
              Current week
            </Button>
            <Button variant={from === today && to === today ? "secondary" : "outline"} size="sm" onClick={() => setPeriod({ from: today, to: today })}>
              Current business day
            </Button>
          </div>
          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="slot-from" className="text-xs text-muted-foreground">From</Label>
              <Input id="slot-from" type="date" className="h-9 w-[150px]" value={from} min={access.minDate ?? undefined} max={maxDate && maxDate < to ? maxDate : to}
                onChange={(e) => e.target.value && setPeriod((p) => ({ ...p, from: e.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="slot-to" className="text-xs text-muted-foreground">To</Label>
              <Input id="slot-to" type="date" className="h-9 w-[150px]" value={to} min={access.minDate && access.minDate > from ? access.minDate : from} max={maxDate}
                onChange={(e) => e.target.value && setPeriod((p) => ({ ...p, to: e.target.value }))} />
            </div>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="outline" size="sm" className="gap-2" onClick={() => report.refetch()} disabled={!periodAllowed || report.isFetching}>
              <RefreshCw className={`w-4 h-4 ${report.isFetching ? "animate-spin" : ""}`} /> Refresh
            </Button>
            <Button size="sm" className="gap-2" onClick={() => window.print()} disabled={!canPrint} title="Print all profiles with at least 1 ticket for this period; search does not change the printout">
              <Printer className="w-4 h-4" /> Print full report
            </Button>
          </div>
        </div>
      </PageSection>

      {access.dayHorizon !== "all" && (
        <LotteryNotice title={access.dayHorizon === "today" ? "Current business day access" : "History access is limited"}>
          {access.dayHorizon === "today"
            ? `Your access covers ${fmtDateOnly(today)} only. This is a one-day report; weekly totals are not available.`
            : `Your allowed dates are ${allowedRange}. A weekly report is available only when all 7 days fall within this range.`}
        </LotteryNotice>
      )}

      {/* Rule */}
      <PageSection title="Rule" titleRight={<RuleStatus state={ruleState} savedAt={saved.slotUpdatedAt ? fmtDateTime(saved.slotUpdatedAt) : undefined} />}>
        <div className="flex flex-wrap items-start gap-3">
          <LotteryRuleField
            id="slot-handle-per-ticket"
            label="Handle per ticket (TZS)"
            value={rateText}
            onChange={setRateText}
            disabled={save.isPending}
            error={draftRate == null ? "Enter a whole amount above 0" : undefined}
          />
          <div className="flex items-center gap-2 pt-5">
            <Button size="sm" className="gap-2" onClick={onSave} disabled={!saved.canWrite || draftRate == null || !dirty || save.isPending || rulesUnavailable}>
              <Save className="w-4 h-4" /> {save.isPending ? "Saving…" : "Save rules"}
            </Button>
            <Button variant="ghost" size="sm" className="gap-2" onClick={resetDraft} disabled={!dirty || save.isPending}>
              <Undo2 className="w-4 h-4" /> Reset
            </Button>
          </div>
          <p className="text-xs text-muted-foreground pt-6 flex-1 min-w-[220px]">
            Handle is added up for the whole period per ACE profile, then 1 ticket for every full amount above.
            {!saved.canWrite && " You have view-only access: you can try amounts, but they are not saved."}
          </p>
        </div>
      </PageSection>

      {/* Report */}
      {!periodValid ? (
        <LotteryNotice title="Choose a valid period">From must not be after To, and the period can be at most 366 days.</LotteryNotice>
      ) : !periodAllowed ? (
        <LotteryNotice title="This period is outside your access">
          Choose dates within {allowedRange}, or use Current business day. The selected period has not been shortened.
        </LotteryNotice>
      ) : report.isError ? (
        <LotteryNotice tone="error" title="Could not load Slot Lottery data" onRetry={() => report.refetch()}>
          {lotteryErrorMessage(report.error)}
        </LotteryNotice>
      ) : !report.data ? (
        <LotteryLoading label="Loading ACE Handle…" />
      ) : draftRate == null ? (
        <LotteryNotice title="Enter a valid Handle per ticket">Tickets are not calculated until the amount is a whole number above 0.</LotteryNotice>
      ) : (
        <>
          {!totals.complete && (
            <LotteryNotice tone="error" title="Handle data is incomplete">
              {totals.unknownProfiles} profile{totals.unknownProfiles === 1 ? " has" : "s have"} unknown Handle and tickets.
              {` Source rows: ${report.data.nullHandleCount} missing Handle, ${report.data.negativeHandleCount} negative Handle.`}
              {" Known totals exclude these profiles. Printing is disabled until the source data is corrected."}
            </LotteryNotice>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <LotteryStat label={totals.complete ? "Total Handle · whole period" : "Known Handle · incomplete"} value={formatNumberSpaces(totals.handle)} hint={`TZS · ${totals.profiles - totals.unknownProfiles} profiles with complete Handle`} />
            <LotteryStat label={totals.complete ? "Total tickets · whole period" : "Known tickets · incomplete"} value={totals.tickets} hint={totals.complete ? "Sum of each profile's whole tickets" : `${totals.unknownProfiles} profiles have unknown tickets`} />
            <LotteryStat label={totals.complete ? "Eligible profiles" : "Known eligible profiles"} value={totals.eligible} hint={`With 1 ticket or more, of ${totals.profiles}`} />
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" data-testid="slot-data-status">
            <span>ACE data for {report.data.dates.length} of {days} day{days === 1 ? "" : "s"}</span>
            <span>Last source update: {report.data.lastSourceUpdate ? fmtDateTime(report.data.lastSourceUpdate) : "none"}</span>
            <span className={inProgress ? "text-amber-600 dark:text-amber-400" : undefined}>
              {inProgress
                ? "Period still running — figures will change"
                : report.data.allFinal ? "Marked final by ACE" : "Stored snapshot — not marked final by ACE"}
            </span>
            {report.isFetching && <span>Refreshing source data — printing is paused</span>}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input aria-label="Search by name or ACE ID" placeholder="Search name or ACE ID" className="h-9 pl-8"
                value={searchText} onChange={(e) => setSearchText(e.target.value)} />
            </div>
            <div className="flex items-center gap-2">
              <Switch id="slot-show-zero" checked={showZero} onCheckedChange={setShowZero} />
              <Label htmlFor="slot-show-zero" className="text-sm">Show zero tickets</Label>
            </div>
            <span className="text-xs text-muted-foreground ml-auto" data-testid="slot-shown-count">
              Showing {shown.length} of {totals.profiles} profiles
            </span>
          </div>

          {totals.profiles === 0 ? (
            <LotteryNotice title="No ACE data for this period">
              ACE has not sent any player Handle for {casinoName || "this casino"} between {periodLabel}.
            </LotteryNotice>
          ) : shown.length === 0 ? (
            <LotteryNotice title="No profiles match">
              {search.trim()
                ? `Nothing matches “${search.trim()}”${showZero ? "" : " among profiles with tickets or unknown totals"}. Clear the search or turn on Show zero tickets.`
                : "No profile reached 1 ticket in this period. Turn on Show zero tickets to see everyone."}
            </LotteryNotice>
          ) : (
            <SmartTable
              data={shown}
              columns={columns}
              rowKey={(r) => r.key}
              sort={sort}
              onSortChange={onSortChange}
              virtualize={false}
              footerRows={[{
                key: "shown",
                cell: (c) =>
                  c.key === "name" ? <span className="text-xs text-muted-foreground">{shownTotals.complete ? "Shown rows total" : "Shown known totals · incomplete"} ({shown.length})</span>
                  : c.key === "handle" ? formatNumberSpaces(shownTotals.handle)
                  : c.key === "tickets" ? <span className="font-bold">{shownTotals.tickets}</span>
                  : null,
              }]}
            />
          )}
        </>
      )}

      {canPrint && (
        <LotteryPrint title="Slot Lottery" casinoName={casinoName} periodLabel={periodLabel} rows={printRows} />
      )}
    </TooltipProvider>
  );
}
