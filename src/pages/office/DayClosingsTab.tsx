import { cardTotal, addClosedVariance, emptyClosedVariance, sumClosedVariances, canEditWithDayClosingSources, dayClosingScopeKey, type ClosedVariance } from "@/lib/office-report-lines";
import { DecemberCashdeskReviewAdmin } from "@/components/office/DecemberCashdeskReviewAdmin";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMemo, useState } from "react";
import {
  ClipboardPen, Lock, Unlock, Check, AlertTriangle,
  ChevronLeft, ChevronRight, Bot, CircleDashed,
} from "lucide-react";
import { PageShell, PageSection } from "@/components/layout/PageShell";
import { useOfficePeriod } from "@/components/office/office-shell";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Button } from "@/components/ui/button";
import { SmartTable, type ColumnDef } from "@/components/ui/smart-table";
import { ResponsiveDialog, ResponsiveDialogFooter } from "@/components/ui/responsive-dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  useDayClosingList,
  useUpsertDayClosing,
  useLockDayClosing,
  useFinWallets,
} from "@/hooks/use-fin";
import { useOtherIncomes, useAddOtherIncome, useUpdateOtherIncome } from "@/hooks/use-other-incomes";
import { useAceJackpotSlipOutByDate, useAceLiveSlotsResultMany } from "@/hooks/use-ace-finance";
import { useDayShiftManagers } from "@/hooks/use-manager-ranking";
import { formatDayManagers } from "@/lib/manager-ranking";

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCasino } from "@/lib/casino-context";
import { formatNumberSpaces } from "@/lib/currency";
import { fmtDate } from "@/lib/format-date";
import { useAuth } from "@/lib/auth-context";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { businessDateOf, getBusinessDate } from "@/lib/business-day";
import { instantMonthOptions } from "@/lib/instant-query";

const MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];

const pad = (n: number) => String(n).padStart(2, "0");

function buildMonthDates(year: number, month: number): string[] {
  const out: string[] = [];
  const last = new Date(year, month, 0).getDate();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (let d = last; d >= 1; d--) {
    const dt = new Date(year, month - 1, d);
    if (dt > today) continue;
    out.push(`${year}-${pad(month)}-${pad(d)}`);
  }
  return out;
}

const amountToneClass = (value: number) =>
  value > 0 ? "cms-amount-positive" : value < 0 ? "cms-amount-negative" : "text-muted-foreground";

type DayAgg = { tables: number; slots: number; missChips: number; missCards: number; slotsVariance: ClosedVariance; lgVariance: ClosedVariance };
const emptyDayAgg = (): DayAgg => ({
  tables: 0, slots: 0, missChips: 0, missCards: 0,
  slotsVariance: emptyClosedVariance(), lgVariance: emptyClosedVariance(),
});
type Draft = { tables?: number | null; drop?: number | null; cash?: number | null; cashIn?: number | null; cashOut?: number | null; cards?: number | null; jp?: number | null; comment?: string };
type Row = {
  date: string;
  existing: any;
  agg: DayAgg;
  jpPosted: number;
  /** Existing JP contribution row of that day, edited in place. */
  jpRow?: any;
  jpRowsCount?: number;

  /** null = no business-day closure record, true = closed by a manager, false = auto-closed */
  closedByManager: boolean | null;
  hadActivity: boolean;
};

function useMonthAggregates(year: number, month: number) {
  const { activeCasinoId } = useCasino();
  return useQuery({
    queryKey: ["day-closings-month-agg", activeCasinoId, year, month],
    enabled: !!activeCasinoId,
    ...instantMonthOptions(year, month),
    // Never display the previous casino/month's cashier totals while a new query loads.
    placeholderData: undefined,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const lastDay = new Date(year, month, 0).getDate();
      const startDate = `${year}-${pad(month)}-01`;
      const endDateIncl = `${year}-${pad(month)}-${pad(lastDay)}`;
      const nextYear = month === 12 ? year + 1 : year;
      const nextMonth = month === 12 ? 1 : month + 1;
      const startIso = `${startDate}T04:00:00.000Z`;
      const endIso = `${nextYear}-${pad(nextMonth)}-01T04:00:00.000Z`;

      const [shifts, slots] = await Promise.all([
        supabase
          .from("shifts")
          .select("opened_at, tables_result, miss_total, status, balance")
          .eq("casino_id", activeCasinoId)
          .gte("opened_at", startIso)
          .lt("opened_at", endIso),
        supabase
          .from("cage_slots_shifts")
          .select("business_date, cards_miss, status, balance")
          .eq("casino_id", activeCasinoId)
          .gte("business_date", startDate)
          .lte("business_date", endDateIncl),
      ]);

      if (shifts.error) throw shifts.error;
      if (slots.error) throw slots.error;
      const map = new Map<string, DayAgg>();
      const get = (d: string) => {
        let v = map.get(d);
        if (!v) { v = emptyDayAgg(); map.set(d, v); }
        return v;
      };
      (shifts.data || []).forEach((r: any) => {
        const bd = businessDateOf(r.opened_at);
        const g = get(bd);
        g.tables += Number(r.tables_result || 0);
        g.missChips += Number(r.miss_total || 0);
        g.lgVariance = addClosedVariance(g.lgVariance, r, bd);
      });
      (slots.data || []).forEach((r: any) => {
        // Slot shift results are deliberately NOT aggregated here: they must
        // never prefill Day Closings slot fields. Variance is independent, read-only.
        const g = get(r.business_date);
        g.missCards += Number(r.cards_miss || 0);
        g.slotsVariance = addClosedVariance(g.slotsVariance, r, r.business_date);
      });
      return map;
    },
  });
}

/** business_day_closures for the month — tells manual vs automatic closure. */
function useMonthClosures(year: number, month: number) {
  const { activeCasinoId } = useCasino();
  return useQuery({
    queryKey: ["day-closings-bdc", activeCasinoId, year, month],
    enabled: !!activeCasinoId,
    ...instantMonthOptions(year, month),
    placeholderData: undefined,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const lastDay = new Date(year, month, 0).getDate();
      const { data, error } = await supabase
        .from("business_day_closures")
        .select("business_date, closed_by, closed_at")
        .eq("casino_id", activeCasinoId)
        .gte("business_date", `${year}-${pad(month)}-01`)
        .lte("business_date", `${year}-${pad(month)}-${pad(lastDay)}`);
      if (error) throw error;
      const m = new Map<string, boolean>();
      (data || []).forEach((r: any) => m.set(r.business_date, !!r.closed_by));
      return m;
    },
  });
}

export default function DayClosingsTab() {
  const { activeCasinoId } = useCasino();
  const { period } = useOfficePeriod();
  // Drafts and local unlocks must never bleed into another casino or month.
  return <DayClosingsBody key={dayClosingScopeKey(activeCasinoId, period.year, period.month)} />;
}

function DayClosingsBody() {
  const desktop = !useIsMobile();
  const { period } = useOfficePeriod();
  const year = period.year;
  const month = period.month;
  const dates = useMemo(() => buildMonthDates(year, month), [year, month]);

  const monthFrom = `${year}-${pad(month)}-01`;
  const monthTo = `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`;
  const { data: list, isError: listError, isFetching: listFetching } = useDayClosingList({ from: monthFrom, to: monthTo, strict: true });
  const { data: aggMap, isError: aggregateError, isFetching: aggregateFetching } = useMonthAggregates(year, month);
  const { data: closureMap, isError: closureError, isFetching: closureFetching } = useMonthClosures(year, month);
  const { data: incomes, isError: jpError, isFetching: jpFetching } = useOtherIncomes(monthFrom, monthTo, { only: ["jp"], strict: true });
  const { data: wallets, isError: walletError, isFetching: walletFetching } = useFinWallets({ strict: true });
  const closingLoadFailed = listError || aggregateError || closureError || jpError || walletError;
  const aggregatesReady = canEditWithDayClosingSources(
    { loaded: list !== undefined, fetching: listFetching, failed: listError },
    { loaded: aggMap !== undefined, fetching: aggregateFetching, failed: aggregateError },
    { loaded: closureMap !== undefined, fetching: closureFetching, failed: closureError },
    { loaded: incomes !== undefined, fetching: jpFetching, failed: jpError },
    { loaded: wallets !== undefined, fetching: walletFetching, failed: walletError },
  );
  const aggregateBlockedReason = closingLoadFailed
    ? "Day Closing records could not be refreshed. Existing values are read-only; do not re-enter."
    : "Refreshing Day Closing records. Editing is disabled until figures and locks are verified.";
  const { isManager, roles=[] } = useAuth() as any;
  const officeManager = roles.includes("manager") || roles.includes("general_manager");
  const restricted = !roles.some((role: string) => ["finance_manager", "super_admin", "boss"].includes(role));


  const { activeCasinoId: aceCasinoId, activeCasino } = useCasino();
  type AccountedRow = { business_date: string; module: "LG" | "Slots"; recognized: number; replacement: number; held_count: number; reviewed_count: number };
  const { data: accountedRows, isError: accountedError } = useQuery({
    queryKey: ["cashdesk-recognition-day", aceCasinoId, monthFrom, monthTo],
    enabled: !!aceCasinoId && year === 2026 && month === 12,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("cms_cashdesk_recognition_by_day", { p_site: aceCasinoId, p_from: monthFrom, p_to: monthTo });
      if (error) throw error;
      return (data || []) as AccountedRow[];
    },
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const accountedByDate = new Map((accountedRows || []).map(r => [`${r.business_date}:${r.module}`, r]));
  const accountedTotal = (module: "LG" | "Slots") => {
    const items = (accountedRows || []).filter(r => r.module === module);
    if (!items.length) return undefined;
    return { recognized: items.reduce((n,r)=>n+Number(r.recognized),0), held_count: items.reduce((n,r)=>n+Number(r.held_count),0) };
  };
  const ace = useAceLiveSlotsResultMany([activeCasino?.slug ?? null])[activeCasino?.slug ?? ""];
  const preview = ace?.retained && ace.winCashdesk != null ? ace.winCashdesk - (ace.activeCredits ?? 0) - (ace.cashlessDiff ?? 0) : null;
  // Read-only ACE figure — never mixed with JP (IN).
  const { data: aceJpSlipOut } = useAceJackpotSlipOutByDate(aceCasinoId, monthFrom, monthTo);
  const { data: shiftManagers } = useDayShiftManagers(aceCasinoId, monthFrom, monthTo);


  const jpWalletId = useMemo(() => {
    const w = ((wallets || []) as any[]).filter((x) => (x.currency || "TZS") === "TZS");
    return (w.find((x) => x.kind === "cash") || w[0])?.id || "";
  }, [wallets]);

  /**
   * JP (IN) of a day = contributions only. Payouts (negative rows, often for a
   * previous period) live on the JP tab and must never distort the day figure.
   */
  const jpPositive = useMemo(
    () =>
      ((incomes || []) as any[]).filter(
        (r) =>
          r.source === "jp" &&
          Number(r.amount || 0) > 0 &&
          // storno rows and the rows they cancel must never inflate the day figure
          !r.reverses_id &&
          !r.reversed_by_id,
      ),
    [incomes],
  );

  const jpByDate = useMemo(() => {
    const m = new Map<string, number>();
    jpPositive.forEach((r) => m.set(r.business_date, (m.get(r.business_date) || 0) + Number(r.amount || 0)));
    return m;
  }, [jpPositive]);

  /** Row that the JP cell edits: the one created here, otherwise the newest one. */
  const jpRowByDate = useMemo(() => {
    const m = new Map<string, any>();
    jpPositive.forEach((r) => {
      const cur = m.get(r.business_date);
      const fromHere = String(r.note || "").includes("Day Closings");
      if (!cur) m.set(r.business_date, r);
      else if (fromHere && !String(cur.note || "").includes("Day Closings")) m.set(r.business_date, r);
    });
    return m;
  }, [jpPositive]);

  const byDate = useMemo(() => {
    const m = new Map<string, any>();
    ((list || []) as any[]).forEach((r) => m.set(r.business_date, r));
    return m;
  }, [list]);

  const rows: Row[] = useMemo(() => list === undefined ? [] : dates.map((date) => {
    const agg = (aggregatesReady ? aggMap?.get(date) : undefined) || emptyDayAgg();
    return {
      date,
      existing: byDate.get(date),
      agg,
      jpPosted: Number(jpByDate.get(date) || 0),
      jpRow: jpRowByDate.get(date) || null,
      jpRowsCount: jpPositive.filter((r) => r.business_date === date).length,
      closedByManager: closureMap?.has(date) ? !!closureMap.get(date) : null,
      hadActivity: agg.tables !== 0 || agg.missChips !== 0 || agg.missCards !== 0,
    };
  }), [dates, list, byDate, aggMap, aggregatesReady, jpByDate, jpRowByDate, jpPositive, closureMap]);


  /* ---------- editing state (kept in the parent so row heights never shift) ---------- */
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [unlocked, setUnlocked] = useState<Record<string, boolean>>({});
  const setField = (date: string, patch: Draft) =>
    setDrafts((s) => ({ ...s, [date]: { ...s[date], ...patch } }));

  const upsert = useUpsertDayClosing();
  const lock = useLockDayClosing();
  const addIncome = useAddOtherIncome();
  const updateIncome = useUpdateOtherIncome();

  const { activeCasinoId } = useCasino();

  const val = (r: Row) => {
    const d = drafts[r.date] || {};
    const tables = d.tables ?? (r.existing?.tables_result != null ? Number(r.existing.tables_result) : r.agg.tables);
    // Slot fields NEVER prefill from a cage/slot cashier shift (open or closed).
    // Only ACE Collector or an explicit manual entry may populate them.
    // Net Win is NOT shown/edited here — it lives in Statistics · Slots only.
    const drop = d.drop ?? Number(r.existing?.drop_slots ?? 0);
    // CashDesk Win entered base + manual Out − manual In = final CashDesk Win.
    const cash = d.cash ?? Number(r.existing?.cashdesk_win_base ?? r.existing?.cashdesk_win ?? 0);
    const cashIn = d.cashIn ?? Number(r.existing?.cashdesk_in ?? 0);
    const cashOut = d.cashOut ?? Number(r.existing?.cashdesk_out ?? 0);
    const cashNet = cash + cashOut - cashIn;
    const cards = d.cards ?? Number(r.existing?.players_card_balance ?? 0);
    const jp = d.jp ?? r.jpPosted;
    const comment = d.comment ?? (r.existing?.notes ?? "");
    return { tables, drop, cash, cashIn, cashOut, cashNet, cards, jp, comment };
  };

  /** The business day that is still running — no figures may be stored for it. */
  const openBusinessDate = getBusinessDate();
  const isOpenDay = (r: Row) => r.date >= openBusinessDate && r.closedByManager === null;

  const isLocked = (r: Row) => !!r.existing?.locked_at;
  // Cage closes first. Only its immediately preceding business day can be reconciled.
  const previousDay = new Date(Date.parse(openBusinessDate + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  const blocked = (r: Row) => restricted && (!officeManager || roles.includes("shift_manager") ||
    r.date !== previousDay || r.closedByManager === null || isLocked(r));
  const isEditable = (r: Row) =>
    aggregatesReady && !blocked(r) && !isOpenDay(r) && (!isLocked(r) || (!!isManager && !!unlocked[r.date]));
  const varianceOf = (r: Row) => {
    const v = val(r);
    // Slot figures have no shift-derived reference — only Table Result is compared.
    return { dT: Math.abs(v.tables - r.agg.tables), dS: 0 };
  };
  const needsNote = (r: Row) => {
    const { dT, dS } = varianceOf(r);
    return dT > 1 || dS > 1;
  };


  const [varianceRow, setVarianceRow] = useState<Row | null>(null);
  const [varianceNote, setVarianceNote] = useState("");

  const doSave = async (r: Row, noteOverride?: string) => {
    if (!aggregatesReady) {
      toast.error(aggregateBlockedReason);
      return;
    }
    if (restricted && (blocked(r) || openBusinessDate !== getBusinessDate())) {
      toast.error("Day unavailable. Refresh Day Closing.");
      return;
    }
    const v = val(r);
    const finalComment = noteOverride ?? v.comment;
    const tid = `day-${r.date}`;
    try {
      // Persisted row and lock can change after the initial display, including
      // background ACE activity. Revalidate before the first financial write.
      if (!activeCasinoId) throw new Error("No casino selected");
      const { data: current, error: currentError } = await supabase.from("fin_day_closing")
        .select("id,updated_at,locked_at").eq("casino_id", activeCasinoId).eq("business_date", r.date).maybeSingle();
      if (currentError) throw currentError;
      if ((current?.id ?? null) !== (r.existing?.id ?? null) ||
          ((current as any)?.updated_at ?? null) !== (r.existing?.updated_at ?? null) ||
          ((current as any)?.locked_at ?? null) !== (r.existing?.locked_at ?? null)) {
        throw new Error("Day Closing changed on the server. Refresh before saving.");
      }
      if (v.jp !== r.jpPosted) {
        const { data: latestJp, error: latestJpError } = await supabase.from("fin_other_incomes")
          .select("id,amount,wallet_id,fx_rate,note,fin_category_id").eq("casino_id", activeCasinoId)
          .eq("business_date", r.date).eq("source", "jp").gt("amount", 0).is("reverses_id", null).is("reversed_by_id", null);
        if (latestJpError) throw latestJpError;
        const signature = (items: any[]) => items.map(x => JSON.stringify([x.id, Number(x.amount), x.wallet_id, Number(x.fx_rate), x.note, x.fin_category_id])).sort().join("|");
        if (signature(latestJp || []) !== signature(jpPositive.filter(x => x.business_date === r.date))) {
          throw new Error("JP changed on the server. Refresh before saving.");
        }
      }
      // JP (IN): edit the existing contribution row of the day instead of
      // stacking correction rows. Payouts are never touched from here.
      if (v.jp !== r.jpPosted) {
        if (r.jpRow) {
          await updateIncome.mutateAsync({
            id: r.jpRow.id,
            business_date: r.date,
            wallet_id: r.jpRow.wallet_id,
            fin_category_id: r.jpRow.fin_category_id,
            source: "jp",
            currency: r.jpRow.currency || "TZS",
            amount: v.jp,
            fx_rate: Number(r.jpRow.fx_rate ?? 1),
            note: r.jpRow.note || "JP · Day Closings",
          });
        } else {
          if (!jpWalletId) throw new Error("No TZS wallet configured for JP");
          await addIncome.mutateAsync({
            business_date: r.date,
            wallet_id: jpWalletId,
            source: "jp",
            currency: "TZS",
            amount: v.jp,
            note: "JP · Day Closings",
          });
        }
      }

      await upsert.mutateAsync({
        id: r.existing?.id,
        business_date: r.date,
        tables_result: v.tables,
        // Net Win / Slots Result are never written from here — ACE Collector and
        // Statistics · Slots own that figure.
        drop_slots: v.drop,
        // CashDesk Win — physical slots cash, the only slots figure in Wallet
        // Expected. Stored final value = entered base + Out − In.
        cashdesk_win_base: v.cash,
        cashdesk_in: v.cashIn,
        cashdesk_out: v.cashOut,
        cashdesk_win: v.cashNet,
        players_card_balance: v.cards,
        // A manual save always turns a provisional ACE figure into a real one.
        ace_provisional: false,

        notes: finalComment || null,
      });

      let rowId = r.existing?.id as string | undefined;
      if (!rowId && activeCasinoId) {
        const { data } = await supabase
          .from("fin_day_closing")
          .select("id")
          .eq("casino_id", activeCasinoId)
          .eq("business_date", r.date)
          .maybeSingle();
        rowId = (data as any)?.id;
      }
      if (rowId) {
        await lock.mutateAsync({
          id: rowId,
          varianceNote: needsNote(r) ? (finalComment || "").trim() : null,
        });
        toast.success("Day closed", { id: tid });
      } else {
        toast.success("Saved", { id: tid });
      }
      setDrafts((s) => { const n = { ...s }; delete n[r.date]; return n; });
      setUnlocked((s) => ({ ...s, [r.date]: false }));
    } catch (e: any) {
      toast.error(e.message, { id: tid });
    }
  };

  const onOk = (r: Row) => {
    if (!aggregatesReady) {
      toast.error(aggregateBlockedReason);
      return;
    }
    if (isOpenDay(r)) {
      toast.error("Business day is still open — close the day first");
      return;
    }
    const v = val(r);
    if (needsNote(r) && (v.comment || "").trim().length < 3) {
      setVarianceNote(v.comment || "");
      setVarianceRow(r);
      return;
    }
    doSave(r);
  };

  /* ---------- month totals ---------- */
  const totals = useMemo(() => {
    const t = { tables: 0, drop: 0, cash: 0, cashIn: 0, cashOut: 0, missChips: 0, missCards: 0, cards: 0, jp: 0 };

    t.cards = cardTotal(rows);
    rows.forEach((r) => {
      t.tables += Number(r.existing?.tables_result ?? r.agg.tables ?? 0);
      t.drop += Number(r.existing?.drop_slots ?? 0);
      t.cash += Number(r.existing?.cashdesk_win ?? 0);
      t.cashIn += Number(r.existing?.cashdesk_in ?? 0);
      t.cashOut += Number(r.existing?.cashdesk_out ?? 0);
      t.missChips += Number(r.agg.missChips ?? 0);
      t.missCards += Number(r.agg.missCards ?? 0);
      t.jp += r.jpPosted;

    });
    return { ...t, slotsVariance: sumClosedVariances(rows.map(r => r.agg.slotsVariance)), lgVariance: sumClosedVariances(rows.map(r => r.agg.lgVariance)) };
  }, [rows]);





  const numCell = (
    r: Row,
    value: number,
    onChange: (n: number) => void,
    opts: { readOnly?: boolean; tone?: boolean; allowNegative?: boolean; placeholder?: number | null; title?: string } = {},
  ) => (
    <NumberInput
      value={value}
      keepZero
      allowNegative={opts.allowNegative ?? true}
      placeholderValue={opts.placeholder ?? 0}
      disabled={opts.readOnly || !isEditable(r)}
      title={opts.title}
      onValueChange={(n) => onChange(n ?? 0)}
      className={cn(
        "h-7 w-full px-1.5 text-right font-mono tabular-nums text-[12px]",
        opts.tone !== false && amountToneClass(value),
      )}
    />
  );

  const columns: ColumnDef<Row>[] = [
    {
      key: "date",
      header: "Date",
      type: "date",
      style: { width: 86 },
      sortValue: (r) => r.date,

      accessor: (r) => <span className="font-mono text-[11px] whitespace-nowrap">{fmtDate(r.date)}</span>,
    },
    {
      key: "status",
      header: "",
      type: "status",
      style: { width: 40 },
      accessor: (r) => <div className="flex justify-center"><StatusBadge row={r} /></div>,
    },
    {
      key: "tables",
      header: "Table Result",
      type: "money",
      style: { width: 116 },
      sortValue: (r) => val(r).tables,

      headerClassName: "text-right",
      accessor: (r) => numCell(r, val(r).tables, (n) => setField(r.date, { tables: n }), {
        placeholder: r.agg.tables,
        title: `Auto from shifts: ${formatNumberSpaces(r.agg.tables)}`,
      }),
    },
    {
      key: "cash",
      header: "CashDesk Win",
      type: "money",
      style: { width: 124 },
      sortValue: (r) => val(r).cashNet,

      accessor: (r) => {
        const v = val(r);
        return (
          <div className="flex flex-col items-end gap-0.5">
            {r.date === ace?.pendingPrevious?.date && !r.closedByManager && <span className="text-xs text-amber-700 dark:text-amber-300">Last ACE result · {formatNumberSpaces(ace.pendingPrevious.result)}</span>}
            {r.date === openBusinessDate && !r.closedByManager && !isLocked(r) && preview!=null &&
             <span className="text-xs text-amber-700 dark:text-amber-300">Last ACE result · {Math.round((ace.ageMs||0)/60000)}m · {formatNumberSpaces(preview)}</span>}
            {numCell(r, v.cash, (n) => setField(r.date, { cash: n }), {
              placeholder: 0,
              title: "CashDesk Win — final value = entered amount + Out − In. The only slots gaming-result field in Wallet Expected; cashier adjustments are separate.",
            })}
            {v.cashNet !== v.cash && (
              <span
                className={cn("font-mono text-[10px] tabular-nums", amountToneClass(v.cashNet))}
                title="Final CashDesk Win = entered amount + Out − In"
              >
                = {formatNumberSpaces(v.cashNet)}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "cashIn",
      header: "In",
      type: "money",
      style: { width: 92 },
      sortValue: (r) => val(r).cashIn,
      accessor: (r) => numCell(r, val(r).cashIn, (n) => setField(r.date, { cashIn: n }), {
        tone: false,
        placeholder: 0,
        title: "Manual In — subtracted from CashDesk Win.",
      }),
    },
    {
      key: "cashOut",
      header: "Out",
      type: "money",
      style: { width: 92 },
      sortValue: (r) => val(r).cashOut,
      accessor: (r) => numCell(r, val(r).cashOut, (n) => setField(r.date, { cashOut: n }), {
        tone: false,
        placeholder: 0,
        title: "Manual Out — added to CashDesk Win.",
      }),
    },
    {
      key: "drop",
      header: "Slot Drop",
      type: "money",
      style: { width: 126 },
      sortValue: (r) => val(r).drop,
      accessor: (r) => numCell(r, val(r).drop, (n) => setField(r.date, { drop: n }), {

        tone: false,
        title: "ACE closed-day Slot Drop. Manual entry is allowed on editable days. Not part of Wallet Expected.",
      }),
    },

    {
      key: "cards",
      header: "Card Balance",
      type: "money",
      style: { width: 116 },
      sortValue: (r) => val(r).cards,
      accessor: (r) => numCell(r, val(r).cards, (n) => setField(r.date, { cards: n }), {

        tone: false,
        allowNegative: true,
        title: "Signed daily ACE change in player card accounts. Excluded from Wallet Expected and separate from Net Win. Boss dashboard Slots Result = CashDesk Win − Card Balance.",
      }),
    },
    {
      key: "slotsVariance",
      header: "Slots Variance",
      type: "money",
      style: { width: 112 },
      sortValue: (r) => r.agg.slotsVariance.amount,
      accessor: (r) => <VarianceMoney value={r.agg.slotsVariance} label="Slots" accounted={accountedByDate.get(`${r.date}:Slots`)} />,
    },
    {
      key: "lgVariance",
      header: "LG Variance",
      type: "money",
      style: { width: 112 },
      sortValue: (r) => r.agg.lgVariance.amount,
      accessor: (r) => <VarianceMoney value={r.agg.lgVariance} label="Live Game" accounted={accountedByDate.get(`${r.date}:LG`)} />,
    },
    {
      key: "jp",
      header: "JP",
      type: "money",
      style: { width: 104 },
      sortValue: (r) => incomes === undefined ? null : val(r).jp,
      accessor: (r) => incomes === undefined ? <span title="JP data not yet loaded">—</span> : numCell(r, val(r).jp, (n) => setField(r.date, { jp: Math.abs(n) }), {

        readOnly: restricted && !!r.jpRow,
        allowNegative: false,
        placeholder: aceJpSlipOut?.get(r.date) ?? 0,
        title:
          (restricted && r.jpRow ? "Adjust a single contribution in JP before closing. For multiple entries contact Finance. " : "") + `Positive JP amounts recognized for this business day. Posted: ${formatNumberSpaces(r.jpPosted)}`
          + (aceJpSlipOut?.get(r.date) != null ? ` · ACE: ${formatNumberSpaces(aceJpSlipOut.get(r.date) as number)}` : "")
          + (Number(r.jpRowsCount || 0) > 1 ? ` · ${r.jpRowsCount} entries — editing the Day Closings one` : "")
          + ". Payouts are entered on the JP tab and never shown here.",
      }),

    },


    {
      key: "manager",
      header: "Manager",
      type: "text",
      style: { width: 112, maxWidth: 112 },
      sortValue: (r) => formatDayManagers(shiftManagers?.get(r.date)),
      accessor: (r) => {
        const t = formatDayManagers(shiftManagers?.get(r.date));
        return <span className="block truncate text-[12px]" title={t}>{t || "·"}</span>;
      },
    },
    {
      key: "comment",
      header: "Comment",
      type: "text",
      style: { width: 120, maxWidth: 120 },
      accessor: (r) => (
        <Input
          disabled={!isEditable(r)}
          value={val(r).comment}
          placeholder="Optional"
          title={val(r).comment || undefined}
          onChange={(e) => setField(r.date, { comment: e.target.value })}
          className="h-7 min-w-0 w-full px-1.5 text-[12px]"
        />
      ),
    },

    {
      key: "actions",
      header: "",
      type: "actions",
      style: { width: 78 },
      accessor: (r) => {
        if (isOpenDay(r)) {
          return (
            <div className="flex items-center justify-end">
              <span
                className="text-[10px] uppercase tracking-widest text-muted-foreground"
                title="Business day is still open — figures are shown as preview only and are not saved"
              >
                Open
              </span>
            </div>
          );
        }
        if (blocked(r)) return <span className="text-xs text-muted-foreground">Closed</span>;
        if (isLocked(r) && !unlocked[r.date]) {
          return (
            <div className="flex items-center justify-end gap-1">
              {isManager ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 p-0"
                  disabled={!aggregatesReady}
                  onClick={() => setUnlocked((s) => ({ ...s, [r.date]: true }))}
                  title={`Locked ${r.existing?.locked_at ? fmtDate(r.existing.locked_at) : ""} · manager unlock`}
                >
                  <Unlock className="w-3.5 h-3.5" />
                </Button>
              ) : (
                <Lock className="w-3.5 h-3.5 text-muted-foreground" />
              )}
            </div>
          );
        }
        return (
          <Button
            size="sm"
            className="h-7 px-2"
            onClick={() => onOk(r)}
            disabled={!aggregatesReady || upsert.isPending || lock.isPending}
          >
            {r.existing?.id ? <Lock className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
            <span className="ml-1 text-[11px]">OK</span>
          </Button>
        );
      },
    },
  ];

  const totalCell = (col: ColumnDef<Row>) => {
    switch (col.key) {
      case "date": return <span className="text-[10px] font-semibold uppercase tracking-wider">Totals · {MONTH_NAMES[month - 1]}</span>;
      case "status": return null;
      case "tables": return <Money v={totals.tables} />;
      case "cash": return <Money v={totals.cash} />;
      case "cashIn": return <span className="font-mono text-[12px] text-muted-foreground">{formatNumberSpaces(totals.cashIn)}</span>;
      case "cashOut": return <span className="font-mono text-[12px] text-muted-foreground">{formatNumberSpaces(totals.cashOut)}</span>;

      case "drop": return <span className="font-mono text-[12px] text-muted-foreground">{formatNumberSpaces(totals.drop)}</span>;
      case "cards": return <span className="font-mono text-[12px]" title="Sum of daily Card Balance">{formatNumberSpaces(totals.cards)}</span>;
      case "slotsVariance": return <VarianceMoney value={totals.slotsVariance} label="Slots month" accounted={accountedTotal("Slots")} />;
      case "lgVariance": return <VarianceMoney value={totals.lgVariance} label="Live Game month" accounted={accountedTotal("LG")} />;
      case "jp": return incomes === undefined ? <span>—</span> : <Money v={totals.jp} />;
      default: return null;
    }
  };


  return (
    <PageShell>




      <PageSection bodyClassName="p-0">
        {!aggregatesReady && <p role={closingLoadFailed ? "alert" : "status"} className={cn("px-2 py-1 text-xs", closingLoadFailed ? "text-destructive" : "text-muted-foreground")}>{aggregateBlockedReason} Variance values are unavailable.</p>}
        <div className="overflow-x-auto">
          <SmartTable<Row>
            data={rows}
            columns={columns}
            rowKey={(r) => r.date}
            scroll={false}
            stickyHeader
            virtualize={false}
            rowHeight={40}
            rowClassName={(r) =>
              cn(
                isLocked(r) && !unlocked[r.date] && "bg-muted/20",
                isEditable(r) && needsNote(r) && "bg-amber-500/5",
              )
            }
            totalsAbove={desktop}
            footerRows={[{ key: "totals", className: "bg-primary/5 font-semibold", cell: (col) => totalCell(col) }]}
            empty={<span className="text-[12px] text-muted-foreground">No days in this month</span>}
          />
        </div>
        {accountedError && <p role="alert" className="px-2 py-1 text-xs text-destructive">Accounted variance could not be loaded. Raw shift values do not imply accounting recognition.</p>}
        {year === 2026 && month === 12 && roles.includes("super_admin") && <DecemberCashdeskReviewAdmin />}
        {(totals.slotsVariance.missing > 0 || totals.lgVariance.missing > 0) && <p className="px-2 py-1 text-[11px] text-muted-foreground">* A closed shift has no recorded variance. Totals include recorded values only.</p>}
      </PageSection>

      <ResponsiveDialog
        open={!!varianceRow}
        onOpenChange={(o) => !o && setVarianceRow(null)}
        size="md"
        title={
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            Variance vs auto
          </span>
        }
        description={
          varianceRow
            ? `Tables Δ ${formatNumberSpaces(varianceOf(varianceRow).dT)} · Slots Δ ${formatNumberSpaces(varianceOf(varianceRow).dS)}. Please explain why entered values differ from cage actuals.`
            : undefined
        }
      >
        <Textarea
          value={varianceNote}
          onChange={(e) => setVarianceNote(e.target.value)}
          placeholder="Reason (min 3 characters)…"
          rows={3}
          autoFocus
        />
        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={() => setVarianceRow(null)}>Cancel</Button>
          <Button
            disabled={!aggregatesReady || varianceNote.trim().length < 3 || upsert.isPending || lock.isPending}
            onClick={() => {
              const r = varianceRow;
              if (!r) return;
              const note = varianceNote.trim();
              setField(r.date, { comment: note });
              setVarianceRow(null);
              doSave(r, note);
            }}
          >
            Save &amp; Lock
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialog>
    </PageShell>
  );
}

const VarianceMoney = ({ value, label, accounted }: { value: ClosedVariance; label: string; accounted?: { recognized: number; held_count: number } }) => (
  <div className="flex flex-col items-end">
  <span
    className={cn("font-mono whitespace-nowrap text-[12px]", value.amount == null ? "text-muted-foreground" : amountToneClass(value.amount))}
    title={`${label}: raw signed balance of closed shifts. Only explicitly accounted amounts affect Wallet Expected.${value.missing ? ` ${value.missing} closed shift(s) without recorded balance.` : ""}`}
  >
    {value.amount == null ? "—" : `${value.amount > 0 ? "+" : ""}${formatNumberSpaces(value.amount)}`}{value.missing ? "*" : ""}
  </span>
    {accounted && <span className="text-[10px] text-muted-foreground whitespace-nowrap" title="Recognized cashier variance included in Wallet Expected once; held exceptions excluded.">Acct {accounted.recognized > 0 ? "+" : ""}{formatNumberSpaces(Number(accounted.recognized))}{accounted.held_count ? ` · Hold ${accounted.held_count}` : ""}</span>}
  </div>
);

const Money = ({ v }: { v: number }) => (
  <span className={cn("font-mono text-[12px]", amountToneClass(v))}>{formatNumberSpaces(v)}</span>
);

const StatusBadge = ({ row }: { row: Row }) => {
  const base = "inline-flex h-6 w-6 items-center justify-center rounded border";
  if (!row.existing) {
    if (!row.hadActivity && row.closedByManager === null) {
      return <span className="text-[10px] text-muted-foreground">—</span>;
    }
    return (
      <span className={cn(base, "border-rose-500/40 text-rose-500")} title="Missing: no Day Closing row for this business date">
        <CircleDashed className="h-3.5 w-3.5" />
      </span>
    );
  }
  if ((row.existing as any).ace_provisional) {
    return (
      <span
        className={cn(base, "border-violet-500/40 text-violet-500")}
        title="Provisional: live ACE figures, the closed ACE period has not arrived yet"
      >
        <CircleDashed className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (!row.existing.locked_at) {
    return (
      <span className={cn(base, "border-amber-500/40 text-amber-500")} title="Not locked: figures entered but not confirmed (OK not pressed)">
        <Unlock className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (row.closedByManager === false) {
    return (
      <span className={cn(base, "border-sky-500/40 text-sky-500")} title="Auto: business day was closed automatically, not by a manager">
        <Bot className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span className={cn(base, "border-border text-muted-foreground")} title={`Locked ${fmtDate(row.existing.locked_at)}`}>
      <Lock className="h-3.5 w-3.5" />
    </span>
  );
};

