/**
 * SlotLotteryTab — "Slot Lottery" report inside Tips & Bonuses (week Wednesday → Tuesday).
 *
 * Each completed business day is recorded once: per ACE profile, tickets =
 * whole steps of that day's Handle plus one more when the leftover reaches the
 * round-up amount. Weekly tickets are the sum of the recorded days. Profiles
 * are never merged by name. The open day is only an estimate, and days before
 * daily records began are a labelled historical calculation.
 *
 * Calculation records only: nothing is issued, sold or paid here. This is NOT
 * the Club lottery.
 */
import { ReactNode, useMemo, useState } from "react";
import { Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormField, FormGrid } from "@/components/ui/form-grid";
import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { useCasino } from "@/lib/casino-context";
import { fmtDateOnly } from "@/lib/format-date";
import { validateSlotRules } from "@/lib/lottery-tickets";
import {
  addDaysIso, daysInclusive, isIsoDate, latestCompleteWeekStart, SLOT_WEEK_START, weekStartOnOrBefore,
} from "@/lib/lottery-period";
import { buildLedgerView, isPeriodAllowed, MAX_REPORT_DAYS, type LotteryRulesState } from "@/lib/lottery-ledger";
import {
  lotteryErrorMessage, useLotteryRules, useLotteryWeekReport, useScheduleSlotRules,
} from "@/hooks/use-lottery-reports";
import {
  lotteryDayLabel, LotteryLoading, LotteryNotice, LotteryPeriodToolbar,
} from "@/components/lottery/LotteryParts";
import { LotteryRulesEditor, type LotteryRuleFieldDef } from "@/components/lottery/LotteryRulesEditor";
import { LotteryLedgerBody } from "@/components/lottery/LotteryLedgerBody";

const FIELDS: LotteryRuleFieldDef<"handlePerTicket" | "roundUpFrom">[] = [
  { key: "handlePerTicket", id: "slot-handle-per-ticket", label: "Handle per ticket (TZS)", span: 6 },
  { key: "roundUpFrom", id: "slot-round-up", label: "Round up from remainder (TZS)", span: 6 },
];

export default function SlotLotteryTab({ belowHeader }: { belowHeader?: ReactNode }) {
  const { activeCasinoId, activeCasino } = useCasino();
  const rules = useLotteryRules(activeCasinoId);

  let body: ReactNode;
  if (!activeCasinoId) {
    body = <LotteryNotice title="Select a casino to view Slot Lottery">This report is always for one casino.</LotteryNotice>;
  } else if (rules.isError && !rules.data) {
    body = (
      <LotteryNotice tone="error" title="Could not load Slot Lottery" onRetry={() => rules.refetch()}>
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
        <SlotReport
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
      <PageHeader icon={Ticket} title="Slot Lottery" subtitle="Weekly tickets from slot play" belowHeader={belowHeader} />
      {body}
    </PageShell>
  );
}

function SlotReport({ casinoId, casinoName, rules, rulesRefreshing, rulesUnavailable }: {
  casinoId: string; casinoName: string; rules: LotteryRulesState; rulesRefreshing: boolean; rulesUnavailable: boolean;
}) {
  const today = rules.businessDateToday;
  const minDate = rules.slot.minDate;
  const latestStart = latestCompleteWeekStart(today, SLOT_WEEK_START);
  const currentStart = weekStartOnOrBefore(today, SLOT_WEEK_START);
  // The newest allowed dates: end of the running week.
  const maxDate = addDaysIso(today, 7);

  const [period, setPeriod] = useState(() => {
    const from = isPeriodAllowed(minDate, latestStart) ? latestStart : currentStart;
    return { from, to: addDaysIso(from, 6) };
  });
  const { from, to } = period;

  const days = isIsoDate(from) && isIsoDate(to) ? daysInclusive(from, to) : 0;
  const periodValid = days >= 1 && days <= MAX_REPORT_DAYS && to <= maxDate;
  // A period that starts before the allowed dates is refused whole — never shortened.
  const periodAllowed = periodValid && isPeriodAllowed(minDate, from);
  const report = useLotteryWeekReport(casinoId, "slot", from, periodValid ? addDaysIso(to, 1) : to, periodAllowed);
  const view = useMemo(() => (report.data ? buildLedgerView(report.data) : null), [report.data]);
  const save = useScheduleSlotRules();

  const weekAllowed = (start: string) => isPeriodAllowed(minDate, start);
  const setWeek = (start: string) => { if (weekAllowed(start)) setPeriod({ from: start, to: addDaysIso(start, 6) }); };
  const canShift = (n: number) => periodValid && isPeriodAllowed(minDate, addDaysIso(from, n)) && addDaysIso(to, n) <= maxDate;
  const shift = (n: number) => { if (canShift(n)) setPeriod({ from: addDaysIso(from, n), to: addDaysIso(to, n) }); };

  const periodLabel = periodValid ? `${fmtDateOnly(from)} – ${fmtDateOnly(to)}` : "";
  const printable = periodAllowed && !!view && view.printable && !report.isError && !report.isFetching &&
    !rulesRefreshing && !rulesUnavailable;

  return (
    <>
      <LotteryPeriodToolbar
        periodTestId="slot-period"
        periodLabel={periodValid ? `${lotteryDayLabel(from)} – ${lotteryDayLabel(to)}` : "Choose a valid period"}
        periodHint={periodValid
          ? `Slot week runs Wednesday – Tuesday · ${days} business day${days === 1 ? "" : "s"}, both dates included`
          : `From must not be after To (at most ${MAX_REPORT_DAYS} days, up to ${fmtDateOnly(maxDate)})`}
        onPrevious={() => shift(-7)}
        onNext={() => shift(7)}
        previousDisabled={!canShift(-7)}
        nextDisabled={!canShift(7)}
        shortcuts={(
          <>
            <Button variant={from === latestStart && days === 7 ? "secondary" : "outline"} size="compact" onClick={() => setWeek(latestStart)} disabled={!weekAllowed(latestStart)}>
              Last complete week
            </Button>
            <Button variant={from === currentStart && days === 7 ? "secondary" : "outline"} size="compact" onClick={() => setWeek(currentStart)}>
              Current week
            </Button>
          </>
        )}
        dateControls={(
          <FormGrid>
            <FormField span={6}>
              <Label htmlFor="slot-from" className="text-xs text-muted-foreground">From</Label>
              <Input id="slot-from" type="date" className="min-w-0" value={from} min={minDate ?? undefined} max={to}
                onChange={(e) => e.target.value && setPeriod((p) => ({ ...p, from: e.target.value }))} />
            </FormField>
            <FormField span={6}>
              <Label htmlFor="slot-to" className="text-xs text-muted-foreground">To</Label>
              <Input id="slot-to" type="date" className="min-w-0" value={to} min={from} max={maxDate}
                onChange={(e) => e.target.value && setPeriod((p) => ({ ...p, to: e.target.value }))} />
            </FormField>
          </FormGrid>
        )}
        onRefresh={() => report.refetch()}
        refreshing={report.isFetching}
        refreshDisabled={!periodAllowed || report.isFetching}
        onPrint={() => window.print()}
        printDisabled={!printable}
        printTitle="Prints everyone with at least 1 historical or closed-day ticket for this period; open-day estimates and search do not change the printout"
      />

      <LotteryRulesEditor
        kind="slot"
        kindRules={rules.slot}
        canWrite={rules.canWrite}
        cutover={rules.cutover}
        nextEffective={rules.nextEffective}
        fields={FIELDS}
        valuesOf={(rule) => ({ handlePerTicket: rule.handlePerTicket ?? 0, roundUpFrom: rule.roundUpFrom })}
        validate={validateSlotRules}
        saving={save.isPending}
        saveDisabled={rulesUnavailable}
        onSave={(values) => save.mutateAsync({ casinoId, rules: values }).catch((e) => { throw new Error(lotteryErrorMessage(e)); })}
        savedMessage={`Slot Lottery amounts saved — they apply from ${fmtDateOnly(rules.nextEffective)}`}
      />

      {!periodValid ? (
        <LotteryNotice title="Choose a valid period">
          From must not be after To, the period can be at most {MAX_REPORT_DAYS} days, and it cannot end after {fmtDateOnly(maxDate)}.
        </LotteryNotice>
      ) : !periodAllowed ? (
        <LotteryNotice title="This period is outside the dates you can view">
          You can view from {minDate ? fmtDateOnly(minDate) : "the start"}. The selected period has not been shortened — choose a later one.
        </LotteryNotice>
      ) : (
        <LotteryLedgerBody
          kind="slot" casinoId={casinoId} casinoName={casinoName} periodLabel={periodLabel}
          legacy={rules.legacy} view={view} query={report} printable={printable} canRetry={rules.canWrite}
        />
      )}
    </>
  );
}
