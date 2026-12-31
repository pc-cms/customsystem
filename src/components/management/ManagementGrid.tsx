import { dayProps, gridEvents, markScroll, scheduleStatusColors } from "@/components/attendance/schedule-grid";
import { ordered, type ScheduleOrder } from "@/components/attendance/ScheduleTools";
import { attendanceLabel, formatAttendanceHours } from "@/lib/attendance-sources";
/**
 * ManagementGrid — network-wide monthly grid for managers & CCTV.
 *
 * Rows are SLOTS (4 per block by default), not fixed people: the name in a
 * slot is picked from the global roster, so any manager can be assigned to
 * any city for the month (relocation / cover).
 *
 * Rota mode      : cell = shift D / M / N / L (CCTV: city code ARU/MWZ/MBI/DOD).
 * Attendance mode: cell = auto value from the rota, overridable with A / L / S.
 */
import { MGMT_OFFICE_UNIT } from "@/hooks/use-shift-codes";
import React, { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import { CellPicker } from "@/components/grids/CellPicker";
import { useAllShiftCodes, SHIFT_CODES_FROM, sortShiftsByTime } from "@/hooks/use-shift-codes";
import { UNIFIED_SHIFT_COLORS, getShiftColor } from "@/lib/shift-colors";
import { cn } from "@/lib/utils";
import { ROTA_CURRENT_DAY_CELL, ROTA_CURRENT_DAY_HEADER } from "@/lib/rota-current-day";
import {
  CCTV_HOURS,
  CITY_CODES,
  MGMT_SHIFT_HOURS,
  MGMT_SHIFT_LABELS,
  monthBounds,
  useAddManagementSlot,
  useEnsureManagementSlots,
  useManagementAttendance,
  useManagementPeople,
  useManagementRota,
  useManagementSlots,
  useSetManagementAttendance,
  useSetManagementRota,
  useSetSlotPerson,
  type MgmtBlock,
  type MgmtShift,
  type MgmtSlot,
} from "@/hooks/use-management-rota";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHIFTS: MgmtShift[] = ["D", "M", "N", "L"];
const NO_PERSON = "__none__";

type Casino = { id: string; name: string; slug: string | null };

const useAllCasinos = () =>
  useQuery({
    queryKey: ["management-casinos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("casinos").select("id, name, slug").order("name");
      if (error) throw error;
      return (data || []) as Casino[];
    },
    staleTime: 10 * 60_000,
  });

interface Props {
  month: string;
  mode: "rota" | "attendance";
  businessToday: string;
  canEdit: boolean;
  attendanceSource?: "all" | "auto";
  /** Surveillance users may only edit the CCTV block. */
  cctvOnly?: boolean;
  /** Per-block edit check (casino managers edit only their own casino block). */
  canEditBlock?: (block: MgmtBlock, casinoId: string | null) => boolean;
}

/** Actual worked hours typed into an attendance cell ("7", "10.5"). */
export const parseAttHours = (tok: string): string | undefined => {
  const t = tok.trim().replace(",", ".");
  if (!/^[0-9]{1,2}(\.[0-9]{1,2})?$/.test(t)) return undefined;
  const n = Number(t);
  return n > 0 && n <= 24 ? String(n) : undefined;
};
const isHours = (v: string | null | undefined) => !!v && /^[0-9]/.test(v);

export default function ManagementGrid({ order = "default", month, mode, businessToday, canEdit, cctvOnly = false, canEditBlock, attendanceSource = "all" }: Props & { order?: ScheduleOrder }) {
  const blockEditable = (block: MgmtBlock, casinoId: string | null) =>
    canEditBlock ? canEditBlock(block, casinoId) : canEdit && (!cctvOnly || block === "cctv");
  const { data: allCodes = [] } = useAllShiftCodes();
  const useCodes = `${month}-01` >= SHIFT_CODES_FROM;
  /** Management codes: casino blocks use their casino's codes; the Office block (casinoId null) uses the shared Office codes. */
  const mgmtPool = (casinoId: string | null) =>
    !useCodes
      ? []
      : casinoId
        ? allCodes.filter((x) => x.casino_id === casinoId && x.department === "management" && (x.unit ?? null) === null)
        : allCodes.filter((x) => x.department === "management" && x.unit === MGMT_OFFICE_UNIT);
  const mgmtHours = (casinoId: string | null, shift: string) => {
    const c = mgmtPool(casinoId).find((x) => x.code === shift);
    if (c) return c.is_working ? Number(c.hours) : 0;
    return MGMT_SHIFT_HOURS[shift] ?? 8;
  };
  const mgmtLabel = (casinoId: string | null, shift: string) => {
    const c = mgmtPool(casinoId).find((x) => x.code === shift);
    if (c && c.is_working && c.start_time && c.end_time) return `${c.start_time.slice(0, 5)}–${c.end_time.slice(0, 5)} · ${Number(c.hours)}h`;
    return MGMT_SHIFT_LABELS[shift as MgmtShift];
  };
  /** Codes offered in the dropdown: configured codes for the casino / Office, else the legacy D/M/N/L. */
  const shiftsFor = (casinoId: string | null): string[] => {
    const configured = mgmtPool(casinoId);
    if (configured.length) return sortShiftsByTime(configured.map((c) => c.code), configured);
    return SHIFTS;
  };
  const { days } = monthBounds(month);
  const { data: casinos = [] } = useAllCasinos();
  const { data: people = [] } = useManagementPeople();
  const { data: slots = [], isLoading } = useManagementSlots(month);
  const { data: rota = [] } = useManagementRota(month);
  const { data: attendance = [] } = useManagementAttendance(month);

  const ensureSlots = useEnsureManagementSlots();
  const addSlot = useAddManagementSlot();
  const setPerson = useSetSlotPerson();
  const setRota = useSetManagementRota();
  const setAtt = useSetManagementAttendance();

  // Auto-create slots for a fresh month (carrying over last month's people).
  const needsSeed = !isLoading && slots.length === 0 && casinos.length > 0;
  const seedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!needsSeed || ensureSlots.isPending || seedRef.current === month) return;
    seedRef.current = month;
    ensureSlots.mutate({ month, casinoIds: casinos.map((c) => c.id) });
  }, [needsSeed, month, casinos]);

  const dates = useMemo(
    () => Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`),
    [month, days],
  );

  const rotaMap = useMemo(() => {
    const m = new Map<string, { shift: MgmtShift | null; city: string | null }>();
    for (const r of rota) m.set(`${r.slot_id}|${r.date}`, { shift: r.shift, city: r.city_casino_id });
    return m;
  }, [rota]);

  const attMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of attendance) if (a.value) m.set(`${a.slot_id}|${a.date}`, a.value);
    return m;
  }, [attendance]);

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const cityCodeById = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of casinos) m.set(c.id, CITY_CODES[c.slug || ""] || c.name.slice(0, 3).toUpperCase());
    return m;
  }, [casinos]);

  const blocks = useMemo(() => {
    const list: { key: string; label: string; block: MgmtBlock; casinoId: string | null; slots: MgmtSlot[] }[] = [];
    const byKey = (block: MgmtBlock, casinoId: string | null) =>
      slots
        .filter((s) => s.block === block && (s.casino_id ?? null) === casinoId)
        .sort((a, b) => a.slot_index - b.slot_index);
    for (const c of casinos) {
      list.push({ key: `casino-${c.id}`, label: c.name.toUpperCase(), block: "casino", casinoId: c.id, slots: byKey("casino", c.id) });
    }
    list.push({ key: "office", label: "OFFICE", block: "office", casinoId: null, slots: byKey("office", null) });
    list.push({ key: "cctv", label: "CCTV", block: "cctv", casinoId: null, slots: byKey("cctv", null) });
    return list;
  }, [slots, casinos]);

  const usedPersonIds = useMemo(() => new Set(slots.map((s) => s.person_id).filter(Boolean) as string[]), [slots]);

  const rotaRows = (isCctv: boolean, casinoId: string | null = null) =>
    isCctv
      ? [{
          label: "City",
          options: casinos.map((c) => ({
            value: `city:${c.id}`,
            label: cityCodeById.get(c.id) || "?",
            className: "bg-blue-700 text-white",
          })),
        }, {
          label: "Other",
          options: [{ value: "L", label: "L", className: UNIFIED_SHIFT_COLORS.L }],
        }]
      : [{
          label: "Shift",
          options: shiftsFor(casinoId).map((s) => ({
            value: s,
            label: s,
            title: mgmtLabel(casinoId, s),
            className: getShiftColor(s),
          })),
        }];

  const hourOpt = (h: number) => ({ value: String(h), label: formatAttendanceHours(h), title: `${formatAttendanceHours(h)} worked`, className: "bg-muted text-foreground" });
  const attRows = [
    { label: "Status", options: (["A", "L", "S"] as const).map((v) => ({ value: v, label: v, className: scheduleStatusColors[v] })) },
    { label: "Hours", options: Array.from({ length: 12 }, (_, i) => hourOpt(i + 1)) },
    { label: "", options: Array.from({ length: 12 }, (_, i) => hourOpt(i + 13)) },
  ];
  // Two quick digits on the same cell combine into one value (e.g. 1 then 0 = 10h).
  const digitBuf = useRef<{ key: string; text: string; at: number } | null>(null);

  // ---- Keyboard entry (same rules as the other rotas) --------------------
  // Letters type a value straight into the cell, Space moves on, Backspace
  // clears, arrows navigate, paste fills a run of days.
  const focusCell = (from: HTMLElement, dir: "next" | "prev" | "up" | "down") => {
    const td = from.closest("td");
    if (!td) return;
    if (dir === "next" || dir === "prev") {
      const sib = dir === "next" ? td.nextElementSibling : td.previousElementSibling;
      const btn = sib?.querySelector("button") as HTMLElement | null;
      if (btn) return btn.focus();
      if (dir === "next") {
        const nextRow = td.closest("tr")?.nextElementSibling;
        (nextRow?.querySelector("td:nth-child(2) button") as HTMLElement | null)?.focus();
      }
      return;
    }
    const idx = Array.from(td.parentElement!.children).indexOf(td);
    let row = td.closest("tr") as Element | null;
    while (row) {
      row = dir === "down" ? row.nextElementSibling : row.previousElementSibling;
      const btn = row?.children[idx]?.querySelector("button") as HTMLElement | null;
      if (btn) return btn.focus();
      if (!row) return;
    }
  };

  /** Resolve a typed token to a rota value for the given block. */
  const parseToken = (raw: string, isCctv: boolean, current: string | null, casinoId: string | null): string | null | undefined => {
    const key = raw.trim().toUpperCase();
    if (!key) return undefined;
    if (isCctv) {
      if (key === "L") return "L";
      // Exact city code (ARU / MWZ / …) or unique first letter; repeated
      // presses cycle through cities sharing the same letter.
      const exact = casinos.find((c) => (cityCodeById.get(c.id) || "") === key);
      if (exact) return `city:${exact.id}`;
      const matches = casinos.filter(
        (c) => (cityCodeById.get(c.id) || "").startsWith(key) || c.name.toUpperCase().startsWith(key),
      );
      if (!matches.length) return undefined;
      const curId = current?.startsWith("city:") ? current.slice(5) : null;
      const at = matches.findIndex((c) => c.id === curId);
      return `city:${matches[(at + 1) % matches.length].id}`;
    }
    return shiftsFor(casinoId).includes(key) ? key : undefined;
  };

  const applyValue = (slot: MgmtSlot, date: string, v: string | null) => {
    if (mode === "attendance") {
      return setAtt.mutate({ slotId: slot.id, date, value: (v as any) || null, month });
    }
    if (!v) return setRota.mutate({ slotId: slot.id, date, shift: null, cityCasinoId: null, month });
    if (v.startsWith("city:")) {
      return setRota.mutate({ slotId: slot.id, date, shift: "N", cityCasinoId: v.slice(5), month });
    }
    setRota.mutate({ slotId: slot.id, date, shift: v as MgmtShift, cityCasinoId: null, month });
  };

  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    slot: MgmtSlot,
    date: string,
    isCctv: boolean,
    current: string | null,
  ) => {
    const key = e.key;
    const el = e.currentTarget as HTMLElement;
    if (key === " " || e.code === "Space") {
      e.preventDefault();
      focusCell(el, "next");
      return;
    }
    if (key === "Backspace" || key === "Delete") {
      e.preventDefault();
      applyValue(slot, date, null);
      return;
    }
    if (key === "ArrowRight" || key === "Tab") { e.preventDefault(); focusCell(el, "next"); return; }
    if (key === "ArrowLeft") { e.preventDefault(); focusCell(el, "prev"); return; }
    if (key === "ArrowDown") { e.preventDefault(); focusCell(el, "down"); return; }
    if (key === "ArrowUp") { e.preventDefault(); focusCell(el, "up"); return; }
    if (key.length !== 1) return;
    if (mode === "attendance" && /[0-9]/.test(key)) {
      e.preventDefault();
      const cellKey = `${slot.id}|${date}`;
      const prev = digitBuf.current;
      const combined = prev && prev.key === cellKey && Date.now() - prev.at < 900 ? prev.text + key : key;
      const hrs = parseAttHours(combined) ?? parseAttHours(key);
      digitBuf.current = { key: cellKey, text: hrs === combined ? combined : key, at: Date.now() };
      if (hrs) applyValue(slot, date, hrs);
      return;
    }
    const parsed =
      mode === "attendance"
        ? (["A", "L", "S"].includes(key.toUpperCase()) ? key.toUpperCase() : undefined)
        : parseToken(key, isCctv, current, slot.casino_id);
    if (parsed === undefined) return;
    e.preventDefault();
    applyValue(slot, date, parsed);
    focusCell(el, "next");
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLButtonElement>, slot: MgmtSlot, date: string, isCctv: boolean) => {
    e.preventDefault();
    const tokens = e.clipboardData.getData("text").trim().toUpperCase().split(/[\s,;\t]+/).filter(Boolean);
    const startIdx = dates.indexOf(date);
    if (startIdx < 0) return;
    tokens.forEach((tok, i) => {
      const d = dates[startIdx + i];
      if (!d) return;
      const v =
        mode === "attendance"
          ? (["A", "L", "S"].includes(tok) ? tok : ["-", "·", "."].includes(tok) ? null : parseAttHours(tok))
          : ["-", "·", "."].includes(tok)
            ? null
            : parseToken(tok, isCctv, null, slot.casino_id);
      if (v === undefined) return;
      applyValue(slot, d, v);
    });
  };

  const cellFor = (slot: MgmtSlot, date: string, isCctv: boolean) => {
    const r = rotaMap.get(`${slot.id}|${date}`);
    const editable = blockEditable(slot.block, slot.casino_id) && !!slot.person_id;

    if (mode === "rota") {
      const value = r?.city ? `city:${r.city}` : r?.shift || null;
      const display = r?.city ? cityCodeById.get(r.city) || "?" : r?.shift || "·";
      const cls = r?.city
        ? "bg-blue-700 text-white font-bold"
        : r?.shift
          ? getShiftColor(r.shift)
          : "text-muted-foreground/40";
      return (
        <CellPicker
          value={value}
          display={display}
          disabled={!editable}
          rows={rotaRows(isCctv, slot.casino_id)}
          title={r?.shift ? mgmtLabel(slot.casino_id, r.shift) : undefined}
          cellClassName={`w-full h-6 rounded text-[10px] font-mono focus:outline-none focus:ring-1 focus:ring-primary ${cls} ${editable ? "hover:ring-1 hover:ring-primary" : ""}`}
          onSelect={(v) => applyValue(slot, date, v)}
          onKeyDown={(e) => editable && handleKeyDown(e, slot, date, isCctv, value)}
          onPaste={(e) => editable && handlePaste(e, slot, date, isCctv)}
        />
      );
    }

    // Attendance: auto from rota unless manually overridden.
    const manual = attMap.get(`${slot.id}|${date}`);
    const worked = !!r && (!!r.city || (r.shift && r.shift !== "L"));
    const auto = worked ? (isCctv ? String(CCTV_HOURS) : String(mgmtHours(slot.casino_id, r!.shift || "D"))) : "";
    if (attendanceSource === "auto") {
      return <span className="inline-flex h-6 w-full items-center justify-center font-mono text-[10px]">
        {!manual && auto ? attendanceLabel(auto) : ""}
      </span>;
    }
    const display = attendanceLabel(manual || auto || "");
    const cls = manual
      ? isHours(manual) ? "bg-primary/20 text-foreground font-bold" : scheduleStatusColors[manual]
      : worked
        ? "bg-muted/60 text-foreground"
        : "text-muted-foreground/40";
    return (
      <CellPicker
        value={manual || null}
        display={display}
        disabled={!editable}
        rows={attRows}
        title={manual ? (isHours(manual) ? `${attendanceLabel(manual)} worked (manual)` : undefined) : worked ? `${attendanceLabel(auto)} (auto from plan)` : undefined}
        cellClassName={`w-full h-6 rounded text-[10px] font-mono focus:outline-none focus:ring-1 focus:ring-primary ${cls} ${editable ? "hover:ring-1 hover:ring-primary" : ""}`}
        onSelect={(v) => applyValue(slot, date, v)}
        onKeyDown={(e) => editable && handleKeyDown(e, slot, date, isCctv, manual || null)}
        onPaste={(e) => editable && handlePaste(e, slot, date, isCctv)}
      />
    );
  };

  const totalsFor = (slot: MgmtSlot, isCctv: boolean) => {
    let days = 0;
    let hours = 0;
    let manualHours = 0;
    let manualDays = 0;
    const cities = new Map<string, number>();
    const shifts = new Map<string, number>();
    for (const date of dates) {
      const manual = attMap.get(`${slot.id}|${date}`);
      if (mode === "attendance" && manual) {
        if (attendanceSource === "all" && isHours(manual)) { days++; hours += Number(manual); manualHours += Number(manual); manualDays++; }
        continue;
      }
      const r = rotaMap.get(`${slot.id}|${date}`);
      if (!r) continue;
      if (r.city) {
        days++;
        hours += CCTV_HOURS;
        cities.set(r.city, (cities.get(r.city) || 0) + 1);
      } else if (r.shift && r.shift !== "L") {
        days++;
        hours += mgmtHours(slot.casino_id, r.shift);
        shifts.set(r.shift, (shifts.get(r.shift) || 0) + 1);
      }
    }
    const cityText = isCctv
      ? [...cities.entries()].map(([id, n]) => `${cityCodeById.get(id)} ${n}`).join(" · ")
      : "";
    const formula = [
      ...[...shifts.entries()].map(([c, n]) => `${c} ${n}×${mgmtHours(slot.casino_id, c)}h`),
      ...(manualDays ? [`actual ${manualDays}d ${manualHours}h`] : []),
    ].join(" + ");
    return { days, hours, cityText, shifts, formula };
  };

  if (isLoading) return <div className="p-4 text-sm text-muted-foreground">Loading…</div>;

  return (
    <div onScroll={markScroll} className="schedule-panel print-target overflow-x-auto border border-border rounded-lg">
      <table {...gridEvents} data-mode={mode} data-next-month={mode === "attendance" && month > businessToday.slice(0, 7) || undefined} className="w-full border-collapse text-[11px]">
        <thead className="sticky top-0 z-10 bg-card">
          <tr>
            <th className="sticky left-0 z-20 bg-card border-b border-r border-border px-2 py-1 text-left font-semibold min-w-[160px]">
              Employee
            </th>
            {mode === "attendance" && <th className="schedule-hours">Hours</th>}
            {dates.map((d) => {
              const dt = new Date(d + "T12:00:00Z");
              const dow = WEEKDAYS[dt.getUTCDay()];
              const weekend = dt.getUTCDay() === 0 || dt.getUTCDay() === 6;
              const isToday = d === businessToday;
              return (
                <th key={d} {...dayProps(month, Number(d.slice(-2)))} className={cn("border-b border-border px-0.5 py-1 font-mono font-normal min-w-[30px]", isToday ? ROTA_CURRENT_DAY_HEADER : weekend && "bg-muted/40")}>
                  <div className="text-[11px] text-muted-foreground">{dow}</div>
                  <div className="text-xs font-bold">{Number(d.slice(-2))}</div>
                </th>
              );
            })}
            <th className="border-b border-l border-border bg-muted px-2 py-1 text-right font-semibold min-w-[110px]">Details</th>
            {mode === "rota" && <th className="schedule-hours" title="Planned hours (forecast)">Hours</th>}
          </tr>
        </thead>
        <tbody>
          {blocks.map((b) => {
            const isCctv = b.block === "cctv";
            const roster = people.filter((p) => (isCctv ? p.kind === "cctv" : p.kind === "manager"));
            return (
              <React.Fragment key={b.key}>
                <tr className="bg-primary/10">
                  <td
                    colSpan={dates.length + 3}
                    className="sticky left-0 border-y border-border px-2 py-1 text-[10px] font-bold tracking-wider uppercase"
                  >
                    {b.label}
                    {blockEditable(b.block, b.casinoId) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-5 ml-2 px-1.5 text-[10px]"
                        onClick={() =>
                          addSlot.mutate({
                            block: b.block,
                            casinoId: b.casinoId,
                            month,
                            nextIndex: (b.slots.at(-1)?.slot_index ?? 0) + 1,
                          })
                        }
                      >
                        <Plus className="w-3 h-3 mr-0.5" /> Slot
                      </Button>
                    )}
                  </td>
                </tr>
                {ordered(b.slots, order, slot => peopleById.get(slot.person_id || "")?.name || "").map((slot) => {
                  const person = slot.person_id ? peopleById.get(slot.person_id) : null;
                  const t = totalsFor(slot, isCctv);
                  const slotEditable = blockEditable(slot.block, slot.casino_id);
                  return (
                    <tr key={slot.id} className="hover:bg-muted/30">
                      <td className="sticky left-0 z-10 bg-card border-b border-r border-border px-1 py-0.5">
                        <Select
                          value={slot.person_id || NO_PERSON}
                          disabled={!slotEditable}
                          onValueChange={(v) =>
                            setPerson.mutate({ slotId: slot.id, personId: v === NO_PERSON ? null : v, month })
                          }
                        >
                          <SelectTrigger className="h-6 text-[11px] border-none shadow-none focus:ring-0 px-1">
                            <SelectValue placeholder="— select —" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NO_PERSON}>— empty —</SelectItem>
                            {roster.map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.name}
                                {usedPersonIds.has(p.id) && p.id !== slot.person_id ? " •" : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                      {mode === "attendance" && <td className="schedule-hours font-mono text-primary font-bold">{person ? formatAttendanceHours(t.hours) : ""}</td>}
                      {dates.map((d) => {
                        const dt = new Date(d + "T12:00:00Z");
                        const weekend = dt.getUTCDay() === 0 || dt.getUTCDay() === 6;
                        const isToday = d === businessToday;
                        return (
                          <td key={d} {...dayProps(month, Number(d.slice(-2)))} className={cn("border-b border-border p-0.5", isToday ? ROTA_CURRENT_DAY_CELL : weekend && "bg-muted/20")}>
                            {person ? cellFor(slot, d, isCctv) : <div className="h-6" />}
                          </td>
                        );
                      })}
                      <td className="border-b border-l border-border bg-muted/30 px-2 py-0.5 text-right font-mono text-[11px] whitespace-nowrap">
                        {person ? (
                          <div title={t.formula ? `${t.formula} = ${t.hours}h` : undefined}>
                            <span className="font-bold">{t.days}d</span>{" "}
                            {!isCctv && t.shifts.size > 0 && <div className="flex justify-end gap-0.5 pt-0.5">{[...t.shifts.entries()].map(([code, count]) => <span key={code} className={`inline-flex items-center justify-center rounded px-1 font-mono text-[10px] ${getShiftColor(code)}`}>{code} {count}</span>)}</div>}
                            {t.cityText && <div className="text-[9px] text-muted-foreground">{t.cityText}</div>}
                          </div>
                        ) : (
                          <span className="text-muted-foreground/40">·</span>
                        )}
                      </td>
                      {mode === "rota" && <td className="schedule-hours font-mono text-primary font-bold">{person ? formatAttendanceHours(t.hours) : ""}</td>}
                    </tr>
                  );
                })}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
