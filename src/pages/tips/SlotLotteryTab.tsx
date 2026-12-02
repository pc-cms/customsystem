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
import { useAuth } from "@/lib/auth-context";
import { getFinancialScope } from "@/lib/role-access";
import { getBusinessDate } from "@/lib/business-day";
import { fmtDateOnly, fmtDateTime } from "@/lib/format-date";
import { formatNumberSpaces } from "@/lib/currency";
import { useDebouncedValue } from "@/hooks/use-debounce";
import { useLotteryRuleDraft } from "@/hooks/use-lottery-rule-draft";
import { DEFAULT_SLOT_HANDLE_PER_TICKET, parseRuleAmount } from "@/lib/lottery-tickets";
import { buildSlotRows, filterLotteryRows, summarizeSlot, type SlotRow } from "@/lib/slot-lottery";
import {
  addDaysIso, daysInclusive, isIsoDate, latestCompleteWeekStart, SLOT_WEEK_START, weekdayOfIso, weekStartOnOrBefore,
} from "@/lib/lottery-period";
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
const MAX_PERIOD_DAYS = 366;

export default function SlotLotteryTab({ belowHeader }: { belowHeader?: ReactNode }) {
  const { activeCasinoId, activeCasino } = useCasino();
  const { roles } = useAuth();
  const fullHistory = getFinancialScope(roles) === "all";
  const rules = useLotteryRules(fullHistory ? activeCasinoId : null);

  let body: ReactNode;
  if (!activeCasinoId) {
    body = <LotteryNotice title="Select a casino to view Slot Lottery">This report is always for one casino.</LotteryNotice>;
  } else if (!fullHistory) {
    body = (
      <LotteryNotice title="Full history access is required">
        Slot Lottery covers a whole week. Your role can only see the current business day, so the report is not shown rather than shown incomplete.
      </LotteryNotice>
    );
  } else if (rules.isError && !rules.data) {
    body = (
      <LotteryNotice tone="error" title="Could not load the lottery rules" onRetry={() => rules.refetch()}>
        {lotteryErrorMessage(rules.error)}
      </LotteryNotice>
    );
  } else if (!rules.data || rules.data.casinoId !== activeCasinoId) {
    body = <LotteryLoading label="Loading rules…" />;
  } else {
    body = (
      <>
        {rules.isError && (
          <LotteryNotice tone="error" title="Could not refresh saved rules" onRetry={() => rules.refetch()}>
            Your current edits are kept. {lotteryErrorMessage(rules.error)}
          </LotteryNotice>
        )}
        <SlotReport
          key={activeCasinoId}
          casinoId={activeCasinoId}
          casinoName={activeCasino?.name ?? ""}
          saved={rules.data}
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

function SlotReport({ casinoId, casinoName, saved }: { casinoId: string; casinoName: string; saved: LotteryRulesSaved }) {
  const today = getBusinessDate();
  const [from, setFrom] = useState(() => latestCompleteWeekStart(today, SLOT_WEEK_START));
  const [to, setTo] = useState(() => addDaysIso(latestCompleteWeekStart(today, SLOT_WEEK_START), 6));

  const savedRate = saved.slotHandlePerTicket ?? DEFAULT_SLOT_HANDLE_PER_TICKET;
  const { draft: rateText, setDraft: setRateText, resetDraft } = useLotteryRuleDraft(formatNumberSpaces(savedRate), saved.slotUpdatedAt);
  const draftRate = parseRuleAmount(rateText);
  const dirty = draftRate !== savedRate;
  const ruleState: RuleState = draftRate == null ? "invalid" : dirty ? "draft" : saved.slotHandlePerTicket != null ? "saved" : "default";

  const [searchText, setSearchText] = useState("");
  const search = useDebouncedValue(searchText, 220);
  const [showZero, setShowZero] = useState(false);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);

  const periodValid = isIsoDate(from) && isIsoDate(to) && from <= to && daysInclusive(from, to) <= MAX_PERIOD_DAYS;
  const toExclusive = periodValid ? addDaysIso(to, 1) : to;
  const report = useSlotLotteryReport(casinoId, from, toExclusive, periodValid);
  const save = useSaveSlotRule();

  const allRows = useMemo(
    () => (report.data && draftRate != null ? buildSlotRows(report.data.rows, draftRate) : []),
    [report.data, draftRate],
  );
  const totals = useMemo(() => summarizeSlot(allRows), [allRows]);
  const shown = useMemo(() => filterLotteryRows(allRows, { search, showZero }), [allRows, search, showZero]);
  const shownTotals = useMemo(() => summarizeSlot(shown), [shown]);

  const setWeek = (start: string) => { setFrom(start); setTo(addDaysIso(start, 6)); };
  const shift = (n: number) => { if (periodValid) { setFrom(addDaysIso(from, n)); setTo(addDaysIso(to, n)); } };
  const latestStart = latestCompleteWeekStart(today, SLOT_WEEK_START);
  const currentStart = weekStartOnOrBefore(today, SLOT_WEEK_START);
  const days = periodValid ? daysInclusive(from, to) : 0;
  const inProgress = periodValid && to >= (report.data?.businessDateToday ?? today);

  const onSave = async () => {
    if (draftRate == null || !saved.canWrite || save.isPending) return;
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
        ? <span className="text-muted-foreground" title="ACE sent no Handle figure for this profile">no data</span>
        : formatNumberSpaces(r.handle),
    },
    {
      key: "tickets", header: "Tickets", type: "int", sortValue: (r) => r.tickets,
      accessor: (r) => <span className={r.tickets >= 1 ? "font-bold" : "text-muted-foreground"}>{r.tickets}</span>,
    },
  ], []);

  const periodLabel = periodValid ? `${fmtDateOnly(from)} – ${fmtDateOnly(to)}` : "";
  const canPrint = periodValid && draftRate != null && !!report.data && !report.isError && !report.isFetching && totals.missingHandle === 0 && totals.eligible > 0;

  return (
    <TooltipProvider delayDuration={200}>
      {/* Period */}
      <PageSection>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Previous week" onClick={() => shift(-7)} disabled={!periodValid}>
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
            <Button variant="outline" size="icon" aria-label="Next week" onClick={() => shift(7)} disabled={!periodValid}>
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button variant={from === latestStart && days === 7 ? "secondary" : "outline"} size="sm" onClick={() => setWeek(latestStart)}>
              Last complete week
            </Button>
            <Button variant={from === currentStart && days === 7 ? "secondary" : "outline"} size="sm" onClick={() => setWeek(currentStart)}>
              Current week
            </Button>
          </div>
          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="slot-from" className="text-xs text-muted-foreground">From</Label>
              <Input id="slot-from" type="date" className="h-9 w-[150px]" value={from} max={to}
                onChange={(e) => e.target.value && setFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="slot-to" className="text-xs text-muted-foreground">To</Label>
              <Input id="slot-to" type="date" className="h-9 w-[150px]" value={to} min={from}
                onChange={(e) => e.target.value && setTo(e.target.value)} />
            </div>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="outline" size="sm" className="gap-2" onClick={() => report.refetch()} disabled={!periodValid || report.isFetching}>
              <RefreshCw className={`w-4 h-4 ${report.isFetching ? "animate-spin" : ""}`} /> Refresh
            </Button>
            <Button size="sm" className="gap-2" onClick={() => window.print()} disabled={!canPrint}>
              <Printer className="w-4 h-4" /> Print
            </Button>
          </div>
        </div>
      </PageSection>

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
            <Button size="sm" className="gap-2" onClick={onSave} disabled={!saved.canWrite || draftRate == null || !dirty || save.isPending}>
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
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <LotteryStat label="Total Handle · whole period" value={formatNumberSpaces(totals.handle)} hint={`TZS · all ${totals.profiles} ACE profiles`} />
            <LotteryStat label="Total tickets · whole period" value={totals.tickets} hint="Sum of each profile's whole tickets" />
            <LotteryStat label="Eligible profiles" value={totals.eligible} hint={`With 1 ticket or more, of ${totals.profiles}`} />
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" data-testid="slot-data-status">
            <span>ACE data for {report.data.dates.length} of {days} day{days === 1 ? "" : "s"}</span>
            <span>Last source update: {report.data.lastSourceUpdate ? fmtDateTime(report.data.lastSourceUpdate) : "none"}</span>
            <span className={inProgress ? "text-amber-600 dark:text-amber-400" : undefined}>
              {inProgress
                ? "Period still running — figures will change"
                : report.data.allFinal ? "Marked final by ACE" : "Stored snapshot — not marked final by ACE"}
            </span>
            {totals.missingHandle > 0 && <span>{totals.missingHandle} profile{totals.missingHandle === 1 ? "" : "s"} without a Handle figure</span>}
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
                ? `Nothing matches “${search.trim()}”${showZero ? "" : " among profiles with tickets"}. Clear the search or turn on Show zero tickets.`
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
                  c.key === "name" ? <span className="text-xs text-muted-foreground">Shown rows total ({shown.length})</span>
                  : c.key === "handle" ? formatNumberSpaces(shownTotals.handle)
                  : c.key === "tickets" ? <span className="font-bold">{shownTotals.tickets}</span>
                  : null,
              }]}
            />
          )}
        </>
      )}

      {canPrint && (
        <LotteryPrint title="Slot Lottery" casinoName={casinoName} periodLabel={periodLabel} rows={allRows} />
      )}
    </TooltipProvider>
  );
}
