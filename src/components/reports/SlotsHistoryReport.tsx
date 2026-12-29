import {useDayShiftManagers} from "@/hooks/use-manager-ranking";
import {formatDayManagers} from "@/lib/manager-ranking";
import { StatStrip, statsTableClass, statsTotalClass } from "@/components/reports/StatStrip";
/**
 * SlotsHistoryReport — read-only Slots cage shift history over an arbitrary
 * business-day range. Columns mirror the Live Game report layout:
 * Business Day / Closed / Drop / Net Win / Cashdesk / Card Balance /
 * Card Miss / Balance / Print — with a TOTAL row in the table header.
 *
 * Drop falls back to the manual cage entry (`manual_drop_slots`) when the day
 * closing has no figure.
 *
 * Net Win, Cashdesk and Card Balance come from the day closing
 * (`fin_day_closing.net_win` / `cashdesk_win` / `players_card_balance`, entered
 * in Close Day). When a figure is missing it can be backfilled inline, which
 * writes into the day closing row — never into the cashier shift.
 */
import { useMemo, useState } from "react";
import { Printer, Check } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { formatMoneyFull } from "@/lib/format-money";
import { fmtDate } from "@/lib/format-date";
import { useCageSlotsHistory } from "@/hooks/use-cage-slots";
import { useSearchParams } from "react-router-dom";
import PrintSlotsShiftDialog from "@/components/cage-slots/PrintSlotsShiftDialog";

import {
  DataTable, DTHead, DTBody, DTRow, DTHeader, DTCell,
} from "@/components/ui/data-table";
import { MoneyCell } from "@/components/ui/money-cell";
import { useMoneyMode } from "@/components/ui/data-table-toolbar";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

type SortKey = "business_date" | "drop" | "netWin" | "cdr" | "cardBalance" | "miss" | "balance";
type SortDir = "asc" | "desc";

const eatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", {
    timeZone: "Africa/Dar_es_Salaam", hour: "2-digit", minute: "2-digit", hour12: false,
  });

/** Inline-editable money cell (same interaction as Drop Slots in Reports → Total). */
const EditableMoney = ({
  value, canEdit, mode, onSave,
}: { value: number; canEdit: boolean; mode: any; onSave: (v: number) => void }) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value || ""));
  if (!canEdit) return <MoneyCell value={value || null} mode={mode} empty="·" />;
  if (!editing) {
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setDraft(String(value || "")); setEditing(true); }}
        className="hover:bg-muted/50 rounded px-1.5 py-0.5 -my-0.5 transition-colors"
      >
        {value ? <MoneyCell value={value} mode={mode} /> : <span className="text-muted-foreground/50">+ add</span>}
      </button>
    );
  }
  const save = () => { onSave(Number(draft) || 0); setEditing(false); };
  return (
    <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <NumberInput
        decimals={0} value={draft === "" ? null : draft} autoFocus
        onValueChange={(v) => setDraft(v == null ? "" : String(v))} onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(false); }}
        className="h-7 w-28 text-right font-mono text-xs"
      />
      <Check className="w-3 h-3 text-muted-foreground" />
    </span>
  );
};

const SlotsHistoryReport = ({ from, to, embedded = false }: { from: string; to: string; embedded?: boolean }) => {
  const { data: allShifts = [], isLoading } = useCageSlotsHistory(2000);
  const [mode, MoneyToggle] = useMoneyMode("slots-history-report");
  const { roles, casinoId } = useAuth() as any;
  const showRoster = embedded && roles.some((role:string)=>['super_admin','manager','finance_manager','general_manager','boss','shift_manager'].includes(role));
  const roster = useDayShiftManagers(showRoster?casinoId:null,from,to);
  const qc = useQueryClient();
  const canEdit = roles.includes("super_admin") || roles.includes("manager") ||
                  roles.includes("shift_manager") || roles.includes("finance_manager");

  const financeEdit = roles.includes("super_admin") || roles.includes("finance_manager");
  const managerFill = !financeEdit && roles.includes("manager") && !roles.includes("shift_manager");
  const { data: fillDays = [] } = useQuery<string[]>({
    queryKey: ["slots-report-day-closings", casinoId, "eligible", roles],
    enabled: !!casinoId && managerFill,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("cms_slots_fill_days", { p_site: casinoId });
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 60000,
  });
  const canFill = (day: string) => financeEdit || (managerFill && fillDays.includes(day));

  // Source of truth for Net Win / CashDesk Win / Card Balance: Close Day.
  const { data: closings = [] } = useQuery({
    queryKey: ["slots-report-day-closings", casinoId, from, to],
    queryFn: async () => {
      if (!casinoId || !from || !to) return [];
      const { data, error } = await supabase
        .from("fin_day_closing")
        .select("business_date, cashdesk_win, net_win, drop_slots, players_card_balance, slots_result")
        .eq("casino_id", casinoId)
        .gte("business_date", from)
        .lte("business_date", to)
        .order("business_date", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return data || [];
    },
    enabled: !!casinoId,
  });

  /** business_date -> Close Day figures. Presence of the row locks the cells. */
  const closingByDate = useMemo(() => {
    const m = new Map<string, { cashdesk: number; netWin: number; result: number; drop: number; cardBalance: number }>();
    (closings as any[]).forEach((r) => {
      m.set(r.business_date, {
        cashdesk: Number(r.cashdesk_win || 0),
        netWin: Number(r.net_win || 0),
        result: Number(r.slots_result || 0),
        drop: Number(r.drop_slots || 0),
        cardBalance: Number(r.players_card_balance || 0),
      });
    });
    return m;
  }, [closings]);

  const shifts = useMemo(() => {
    return allShifts.filter((s: any) => {
      if (s.status !== "closed" && s.status !== "reviewed") return false;
      const d = s.business_date;
      return d >= from && d <= to;
    });
  }, [allShifts, from, to]);

  const [printShiftId, setPrintShiftId] = useState<string | null>(null);
  // `?print=<shiftId>` is set right after a slots shift is closed: the print
  // pack opens automatically and cannot be dismissed without printing.
  const [searchParams, setSearchParams] = useSearchParams();
  const mandatoryPrintId = searchParams.get("print");
  
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "business_date", dir: "desc" });

  /**
   * Rows = union of business days that have a real closed cashier shift AND
   * business days that only exist as a Close Day row (historical/ACE-backfilled
   * days from before the cage module was used). No fake shift is created:
   * shift-only columns stay blank and read-only on Close-Day-only rows.
   */
  const rows = useMemo(() => {
    const shiftByDate = new Map<string, any>();
    shifts.forEach((s: any) => {
      if (!shiftByDate.has(s.business_date)) shiftByDate.set(s.business_date, s);
    });
    const dates = new Set<string>([...shiftByDate.keys(), ...closingByDate.keys()]);

    return [...dates].map((date) => {
      const s = shiftByDate.get(date) || null;
      const c = closingByDate.get(date);
      const netWin = c ? c.netWin : 0;
      const cdr = c ? c.cashdesk : 0;
      const cardBalance = c ? c.cardBalance : 0;
      return {
        key: s ? s.id : `closing-${date}`,
        date,
        s,
        hasShift: !!s,
        // Drop: ACE Collector / Close Day figure wins over the manual cage entry.
        drop: c && c.drop !== 0 ? c.drop : Number(s?.manual_drop_slots || 0),
        dropLocked: !!c && c.drop !== 0,
        // Net Win / Cashdesk / Card Balance come ONLY from Close Day.
        netWin,
        cdr,
        cardBalance,
        // A figure entered at Close Day is read-only; a zero (day closed without
        // figures, or no closing at all) can still be filled in manually.
        netWinLocked: netWin !== 0 || (managerFill && !!c?.result),
        cdrLocked: cdr !== 0,
        cardBalanceLocked: cardBalance !== 0,
        miss: Number(s?.cards_miss || 0),
        balance: Number(s?.balance || 0),
      };
    });
  }, [shifts, closingByDate, managerFill]);



  const totals = useMemo(() => {
    const t = rows.reduce((a, r) => ({
      drop: a.drop + r.drop,
      netWin: a.netWin + r.netWin,
      cdr: a.cdr + r.cdr,
      cardBalance: a.cardBalance + r.cardBalance,
      miss: a.miss + r.miss,
      balance: a.balance + r.balance,
    }), { drop: 0, netWin: 0, cdr: 0, cardBalance: 0, miss: 0, balance: 0 });
    return {
      ...t,
      shifts: rows.filter((r) => r.hasShift).length,
      avgDrop: rows.length ? t.drop / rows.length : 0,
      // Final Day Closings CashDesk Win already includes Out − In.
      // Net Win remains a separate displayed figure, not the Hold numerator.
      hold: t.drop > 0 ? (t.cdr / t.drop) * 100 : null,
    };
  }, [rows]);

  const sorted = useMemo(() => {
    const arr = [...rows];
    const get = (r: typeof rows[number]): number | string =>
      sort.key === "business_date" ? r.date : (r as any)[sort.key];
    arr.sort((a, b) => {
      const va = get(a); const vb = get(b);
      if (typeof va === "number" && typeof vb === "number") return sort.dir === "asc" ? va - vb : vb - va;
      return sort.dir === "asc"
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
    return arr;
  }, [rows, sort]);

  const toggleSort = (k: SortKey) =>
    setSort(s => (s.key === k ? { key: k, dir: s.dir === "asc" ? "desc" : "asc" } : { key: k, dir: "desc" }));
  const sortArrow = (k: SortKey) => sort.key === k ? (sort.dir === "asc" ? " ↑" : " ↓") : "";

  const signCls = (n: number) => n > 0 ? "cms-amount-positive" : n < 0 ? "cms-amount-negative" : "";
  const fmtHold = (v: number | null) => v == null ? "—" : `${v.toFixed(1)}%`;

  const updateField = useMutation({
    mutationFn: async ({ id, field, value }: { id: string; field: string; value: number }) => {
      const { error } = await supabase
        .from("cage_slots_shifts")
        .update({ [field]: value } as any)
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cage-slots-history"] });
      qc.invalidateQueries({ queryKey: ["reports-total"] });
      toast.success("Updated");
    },
    onError: (e: any) => toast.error(e.message || "Failed to update"),
  });

  /**
   * Manual backfill for days that were never closed via Close Day.
   * Creates (or updates) the fin_day_closing row for that business date.
   * Once a Close Day row exists the cells become read-only.
   */
  const updateClosingField = useMutation({
    mutationFn: async ({ date, field, value }: { date: string; field: "net_win" | "cashdesk_win" | "players_card_balance"; value: number }) => {
      if (!financeEdit) {
        if (!canFill(date)) throw new Error("This day is read-only");
        const { error } = await (supabase as any).rpc("cms_slots_fill", {
          p_site: casinoId, p_day: date, p_field: field, p_value: value,
        });
        if (error) throw error;
        return;
      }
      // Canonical rule: Slots Result = system result (net_win).
      // CashDesk Win is a separate metric and never touches slots_result.
      const patch: Record<string, unknown> = { casino_id: casinoId, business_date: date, [field]: value };
      if (field === "net_win") patch.slots_result = value;

      const { error } = await supabase
        .from("fin_day_closing")
        .upsert(patch as any, { onConflict: "casino_id,business_date" });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["slots-report-day-closings"] });
      qc.invalidateQueries({ queryKey: ["reports-total"] });
      qc.invalidateQueries({ queryKey: ["cage-slots-history"] });
      toast.success("Updated");
    },
    onError: (e: any) => toast.error(e.message || "Failed to update"),
  });

  return (
    <div className="space-y-3">
      <StatStrip items={[
        { label: "Shifts", value: String(totals.shifts) },
        { label: "AVG Drop", value: formatMoneyFull(totals.avgDrop) },
        { label: "Drop", value: formatMoneyFull(totals.drop) },
        { label: "Net Win", value: formatMoneyFull(totals.netWin), cls: signCls(totals.netWin) },
        { label: "Hold", value: fmtHold(totals.hold) },
      ]} />

      {!embedded && (
        <div className="flex items-center justify-end">
          <MoneyToggle />
        </div>
      )}

      <DataTable className={statsTableClass}>
        <DTHead>
          <DTRow>
            <DTHeader type="date" className="cursor-pointer select-none" onClick={() => toggleSort("business_date")}>
              Business Day{sortArrow("business_date")}
            </DTHeader>{showRoster && <DTHeader>Manager on shift</DTHeader>}
            <DTHeader type="time">Closed</DTHeader>
            <DTHeader type="money" className="cursor-pointer select-none" onClick={() => toggleSort("drop")}>Drop{sortArrow("drop")}</DTHeader>
            <DTHeader type="money" className="cursor-pointer select-none" onClick={() => toggleSort("netWin")}>Net Win{sortArrow("netWin")}</DTHeader>
            <DTHeader type="money" className="cursor-pointer select-none" onClick={() => toggleSort("cdr")} title="CashDesk Win — physical slots cash from Close Day. Flows into Wallets / Expected.">CashDesk Win{sortArrow("cdr")}</DTHeader>
            <DTHeader type="money" className="cursor-pointer select-none" onClick={() => toggleSort("cardBalance")} title="Card Balance — client money held on player cards, from Close Day.">Card Balance{sortArrow("cardBalance")}</DTHeader>
            <DTHeader type="money" className="cursor-pointer select-none" onClick={() => toggleSort("miss")}>Card Miss{sortArrow("miss")}</DTHeader>
            <DTHeader type="money" className="cursor-pointer select-none" onClick={() => toggleSort("balance")}>Balance{sortArrow("balance")}</DTHeader>
            <DTHeader type="actions" />
          </DTRow>
          {sorted.length > 0 && (
            <DTRow className={`${statsTotalClass} [&_th]:text-foreground`}>
              <DTHeader type="date" className="!text-muted-foreground !text-[10px] !uppercase !tracking-[0.08em]">Total</DTHeader>{showRoster && <DTHeader/>}
              <DTHeader type="time" />
              <DTHeader type="money"><MoneyCell value={totals.drop} mode={mode} /></DTHeader>
              <DTHeader type="money"><MoneyCell value={totals.netWin} mode={mode} signed /></DTHeader>
              <DTHeader type="money"><MoneyCell value={totals.cdr} mode={mode} signed /></DTHeader>
              <DTHeader type="money"><MoneyCell value={totals.cardBalance} mode={mode} signed /></DTHeader>
              <DTHeader type="money"><MoneyCell value={totals.miss} mode={mode} signed /></DTHeader>
              <DTHeader type="money"><MoneyCell value={totals.balance} mode={mode} signed /></DTHeader>
              <DTHeader type="actions" />
            </DTRow>
          )}
        </DTHead>
        <DTBody>
          {isLoading && (
            <DTRow><DTCell colSpan={9+Number(showRoster)} className="text-center text-muted-foreground py-4">Loading…</DTCell></DTRow>
          )}
          {!isLoading && sorted.length === 0 && (
            <DTRow><DTCell colSpan={9+Number(showRoster)} className="text-center text-muted-foreground py-4">No slots data in range</DTCell></DTRow>
          )}
          {sorted.map(({ key, date, s, hasShift, drop, dropLocked, netWin, cdr, cardBalance, miss, balance, netWinLocked, cdrLocked, cardBalanceLocked }) => {
            return (
              <DTRow key={key}>
                  <DTCell type="date">{fmtDate(date)}</DTCell>{showRoster && <DTCell className="whitespace-nowrap">{roster.isError?"Unavailable":roster.isLoading?"…":formatDayManagers(roster.data?.get(date))||"—"}</DTCell>}
                  <DTCell type="time" className="text-muted-foreground font-mono">
                    {s?.closed_at ? eatTime(s.closed_at) : "—"}
                  </DTCell>
                  <DTCell type="money" title={dropLocked ? "From Close Day / ACE Collector" : undefined}>
                    <EditableMoney
                      value={drop} canEdit={canEdit && hasShift && !dropLocked} mode={mode}
                      onSave={(v) => updateField.mutate({ id: s.id, field: "manual_drop_slots", value: v })}
                    />
                  </DTCell>

                  <DTCell type="money" title={netWinLocked ? "From Close Day" : undefined}>
                    <EditableMoney
                      value={netWin} canEdit={canFill(date) && hasShift && !netWinLocked} mode={mode}
                      onSave={(v) => updateClosingField.mutate({ date, field: "net_win", value: v })}
                    />
                  </DTCell>
                  <DTCell type="money" title={cdrLocked ? "From Close Day" : undefined}>
                    <EditableMoney
                      value={cdr} canEdit={canFill(date) && hasShift && !cdrLocked} mode={mode}
                      onSave={(v) => updateClosingField.mutate({ date, field: "cashdesk_win", value: v })}
                    />
                  </DTCell>
                  <DTCell type="money" title={cardBalanceLocked ? "From Close Day" : undefined}>
                    <EditableMoney
                      value={cardBalance} canEdit={canFill(date) && hasShift && !cardBalanceLocked} mode={mode}
                      onSave={(v) => updateClosingField.mutate({ date, field: "players_card_balance", value: v })}
                    />
                  </DTCell>
                  {/* Shift-only columns stay blank on Close-Day-only history rows. */}
                  <DTCell type="money">
                    {hasShift
                      ? <MoneyCell value={miss || null} mode={mode} empty="·" className={miss < 0 ? "cms-amount-negative" : ""} />
                      : <span className="text-muted-foreground">—</span>}
                  </DTCell>
                  <DTCell type="money">
                    {hasShift
                      ? <MoneyCell value={balance} mode={mode} signed />
                      : <span className="text-muted-foreground">—</span>}
                  </DTCell>
                  <DTCell type="actions">
                    {hasShift && (
                      <Button variant="ghost" size="sm" onClick={() => setPrintShiftId(s.id)} className="gap-1 h-7">
                        <Printer className="w-3.5 h-3.5" /> Print
                      </Button>
                    )}
                  </DTCell>
              </DTRow>
            );
          })}


        </DTBody>
      </DataTable>

      {mandatoryPrintId && (
        <PrintSlotsShiftDialog
          open
          mandatory
          shiftId={mandatoryPrintId}
          onClose={() => {
            const next = new URLSearchParams(searchParams);
            next.delete("print");
            setSearchParams(next, { replace: true });
          }}
        />
      )}
      {printShiftId && (
        <PrintSlotsShiftDialog open shiftId={printShiftId} onClose={() => setPrintShiftId(null)} />
      )}
    </div>
  );
};

export default SlotsHistoryReport;
