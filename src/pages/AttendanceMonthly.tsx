import {useListValue} from "@/components/hr/list-memory";
import {isHrOperator} from "@/lib/hr-access";
import {staffUiAtSite} from "@/components/hr/aruDirectory";
import {useQuery} from "@tanstack/react-query";
import {HrMonth} from "@/components/hr/HrMonth";
import {peopleRpc} from "@/components/people/people-api";
import {checkSheetImport,todayEAT} from "@/components/hr/month";
import { useModuleWrite } from "@/hooks/use-module-permissions";
/**
 * Attendance — single big grid (employees × days of month).
 * Cells show hours (number) or code (A=absent). Holiday columns highlighted
 * with their pay multiplier. Right-side columns aggregate totals.
 */
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Sparkles, Trash2 } from "lucide-react";
import { PageShell, PageSection } from "@/components/layout/PageShell";
import { scheduleAction } from "@/components/schedule/ScheduleControls";
import { AttendanceLegend, AttendanceSourceFilters, AttendanceSourceStatus, ScheduleToolbar, DeviceAttendanceCell } from "@/components/attendance/AttendanceToolbar";
import ShiftCodesDialog from "@/components/shifts/ShiftCodesDialog";
import { useAttendanceSources } from "@/hooks/use-attendance-sources";
import { attendanceDate, attendanceDayKey, decemberAttendanceBasis, decemberAttendanceRows, matchesAttendanceSource, type AttendanceSource } from "@/lib/attendance-sources";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import {
  useMonthlyAttendance, useHolidays, useUpsertHoliday, useDeleteHoliday, useSetAttendanceHours, useSetAttendanceCode,
  type MonthlyAttendanceRow,
} from "@/hooks/use-attendance-monthly";
import { buildDisplayNames, splitFullName } from "@/lib/display-name";
import { useCasino } from "@/lib/casino-context";
import { downloadXlsx } from "@/lib/excel-export";
import AttendanceImportDialog from "@/components/attendance/AttendanceImportDialog";
import { UNITS, DEPT_LABEL, unitKeyOf } from "@/lib/staff-units";

/** Mirrors DB employee_unit_key(department, position, is_pit_boss). */
const unitOf = (r: MonthlyAttendanceRow): string => unitKeyOf(r.department, r.job_position, r.is_pit_boss);
const UNIT_FILTERS = UNITS;
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const WEEKDAYS = ["Su","Mo","Tu","We","Th","Fr","Sa"];

const fmtNum = (n: number) =>
  Number.isInteger(n) ? String(n) : n.toFixed(1);

const firstName = (full: string | null | undefined) =>
  (full ?? "").trim().split(/\s+/)[0] || (full ?? "");

const today = () => new Date(todayEAT()+"T12:00:00");
const monthFirst = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;

const validSheet=(raw:string,manual:boolean)=>{
 const v=raw.trim().toUpperCase();
 return /^\d+(?:\.\d+)?$/.test(v)?Number(v)<=24:!manual&&/^(?:A|SP|(?:\d+(?:\.\d+)?)?[SL])?$/.test(v)&&!(parseFloat(v)>24);
};
const AttendanceMonthly = () => {
  const { roles,user,casinoId } = useAuth();
  const { activeCasino } = useCasino();
  const aru=!!casinoId&&casinoId===activeCasino?.id&&activeCasino.code==="ARU";
  const canEdit = useModuleWrite("staff_master");

  const profileParams = staffUiAtSite(activeCasino,casinoId) ? new URLSearchParams(location.search) : null;
  const profileEmployee = profileParams?.get("employee");
  const [cursor, setCursor] = useListValue<Date>(profileEmployee ? null : "monthly.cursor", () => {
    const month=profileParams?.get("month");
    if(profileEmployee && month && /^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return new Date(month+"-01T12:00:00");
    const d = aru?today():new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const monthStr = monthFirst(cursor);
  const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const { data: postedRows = [], isLoading, isError, isFetching:rotaFetching, isFetchedAfterMount:rotaFetched, refetch:refreshRota } = useMonthlyAttendance(monthStr);
  const { data: holidays = [] } = useHolidays(monthStr);
  const setHours = useSetAttendanceHours();
  const setCode = useSetAttendanceCode();
  const [sheet,showSheet]=useListValue(profileEmployee ? null : "monthly.sheet", false);
  const [exportNotice,setExportNotice]=useState("");
  const [editCell,setEditCell]=useState<{cell:MonthlyAttendanceRow;value:string}|null>(null);
  const site=activeCasino?.id;
  const monthEligible=staffUiAtSite(activeCasino,casinoId)&&isHrOperator(roles);
  const capable=useQuery({queryKey:["hr-enabled",site,roles,user?.id],enabled:monthEligible&&!!site,gcTime:0,queryFn:()=>peopleRpc<{staff_actual?:boolean}>("cms_people_capabilities",{p_casino:site}),retry:false});
  const ready=monthEligible&&!!site&&!capable.isError&&capable.data?.staff_actual;
  const [source, setSource] = useListValue<AttendanceSource>(profileEmployee ? null : "monthly.source", "all");
  const sources = useAttendanceSources(monthStr, source);
  const december = monthStr === "2026-12-01";
  const rows = useMemo(() => december ? decemberAttendanceRows(postedRows, aru, sources.checkInDays) : postedRows,
    [december, postedRows, aru, sources.checkInDays]);
  const dateForDay = (day: number) => attendanceDate(monthStr.slice(0, 7), day);
  const getDevice = (employeeId: string, day: number) =>
    decemberAttendanceBasis(dateForDay(day), aru) === "rota" ? undefined :
      sources.deviceDays.get(attendanceDayKey(employeeId, dateForDay(day)));
  const getActual = (employeeId: string, day: number) =>
    decemberAttendanceBasis(dateForDay(day), aru) === "checkin" && source !== "device" ?
      sources.checkInDays.get(attendanceDayKey(employeeId, dateForDay(day))) : getDevice(employeeId, day);

  const [holidayOpen, setHolidayOpen] = useState(false);

  const [unitFilter, setUnitFilter] = useListValue<string>(profileEmployee ? null : "monthly.unitFilter", "all");

  // Group rows by employee
  const allEmployees = useMemo(() => {
    const map = new Map<string, { meta: MonthlyAttendanceRow; byDay: Map<number, MonthlyAttendanceRow> }>();
    for (const r of rows) {
      const day = Number(r.d.slice(8, 10));
      if (!map.has(r.employee_id)) map.set(r.employee_id, { meta: r, byDay: new Map() });
      map.get(r.employee_id)!.byDay.set(day, r);
    }
    return Array.from(map.values());
  }, [rows]);
  const employees = useMemo(
    () => allEmployees.filter(person => (unitFilter === "all" || unitOf(person.meta) === unitFilter)
      && (source === "all" || Array.from(person.byDay, ([day, row]) =>
        matchesAttendanceSource(source, getDevice(person.meta.employee_id, day), row)).some(Boolean))),
    [allEmployees, unitFilter, source, sources.deviceDays, monthStr],
  );

  const grouped = useMemo(() => {
    const by: Record<string, typeof employees> = {};
    for (const e of employees) (by[unitOf(e.meta)] ||= []).push(e);
    for (const k of Object.keys(by)) by[k].sort((a, b) => a.meta.full_name.localeCompare(b.meta.full_name));
    return by;
  }, [employees]);

  // Display the FULL name as stored; disambiguate only when full_names collide.
  const displayNameMap = useMemo(() => {
    const inputs = employees.map((e) => {
      const split = splitFullName(e.meta.full_name);
      const fullDisplay = (e.meta.full_name && String(e.meta.full_name).trim()) || split.first;
      return { id: e.meta.employee_id, first: fullDisplay, last: split.last };
    });
    return buildDisplayNames(inputs);
  }, [employees]);
  const displayName = (e: { meta: MonthlyAttendanceRow }) =>
    displayNameMap.get(e.meta.employee_id) || (e.meta.full_name || firstName(e.meta.full_name));

  const holidayByDay = useMemo(() => {
    const m = new Map<number, { name: string; multiplier: number; id: string }>();
    for (const h of holidays) m.set(Number(h.date.slice(8, 10)), { name: h.name, multiplier: h.multiplier, id: h.id });
    return m;
  }, [holidays]);

  // Per-employee totals memoized against `rows` — without this every keystroke
  // (or click) re-runs the totals math for every employee × every day.
  const totalsByEmployee = useMemo(() => {
    const out = new Map<string, { hours: number; dWorked: number; leave: number; holH: number; otH: number }>();
    for (const e of employees) {
      let hours = 0, dWorked = 0, leave = 0, holH = 0, otH = 0;
      for (const [day, r] of e.byDay) {
        const device = getDevice(r.employee_id, day);
        if (!matchesAttendanceSource(source, device, r)) continue;
        const h = december ? r.effective_hours || 0 : device ? (device.seconds ?? 0) / 3600 : r.effective_hours || 0;
        const code = (r.raw_value || "").toUpperCase();
        hours += h;
        if (h > 0) dWorked += 1;
        if (code === "S" || /^[0-9.]+S$/.test(code) || (!aru && (code === "L" || code === "SP" || /^[0-9.]+L$/.test(code)))) leave += 1;

        if (r.is_holiday) holH += h;
        if (h > 9) otH += h - 9;
      }
      out.set(e.meta.employee_id, { hours, dWorked, leave, holH, otH });
    }
    return out;
  }, [employees, aru, december, source, sources.deviceDays, monthStr]);


  const rotaBlock=december&&aru&&(rotaFetching||!rotaFetched)?"Loading Attendance Rota. Excel is temporarily unavailable.":null;
  const exportBlock=rotaBlock||(december&&aru?sources.checkInExportBlock():null);
  const handleExportExcel = async () => {
    const currentBlock=rotaBlock||(december&&aru?sources.checkInExportBlock():null);
    if(currentBlock){setExportNotice(currentBlock);void sources.refreshCheckIns();return;}
    setExportNotice("");
    const casinoName = activeCasino?.name || "Casino";
    const monthTitle = `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;
    const out: (string | number | null)[][] = [];
    out.push([`${casinoName} — Attendance — ${monthTitle}`]);
    out.push([]);
    out.push([
      "Department", "Employee",
      ...days.map(d => String(d)),
      "Days", "Hours", aru?"Sick":"Leave", "Hol H", aru?"Over 9h/day":"OT H",
    ]);
    for (const u of UNITS) {
      const list = grouped[u.key] || [];
      if (!list.length) continue;
      const dept = u.dept === "Unassigned" ? "Unassigned" : `${DEPT_LABEL[u.dept]} · ${u.label}`;
      for (const e of list) {
        const t = totalsByEmployee.get(e.meta.employee_id) || { hours: 0, dWorked: 0, leave: 0, holH: 0, otH: 0 };
        out.push([
          dept,
          displayName(e),
          ...days.map(d => {
            const r = e.byDay.get(d);
            const device = getDevice(e.meta.employee_id, d);
            if (!r || !matchesAttendanceSource(source, device, r)) return null;
            if (!december && device) return device.seconds == null ? null : device.seconds / 3600;
            const code = (r.raw_value || "").toUpperCase();
            if (r.effective_hours > 0) return r.effective_hours;
            return code || null;
          }),
          t.dWorked, t.hours, t.leave, t.holH, t.otH,
        ]);
      }
    }
    const fileMonth = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
    await downloadXlsx(
      `Attendance_${casinoName.replace(/\s+/g, "_")}_${fileMonth}.xlsx`,
      [{ name: "Attendance", rows: out }],
    );
  };

  useEffect(()=>{
    if(profileEmployee && !isLoading && (!ready || sheet)){
      document.getElementById("profile-attendance-row")?.scrollIntoView?.({block:"center"});
    }
  },[profileEmployee,isLoading,ready,sheet,monthStr]);
  const monthControl = (
    <div className="flex shrink-0 items-center gap-1">
      <Button variant="ghost" size="icon-xs" aria-label="Previous month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}><ChevronLeft /></Button>
      <span className="min-w-24 text-center text-sm font-semibold">{MONTHS[cursor.getMonth()]} {cursor.getFullYear()}</span>
      <Button variant="ghost" size="icon-xs" aria-label="Next month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}><ChevronRight /></Button>
    </div>
  );
  const importPeople = unitFilter === "all" || (ready && !sheet) ? allEmployees : allEmployees.filter(person => unitOf(person.meta) === unitFilter);
  const importAction = canEdit ? (
    <AttendanceImportDialog key={site+monthStr+unitFilter} exactOnly={aru}
            people={importPeople.map(e => ({ id: e.meta.employee_id, name: e.meta.full_name }))}
            month={monthStr.slice(0, 7)}
            compact
            disabled={importPeople.length === 0}
            onApply={async (input) => {
              const problem=aru?checkSheetImport(postedRows,input):null;
              if(problem)throw new Error(problem);
              if (input.some(row => decemberAttendanceBasis(row.date, aru)==="checkin" && !!row.value.trim() && !/^(A|S|L|SP)$/i.test(row.value.trim()) ||
                decemberAttendanceBasis(row.date, aru)!=="rota" && sources.deviceDays.has(attendanceDayKey(row.id, row.date)))) {
                throw new Error("Edit attendance from a device through Corrections.");
              }
              const deptById = new Map(importPeople.map(e => [e.meta.employee_id, e.meta.department]));
              for (const r of input) {
                await setCode.mutateAsync({
                  employee_id: r.id,
                  date: r.date,
                  department: deptById.get(r.id) || "Floor",
                  value: r.value,
                });
              }
            }}
          />
  ) : null;

  if(isError)return <PageShell><p role="alert">Timesheet unavailable. Reload to retry.</p></PageShell>;
  if(ready&&!sheet&&!isLoading)return <HrMonth key={site+monthStr} casino={site} month={monthStr} rows={postedRows} decemberMaster={december} rotaExportBlock={rotaBlock} setMonth={s=>setCursor(new Date(s+"T12:00:00"))} timesheet={()=>showSheet(true)} canEdit={canEdit} importAction={importAction}/>;
  return (
    <PageShell>
      <ScheduleToolbar title="Attendance" month={monthControl} actions={<>
        {importAction}
        <ShiftCodesDialog short />
        <Button {...scheduleAction("template")} onClick={handleExportExcel} disabled={employees.length === 0 || !!exportBlock}>
          <Download /> Excel
        </Button>
        {canEdit && (
          <Button {...scheduleAction("lock")} onClick={() => setHolidayOpen(true)}>
            <Sparkles /> Mark Holiday
          </Button>
        )}
      </>} />
      <div className="no-print mb-3 flex flex-wrap items-center gap-2">
        {ready && <Button variant="outline" size="xs" onClick={() => showSheet(false)}>Attendance summary</Button>}
        {!isLoading && allEmployees.length > 0 && (<>
            <select aria-label="Attendance department and role" value={unitFilter}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              onChange={event=>setUnitFilter(event.target.value)}>
              <option value="all">All departments ({allEmployees.length})</option>
              {UNIT_FILTERS.map(({key,label})=>({
                key,label,count:allEmployees.filter(person=>unitOf(person.meta)===key).length,
              })).filter(unit=>unit.count>0).map(({key,label,count})=>
                <option key={key} value={key}>{label} ({count})</option>)}
            </select>
            <AttendanceSourceFilters value={source} onChange={setSource} deviceEnabled={sources.deviceEnabled} />
        </>)}
      </div>
      <PageSection card={false}>
        {(exportBlock||exportNotice)&&<p role="status" className="text-xs text-muted-foreground">{exportBlock||exportNotice} <button type="button" className="underline" onClick={()=>{setExportNotice("");void refreshRota();void sources.refreshCheckIns();}}>Refresh</button></p>}
        {december&&aru&&<p className="text-xs text-muted-foreground">1–20 Dec · Attendance Rota. From 21 Dec · Check-in and Check-out.</p>}
        {december&&aru&&source==="all"&&<AttendanceSourceStatus loading={sources.checkInsLoading} unavailable={sources.checkInsUnavailable} empty={false}/>}
        {source !== "all" && <AttendanceSourceStatus loading={sources.loading} unavailable={sources.unavailable}
          empty={!isLoading && employees.length === 0} />}
        {isLoading ? (
          <div className="text-sm text-muted-foreground p-4">Loading…</div>
        ) : employees.length === 0 ? (
          <div className="text-sm text-muted-foreground p-4">No employees match this unit.</div>
        ) : (
          <div className="overflow-auto border border-border rounded-md bg-card print-target">
            <div className="print-title hidden">Attendance — {MONTHS[cursor.getMonth()]} {cursor.getFullYear()}</div>
            <table className="text-[11px] font-mono w-full border-collapse">
               <thead className="sticky top-0 bg-muted z-10">
                <tr>
                  <th className="sticky left-0 z-20 bg-muted/95 px-2 py-1 text-left min-w-48">Employee</th>
                  {days.map(d => {
                    const dt = new Date(cursor.getFullYear(), cursor.getMonth(), d);
                    const wd = WEEKDAYS[dt.getDay()];
                    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
                    const hol = holidayByDay.get(d);
                    return (
                      <th
                        key={d}
                        className={`px-1 py-0.5 text-center border-l border-border min-w-9 ${
                          hol ? "bg-amber-200/60 dark:bg-amber-900/30" : isWeekend ? "bg-muted" : ""
                        }`}
                        title={hol ? `${hol.name} ×${hol.multiplier}` : ""}
                      >
                        <div className="text-xs">{d}</div>
                        <div className="text-[9px] text-muted-foreground">{wd}</div>
                        {hol && <div className="text-[8px] text-amber-700 dark:text-amber-400">×{hol.multiplier}</div>}
                      </th>
                    );
                  })}
                   <th className="px-2 py-1 text-right border-l-2 border-border bg-muted">Days</th>
                   <th className="px-2 py-1 text-right bg-muted">Hours</th>
                   <th className="px-2 py-1 text-right bg-muted">{aru?"Sick":"Leave"}</th>
                   <th className="px-2 py-1 text-right bg-muted">Hol H</th>
                   <th className="px-2 py-1 text-right bg-muted">{aru?"Over 9h/day":"OT H"}</th>
                </tr>
              </thead>
              <tbody>
                {UNITS.flatMap(u => {
                  const dept = u.key;
                  const list = grouped[dept];
                  if (!list || list.length === 0) return [] as JSX.Element[];
                  const rowsOut: JSX.Element[] = [];
                  rowsOut.push(
                    <tr key={`hdr-${dept}`} className="bg-muted/40">
                      <td colSpan={daysInMonth + 6} className="px-2 py-1 text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                        {u.dept === "Unassigned" ? "Unassigned" : `${DEPT_LABEL[u.dept]} · ${u.label}`} <span className="ml-2 text-[9px]">({list.length})</span>
                      </td>
                    </tr>
                  );
                  for (const e of list) {
                    const t = totalsByEmployee.get(e.meta.employee_id) ?? { hours: 0, dWorked: 0, leave: 0, holH: 0, otH: 0 };
                    rowsOut.push(
                      <tr key={e.meta.employee_id} id={profileEmployee===e.meta.employee_id?"profile-attendance-row":undefined}
                       className={"border-t border-border hover:bg-muted/20"+(profileEmployee===e.meta.employee_id?" outline outline-2 outline-primary":"")}>
                        <td className="sticky left-0 z-10 bg-card px-2 py-0.5 font-sans">
                          <div className="font-medium text-xs flex items-center gap-1">
                            {displayName(e)}
                            {e.meta.is_pit_boss && <Badge variant="secondary" className="px-1 text-[9px]">PB</Badge>}
                            {e.meta.dealer_category === "dealer" && <Badge variant="outline" className="px-1 text-[9px]">D</Badge>}
                            {e.meta.dealer_category === "inspector" && <Badge variant="outline" className="px-1 text-[9px]">I</Badge>}
                            {e.meta.dealer_category === "trainee" && <Badge variant="outline" className="px-1 text-[9px]">T</Badge>}
                          </div>
                        </td>
                        {days.map(d => {
                          const cell = e.byDay.get(d);
                          const device = getDevice(e.meta.employee_id, d);
                          const hol = holidayByDay.get(d);
                          if (!matchesAttendanceSource(source, device, cell)) return <td key={d} className="text-center text-muted-foreground">·</td>;
                          const actual = getActual(e.meta.employee_id, d);
                          if (actual) return <td key={d} className="text-center border-l border-border"><DeviceAttendanceCell day={actual} /></td>;
                          const code = (cell?.raw_value || "").toUpperCase();
                          const h = cell?.effective_hours || 0;
                          const display =
                            cell?.manual_hours != null ? fmtNum(Number(cell.manual_hours)) :
                            /^[0-9]+(\.[0-9]+)?[SL]$/.test(code) ? code :
                            h > 0 ? fmtNum(h) :

                            code === "A" ? "A" :
                            code === "SP" ? "SP" :
                            code === "L" ? "L" :
                            code === "S" ? "S" :
                            "·";
                          let cls = "text-muted-foreground";
                          let pillCls = "";
                          if (h > 0) cls = "text-foreground font-semibold";
                          if (code === "A") {
                            cls = "";
                            pillCls = "inline-flex items-center justify-center min-w-[22px] px-1 rounded text-[11px] font-extrabold bg-rose-500 text-white shadow-sm";
                          }
                          if (code === "SP") {
                            cls = "";
                            pillCls = "inline-flex items-center justify-center min-w-[22px] px-1 rounded text-[11px] font-extrabold bg-red-600 text-white shadow-sm ring-1 ring-red-700";
                          }
                          if (code === "S") {
                            cls = "";
                            pillCls = "inline-flex items-center justify-center min-w-[22px] px-1 rounded text-[11px] font-extrabold bg-orange-500 text-white shadow-sm";
                          }
                          if (code === "L") {
                            cls = "";
                            pillCls = "inline-flex items-center justify-center min-w-[22px] px-1 rounded text-[11px] font-extrabold bg-amber-400 text-amber-950 dark:bg-amber-500 dark:text-amber-950 shadow-sm";
                          }
                          const suffixed = /^([0-9]+(?:\.[0-9]+)?)([SL])$/.exec(code);
                          if (suffixed) {
                            cls = "";
                            pillCls = suffixed[2] === "S"
                              ? "inline-flex items-center justify-center min-w-[22px] px-1 rounded text-[11px] font-bold bg-transparent text-foreground ring-2 ring-red-500/80 ring-inset"
                              : "inline-flex items-center justify-center min-w-[22px] px-1 rounded text-[11px] font-bold bg-transparent text-foreground ring-2 ring-amber-500/80 ring-inset";
                          }
                          const cellBg = hol ? "bg-amber-100/50 dark:bg-amber-900/20" : "";
                          return (
                            <td
                              key={d}
                              className={`text-center border-l border-border px-0.5 py-0.5 ${cellBg}`}
                              onClick={canEdit && source === "all" && decemberAttendanceBasis(dateForDay(d), aru)!=="checkin" ? () => {
                                if(!aru){const v = prompt(`Hours OR code (A/S/SP/L, or 8S / 4L) for ${displayName(e)} on ${d} ${MONTHS[cursor.getMonth()]} (current ${display}):`, h ? String(h) : code || "");
                                if (v === null) return;
                                const trimmed = v.trim().toUpperCase();
                                const dateStr = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
                                if (trimmed === "" || trimmed === "A" || trimmed === "S" || trimmed === "SP" || trimmed === "L" || /^[0-9]+(\.[0-9]+)?[SL]$/.test(trimmed)) {
                                  setCode.mutate({ employee_id: e.meta.employee_id, date: dateStr, department: e.meta.department, value: trimmed });
                                  return;
                                }

                                const n = Number(trimmed);
                                if (Number.isFinite(n) && n >= 0 && n <= 24) {
                                  setHours.mutate({ employee_id: e.meta.employee_id, date: dateStr, hours: n });
                                }
                              return;}
                                if(cell)setEditCell({cell,value:cell.manual_hours!=null?String(cell.manual_hours):code});
                              } : undefined}
                              tabIndex={aru&&canEdit&&source==="all"?0:undefined}
                              onKeyDown={e=>{if(aru&&canEdit&&source==="all"&&cell&&(e.key==="Enter"||e.key===" ")){e.preventDefault();setEditCell({cell,value:cell.manual_hours!=null?String(cell.manual_hours):code})}}}
                              role={canEdit && source === "all" ? "button" : undefined}
                              style={canEdit && source === "all" ? { cursor: "pointer" } : undefined}
                            >
                              {pillCls ? (
                                <span className={pillCls}>{display}</span>
                              ) : (
                                <span className={cls}>{display}</span>
                              )}
                            </td>
                          );
                        })}
                         <td className="text-right px-2 py-0.5 border-l-2 border-border bg-muted/30">{t.dWorked}</td>
                         <td className="text-right px-2 py-0.5 font-semibold bg-muted/30">{fmtNum(t.hours)}</td>
                         <td className="text-right px-2 py-0.5 bg-muted/30">{t.leave}</td>
                         <td className="text-right px-2 py-0.5 text-amber-700 dark:text-amber-400 bg-muted/30">{fmtNum(t.holH)}</td>
                         <td className="text-right px-2 py-0.5 bg-muted/30">{fmtNum(t.otH)}</td>
                      </tr>
                    );
                  }
                  return rowsOut;
                })}
              </tbody>
            </table>
          </div>
        )}
      </PageSection>
      <AttendanceLegend><p className="text-xs text-muted-foreground">A Absent · S Sick · SP Suspended · L Late · IN Device check-in</p></AttendanceLegend>

      {aru&&editCell&&canEdit&&<Dialog open onOpenChange={()=>setEditCell(null)}><DialogContent>
        <DialogHeader><DialogTitle>Timesheet · {editCell.cell.full_name} · {editCell.cell.d}</DialogTitle></DialogHeader>
        <p className="text-sm">Pay input only. Correct actual check-in times under Staff Check-in, Corrections.</p>
        <form className="space-y-3" onSubmit={async ev=>{
         ev.preventDefault();const c=editCell.cell,v=editCell.value.trim().toUpperCase();
         if(!rows.includes(c))return;
         const base={employee_id:c.employee_id,date:c.d};
         try{
          if(/^\d+(?:\.\d+)?$/.test(v)&&Number(v)<=24)await setHours.mutateAsync({...base,hours:Number(v)});
          else if(c.manual_hours==null&&/^(?:A|SP|(?:\d+(?:\.\d+)?)?[SL])?$/.test(v)&&!(parseFloat(v)>24))await setCode.mutateAsync({...base,department:c.department,value:v});
          else return;
          setEditCell(null);
         }catch{/* mutation displays the failure */}
        }}>
         <label>{editCell.cell.manual_hours!=null?"Manual hours (0–24)":"Hours (0–24) or code A, S, SP, L, 8S, 4L"}
          <Input aria-label="Timesheet entry" autoFocus value={editCell.value} onChange={e=>setEditCell({...editCell,value:e.target.value})}/></label>
         <Button disabled={!rows.includes(editCell.cell)||setCode.isPending||setHours.isPending||!validSheet(editCell.value,editCell.cell.manual_hours!=null)}>Save timesheet</Button>
        </form></DialogContent></Dialog>}
      {holidayOpen && (
        <HolidayDialog
          monthCursor={cursor}
          holidays={holidays.map(h => ({ id: h.id, date: h.date, name: h.name, multiplier: h.multiplier }))}
          onClose={() => setHolidayOpen(false)}
        />
      )}
    </PageShell>
  );
};

const HolidayDialog = ({ monthCursor, holidays, onClose }: {
  monthCursor: Date;
  holidays: { id: string; date: string; name: string; multiplier: number }[];
  onClose: () => void;
}) => {
  const upsert = useUpsertHoliday();
  const del = useDeleteHoliday();
  const todayStr = `${monthCursor.getFullYear()}-${String(monthCursor.getMonth() + 1).padStart(2, "0")}-01`;
  const [date, setDate] = useState<string>(todayStr);
  const [name, setName] = useState<string>("");
  const [multiplier, setMultiplier] = useState<string>("1.5");
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Public Holidays</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1 text-xs col-span-1">
              <span className="text-muted-foreground">Date</span>
              <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
            </label>
            <label className="space-y-1 text-xs col-span-1">
              <span className="text-muted-foreground">Name</span>
              <Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Eid al-Fitr" />
            </label>
            <label className="space-y-1 text-xs col-span-1">
              <span className="text-muted-foreground">Multiplier</span>
              <NumberInput decimals={1} min={1} max={3} step={0.1} value={multiplier} onValueChange={v => setMultiplier(v == null ? "" : String(v))} />
            </label>
          </div>
          <Button
            size="sm"
            onClick={async () => {
              if (!name.trim() || !date) return;
              await upsert.mutateAsync({ date, name: name.trim(), multiplier: Number(multiplier) || 1.5 });
              setName("");
            }}
          >
            Save Holiday
          </Button>

          <div className="border-t pt-3 space-y-1 max-h-64 overflow-auto">
            {holidays.length === 0 ? (
              <div className="text-xs text-muted-foreground">No holidays this month.</div>
            ) : holidays.map(h => (
              <div key={h.id} className="flex items-center justify-between text-xs py-1">
                <div>
                  <span className="font-mono">{h.date}</span> · {h.name}
                  <Badge variant="outline" className="ml-2 px-1 text-[9px]">×{h.multiplier}</Badge>
                </div>
                <Button size="icon" variant="ghost" onClick={() => del.mutate(h.id)}>
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AttendanceMonthly;
