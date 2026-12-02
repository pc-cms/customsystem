/**
 * LotteryTab — "Live Lottery" weekly report (week Friday → Thursday). The tab
 * value stays `lottery` so older links keep working.
 *
 * Each completed business day is recorded once: per player, day result =
 * OUT − IN for that BUSINESS day (play after midnight belongs to the day it
 * started in). 1 ticket per full "loss per ticket" on a losing day or "win per
 * ticket" on a winning day; a leftover reaching "round up from" adds 1 more.
 * No multiplier. Weekly tickets = sum of the recorded days; days are never netted.
 *
 * Calculation records only: nothing is issued, sold or paid here. This is NOT
 * the Club lottery.
 */
import { ReactNode, useMemo, useState } from "react";
import { Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { useCasino } from "@/lib/casino-context";
import { fmtDateOnly } from "@/lib/format-date";
import { validateLiveRules } from "@/lib/lottery-tickets";
import { addDaysIso, LIVE_WEEK_START, weekStartOnOrBefore } from "@/lib/lottery-period";
import { buildLedgerView, isPeriodAllowed, type LotteryRulesState } from "@/lib/lottery-ledger";
import {
  lotteryErrorMessage, useLotteryRules, useLotteryWeekReport, useScheduleLiveRules,
} from "@/hooks/use-lottery-reports";
import {
  lotteryDayLabel, LotteryLoading, LotteryNotice, LotteryPeriodToolbar,
} from "@/components/lottery/LotteryParts";
import { LotteryRulesEditor, type LotteryRuleFieldDef } from "@/components/lottery/LotteryRulesEditor";
import { LotteryLedgerBody } from "@/components/lottery/LotteryLedgerBody";

const FIELDS: LotteryRuleFieldDef<"lossPerTicket" | "winPerTicket" | "roundUpFrom">[] = [
  { key: "lossPerTicket", id: "live-loss", label: "Player loss per ticket (TZS)" },
  { key: "winPerTicket", id: "live-win", label: "Player win per ticket (TZS)" },
  { key: "roundUpFrom", id: "live-round", label: "Round up from remainder (TZS)" },
];

export default function LotteryTab({ belowHeader }: { belowHeader?: ReactNode }) {
  const { activeCasinoId, activeCasino } = useCasino();
  const rules = useLotteryRules(activeCasinoId);

  let body: ReactNode;
  if (!activeCasinoId) {
    body = <LotteryNotice title="Select a casino to view Live Lottery">This report is always for one casino.</LotteryNotice>;
  } else if (rules.isError && !rules.data) {
    body = (
      <LotteryNotice tone="error" title="Could not load Live Lottery" onRetry={() => rules.refetch()}>
        {lotteryErrorMessage(rules.error)}
      </LotteryNotice>
    );
  } else if (!rules.data || rules.data.casinoId !== activeCasinoId) {
    body = <LotteryLoading label="Loading rules and business day…" />;
  } else {
    body = (
      <>
        {rules.isError && (
          <LotteryNotice tone="error" title="Could not refresh the lottery rules" onRetry={() => rules.refetch()}>
            {lotteryErrorMessage(rules.error)} Your unsaved edits have been kept. Saving and printing are paused until the rules refresh.
          </LotteryNotice>
        )}
        <LiveReport
          key={activeCasinoId}
          casinoId={activeCasinoId}
          casinoName={activeCasino?.name ?? ""}
          rules={rules.data}
          rulesRefreshing={rules.isFetching}
          rulesUnavailable={rules.isError}
        />
      </>
    );
  }

  return (
    <PageShell>
      <PageHeader icon={Ticket} title="Live Lottery" subtitle="Weekly tickets from live games" belowHeader={belowHeader} />
      {body}
    </PageShell>
  );
}

function LiveReport({ casinoId, casinoName, rules, rulesRefreshing, rulesUnavailable }: {
  casinoId: string; casinoName: string; rules: LotteryRulesState; rulesRefreshing: boolean; rulesUnavailable: boolean;
}) {
  const minDate = rules.live.minDate;
  // Follow the casino's current week until the user selects one. A later
  // business-date refresh must never reset a manual selection.
  const currentStart = weekStartOnOrBefore(rules.businessDateToday, LIVE_WEEK_START);
  const [selectedStart, setSelectedStart] = useState<string | null>(null);
  const periodStart = selectedStart ?? currentStart;
  const periodEnd = addDaysIso(periodStart, 6);
  const lastStart = addDaysIso(currentStart, -7);

  // A week that starts before the allowed dates is refused whole — never shortened.
  const periodAllowed = isPeriodAllowed(minDate, periodStart) && periodStart <= currentStart;
  const report = useLotteryWeekReport(casinoId, "live", periodStart, addDaysIso(periodStart, 7), periodAllowed);
  const view = useMemo(() => (report.data ? buildLedgerView(report.data) : null), [report.data]);
  const save = useScheduleLiveRules();

  const periodLabel = `${fmtDateOnly(periodStart)} – ${fmtDateOnly(periodEnd)}`;
  const printable = periodAllowed && !!view && view.printable && !report.isError && !report.isFetching &&
    !rulesRefreshing && !rulesUnavailable;

  return (
    <>
      <LotteryPeriodToolbar
        periodTestId="live-period"
        periodLabel={<>{lotteryDayLabel(periodStart)} – {lotteryDayLabel(periodEnd)}</>}
        periodHint="Live week runs Friday – Thursday · 7 business days, both dates included"
        onPrevious={() => setSelectedStart(addDaysIso(periodStart, -7))}
        onNext={() => setSelectedStart(addDaysIso(periodStart, 7))}
        previousDisabled={!isPeriodAllowed(minDate, addDaysIso(periodStart, -7))}
        nextDisabled={periodStart >= currentStart}
        shortcuts={(
          <>
            <Button variant={periodStart === lastStart ? "secondary" : "outline"} size="compact" onClick={() => setSelectedStart(lastStart)} disabled={!isPeriodAllowed(minDate, lastStart)}>
              Last complete week
            </Button>
            <Button variant={periodStart === currentStart ? "secondary" : "outline"} size="compact" onClick={() => setSelectedStart(null)}>
              Current week
            </Button>
          </>
        )}
        onRefresh={() => report.refetch()}
        refreshing={report.isFetching}
        refreshDisabled={!periodAllowed || report.isFetching}
        onPrint={() => window.print()}
        printDisabled={!printable}
        printTitle="Prints everyone with at least 1 historical or closed-day ticket for this week; open-day estimates and search do not change the printout"
      />

      <LotteryRulesEditor
        kind="live"
        kindRules={rules.live}
        canWrite={rules.canWrite}
        cutover={rules.cutover}
        nextEffective={rules.nextEffective}
        fields={FIELDS}
        valuesOf={(rule) => ({ lossPerTicket: rule.lossPerTicket ?? 0, winPerTicket: rule.winPerTicket ?? 0, roundUpFrom: rule.roundUpFrom })}
        validate={validateLiveRules}
        saving={save.isPending}
        saveDisabled={rulesUnavailable}
        onSave={(values) => save.mutateAsync({ casinoId, rules: values }).catch((e) => { throw new Error(lotteryErrorMessage(e)); })}
        savedMessage={`Live Lottery amounts saved — they apply from ${fmtDateOnly(rules.nextEffective)}`}
      />

      {!periodAllowed ? (
        <LotteryNotice title="This week is outside the dates you can view">
          You can view from {minDate ? fmtDateOnly(minDate) : "the start"}. The selected week has not been shortened — choose a later one.
        </LotteryNotice>
      ) : (
        <LotteryLedgerBody
          kind="live" casinoId={casinoId} casinoName={casinoName} periodLabel={periodLabel}
          legacy={rules.legacy} view={view} query={report} printable={printable} canRetry={rules.canWrite}
        />
      )}
    </>
  );
}
