/**
 * SlotLotteryTab — "Slot Lottery" report inside Tips & Bonuses (week Wednesday → Tuesday).
 *
 * Each completed business day is recorded once: per ACE profile, tickets =
 * whole steps of that day's Handle plus one more when the leftover reaches the
 * round-up amount. Weekly tickets are the sum of the recorded days. Profiles
 * are never merged by name. The open day is only an estimate, and days before
 * daily records began are a labelled historical calculation.
 *
 * A week stays open until a Manager / Super Admin closes it or the Thursday
 * after it is closed. While it is open its recorded days can be recalculated
 * with the newest saved amounts (asked on Save, or with the button); the
 * database does the recalculation — nothing is calculated here.
 *
 * Calculation records only: nothing is issued, sold or paid here. This is NOT
 * the Club lottery.
 */
import { ReactNode, useMemo, useState } from "react";
import { Lock, RefreshCw, Ticket } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormField, FormGrid } from "@/components/ui/form-grid";
import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { useCasino } from "@/lib/casino-context";
import { fmtDateOnly, fmtDateTime } from "@/lib/format-date";
import { validateSlotRules } from "@/lib/lottery-tickets";
import {
  addDaysIso, daysInclusive, isIsoDate, latestCompleteWeekStart, SLOT_WEEK_START, weekStartOnOrBefore,
} from "@/lib/lottery-period";
import {
  buildLedgerView, describeRule, isPeriodAllowed, MAX_REPORT_DAYS, type LotteryRulesState,
} from "@/lib/lottery-ledger";
import {
  lotteryErrorMessage, useCloseSlotWeek, useLotteryRules, useLotteryWeekReport, useRecalculateSlotWeeks,
  useScheduleSlotRules,
} from "@/hooks/use-lottery-reports";
import {
  lotteryDayLabel, LotteryLoading, LotteryNotice, LotteryPeriodToolbar,
} from "@/components/lottery/LotteryParts";
import {
  LOTTERY_SAVE_CANCELLED, LotteryRulesEditor, type LotteryRuleFieldDef,
} from "@/components/lottery/LotteryRulesEditor";
import { LotteryLedgerBody } from "@/components/lottery/LotteryLedgerBody";

const FIELDS: LotteryRuleFieldDef<"handlePerTicket" | "roundUpFrom">[] = [
  { key: "handlePerTicket", id: "slot-handle-per-ticket", label: "Handle per ticket (TZS)", span: 6 },
  { key: "roundUpFrom", id: "slot-round-up", label: "Round up from remainder (TZS)", span: 6 },
];

type SlotValues = { handlePerTicket: number; roundUpFrom: number };
const daysText = (n: number) => `${n} recorded day${n === 1 ? "" : "s"}`;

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
  const recalculate = useRecalculateSlotWeeks();
  const closeWeek = useCloseSlotWeek();

  // Weeks whose recorded days a save could recalculate.
  const openWeeks = rules.slotOpenWeeks.filter((w) => w.recordedDays > 0);
  const [pendingSave, setPendingSave] = useState<{
    values: SlotValues; resolve: (message?: string) => void; reject: (e: Error) => void;
  } | null>(null);
  const [confirm, setConfirm] = useState<"recalculate" | "close" | null>(null);

  const runSave = (values: SlotValues, withRecalculation: boolean) =>
    save.mutateAsync({ casinoId, rules: values, recalculate: withRecalculation })
      .then((saved) => (withRecalculation
        ? `Slot Lottery amounts saved — ${daysText(saved.recalculatedDays)} recalculated`
        : undefined))
      .catch((e) => { throw new Error(lotteryErrorMessage(e)); });
  // With an open week that has recorded days, the save first asks whether to recalculate them.
  const onSave = (values: SlotValues) =>
    openWeeks.length === 0
      ? runSave(values, false)
      : new Promise<string | undefined>((resolve, reject) => setPendingSave({ values, resolve, reject }));
  const answerSave = (withRecalculation: boolean | null) => {
    const pending = pendingSave;
    if (!pending) return;
    setPendingSave(null);
    if (withRecalculation === null) pending.reject(new Error(LOTTERY_SAVE_CANCELLED));
    else runSave(pending.values, withRecalculation).then(pending.resolve, pending.reject);
  };

  const week = report.data?.week ?? null;
  const latestRule = rules.slot.scheduled ?? rules.slot.current;
  const weekBusy = recalculate.isPending || closeWeek.isPending || save.isPending || report.isFetching || rulesUnavailable;
  const runConfirmed = async () => {
    const action = confirm;
    setConfirm(null);
    try {
      if (action === "recalculate") {
        const n = await recalculate.mutateAsync({ casinoId });
        toast.success(n > 0 ? `${daysText(n)} recalculated` : "All recorded days already use these amounts");
      } else if (action === "close" && week) {
        await closeWeek.mutateAsync({ casinoId, weekStart: week.start });
        toast.success("Week closed");
      }
    } catch (e) {
      toast.error(lotteryErrorMessage(e));
    }
  };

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
        onSave={onSave}
        savedMessage={`Slot Lottery amounts saved — they apply from ${fmtDateOnly(rules.nextEffective)}`}
        recordedDaysNote="Recorded days of a week that is not closed can be recalculated."
      />

      {periodAllowed && week && (
        <div data-testid="slot-week-status" className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">
            <span className="font-medium">Week {fmtDateOnly(week.start)} – {fmtDateOnly(addDaysIso(week.start, 6))}: </span>
            {week.state === "open"
              ? "Open"
              : week.closedMode === "manual"
                ? `Closed ${fmtDateTime(week.closedAt)}${week.closedBy ? ` by ${week.closedBy}` : ""}`
                : `Closed automatically ${fmtDateTime(week.closedAt)}`}
          </span>
          {rules.canWrite && week.canRecalculate && (
            <Button variant="outline" size="compact" onClick={() => setConfirm("recalculate")} disabled={weekBusy}>
              <RefreshCw className="w-4 h-4" /> Recalculate open week
            </Button>
          )}
          {rules.canWrite && week.canClose && (
            <Button variant="outline" size="compact" onClick={() => setConfirm("close")} disabled={weekBusy}>
              <Lock className="w-4 h-4" /> Close week
            </Button>
          )}
        </div>
      )}

      <AlertDialog open={!!pendingSave} onOpenChange={(open) => { if (!open) answerSave(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Recalculate recorded days of the open week(s) with the new amounts?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <ul className="list-disc pl-5">
                  {openWeeks.map((w) => (
                    <li key={w.start}>{fmtDateOnly(w.start)} – {fmtDateOnly(w.end)} · {daysText(w.recordedDays)}</li>
                  ))}
                </ul>
                <p>No: the new amounts apply from {fmtDateOnly(rules.nextEffective)} only, and recorded days stay as they are.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => answerSave(false)}>No</Button>
            <Button onClick={() => answerSave(true)}>Yes, recalculate</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => { if (!open) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "close" && week
                ? `Close week ${fmtDateOnly(week.start)} – ${fmtDateOnly(addDaysIso(week.start, 6))}?`
                : "Recalculate recorded days of the open week(s)?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "close"
                ? "A closed week can never be recalculated or reopened."
                : latestRule ? `Amounts used: ${describeRule("slot", latestRule)}.` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button onClick={runConfirmed}>{confirm === "close" ? "Close week" : "Recalculate"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
