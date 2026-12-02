/**
 * LotteryTab — "Live" weekly player lottery report (Friday → Thursday).
 *
 * Rules (saved per casino, editable here):
 *  - Each DAY is counted on its own: day result = cashout − drop, from the
 *    player's side (negative = player lost, positive = player won).
 *  - 1 ticket per full "loss per ticket" on a losing day, or per full
 *    "win per ticket" on a winning day; a leftover of at least "round up
 *    from" adds 1 more. No multiplier.
 *  - Weekly tickets = sum of the daily tickets; days are never netted.
 *
 * Read-only analytics: nothing is issued, paid or written except the saved
 * per-casino rules. This is NOT the Club lottery (sold tickets).
 */
import { ReactNode, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Printer, RefreshCw, Save, Search, Ticket, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SmartTable, type ColumnDef, type SortState } from "@/components/ui/smart-table";
import { PageShell, PageSection } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { useCasino } from "@/lib/casino-context";
import { useAuth } from "@/lib/auth-context";
import { fmtDateOnly, fmtDateTime } from "@/lib/format-date";
import { formatNumberSpaces } from "@/lib/currency";
import { useDebouncedValue } from "@/hooks/use-debounce";
import { usePlayers, usePlayerEconomyRange } from "@/hooks/use-players";
import { useEffectiveBusinessDate } from "@/hooks/use-business-day-closure";
import { useLotteryRuleDraft } from "@/hooks/use-lottery-rule-draft";
import {
  DEFAULT_LIVE_RULES, isValidLiveRules, parseRuleAmount, ticketsForResult, validateLiveRules, type LiveRules,
} from "@/lib/lottery-tickets";
import { filterLotteryRows } from "@/lib/slot-lottery";
import { addDaysIso, isIsoDate, LIVE_WEEK_START, weekdayOfIso, weekStartOnOrBefore } from "@/lib/lottery-period";
import {
  lotteryErrorMessage, useLotteryRules, useSaveLiveRules, type LotteryRulesSaved,
} from "@/hooks/use-lottery-reports";
import {
  LotteryLoading, LotteryNotice, LotteryRuleField, LotteryStat, RuleStatus, type RuleState,
} from "@/components/lottery/LotteryParts";
import { LotteryPrint } from "@/components/lottery/LotteryPrint";

interface LiveRow { key: string; name: string; result: number; tickets: number }

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayLabel = (iso: string) => `${WD[weekdayOfIso(iso)]} ${fmtDateOnly(iso)}`;
const DEFAULT_SORT: SortState = { key: "tickets", dir: "desc" };

type LiveRuleText = { loss: string; win: string; round: string };
const sameLiveRuleText = (a: LiveRuleText, b: LiveRuleText) =>
  (["loss", "win", "round"] as const).every((key) =>
    a[key] === b[key] || (parseRuleAmount(a[key]) != null && parseRuleAmount(a[key]) === parseRuleAmount(b[key])),
  );

const playerName = (p: any) => {
  const nick = p.nickname ? ` "${p.nickname}"` : "";
  return `${p.last_name ?? ""} ${p.first_name ?? ""}${nick}`.trim() || "—";
};

const compareLiveDefault = (a: LiveRow, b: LiveRow) =>
  b.tickets - a.tickets || b.result - a.result || a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.key.localeCompare(b.key);

export default function LotteryTab({ belowHeader }: { belowHeader?: ReactNode }) {
  const { activeCasinoId, activeCasino } = useCasino();
  const { casinoId } = useAuth();
  // The parent route/module grants Live access. The settings RPC remains guarded;
  // the new Slot history horizon must not narrow the existing Live module.
  const rules = useLotteryRules(activeCasinoId);
  const businessDay = useEffectiveBusinessDate();

  let body: ReactNode;
  if (!activeCasinoId) {
    body = <LotteryNotice title="Select a casino to view Live">This report is always for one casino.</LotteryNotice>;
  } else if (rules.isError && !rules.data) {
    body = (
      <LotteryNotice tone="error" title="Could not load the lottery rules" onRetry={() => rules.refetch()}>
        {lotteryErrorMessage(rules.error)}
      </LotteryNotice>
    );
  } else if (!rules.data || rules.data.casinoId !== activeCasinoId || casinoId !== activeCasinoId || !isIsoDate(businessDay.data)) {
    body = <LotteryLoading label="Loading rules and business day…" />;
  } else {
    body = (
      <>
        {rules.isError && (
          <LotteryNotice tone="error" title="Could not refresh saved rules" onRetry={() => rules.refetch()}>
            Your current edits are kept. {lotteryErrorMessage(rules.error)}
          </LotteryNotice>
        )}
        <LiveReport
          key={activeCasinoId}
          casinoId={activeCasinoId}
          casinoName={activeCasino?.name ?? ""}
          businessDate={businessDay.data}
          saved={rules.data}
        />
      </>
    );
  }

  return (
    <PageShell>
      <PageHeader
        icon={Ticket}
        title="Live"
        subtitle="Weekly lottery tickets from each player's daily result · report only, nothing is issued or paid"
        belowHeader={belowHeader}
      />
      {body}
    </PageShell>
  );
}

const fmt = (n: number) => formatNumberSpaces(n);

function LiveReport({ casinoId, casinoName, businessDate, saved }: {
  casinoId: string;
  casinoName: string;
  businessDate: string;
  saved: LotteryRulesSaved;
}) {
  // Follow the casino's canonical current week until the user selects a period.
  // A delayed business-date refresh must never reset a manual selection.
  const currentStart = weekStartOnOrBefore(businessDate, LIVE_WEEK_START);
  const [selectedPeriodStart, setSelectedPeriodStart] = useState<string | null>(null);
  const periodStart = selectedPeriodStart ?? currentStart;
  const periodEnd = addDaysIso(periodStart, 6);

  // ── rules: saved vs draft ──────────────────────────────────────────
  const savedRules: LiveRules = saved.live ?? DEFAULT_LIVE_RULES;
  const savedText = useMemo<LiveRuleText>(() => ({
    loss: fmt(savedRules.lossPerTicket),
    win: fmt(savedRules.winPerTicket),
    round: fmt(savedRules.roundUpFrom),
  }), [savedRules.lossPerTicket, savedRules.winPerTicket, savedRules.roundUpFrom]);
  const { draft: text, setDraft: setText, resetDraft } = useLotteryRuleDraft(savedText, saved.liveUpdatedAt, sameLiveRuleText);

  const draft = {
    lossPerTicket: parseRuleAmount(text.loss),
    winPerTicket: parseRuleAmount(text.win),
    roundUpFrom: parseRuleAmount(text.round),
  };
  const errors = validateLiveRules(draft);
  const draftRules: LiveRules | null = isValidLiveRules(draft) ? draft : null;
  const dirty =
    draft.lossPerTicket !== savedRules.lossPerTicket ||
    draft.winPerTicket !== savedRules.winPerTicket ||
    draft.roundUpFrom !== savedRules.roundUpFrom;
  const ruleState: RuleState = !draftRules ? "invalid" : dirty ? "draft" : saved.live ? "saved" : "default";
  const save = useSaveLiveRules();
  const onSave = async () => {
    if (!draftRules || !saved.canWrite || save.isPending) return;
    try {
      await save.mutateAsync({ casinoId, rules: draftRules });
      toast.success("Live rules saved");
    } catch (e) {
      toast.error(lotteryErrorMessage(e));
    }
  };

  // ── data: the week plus one query per day (fixed 7 hooks, Fri..Thu) ─
  const players = usePlayers();
  const week = usePlayerEconomyRange({ from: periodStart, to: periodEnd });
  const q0 = usePlayerEconomyRange({ from: periodStart, to: periodStart });
  const q1 = usePlayerEconomyRange({ from: addDaysIso(periodStart, 1), to: addDaysIso(periodStart, 1) });
  const q2 = usePlayerEconomyRange({ from: addDaysIso(periodStart, 2), to: addDaysIso(periodStart, 2) });
  const q3 = usePlayerEconomyRange({ from: addDaysIso(periodStart, 3), to: addDaysIso(periodStart, 3) });
  const q4 = usePlayerEconomyRange({ from: addDaysIso(periodStart, 4), to: addDaysIso(periodStart, 4) });
  const q5 = usePlayerEconomyRange({ from: addDaysIso(periodStart, 5), to: addDaysIso(periodStart, 5) });
  const q6 = usePlayerEconomyRange({ from: periodEnd, to: periodEnd });
  const dayQueries = [q0, q1, q2, q3, q4, q5, q6];
  const allQueries = [players, week, ...dayQueries];
  const failed = allQueries.find((q) => q.isError);
  // Complete only when the player list, the week and every single day have loaded.
  const ready = !failed && allQueries.every((q) => q.data !== undefined);
  const fetching = allQueries.some((q) => q.isFetching);
  const refetchAll = () => allQueries.forEach((q) => q.refetch());

  const [searchText, setSearchText] = useState("");
  const search = useDebouncedValue(searchText, 220);
  const [showZero, setShowZero] = useState(false);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);

  const d0 = q0.data, d1 = q1.data, d2 = q2.data, d3 = q3.data, d4 = q4.data, d5 = q5.data, d6 = q6.data;
  const allRows = useMemo(() => {
    if (!ready || !draftRules) return [] as LiveRow[];
    const days = [d0, d1, d2, d3, d4, d5, d6];
    const out: LiveRow[] = [];
    for (const p of (players.data ?? []) as any[]) {
      const e = week.data!.get(p.id);
      if (!e) continue;
      const result = (e.cashout || 0) - (e.drop || 0);
      const tickets = days.reduce((sum, dm) => {
        const de = dm!.get(p.id);
        return de ? sum + ticketsForResult((de.cashout || 0) - (de.drop || 0), draftRules) : sum;
      }, 0);
      out.push({ key: p.id, name: playerName(p), result, tickets });
    }
    return out.sort(compareLiveDefault);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, players.data, week.data, d0, d1, d2, d3, d4, d5, d6, draftRules?.lossPerTicket, draftRules?.winPerTicket, draftRules?.roundUpFrom]);

  const totals = useMemo(() => ({
    players: allRows.length,
    eligible: allRows.filter((r) => r.tickets >= 1).length,
    tickets: allRows.reduce((s, r) => s + r.tickets, 0),
    result: allRows.reduce((s, r) => s + r.result, 0),
  }), [allRows]);
  const shown = useMemo(() => filterLotteryRows(allRows, { search, showZero }), [allRows, search, showZero]);
  const shownTotals = useMemo(() => ({
    tickets: shown.reduce((s, r) => s + r.tickets, 0),
    result: shown.reduce((s, r) => s + r.result, 0),
  }), [shown]);

  const onSortChange = (next: SortState | null) =>
    setSort(next ?? (sort.key === "tickets" && sort.dir === "desc" ? { key: "tickets", dir: "asc" } : DEFAULT_SORT));

  const columns: ColumnDef<LiveRow>[] = useMemo(() => [
    { key: "idx", header: "#", type: "int", accessor: (_r, i) => <span className="text-muted-foreground">{i + 1}</span> },
    { key: "name", header: "Name", type: "text", sortValue: (r) => r.name, accessor: (r) => <span className="font-medium">{r.name}</span> },
    {
      key: "result", header: "Result (TZS)", type: "money", sortValue: (r) => r.result,
      accessor: (r) => <span className={r.result < 0 ? "cms-amount-negative" : "cms-amount-positive"}>{fmt(r.result)}</span>,
    },
    {
      key: "tickets", header: "Tickets", type: "int", sortValue: (r) => r.tickets,
      accessor: (r) => <span className={r.tickets >= 1 ? "font-bold" : "text-muted-foreground"}>{r.tickets}</span>,
    },
  ], []);

  const periodLabel = `${fmtDateOnly(periodStart)} – ${fmtDateOnly(periodEnd)}`;
  const canPrint = ready && !!draftRules && totals.eligible > 0;
  // Print the whole eligible list, retaining the order selected in the table.
  const printRows = useMemo(() => {
    const direction = sort.dir === "asc" ? 1 : -1;
    return [...allRows].sort((a, b) => {
      if (sort.key === "name") return direction * a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
      if (sort.key === "tickets" || sort.key === "result") return direction * (a[sort.key] - b[sort.key]);
      return 0;
    });
  }, [allRows, sort]);

  return (
    <>
      {/* Period */}
      <PageSection>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Previous week" onClick={() => setSelectedPeriodStart(addDaysIso(periodStart, -7))}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <div className="px-2 text-center min-w-[250px]" data-testid="live-period">
              <div className="text-sm font-mono font-semibold">{dayLabel(periodStart)} – {dayLabel(periodEnd)}</div>
              <div className="text-[11px] text-muted-foreground">7 days, both dates included</div>
            </div>
            <Button variant="outline" size="icon" aria-label="Next week" onClick={() => setSelectedPeriodStart(addDaysIso(periodStart, 7))}>
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
          <Button variant={periodStart === currentStart ? "secondary" : "outline"} size="sm" onClick={() => setSelectedPeriodStart(null)}>
            Current week
          </Button>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="outline" size="sm" className="gap-2" onClick={refetchAll} disabled={fetching}>
              <RefreshCw className={`w-4 h-4 ${fetching ? "animate-spin" : ""}`} /> Refresh
            </Button>
            <Button size="sm" className="gap-2" onClick={() => window.print()} disabled={!canPrint}>
              <Printer className="w-4 h-4" /> Print
            </Button>
          </div>
        </div>
      </PageSection>

      {/* Rules */}
      <PageSection title="Rules" titleRight={<RuleStatus state={ruleState} savedAt={saved.liveUpdatedAt ? fmtDateTime(saved.liveUpdatedAt) : undefined} />}>
        <div className="flex flex-wrap items-start gap-3">
          <LotteryRuleField id="live-loss" label="Player loss per ticket (TZS)" value={text.loss} onChange={(loss) => setText((value) => ({ ...value, loss }))} error={errors.lossPerTicket} disabled={save.isPending} />
          <LotteryRuleField id="live-win" label="Player win per ticket (TZS)" value={text.win} onChange={(win) => setText((value) => ({ ...value, win }))} error={errors.winPerTicket} disabled={save.isPending} />
          <LotteryRuleField id="live-round" label="Round up from remainder (TZS)" value={text.round} onChange={(round) => setText((value) => ({ ...value, round }))} error={errors.roundUpFrom} disabled={save.isPending} />
          <div className="flex items-center gap-2 pt-5">
            <Button size="sm" className="gap-2" onClick={onSave} disabled={!saved.canWrite || !draftRules || !dirty || save.isPending}>
              <Save className="w-4 h-4" /> {save.isPending ? "Saving…" : "Save rules"}
            </Button>
            <Button variant="ghost" size="sm" className="gap-2" onClick={resetDraft} disabled={!dirty || save.isPending}>
              <Undo2 className="w-4 h-4" /> Reset
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground mt-1">
          {draftRules
            ? `Each day is counted on its own. A player gets 1 ticket for every full ${fmt(draftRules.lossPerTicket)} lost or ${fmt(draftRules.winPerTicket)} won that day. If ${fmt(draftRules.roundUpFrom)} or more is left over, that adds 1 more ticket. The week's tickets are the daily tickets added together.`
            : "Fix the amounts above to calculate tickets."}
          {!saved.canWrite && " You have view-only access: you can try amounts, but they are not saved."}
        </p>
      </PageSection>

      {/* Report */}
      {failed ? (
        <LotteryNotice tone="error" title="Could not load Live data" onRetry={refetchAll}>
          {lotteryErrorMessage(failed.error)}
        </LotteryNotice>
      ) : !ready ? (
        <LotteryLoading label="Loading all 7 days…" />
      ) : !draftRules ? (
        <LotteryNotice title="Enter valid rules">Tickets are not calculated until all three amounts are valid.</LotteryNotice>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <LotteryStat label="Total tickets · whole week" value={totals.tickets} hint="Sum of each player's daily tickets" />
            <LotteryStat label="Eligible players" value={totals.eligible} hint={`With 1 ticket or more, of ${totals.players} who played`} />
            <LotteryStat
              label="Players' result · whole week"
              value={<span className={totals.result < 0 ? "cms-amount-negative" : "cms-amount-positive"}>{fmt(totals.result)}</span>}
              hint="TZS · cashout minus drop, all players"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input aria-label="Search by name" placeholder="Search name" className="h-9 pl-8"
                value={searchText} onChange={(e) => setSearchText(e.target.value)} />
            </div>
            <div className="flex items-center gap-2">
              <Switch id="live-show-zero" checked={showZero} onCheckedChange={setShowZero} />
              <Label htmlFor="live-show-zero" className="text-sm">Show zero tickets</Label>
            </div>
            <span className="text-xs text-muted-foreground ml-auto" data-testid="live-shown-count">
              Showing {shown.length} of {totals.players} players
            </span>
          </div>

          {totals.players === 0 ? (
            <LotteryNotice title="No Live play in this week">
              No player drop or cashout was recorded for {casinoName || "this casino"} between {periodLabel}.
            </LotteryNotice>
          ) : shown.length === 0 ? (
            <LotteryNotice title="No players match">
              {search.trim()
                ? `Nothing matches “${search.trim()}”${showZero ? "" : " among players with tickets"}. Clear the search or turn on Show zero tickets.`
                : "No player reached 1 ticket this week. Turn on Show zero tickets to see everyone."}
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
                  : c.key === "result" ? fmt(shownTotals.result)
                  : c.key === "tickets" ? <span className="font-bold">{shownTotals.tickets}</span>
                  : null,
              }]}
            />
          )}
        </>
      )}

      {canPrint && (
        <LotteryPrint title="Live" casinoName={casinoName} periodLabel={periodLabel} rows={printRows} />
      )}
    </>
  );
}
