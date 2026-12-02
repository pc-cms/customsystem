/**
 * LotteryLedgerBody — the report area shared by Live Lottery and Slot Lottery:
 * day-by-day status, totals, the Name / amount / Tickets table with a daily
 * breakdown per row, and the printed list.
 *
 * Official tickets combine the historical calculation with closed daily
 * tickets. History stays itemized; the open day is an estimate in its own
 * column and is never printed.
 */
import { useMemo, useState } from "react";
import { RotateCw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { SmartTable, type ColumnDef, type SortState } from "@/components/ui/smart-table";
import { formatNumberSpaces } from "@/lib/currency";
import { fmtDateOnly, fmtDateTime } from "@/lib/format-date";
import { useDebouncedValue } from "@/hooks/use-debounce";
import { lotteryErrorMessage, useRetryLotteryDays } from "@/hooks/use-lottery-reports";
import {
  DAY_STATE_LABEL, describeLegacyRule, describeRule, filterLedgerRows, printableRows, sortLedgerRows, sumTicketCounts, summarizeLedger,
  waitingReasonText,
  type LedgerCell, type LedgerDay, type LedgerRow, type LedgerView, type LegacyRules, type LotteryKind,
} from "@/lib/lottery-ledger";
import {
  LotteryBanner, lotteryDayLabel, LotteryLoading, LotteryNotice, LotteryStat, LotteryStateBadge,
} from "@/components/lottery/LotteryParts";
import { LotteryPrint } from "@/components/lottery/LotteryPrint";

const DEFAULT_SORT: SortState = { key: "tickets", dir: "desc" };
const fmt = (v: number) => formatNumberSpaces(v);
const Unknown = () => <span className="text-warning" title="The recorded source figure is missing or not valid">unknown</span>;
const Dot = () => <span className="text-muted-foreground">·</span>;

const TEXT = {
  slot: { title: "Slot Lottery", amount: "Handle (TZS)", amountWord: "Handle", who: "profiles", search: "Search name or ACE ID", loading: "Loading slot play…" },
  live: { title: "Live Lottery", amount: "Result (TZS)", amountWord: "Result", who: "players", search: "Search name", loading: "Loading live game results…" },
} as const;

export interface LedgerQueryState {
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  refetch: () => unknown;
}

export function LotteryLedgerBody({
  kind, casinoId, casinoName, periodLabel, legacy, view, query, printable, canRetry,
}: {
  kind: LotteryKind;
  casinoId: string;
  casinoName: string;
  /** "25/11/2026 – 01/12/2026" */
  periodLabel: string;
  legacy: LegacyRules;
  view: LedgerView | null;
  query: LedgerQueryState;
  /** Decided by the tab: data is current, complete and worth printing. */
  printable: boolean;
  canRetry: boolean;
}) {
  const t = TEXT[kind];
  const [searchText, setSearchText] = useState("");
  const search = useDebouncedValue(searchText, 220);
  const [showZero, setShowZero] = useState(false);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const retry = useRetryLotteryDays();

  const rows = view?.rows;
  const orderedRows = useMemo(() => (rows ? sortLedgerRows(rows, sort) : []), [rows, sort]);
  const shown = useMemo(() => filterLedgerRows(orderedRows, { search, showZero }), [orderedRows, search, showZero]);
  const shownTotals = useMemo(() => summarizeLedger(shown), [shown]);
  // The printout is the complete official list in the table's order; search never narrows it.
  const printRows = useMemo(() => printableRows(orderedRows), [orderedRows]);
  const detail = rows?.find((r) => r.key === detailKey) ?? null;

  const status = view?.status;
  const hasOpen = !!status?.openDay;
  const transition = status?.mode === "transition";

  const columns: ColumnDef<LedgerRow>[] = useMemo(() => {
    const cols: ColumnDef<LedgerRow>[] = [
      { key: "idx", header: "#", type: "int", accessor: (_r, i) => <span className="text-muted-foreground">{i + 1}</span> },
      {
        key: "name", header: "Name", type: "text", sortValue: (r) => r.name,
        accessor: (r) => (
          <span className="font-medium">
            {r.name}
            {kind === "slot" && <span className="ml-2 text-[10px] font-mono text-muted-foreground" title="Each ACE profile is counted on its own">#{r.aceId || "—"}</span>}
          </span>
        ),
      },
      {
        key: "amount", header: t.amount, type: "money", sortValue: (r) => r.amount,
        accessor: (r) => r.amount == null ? <Unknown />
          : kind === "live" ? <span className={r.amount < 0 ? "cms-amount-negative" : "cms-amount-positive"}>{fmt(r.amount)}</span>
          : fmt(r.amount),
      },
      {
        key: "tickets", header: "Tickets", type: "int", sortValue: (r) => r.tickets,
        accessor: (r) => r.tickets === null ? <Unknown />
          : <span className={r.tickets >= 1 ? "font-bold" : "text-muted-foreground"}>{r.tickets}</span>,
      },
    ];
    if (hasOpen) {
      cols.push({
        key: "open", header: "Open day · provisional", type: "int", sortValue: (r) => r.openTickets,
        accessor: (r) => !r.hasOpen ? <Dot /> : r.openTickets === null ? <Unknown /> : <span className="italic text-muted-foreground">{r.openTickets}</span>,
      });
    }
    if (transition) {
      cols.push({
        key: "legacy", header: "Historical · included", type: "int", sortValue: (r) => r.legacyTickets,
        accessor: (r) => !r.hasLegacy ? <Dot /> : r.legacyTickets === null ? <Unknown /> : <span className="text-muted-foreground">{r.legacyTickets}</span>,
      });
    }
    return cols;
  }, [kind, t.amount, hasOpen, transition]);

  if (query.isError) {
    return (
      <LotteryNotice tone="error" title={`Could not load ${t.title}`} onRetry={() => query.refetch()}>
        {lotteryErrorMessage(query.error)}
      </LotteryNotice>
    );
  }
  if (!view || !status) return <LotteryLoading label={t.loading} />;

  const { totals, report } = view;
  const historical = status.mode === "historical";
  const onSortChange = (next: SortState | null) =>
    setSort(next ?? (sort.key === "tickets" && sort.dir === "desc" ? { key: "tickets", dir: "asc" } : DEFAULT_SORT));
  const retryWaiting = async () => {
    try {
      await retry.mutateAsync({ casinoId, kind, dates: status.waitingDays.map((d) => d.date) });
      toast.success("Checked again");
    } catch (e) {
      toast.error(lotteryErrorMessage(e));
    }
  };
  const dates = (days: LedgerDay[]) => days.map((d) => lotteryDayLabel(d.date)).join(", ");

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" data-testid="lottery-status">
        <span className="font-medium text-foreground">{casinoName || "Casino"}</span>
        <span>Business day {fmtDateOnly(report.businessDateToday)}</span>
        <LotteryStateBadge state={historical ? "historical" : status.final ? "closed" : "open"}>{status.label}</LotteryStateBadge>
        {query.isFetching && <span>Refreshing — printing is paused</span>}
      </div>

      <DayStrip days={report.days} kind={kind} />

      {historical && (
        <LotteryBanner>
          <b className="text-foreground">Historical calculation.</b> These days are before daily records began on {fmtDateOnly(report.cutover)}.
          They use the earlier rule ({describeLegacyRule(kind, legacy)}) and are not recorded.
        </LotteryBanner>
      )}
      {transition && (
        <LotteryBanner>
          Daily records began on {fmtDateOnly(report.cutover)}. Historical tickets ({describeLegacyRule(kind, legacy)})
          are included in the period total alongside closed daily tickets. They are itemized in their own column;
          the historical and daily calculations keep their own rules.
        </LotteryBanner>
      )}
      {status.waitingDays.length > 0 && (
        <LotteryBanner
          tone="warning"
          action={canRetry && (
            <Button variant="outline" size="compact" onClick={retryWaiting} disabled={retry.isPending}>
              <RotateCw className={retry.isPending ? "animate-spin" : undefined} aria-hidden="true" /> Check again
            </Button>
          )}
        >
          <b>Not recorded yet: {dates(status.waitingDays)}.</b>{" "}
          {waitingReasonText(status.waitingDays[0].reason)}. Tickets for {status.waitingDays.length === 1 ? "this day" : "these days"} are
          not counted, and printing is paused until every closed day is recorded. This is checked again automatically every hour.
        </LotteryBanner>
      )}
      {status.changedDays.length > 0 && (
        <LotteryBanner tone="warning">
          <b>Source changed after closing: {dates(status.changedDays)}.</b> The recorded tickets were not changed. Review
          {status.changedDays.length === 1 ? " this day" : " these days"} before the draw.
        </LotteryBanner>
      )}
      {status.openDay && (
        <LotteryBanner>
          {lotteryDayLabel(status.openDay.date)} is still open. Its tickets are an estimate, shown in their own column, and are not in the
          totals or the printout.
          {kind === "slot" && report.openSourceAsOf && ` Last slot data: ${fmtDateTime(report.openSourceAsOf)}.`}
        </LotteryBanner>
      )}
      {totals.unknownProfiles > 0 && (
        <LotteryBanner tone="error">
          <b>{t.amountWord} is missing or not valid for {totals.unknownProfiles} {totals.unknownProfiles === 1 ? "profile" : "profiles"}.</b>{" "}
          Their tickets are unknown, the totals leave them out, and printing is off until the source is corrected.
        </LotteryBanner>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <LotteryStat
          label={historical ? "Tickets · historical" : transition ? "Tickets · historical + closed" : "Tickets · closed days"}
          value={totals.tickets}
          hint={historical ? "Not recorded" : `${status.closedDays} of ${status.days} days closed${transition ? " · history included" : ""}`}
        />
        <LotteryStat
          label={`Eligible ${t.who}`}
          value={totals.eligible}
          hint={`With 1 ticket or more, of ${totals.profiles}`}
        />
        <LotteryStat
          label={kind === "slot" ? "Handle · counted days" : "Players' result · counted days"}
          value={kind === "live"
            ? <span className={totals.amount < 0 ? "cms-amount-negative" : "cms-amount-positive"}>{fmt(totals.amount)}</span>
            : fmt(totals.amount)}
          hint={kind === "slot" ? "TZS" : "TZS · cashout minus drop"}
        />
        {hasOpen && (
          <LotteryStat
            label="Open day · provisional"
            value={<span className="italic text-muted-foreground">{totals.openTickets}</span>}
            hint={`Estimate for ${totals.openEligible} ${t.who} — not included`}
          />
        )}
        {transition && (
          <LotteryStat
            label="Historical tickets · included"
            value={<span className="text-muted-foreground">{totals.legacyTickets}</span>}
            hint={`${totals.legacyEligible} ${t.who} · included in the period total`}
          />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full min-w-0 flex-1 sm:max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input aria-label={t.search} placeholder={t.search} className="pl-8"
            value={searchText} onChange={(e) => setSearchText(e.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          <Switch id={`${kind}-show-zero`} checked={showZero} onCheckedChange={setShowZero} />
          <Label htmlFor={`${kind}-show-zero`} className="text-sm">Show zero tickets</Label>
        </div>
        <span className="text-xs text-muted-foreground ml-auto" data-testid={`${kind}-shown-count`}>
          Showing {shown.length} of {totals.profiles} {t.who} · select a row for its days
        </span>
      </div>

      {totals.profiles === 0 ? (
        <LotteryNotice title={kind === "slot" ? "Waiting for slot data" : status.closedDays === 0 && !historical && !hasOpen ? "Nothing recorded yet" : "No play in this period"}>
          {kind === "slot"
            ? `Slot Lottery is available for ${casinoName || "this casino"}. No slot play data is available for ${periodLabel}. Period selection and lottery settings remain available while the collector is offline or not connected. The report updates when data arrives.`
            : status.closedDays === 0 && !historical && !hasOpen
            ? `No day of ${periodLabel} has been closed and recorded yet.`
            : `Nothing was recorded for ${casinoName || "this casino"} between ${periodLabel}.`}
        </LotteryNotice>
      ) : shown.length === 0 ? (
        <LotteryNotice title="Nothing matches">
          {search.trim()
            ? `Nothing matches “${search.trim()}”${showZero ? "" : " among those with tickets"}. Clear the search or turn on Show zero tickets.`
            : "Nobody reached 1 ticket in this period. Turn on Show zero tickets to see everyone."}
        </LotteryNotice>
      ) : (
        <SmartTable
          data={shown}
          columns={columns}
          rowKey={(r) => r.key}
          sort={sort}
          onSortChange={onSortChange}
          onRowClick={(r) => setDetailKey(r.key)}
          virtualize={false}
          footerRows={[{
            key: "shown",
            cell: (c) =>
              c.key === "name" ? <span className="text-xs text-muted-foreground">{shownTotals.unknownProfiles > 0 ? "Shown known totals" : "Shown rows total"} ({shown.length})</span>
              : c.key === "amount" ? fmt(shownTotals.amount)
              : c.key === "tickets" ? <span className="font-bold">{shownTotals.tickets}</span>
              : c.key === "open" ? <span className="italic text-muted-foreground">{shownTotals.openTickets}</span>
              : c.key === "legacy" ? <span className="text-muted-foreground">{shownTotals.legacyTickets}</span>
              : null,
          }]}
        />
      )}

      {kind === "slot" && !historical && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Closed days keep the latest recorded slot snapshot at closing. Later source changes are flagged for review.
        </p>
      )}

      <ResponsiveDialog
        open={!!detail}
        onOpenChange={(open) => { if (!open) setDetailKey(null); }}
        title={detail ? `${detail.name}${detail.aceId ? ` · #${detail.aceId}` : ""}` : ""}
        description={`${t.title} · ${periodLabel}`}
        size="table"
      >
        {detail && <DayDetails kind={kind} row={detail} days={report.days} legacy={legacy} amountHeader={t.amount} />}
      </ResponsiveDialog>

      {printable && (
        <LotteryPrint
          title={t.title} casinoName={casinoName} periodLabel={periodLabel}
          statusLabel={status.printLabel} rows={printRows}
        />
      )}
    </>
  );
}

function DayStrip({ days, kind }: { days: LedgerDay[]; kind: LotteryKind }) {
  if (days.length > 14) {
    const counts = days.reduce<Record<string, number>>((m, d) => ({ ...m, [d.state]: (m[d.state] ?? 0) + 1 }), {});
    return (
      <div className="flex flex-wrap gap-2" data-testid="lottery-day-strip">
        {(Object.keys(counts) as LedgerDay["state"][]).map((s) => (
          <LotteryStateBadge key={s} state={s}>{counts[s]} {DAY_STATE_LABEL[s].toLowerCase()}</LotteryStateBadge>
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7" data-testid="lottery-day-strip">
      {days.map((d) => (
        <div
          key={d.date}
          className="min-w-0 rounded-lg border bg-card px-2.5 py-1.5"
          title={d.state === "closed"
            ? `Recorded ${d.frozenAt ? fmtDateTime(d.frozenAt) : ""}${d.rule ? ` · ${describeRule(kind, d.rule)}` : ""}`
            : d.state === "pending" || d.state === "incomplete" ? waitingReasonText(d.reason) : undefined}
        >
          <div className="truncate font-mono text-[11px] text-muted-foreground">{lotteryDayLabel(d.date)}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <LotteryStateBadge state={d.state}>{DAY_STATE_LABEL[d.state]}</LotteryStateBadge>
            {d.sourceChanged && <LotteryStateBadge state="changed">Source changed</LotteryStateBadge>}
            {d.state === "closed" && <span className="font-mono text-xs font-semibold">{d.tickets}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function DayDetails({ kind, row, days, legacy, amountHeader }: {
  kind: LotteryKind; row: LedgerRow; days: LedgerDay[]; legacy: LegacyRules; amountHeader: string;
}) {
  const dayOf = (date: string) => days.find((d) => d.date === date);
  const cells = useMemo(() => [...row.cells].sort((a, b) => a.date.localeCompare(b.date) || a.state.localeCompare(b.state)), [row.cells]);
  const columns: ColumnDef<LedgerCell>[] = [
    { key: "date", header: "Date", type: "text", accessor: (c) => <span className="font-mono text-xs">{lotteryDayLabel(c.date)}</span> },
    {
      key: "amount", header: `Recorded ${amountHeader}`, type: "money",
      accessor: (c) => c.amount == null ? <Unknown />
        : kind === "live" ? <span className={c.amount < 0 ? "cms-amount-negative" : "cms-amount-positive"}>{fmt(c.amount)}</span>
        : fmt(c.amount),
    },
    {
      key: "rule", header: "Rule applied", type: "text",
      accessor: (c) => {
        const rule = c.state === "historical" ? null : dayOf(c.date)?.rule;
        return <span className="text-xs text-muted-foreground">{rule ? describeRule(kind, rule) : describeLegacyRule(kind, legacy)}</span>;
      },
    },
    {
      key: "tickets", header: "Tickets", type: "int",
      accessor: (c) => c.tickets == null
        ? (c.state === "historical" && kind === "slot" && c.amount != null ? <Dot /> : <Unknown />)
        : <span className={c.state === "closed" ? "font-bold" : "italic text-muted-foreground"}>{c.tickets}</span>,
    },
    {
      key: "status", header: "Status", type: "text",
      accessor: (c) => (
        <span className="flex flex-wrap gap-1">
          <LotteryStateBadge state={c.state}>{c.state === "historical" ? "Historical calculation" : DAY_STATE_LABEL[c.state]}</LotteryStateBadge>
          {c.state === "closed" && dayOf(c.date)?.sourceChanged && <LotteryStateBadge state="changed">Source changed</LotteryStateBadge>}
        </span>
      ),
    },
  ];
  return (
    <div className="space-y-3">
      <SmartTable data={cells} columns={columns} rowKey={(c) => `${c.date}|${c.state}`} virtualize={false} />
      <div className="space-y-1 text-xs text-muted-foreground">
        <div>
          Closed days: <b className="text-foreground">{sumTicketCounts(row.cells.filter((c) => c.state === "closed").map((c) => c.tickets))}</b> tickets,
          added up day by day.
        </div>
        {row.hasOpen && <div>Open day estimate: {row.openTickets ?? "unknown"} — not included.</div>}
        {row.hasLegacy && (
          <div>
            Historical calculation: {row.legacyTickets ?? "unknown"} tickets
            {kind === "slot" && row.legacyAmount != null ? ` from ${fmt(row.legacyAmount)} TZS Handle in total` : ""} — included in the period total, calculated separately from the daily records.
          </div>
        )}
      </div>
    </div>
  );
}
