import {shiftWindow,limitDate} from "@/lib/shift-window";
import { dayProps, gridEvents, markScroll, scheduleStatusColors } from "@/components/attendance/schedule-grid";
import { ShiftSummaryToggle, TodayButton, ordered, useScheduleOrder } from "@/components/attendance/ScheduleTools";
import React, { useState, useMemo, useCallback, useRef, useEffect, Suspense } from "react";
import { useSessionState } from "@/hooks/use-session-state";
import { CardSkeleton, TableSkeleton } from "@/components/LoadingSkeletons";
import { useSearchParams } from "react-router-dom";
import AttendanceImportDialog from "@/components/attendance/AttendanceImportDialog";
import { ScheduleFilters, scheduleUnitDots } from "@/components/schedule/ScheduleControls";
import { ScheduleDepartmentLinks, AttendanceSourceFilters, AttendanceSourceStatus, ScheduleToolbar, DeviceAttendanceCell } from "@/components/attendance/AttendanceToolbar";
import { useAttendanceSources } from "@/hooks/use-attendance-sources";
import { attendanceDate, attendanceDayKey, displayedAttendanceValue, attendanceLabel, formatAttendanceHours, matchesAttendanceSource, type AttendanceSource } from "@/lib/attendance-sources";
import { useDealers, useCreateDealer, useUpdateDealer, useDeleteDealer, usePitRotaRange, useSetPitRota, useDeletePitRota, useSetDealerAttendance, useDealerAttendanceRange } from "@/hooks/use-casino-data";
import { useAuth } from "@/lib/auth-context";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateNavigator } from "@/components/ui/date-navigator";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronLeft, ChevronRight, UserPlus, ArrowUpDown, ZoomIn, ZoomOut, Trash2, Users as UsersIcon, Lock } from "lucide-react";
import EmployeePhotoCell from "@/components/EmployeePhotoCell";
import BreaklistGrid, { type BreaklistGridRef } from "@/components/pit/BreaklistGrid";
import ActivePlayers from "@/components/pit/ActivePlayers";
import TableTracker from "@/pages/TableTracker";
import { getBusinessDate, isBusinessToday } from "@/lib/business-day";
import { cn } from "@/lib/utils";
import { currentBusinessDayInMonth, ROTA_CURRENT_DAY_CELL, ROTA_CURRENT_DAY_HEADER } from "@/lib/rota-current-day";
import { useClosedBusinessDates, useEffectiveBusinessDate } from "@/hooks/use-business-day-closure";
import { UNIFIED_SHIFT_COLORS, isExtraShift, getShiftColor } from "@/lib/shift-colors";
import { predictedShiftHours } from "@/lib/shift-hours";
import ShiftCodesDialog from "@/components/shifts/ShiftCodesDialog";
import { useUnitHoursMaps, useShiftCodes, formatShiftCodeLegend, SHIFT_CODES_FROM , sortShiftsByTime } from "@/hooks/use-shift-codes";
import { useCasino } from "@/lib/casino-context";
import { usesArushaShiftGrid, usesDodomaShiftGrid } from "@/hooks/use-staff";
import { parseAttValue, normalizeAttInput, isStatusCode, isWorkingRotaCode } from "@/lib/attendance-code";

import { PageShell } from "@/components/layout/PageShell";
import { ShiftCodesLegend } from "@/components/shifts/ShiftCodesLegend";
import { PageHeader } from "@/components/layout/PageHeader";
import { PitShell } from "@/components/pit/PitShell";
import { CellPicker, type CellPickerRow } from "@/components/grids/CellPicker";
import { useRotaLock, useRolesAtDate } from "@/hooks/use-rota-lock";
import RotaLockButton from "@/components/rota/RotaLockButton";
import RotaExcelButtons from "@/components/rota/RotaExcelButtons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** Compact sort switcher rendered inside the "Name" table header. */
const ROTA_SHIFTS = ["M", "SW", "N", "L", "EM", "ESW", "EN", "O"] as const;

/** Legacy Live Game grid (non-Arusha casinos). */
const SHIFT_LABELS: Record<string, string> = {
  M: "17:45 · 11h",
  SW: "19:00 · 11h",
  N: "20:45 · 8h",
  L: "Leave · 0h",
  E: "Extra · 11h",
  EM: "Extra M · 17:45 · 11h",
  ESW: "Extra SW · 19:00 · 11h",
  EN: "Extra N · 20:45 · 8h",
  O: "Off · 0h",
};

/** Live Game Arusha grid (2026-08 onwards). */
const ARUSHA_PIT_SHIFT_LABELS: Record<string, string> = {
  M: "18:00–05:00 · 11h",
  SW: "19:00–06:00 · 11h",
  N: "20:00–06:00 · 10h",
  L: "Leave · 0h",
  E: "Extra · 11h",
  EM: "Extra M · 18:00 · 11h",
  ESW: "Extra SW · 19:00 · 11h",
  EN: "Extra N · 20:00 · 10h",
  O: "Off · 0h",
};


const ATT_COLORS = scheduleStatusColors;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

type DealerCategory = "trainee" | "dealer" | "inspector" | "expert" | "pit_boss";

const CATEGORY_LABELS: Record<DealerCategory, string> = {
  trainee: "Trainee",
  dealer: "Dealer",
  inspector: "Inspector",
  expert: "Expert",
  pit_boss: "Pit Boss",
};

const CATEGORY_LETTER: Record<string, string> = {
  trainee: "T",
  dealer: "D",
  inspector: "I",
  expert: "E",
  pit_boss: "PB",
};

const CATEGORY_COLORS: Record<string, string> = {
  trainee: "text-cyan-700 bg-cyan-100 dark:text-cyan-400 dark:bg-cyan-500/20",
  dealer: "text-blue-700 bg-blue-100 dark:text-blue-400 dark:bg-blue-500/20",
  inspector: "text-amber-700 bg-amber-100 dark:text-amber-400 dark:bg-amber-500/20",
  expert: "text-emerald-700 bg-emerald-100 dark:text-emerald-400 dark:bg-emerald-500/20",
  pit_boss: "text-purple-700 bg-purple-100 dark:text-purple-400 dark:bg-purple-500/20",
};

/** Semi-transparent name-cell fill per dealer category (rota & attendance grids). */
const CATEGORY_ROW_TINT: Record<string, string> = {
  trainee: "bg-cyan-500/15",
  dealer: "bg-blue-500/12",
  inspector: "bg-amber-500/15",
  expert: "bg-emerald-500/15",
  pit_boss: "bg-purple-500/15",
};

/** Sort order for grids grouped by seniority. */
const CATEGORY_SORT_ORDER = ["pit_boss", "expert", "inspector", "dealer", "trainee"];

/** Sort a dealer list by category (seniority) or by name. */
const sortByCategory = (list: any[], mode: "category" | "name") =>
  [...list].sort((a, b) => {
    if (mode === "name") return String(a.name).localeCompare(String(b.name));
    const iA = CATEGORY_SORT_ORDER.indexOf(a.is_pit_boss ? "pit_boss" : a.category);
    const iB = CATEGORY_SORT_ORDER.indexOf(b.is_pit_boss ? "pit_boss" : b.category);
    return iA !== iB ? iA - iB : String(a.name).localeCompare(String(b.name));
  });

interface PitProps {
  forcedTab?: "breaklist" | "rota" | "attendance" | "employee" | "activeplayers" | "tabletracker";
}

const Pit = ({ forcedTab }: PitProps = {}) => {
  const { data: serverBusinessDate } = useEffectiveBusinessDate();
  const businessToday = serverBusinessDate || getBusinessDate();
  const [requestedDate,setDate]=useState(businessToday);
  const { roles, isManager } = useAuth();
  const windowLimit=shiftWindow(roles,businessToday);
  const date=limitDate(requestedDate,windowLimit);
  const currentMonth = useMemo(() => {
    const [y, m] = businessToday.split("-").map(Number);
    return `${y}-${String(m).padStart(2, "0")}`;
  }, [businessToday]);
  const { activeCasinoId: scheduleSite } = useCasino();
  const [month, setMonth] = useSessionState<string>("month", currentMonth, "schedule:" + scheduleSite);

  const navigateMonth = (delta: number) => {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    setMonth(next);
  };

  const monthLabel = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    return `${MONTH_NAMES[m - 1]} ${y}`;
  }, [month]);

  const { activeCasino } = useCasino();
  const pitLabels = usesArushaShiftGrid(activeCasino) ? ARUSHA_PIT_SHIFT_LABELS : SHIFT_LABELS;
  const [pitUnit, setPitUnit] = useSessionState<PitUnitView>("pitUnit", "all");
  const { data: pitUnitCodes } = useShiftCodes(activeCasino?.id, "pit", pitUnit === "pit_bosses" ? "pit_bosses" : "dealers");
  const { data: pitDepartmentCodes } = useShiftCodes(activeCasino?.id, "pit");
  const pitLegendCodes = pitUnitCodes.length ? pitUnitCodes : pitDepartmentCodes;
  const pitVisibleShifts = [...ROTA_SHIFTS, ...pitLegendCodes.map(c => c.code.toUpperCase()).filter(k => !(ROTA_SHIFTS as readonly string[]).includes(k))];
  const pitLegendLabel = (s: string) => formatShiftCodeLegend(pitLegendCodes.find(c => c.code.toUpperCase() === s)) ?? pitLabels[s] ?? s;
  const isHR = roles.includes("hr") && !roles.includes("pit") && !roles.includes("manager");
  // HR gets full rota control (lock/unlock, template, past-month edits) just like manager.
  const canEditRota = isManager || roles.includes("hr");
  const [searchParams] = useSearchParams();
  // Flat-URL wrappers pass forcedTab; legacy /pit?tab=… still supported via query param.
  const activeTab = forcedTab || searchParams.get("tab") || (isHR ? "employee" : "breaklist");

  const showMonthNav = activeTab === "rota" || activeTab === "attendance";
  const showDatePicker = activeTab === "breaklist";

  const TAB_TITLES: Record<string, string> = {
    employee: "Live Game Staff",
    rota: "Live Game Rota",
    attendance: "Live Game Attendance",
    breaklist: "Breaklist",
    activeplayers: "Active Players",
    tabletracker: "Table Check",
  };

  // Breaklist zoom
  const [breaklistZoom, setBreaklistZoom] = useSessionState<number>("breaklistZoom", 125);
  const breaklistRef = useRef<BreaklistGridRef>(null);

  // Free month navigation; write-protection enforced inside grids.
  // Rota allows next month (filled in advance); Attendance does not.
  const isPast = month < currentMonth;
  const canGoNext = activeTab === "rota" ? true : month < currentMonth;
  const { data: pitLock } = useRotaLock("pit", month);

  // Rota Excel template/import — data is fetched at the page level so the
  // header buttons can pre-fill the template with the current month's rota.
  const rotaMonthStart = `${month}-01`;
  const rotaMonthEnd = useMemo(() => {
    const [yy, mm] = month.split("-").map(Number);
    const dim = new Date(yy, mm, 0).getDate();
    return `${month}-${String(dim).padStart(2, "0")}`;
  }, [month]);
  const { data: allDealersForExcel = [] } = useDealers();
  const { data: pitRotaForExcel = [] } = usePitRotaRange(rotaMonthStart, rotaMonthEnd);
  const setPitRotaForExcel = useSetPitRota();
  const pitRotaMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of pitRotaForExcel as any[]) {
      if (r?.shift) m.set(`${r.dealer_id}|${r.date}`, String(r.shift).toUpperCase());
    }
    return m;
  }, [pitRotaForExcel]);
  const pitExcelEmployees = useMemo(() =>
    (allDealersForExcel as any[])
      .filter(d => d.is_active)
      .map(d => ({
        id: d.id as string,
        name: d.name as string,
        department: d.is_pit_boss ? "Pit Boss" : (CATEGORY_LABELS[d.category as DealerCategory] || null),
      })),
    [allDealersForExcel]
  );

  const centerControl = showMonthNav ? (
    <div className="flex items-center gap-2">
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon-xs" aria-label="Previous month" onClick={() => navigateMonth(-1)}>
          <ChevronLeft className="w-4 h-4" />
        </Button>
        <span className={cn("text-sm font-semibold text-card-foreground text-center inline-flex items-center justify-center gap-1.5", "min-w-24")}>
          {monthLabel}
          {((activeTab === "rota" && pitLock) || (isPast && !canEditRota)) && <Lock aria-label="Month locked or read-only" className="w-3 h-3 text-muted-foreground" />}
        </span>
        <Button variant="ghost" size="icon-xs" aria-label="Next month" onClick={() => canGoNext && navigateMonth(1)} disabled={!canGoNext}>
          <ChevronRight className="w-4 h-4" />
        </Button>
          <TodayButton reset={() => setMonth(currentMonth)} />
      </div>
    </div>
  ) : showDatePicker ? (
    (isManager || roles.includes("surveillance")) ? (
      <DateNavigator
        value={date}
        onChange={(iso) => setDate(iso || businessToday)}
        minDate={windowLimit?new Date(windowLimit.min+"T00:00:00"):undefined}
        maxDate={new Date(businessToday + "T00:00:00")}
      />
    ) : (
      <div className="flex items-center gap-2">
        <span className="font-mono text-sm font-semibold text-card-foreground">
          {date.replace(/-/g, ".")}
        </span>
        {date !== businessToday && (
          <button
            type="button"
            onClick={() => setDate(businessToday)}
            className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-border text-[10px] font-mono text-muted-foreground hover:bg-muted"
            title="Return to today"
          >
            <Lock className="h-3 w-3" /> Today
          </button>
        )}
      </div>
    )
  ) : null;

  // Right slot: action buttons / legend
  const rightControls = (
    <>
      {activeTab === "breaklist" && (
        <>
          <Button
            variant="outline"
            size="icon-xs"
            onClick={() => breaklistRef.current?.scrollBy(-1)}
            title="Scroll left 3 slots"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="outline"
            size="icon-xs"
            onClick={() => breaklistRef.current?.scrollBy(1)}
            title="Scroll right 3 slots"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
          <span className="w-px h-4 bg-border mx-1" />
          <Button variant="outline" size="icon-xs" onClick={() => setBreaklistZoom(z => Math.max(60, z - 10))}>
            <ZoomOut className="w-3.5 h-3.5" />
          </Button>
          <span className="text-[10px] font-mono text-muted-foreground w-10 text-center">{breaklistZoom}%</span>
          <Button variant="outline" size="icon-xs" onClick={() => setBreaklistZoom(z => Math.min(200, z + 10))}>
            <ZoomIn className="w-3.5 h-3.5" />
          </Button>
        </>
      )}
    </>
  );
  const rotaActions = (
    <>
      <RotaLockButton scope="pit" month={month} />
      {canEditRota && (
        <RotaExcelButtons
          scope="live-game"
          month={month}
          title={`Live Game Rota — ${monthLabel}`}
          employees={pitExcelEmployees}
          existing={pitRotaMap}
          allowedShifts={pitVisibleShifts}
          shiftLabels={Object.fromEntries(pitVisibleShifts.map(s => [s, pitLegendLabel(s)]))}
          onSetCell={(id, date, shift) => setPitRotaForExcel.mutateAsync({ dealer_id: id, date, shift })}
          disabled={!!pitLock}
        />
      )}
      <ShiftCodesDialog defaultDept="pit" short />
    </>
  );
  const shiftLegend = (
    <ShiftCodesLegend attendance={activeTab === "attendance"} codes={pitVisibleShifts} configured={pitLegendCodes} labels={pitLabels}>
      {activeTab === "attendance" && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {([["A", "Absent"], ["S", "Sick"], ["SP", "Suspend"], ["L", "Late"]] as const).map(([code, label]) => (
            <span key={code} className={`rounded px-2 py-0.5 font-mono text-[10px] ${ATT_COLORS[code]}`}>
              <strong>{code}</strong> {label}
            </span>
          ))}
          <span className="rounded bg-muted/40 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
            <strong>8L / 8S</strong> hours + incident
          </span>
          <span className="inline-flex items-center gap-1 text-xs"><span className="size-1.5 rounded-full bg-purple-500" />Extra shift</span>
        </div>
      )}
    </ShiftCodesLegend>
  );

  const isBreaklist = activeTab === "breaklist";

  return (
    <PitShell>
    <PageShell>
      {activeTab === "rota" && <ScheduleToolbar title="Rota" month={centerControl} actions={rotaActions} />}
      {activeTab !== "attendance" && activeTab !== "rota" && <div className="no-print">
        <PageHeader
          icon={UsersIcon}
          title={TAB_TITLES[activeTab] || "Live Game"}
          subtitle="Live Game Management"
          centerSlot={(isBreaklist || showMonthNav) ? centerControl : undefined}
          date={isBreaklist ? undefined : undefined}
        >
          {rightControls}
        </PageHeader>
      </div>}

      <Suspense fallback={<><CardSkeleton count={2} /><TableSkeleton rows={5} cols={4} /></>}>
        {activeTab === "employee" && <DealerEmployeeList />}
        {activeTab === "rota" && <>
          <RotaGrid month={month} businessToday={businessToday} pitUnit={pitUnit} setPitUnit={setPitUnit} readOnly={(isPast && !canEditRota) || !!pitLock} />
          {shiftLegend}
        </>}
        {activeTab === "attendance" && <AttendanceGrid month={month} pitUnit={pitUnit} setPitUnit={setPitUnit} readOnly={isPast && !canEditRota} monthControl={centerControl} legend={shiftLegend} />}
        {activeTab === "breaklist" && (
          <BreaklistGrid
            ref={breaklistRef}
            date={date}
            zoom={breaklistZoom}
          />
        )}
        {activeTab === "activeplayers" && <ActivePlayers />}
        {activeTab === "tabletracker" && <TableTracker />}
      </Suspense>
    </PageShell>
    </PitShell>
  );
};

// =================== EMPLOYEE LIST (TABLE FORMAT) ===================
const getDaysLeft = (contractEnd: string | null): number | null => {
  if (!contractEnd) return null;
  const end = new Date(contractEnd);
  const now = new Date();
  return Math.ceil((end.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
};

const DEALER_CATEGORIES: DealerCategory[] = ["trainee", "dealer", "inspector", "expert", "pit_boss"];

const DealerEmployeeList = () => {
  const { isManager, roles } = useAuth();
  const canManage = isManager || roles.includes("hr");
  const { data: dealers = [] } = useDealers();
  const createDealer = useCreateDealer();
  const updateDealer = useUpdateDealer();
  const deleteDealer = useDeleteDealer();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<DealerCategory>("dealer");
  const [sortBy, setSortBy] = useSessionState<string>("dealerSort", "category");
  const [filterCat, setFilterCat] = useSessionState<string>("dealerCat", "all");
  const [filterStatus, setFilterStatus] = useSessionState<string>("dealerStatus", "active");
  const [editingCell, setEditingCell] = useState<{ id: string; field: string } | null>(null);
  const [editValue, setEditValue] = useState("");

  const canSeePhoto = roles.some(r => ["manager", "surveillance", "hr", "super_admin", "finance_manager"].includes(r));
  const sorted = useMemo(() => {
    let list = [...dealers] as any[];
    if (filterCat !== "all") {
      if (filterCat === "pit_boss") list = list.filter(d => d.is_pit_boss);
      else list = list.filter(d => d.category === filterCat && !d.is_pit_boss);
    }
    if (filterStatus === "active") list = list.filter(d => d.is_active);
    else if (filterStatus === "fired") list = list.filter(d => !d.is_active);

    list.sort((a, b) => {
      const getCat = (d: any) => d.is_pit_boss ? "pit_boss" : d.category;
      switch (sortBy) {
        case "category": {
          const iA = DEALER_CATEGORIES.indexOf(getCat(a));
          const iB = DEALER_CATEGORIES.indexOf(getCat(b));
          return iA !== iB ? iA - iB : a.name.localeCompare(b.name);
        }
        case "name": return a.name.localeCompare(b.name);
        case "salary": return (b.salary || 0) - (a.salary || 0);
        case "onboarding": return (a.onboarding_date || "9999").localeCompare(b.onboarding_date || "9999");
        case "contract_end": return (a.contract_end || "9999").localeCompare(b.contract_end || "9999");
        case "days_left": {
          const daysA = getDaysLeft(a.contract_end);
          const daysB = getDaysLeft(b.contract_end);
          return (daysA ?? 99999) - (daysB ?? 99999);
        }
        default: return 0;
      }
    });
    return list;
  }, [dealers, sortBy, filterCat, filterStatus]);

  const handleAdd = () => {
    if (!name) return;
    if (!canManage) { toast.error("Manager or HR access required"); return; }
    const isPitBoss = category === "pit_boss";
    createDealer.mutate({ name, category: isPitBoss ? "dealer" : category, is_pit_boss: isPitBoss });
    setName("");
  };

  const calcYears = (startDate: string | null) => {
    if (!startDate) return "—";
    const start = new Date(startDate);
    const now = new Date();
    const years = (now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24 * 365.25);
    if (years < 1) return `${Math.floor(years * 12)}m`;
    return `${Math.floor(years)}y ${Math.floor((years % 1) * 12)}m`;
  };

  const formatSalary = (s: number | null) => {
    if (!s) return "—";
    return s.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  };

  const startEdit = (id: string, field: string, currentValue: string) => {
    setEditingCell({ id, field });
    setEditValue(currentValue);
  };

  const saveEdit = () => {
    if (!editingCell) return;
    const { id, field } = editingCell;
    if (field === "name") {
      if (editValue.trim()) updateDealer.mutate({ id, name: editValue.trim() });
    } else if (field === "salary") {
      const num = parseInt(editValue.replace(/\s/g, ""), 10);
      updateDealer.mutate({ id, salary: isNaN(num) ? null : num });
    } else if (field === "contract_start" || field === "contract_end" || field === "onboarding_date") {
      updateDealer.mutate({ id, [field]: editValue || null });
    }
    setEditingCell(null);
  };

  const handleEditKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") saveEdit();
    if (e.key === "Escape") setEditingCell(null);
  };

  const SortHeader = ({ field, label }: { field: string; label: string }) => (
    <th className="text-left text-xs font-medium text-muted-foreground uppercase px-4 py-2 cursor-pointer select-none hover:text-foreground transition-colors"
      onClick={() => setSortBy(field)}>
      <span className="inline-flex items-center gap-1">{label} {sortBy === field && <ArrowUpDown className="w-3 h-3" />}</span>
    </th>
  );

  return (
    <div className="space-y-4">
      <div className="flex gap-2 items-center flex-wrap">
        <Select value={filterCat} onValueChange={setFilterCat}>
          <SelectTrigger className="w-[150px]"><SelectValue placeholder="Category" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            {DEALER_CATEGORIES.map(c => (
              <SelectItem key={c} value={c}>{CATEGORY_LABELS[c]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="fired">Fired</SelectItem>
          </SelectContent>
        </Select>
        <div className="w-px h-6 bg-border mx-1" />
        <Input placeholder="Name" value={name} onChange={e => setName(e.target.value)} className="w-[200px]" disabled={!canManage}
          onKeyDown={e => { if (e.key === "Enter") handleAdd(); }}
        />
        <Select value={category} onValueChange={v => setCategory(v as DealerCategory)} disabled={!canManage}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {DEALER_CATEGORIES.map(c => (
              <SelectItem key={c} value={c}>{CATEGORY_LABELS[c]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button onClick={handleAdd} disabled={!name || !canManage}>
          <UserPlus className="w-4 h-4 mr-1" /> Add
        </Button>
      </div>

      <div className="cms-panel overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-border">
              {canSeePhoto && <th className="text-left text-xs font-medium text-muted-foreground uppercase px-2 py-2 w-10">📷</th>}
              <SortHeader field="category" label="Cat" />
              <SortHeader field="name" label="Name" />
              <SortHeader field="salary" label="Salary" />
              <SortHeader field="onboarding" label="Onboarding" />
              <th className="text-left text-xs font-medium text-muted-foreground uppercase px-4 py-2">Contract Start</th>
              <SortHeader field="contract_end" label="Contract End" />
              <th className="text-left text-xs font-medium text-muted-foreground uppercase px-4 py-2">Years</th>
              <SortHeader field="days_left" label="Days Left" />
              <th className="text-left text-xs font-medium text-muted-foreground uppercase px-4 py-2">Status</th>
              {canManage && <th className="text-center text-xs font-medium text-muted-foreground uppercase px-2 py-2 w-10">Del</th>}
            </tr>
          </thead>
          <tbody>
            {sorted.map((d: any) => {
              const catKey = d.is_pit_boss ? "pit_boss" : d.category;
              const daysLeft = getDaysLeft(d.contract_end);
              return (
                <tr key={d.id} className="border-b border-border last:border-0 hover:bg-muted/20">
                  {canSeePhoto && (
                    <EmployeePhotoCell
                      id={d.id}
                      name={d.name}
                      photoUrl={d.photo_url}
                      onUpdate={(id, url) => updateDealer.mutate({ id, photo_url: url })}
                      canManage={canManage}
                    />
                  )}
                  <td className="px-4 py-2">
                    <span className={`inline-flex items-center justify-center min-w-[24px] h-6 rounded px-1 text-[10px] font-mono font-bold ${CATEGORY_COLORS[catKey] || "text-muted-foreground bg-muted/20"}`}>
                      {CATEGORY_LETTER[catKey] || "?"}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-sm text-card-foreground font-medium cursor-pointer hover:bg-muted/30"
                    onClick={() => canManage && startEdit(d.id, "name", d.name)}>
                    {editingCell?.id === d.id && editingCell.field === "name" ? (
                      <Input className="h-7 w-40 text-sm" value={editValue} autoFocus
                        onChange={e => setEditValue(e.target.value)} onBlur={saveEdit} onKeyDown={handleEditKeyDown} />
                    ) : d.name}
                  </td>
                  <td className="px-4 py-2 text-sm text-card-foreground font-mono cursor-pointer hover:bg-muted/30"
                    onClick={() => startEdit(d.id, "salary", d.salary?.toString() || "")}>
                    {editingCell?.id === d.id && editingCell.field === "salary" ? (
                      <Input className="h-7 w-24 font-mono text-sm" value={editValue} autoFocus
                        onChange={e => setEditValue(e.target.value)} onBlur={saveEdit} onKeyDown={handleEditKeyDown} />
                    ) : formatSalary(d.salary)}
                  </td>
                  <td className="px-4 py-2 text-sm text-muted-foreground font-mono cursor-pointer hover:bg-muted/30"
                    onClick={() => startEdit(d.id, "onboarding_date", d.onboarding_date || "")}>
                    {editingCell?.id === d.id && editingCell.field === "onboarding_date" ? (
                      <input type="date" className="h-7 bg-background border border-border rounded px-2 text-sm font-mono text-foreground"
                        value={editValue} autoFocus onChange={e => setEditValue(e.target.value)} onBlur={saveEdit} onKeyDown={handleEditKeyDown} />
                    ) : d.onboarding_date || "—"}
                  </td>
                  <td className="px-4 py-2 text-sm text-muted-foreground font-mono cursor-pointer hover:bg-muted/30"
                    onClick={() => startEdit(d.id, "contract_start", d.contract_start || "")}>
                    {editingCell?.id === d.id && editingCell.field === "contract_start" ? (
                      <input type="date" className="h-7 bg-background border border-border rounded px-2 text-sm font-mono text-foreground"
                        value={editValue} autoFocus onChange={e => setEditValue(e.target.value)} onBlur={saveEdit} onKeyDown={handleEditKeyDown} />
                    ) : d.contract_start || "—"}
                  </td>
                  <td className="px-4 py-2 text-sm text-muted-foreground font-mono cursor-pointer hover:bg-muted/30"
                    onClick={() => startEdit(d.id, "contract_end", d.contract_end || "")}>
                    {editingCell?.id === d.id && editingCell.field === "contract_end" ? (
                      <input type="date" className="h-7 bg-background border border-border rounded px-2 text-sm font-mono text-foreground"
                        value={editValue} autoFocus onChange={e => setEditValue(e.target.value)} onBlur={saveEdit} onKeyDown={handleEditKeyDown} />
                    ) : d.contract_end || "—"}
                  </td>
                  <td className="px-4 py-2 text-sm text-muted-foreground font-mono">{calcYears(d.onboarding_date)}</td>
                  <td className="px-4 py-2">
                    <span className={`font-mono text-xs font-bold ${daysLeft === null ? "text-muted-foreground" : daysLeft <= 40 ? "text-red-600 dark:text-red-400" : daysLeft <= 90 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                      {daysLeft === null ? "—" : `${daysLeft}d`}
                    </span>
                  </td>
                  <td className="px-4 py-2">
                    <button onClick={() => {
                      if (!canManage) { toast.error("Manager or HR access required"); return; }
                      updateDealer.mutate({ id: d.id, is_active: !d.is_active });
                    }}
                      className={`text-xs font-medium cursor-pointer hover:underline ${d.is_active ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                      {d.is_active ? "Active" : "Fired"}
                    </button>
                  </td>
                  {canManage && (
                    <td className="px-2 py-2 text-center">
                      <button
                        onClick={() => {
                          if (!window.confirm(`Permanently delete "${d.name}"? This cannot be undone. Use only to remove mistakenly entered names.`)) return;
                          deleteDealer.mutate(d.id, {
                            onSuccess: () => toast.success("Employee deleted"),
                            onError: (e: any) => toast.error(e?.message || "Delete failed"),
                          });
                        }}
                        title="Delete employee permanently"
                        className="inline-flex items-center justify-center w-7 h-7 rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// =================== MONTHLY ROTA GRID ===================
const RotaGrid = ({ month, businessToday, readOnly = false, pitUnit, setPitUnit }: {
  month: string; businessToday: string; readOnly?: boolean;
  pitUnit: PitUnitView; setPitUnit: (value: PitUnitView) => void;
}) => {
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const startDate = `${month}-01`;
  const endDate = `${month}-${String(daysInMonth).padStart(2, "0")}`;

  const { activeCasino } = useCasino();
  const hoursScope = usesDodomaShiftGrid(activeCasino) ? "pit_dodoma" : usesArushaShiftGrid(activeCasino) ? "pit_arusha" : "pit";
  const pitUnitHours = useUnitHoursMaps(activeCasino?.id, "pit");
  const { data: rotaDealerCodes = [] } = useShiftCodes(activeCasino?.id, "pit", "dealers");
  const { data: rotaBossCodes = [] } = useShiftCodes(activeCasino?.id, "pit", "pit_bosses");
  const rotaShifts: string[] = useMemo(() => {
    const out: string[] = [...ROTA_SHIFTS];
    for (const c of [...rotaDealerCodes, ...rotaBossCodes]) {
      const k = String(c.code || "").toUpperCase();
      if (k && !out.includes(k)) out.push(k);
    }
    return sortShiftsByTime(out, [...rotaDealerCodes, ...rotaBossCodes]);
  }, [rotaDealerCodes, rotaBossCodes]);
  const pitCodesActive = `${month}-01` >= SHIFT_CODES_FROM;
  const { data: legacyPitCodes = [] } = useShiftCodes(activeCasino?.id, "pit");
  const codesForUnit = (unit: "dealers" | "pit_bosses") => {
    const scoped = unit === "dealers" ? rotaDealerCodes : rotaBossCodes;
    return scoped.length ? scoped : legacyPitCodes;
  };
  const isWorking = (code: string, unit: "dealers" | "pit_bosses") => {
    const configured = codesForUnit(unit).find(c => c.code.toUpperCase() === code);
    return configured ? configured.is_working : codesForUnit(unit).length === 0 && !["L", "O", "E"].includes(code);
  };
  const eligibleShifts = rotaShifts.filter(code =>
    (pitUnit !== "pit_bosses" && isWorking(code, "dealers")) ||
    (pitUnit !== "dealers" && isWorking(code, "pit_bosses"))
  );
  const shiftsForUnit = (unit: "dealers" | "pit_bosses") => rotaShifts.filter(code => isWorking(code, unit));
  const labelForUnit = (code: string, unit: "dealers" | "pit_bosses") =>
    formatShiftCodeLegend(codesForUnit(unit).find(c => c.code.toUpperCase() === code)) ??
    (usesArushaShiftGrid(activeCasino) ? ARUSHA_PIT_SHIFT_LABELS : SHIFT_LABELS)[code] ?? code;
  const { data: dealers = [] } = useDealers();
  const { data: rota = [] } = usePitRotaRange(startDate, endDate);
  const { data: monthAttendance = [] } = useDealerAttendanceRange(startDate, endDate);
  const { data: rolesAtMonth } = useRolesAtDate(startDate);
  const setRotaRaw = useSetPitRota();
  const deleteRotaRaw = useDeletePitRota();
  const guard = () => { if (readOnly) { toast.error("Rota is locked or read-only"); return false; } return true; };
  const setRota = { mutate: (v: any) => { if (guard()) setRotaRaw.mutate(v); } };
  const deleteRota = { mutate: (v: any) => { if (guard()) deleteRotaRaw.mutate(v); } };

  // Apply role-at-date overrides: re-categorize each dealer by the role that
  // was effective at the FIRST DAY of the displayed month. This keeps a past
  // month showing Abraham under "Inspector" even after he becomes a Pit Boss.
  const dealersForMonth = useMemo(() => {
    if (!rolesAtMonth) return dealers;
    return dealers.map((d: any) => {
      const r = rolesAtMonth.get(d.id);
      if (!r) return d;
      // Only override if role record actually covers the month start
      // (employee may have been hired mid-month — then keep current view).
      return {
        ...d,
        is_pit_boss: r.is_pit_boss,
        category: r.is_pit_boss ? "pit_boss" : ((r.dealer_category as any) ?? d.category),
      };
    });
  }, [dealers, rolesAtMonth]);

  const [showDealers, setShowDealers] = useState(false);
  const [showBosses, setShowBosses] = useState(false);
  const {order, sort} = useScheduleOrder();
  const dealerRoster = dealersForMonth.filter(d => d.is_active && !d.is_pit_boss);
  const bossRoster = dealersForMonth.filter(d => d.is_active && d.is_pit_boss);
  const activeDealers = pitUnit === "pit_bosses" ? [] : ordered(sortByCategory(dealerRoster, "category"), order, person => person.name || "");
  const pitBosses = pitUnit === "dealers" ? [] : ordered(sortByCategory(bossRoster, "category"), order, person => person.name || "");

  const currentBusinessDay = currentBusinessDayInMonth(month, businessToday);
  const todayDay = currentBusinessDay ?? -1;
  const isCurrentMonth = currentBusinessDay !== null;

  const getRotaEntry = (dealerId: string, day: number) => {
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    return rota.find(r => r.dealer_id === dealerId && r.date === dateStr);
  };

  const getAttendanceEntry = (dealerId: string, day: number) => {
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    return monthAttendance.find((a: any) => a.dealer_id === dealerId && a.date === dateStr);
  };

  const getDisplayShift = (dealerId: string, day: number): { shift: string; isAuto: boolean } | null => {
    const rotaEntry = getRotaEntry(dealerId, day);
    if (rotaEntry) return { shift: rotaEntry.shift, isAuto: false };
    const att = getAttendanceEntry(dealerId, day);
    if (att) {
      const val = String((att as any).value);
      const num = Number(val);
      if (!isNaN(num) && num > 0) return { shift: "E", isAuto: true };
    }
    return null;
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>, dealerId: string, day: number) => {
    // Ensure the cell receives focus so Delete/Backspace can clear it on next keystroke.
    (e.currentTarget as HTMLButtonElement).focus();
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    const current = getRotaEntry(dealerId, day);
    // Shift+Click or Alt+Click — instant clear.
    if (current && (e.shiftKey || e.altKey)) {
      deleteRota.mutate({ dealer_id: dealerId, date: dateStr });
      return;
    }
    if (!current) {
      setRota.mutate({ dealer_id: dealerId, date: dateStr, shift: "M" });
    } else {
      const idx = rotaShifts.indexOf(current.shift as typeof ROTA_SHIFTS[number]);
      if (idx >= 0 && idx < rotaShifts.length - 1) {
        setRota.mutate({ dealer_id: dealerId, date: dateStr, shift: rotaShifts[idx + 1] as any });
      } else {
        deleteRota.mutate({ dealer_id: dealerId, date: dateStr });
      }
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLButtonElement>, dealerId: string, day: number) => {
    e.preventDefault();
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    const current = getRotaEntry(dealerId, day);
    if (current) deleteRota.mutate({ dealer_id: dealerId, date: dateStr });
  };

  const focusNextCell = (current: HTMLElement) => {
    const td = current.closest("td");
    const nextTd = td?.nextElementSibling;
    const nextBtn = nextTd?.querySelector("button") as HTMLElement;
    if (nextBtn) { nextBtn.focus(); return; }
    const tr = td?.closest("tr");
    const nextRow = tr?.nextElementSibling;
    const firstBtn = nextRow?.querySelector("td:nth-child(3) button") as HTMLElement;
    firstBtn?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent, dealerId: string, day: number) => {
    const key = e.key.toUpperCase();
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    // Pressing "E" cycles Extra shifts: EM → ESW → EN → EM.
    if (key === "E") {
      e.preventDefault();
      const current = getRotaEntry(dealerId, day)?.shift;
      const next = current === "EM" ? "ESW" : current === "ESW" ? "EN" : "EM";
      setRota.mutate({ dealer_id: dealerId, date: dateStr, shift: next as any });
      focusNextCell(e.target as HTMLElement);
      return;
    }
    // "W" (or "S") sets the Swing shift (SW).
    if (key === "W" || key === "S") {
      e.preventDefault();
      setRota.mutate({ dealer_id: dealerId, date: dateStr, shift: "SW" as any });
      focusNextCell(e.target as HTMLElement);
      return;
    }
    if (rotaShifts.includes(key as typeof ROTA_SHIFTS[number])) {
      e.preventDefault();
      setRota.mutate({ dealer_id: dealerId, date: dateStr, shift: key as typeof ROTA_SHIFTS[number] });
      focusNextCell(e.target as HTMLElement);
    } else if (key === " " || e.code === "Space") {
      e.preventDefault();
      focusNextCell(e.target as HTMLElement);
    } else if (key === "BACKSPACE" || key === "DELETE") {
      e.preventDefault();
      deleteRota.mutate({ dealer_id: dealerId, date: dateStr });
    } else if (key === "ARROWRIGHT" || key === "TAB") {
      e.preventDefault();
      focusNextCell(e.target as HTMLElement);
    } else if (key === "ARROWLEFT") {
      e.preventDefault();
      const prev = (e.target as HTMLElement)?.closest("td")?.previousElementSibling?.querySelector("button") as HTMLElement;
      prev?.focus();
    } else if (key === "ARROWDOWN") {
      e.preventDefault();
      const td = (e.target as HTMLElement).closest("td");
      const idx2 = td ? Array.from(td.parentElement!.children).indexOf(td) : -1;
      const nextRow = td?.closest("tr")?.nextElementSibling;
      (nextRow?.children[idx2]?.querySelector("button") as HTMLElement)?.focus();
    } else if (key === "ARROWUP") {
      e.preventDefault();
      const td = (e.target as HTMLElement).closest("td");
      const idx2 = td ? Array.from(td.parentElement!.children).indexOf(td) : -1;
      const prevRow = td?.closest("tr")?.previousElementSibling;
      (prevRow?.children[idx2]?.querySelector("button") as HTMLElement)?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent, dealerId: string, day: number) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text").trim().toUpperCase();
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    const values = text.split(/[\s,]+/);
    if (values.length === 1 && rotaShifts.includes(values[0] as typeof ROTA_SHIFTS[number])) {
      setRota.mutate({ dealer_id: dealerId, date: dateStr, shift: values[0] as typeof ROTA_SHIFTS[number] });
    } else if (values.length > 1) {
      values.forEach((v, i) => {
        const d = day + i;
        if (d <= daysInMonth && rotaShifts.includes(v as typeof ROTA_SHIFTS[number])) {
          const ds = `${month}-${String(d).padStart(2, "0")}`;
          setRota.mutate({ dealer_id: dealerId, date: ds, shift: v as typeof ROTA_SHIFTS[number] });
        }
      });
    }
  };

  const getDealerStats = (dealerId: string) => {
    const counts: Record<string, number> = {};
    let hours = 0;
    const isBoss = dealersForMonth.find((x: any) => x.id === dealerId)?.is_pit_boss;
    const rotaHoursOverride = pitCodesActive ? pitUnitHours(isBoss ? "pit_bosses" : "dealers") : undefined;
    days.forEach(day => {
      const display = getDisplayShift(dealerId, day);
      if (display) {
        counts[display.shift] = (counts[display.shift] || 0) + 1;
        hours += predictedShiftHours(display.shift, hoursScope, rotaHoursOverride);
      }
    });
    return { counts, hours };
  };

  const renderDealerRows = (dealerList: any[], label: string, accentColor: string, extraRowClass = "", forcePitBoss = false) => (
    <>
      <tr className={extraRowClass}>
        <td colSpan={days.length + 3 + summaryShifts.length} className="px-0 py-0 sticky left-0">
          <div className={`flex items-center gap-2 px-3 py-1 border-b-2 ${accentColor}`}>
            <span className="text-[10px] font-mono font-semibold uppercase tracking-wider">{label}</span>
            <span className="text-[10px] font-mono text-muted-foreground">({dealerList.length})</span>
          </div>
        </td>
      </tr>
      {dealerList.map((dealer: any, idx: number) => {
        const stats = getDealerStats(dealer.id);
        const catKey = forcePitBoss ? "pit_boss" : dealer.category;
        return (
          <tr key={dealer.id} className={`border-b border-border last:border-0 ${idx % 2 === 0 ? "" : "bg-muted/10"} ${extraRowClass}`}>
            <td className={`px-1 py-1 text-center sticky left-0 z-10 ${idx % 2 === 0 ? "bg-card" : "bg-card/95"}`}>
              <span className={`inline-flex items-center justify-center w-5 h-5 rounded text-[9px] font-mono font-bold ${CATEGORY_COLORS[catKey] || "text-muted-foreground bg-muted/20"}`}>
                {CATEGORY_LETTER[catKey] || "?"}
              </span>
            </td>
            <td className={`px-1 py-1 text-[13px] font-medium text-card-foreground sticky left-[28px] z-10 ${idx % 2 === 0 ? "bg-card" : "bg-card/95"}`}>
              <span className={`inline-flex items-center w-full rounded px-2 py-0.5 ${CATEGORY_ROW_TINT[catKey] || ""}`}>
                <span className="text-muted-foreground font-mono mr-1.5">{idx + 1}.</span>{dealer.name}
              </span>
            </td>
            <td className="schedule-hours px-2 py-1 text-center border-l border-border/25"><span className="text-xs font-mono font-bold text-primary">{stats.hours ? formatAttendanceHours(stats.hours) : ""}</span></td>
            {days.map(day => {
              const display = getDisplayShift(dealer.id, day);
              const isToday = isCurrentMonth && day === todayDay;
              const dateObj = new Date(y, m - 1, day);
              const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
              return (
                <td key={day} {...dayProps(month, day)} className={cn("px-0.5 py-0.5 text-center", isToday ? ROTA_CURRENT_DAY_CELL : cn("border-l border-border/25", isWeekend && "bg-muted/15"))}>
                  <CellPicker
                    value={display?.shift ?? null}
                    display={display?.shift || "·"}
                    title={display ? `${display.shift} · ${labelForUnit(display.shift, forcePitBoss ? "pit_bosses" : "dealers")}${display.isAuto ? " (auto)" : ""}` : "Pick shift"}
                    rows={[{
                      options: rotaShifts.map(s => ({
                        value: s,
                        label: s,
                        title: labelForUnit(s, forcePitBoss ? "pit_bosses" : "dealers"),
                        className: getShiftColor(s),
                      })),
                    }]}
                    onSelect={(v) => {
                      const dateStr = `${month}-${String(day).padStart(2, "0")}`;
                      if (v === null) deleteRota.mutate({ dealer_id: dealer.id, date: dateStr });
                      else setRota.mutate({ dealer_id: dealer.id, date: dateStr, shift: v as typeof ROTA_SHIFTS[number] });
                    }}
                    onKeyDown={e => handleKeyDown(e, dealer.id, day)}
                    onPaste={e => handlePaste(e as any, dealer.id, day)}
                    cellClassName={`w-full h-8 rounded text-xs font-mono font-semibold transition-colors focus:outline-none focus:ring-1 focus:ring-primary ${
                      display
                        ? `${getShiftColor(display.shift)} ${display.isAuto ? "border border-dashed border-emerald-500/50" : ""}`
                        : "bg-transparent hover:bg-muted/50 text-muted-foreground/40 hover:text-muted-foreground"
                    }`}
                  />
                </td>
              );
            })}
            {summaryShifts.map(code => (
              <td key={code} className="px-1 py-1 text-center border-l border-border/25"><span className={stats.counts[code] && isWorking(code, forcePitBoss ? "pit_bosses" : "dealers") ? `inline-flex min-w-6 h-6 items-center justify-center rounded px-1 text-xs font-mono ${getShiftColor(code)}` : ""}>{isWorking(code, forcePitBoss ? "pit_bosses" : "dealers") ? stats.counts[code] || "" : ""}</span></td>
            ))}
          </tr>
        );
      })}
    </>
  );

  const activeDealersCodes = shiftsForUnit("dealers").filter(c => days.some(day => activeDealers.some(d => getDisplayShift(d.id, day)?.shift === c)));
  const pitBossesCodes = shiftsForUnit("pit_bosses").filter(c => days.some(day => pitBosses.some(d => getDisplayShift(d.id, day)?.shift === c)));
  const summaryShifts = eligibleShifts.filter(code =>
    (pitUnit !== "pit_bosses" && activeDealersCodes.includes(code)) ||
    (pitUnit !== "dealers" && pitBossesCodes.includes(code)));
  return (
    <>
      <div className="print-title hidden">{`Live Game Rota — ${month}`}</div>
      <div className="no-print mb-3 flex flex-wrap items-center gap-2">
        <ScheduleDepartmentLinks mode="rota" />
        {sort}
        <PitUnitTabs value={pitUnit} onChange={setPitUnit} dealers={dealerRoster.length} pitBosses={bossRoster.length} />
      </div>
      <div onScroll={markScroll} className="cms-panel schedule-panel schedule-live overflow-x-auto print-target">
      <table {...gridEvents} data-mode="rota" className="w-full min-w-max border-collapse table-fixed">
        <thead>
          <tr className="border-b border-border">
            <th className="text-center text-xs font-medium text-muted-foreground uppercase px-0.5 py-2 sticky left-0 bg-card z-10 w-7">C</th>
            <th className="text-left text-xs font-medium text-muted-foreground uppercase px-1 py-2 sticky left-[28px] bg-card z-10 w-[180px]">Employee</th>

            <th className="schedule-hours text-center text-[10px] font-medium text-primary uppercase px-1 py-2 w-10" title="Planned hours (forecast)">Hours</th>
            {days.map(day => {
              const dateObj = new Date(y, m - 1, day);
              const weekday = WEEKDAYS[dateObj.getDay()];
              const isToday = isCurrentMonth && day === todayDay;
              const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
              return (
                <th key={day} {...dayProps(month, day)} className={cn("text-center px-0 py-1", isToday ? ROTA_CURRENT_DAY_HEADER : cn("border-l border-border/25", isWeekend && "bg-muted/30"))}>
                   <div className="text-[10px] text-muted-foreground leading-tight">{weekday}</div>
                  <div className={`text-xs font-mono leading-tight ${isToday ? "text-primary font-bold" : "text-card-foreground"}`}>{day}</div>
                </th>
              );
            })}
            {summaryShifts.map(code => <th key={code} title={labelForUnit(code, pitUnit === "pit_bosses" ? "pit_bosses" : "dealers")} className="text-center px-1 py-2 min-w-8"><span className={`inline-flex min-w-6 h-6 items-center justify-center rounded px-1 text-[11px] font-mono ${getShiftColor(code)}`}>{code}</span></th>)}
          </tr>
        </thead>
        <tbody>
          {renderDealerRows(activeDealers, "Dealers", "border-blue-400 dark:border-blue-500/50 text-blue-600 dark:text-blue-400")}
          {activeDealers.length > 0 && ["All", ...activeDealersCodes].map((code, index) => (
            <tr key={code} className={cn("shift-summary", index === 0 && "border-t border-border", code !== "All" && !showDealers && "summary-hidden")}>
               <td colSpan={2} className="px-1 py-1 text-[11px] font-mono font-bold text-card-foreground sticky left-0 bg-card z-10"><span className={code === "All" ? "inline-flex items-center h-6 rounded px-2 bg-muted text-foreground" : `inline-flex items-center h-6 rounded px-2 ${getShiftColor(code)}`}>Σ {code}</span>{code === "All" && activeDealersCodes.length > 0 && <ShiftSummaryToggle expanded={showDealers} toggle={() => setShowDealers(v => !v)} />}</td>
              <td className="schedule-hours" />
              {days.map(day => {
                const count = activeDealers.filter(d => {
                  const shift = getDisplayShift(d.id, day)?.shift;
                  return code === "All" ? !!shift && shiftsForUnit("dealers").includes(shift) : shift === code;
                }).length;
                 return <td key={day} {...dayProps(month, day)} className={cn("text-center px-0.5 py-1", isCurrentMonth && day === todayDay && ROTA_CURRENT_DAY_CELL)}><span className={count ? `inline-flex min-w-6 h-6 items-center justify-center rounded px-1 text-[11px] font-mono font-bold ${code === "All" ? "bg-muted text-foreground" : getShiftColor(code)}` : ""}>{count || ""}</span></td>;
              })}
              {summaryShifts.length > 0 && <td colSpan={summaryShifts.length} />}
            </tr>
          ))}
          {pitBosses.length > 0 && (
            <>
              <tr className="hidden print:table-row border-t-2 border-border bg-muted/20 no-print">
                <th className="text-center text-xs font-medium text-muted-foreground uppercase px-0.5 py-2 sticky left-0 bg-card z-10 w-7">C</th>
                <th className="text-left text-xs font-medium text-muted-foreground uppercase px-1 py-2 sticky left-[28px] bg-card z-10 w-[180px]">Employee</th>
                <th className="schedule-hours text-center text-[10px] font-medium text-primary uppercase px-1 py-2 w-10" title="Planned hours (forecast)">Hours</th>
                {days.map(day => {
                  const dateObj = new Date(y, m - 1, day);
                  const weekday = WEEKDAYS[dateObj.getDay()];
                  const isToday = isCurrentMonth && day === todayDay;
                  const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
                  return (
                    <th key={day} {...dayProps(month, day)} className={cn("text-center px-0 py-1", isToday ? ROTA_CURRENT_DAY_HEADER : cn("border-l border-border/25", isWeekend && "bg-muted/30"))}>
                       <div className="text-[10px] text-muted-foreground leading-tight">{weekday}</div>
                      <div className={`text-xs font-mono leading-tight ${isToday ? "text-primary font-bold" : "text-card-foreground"}`}>{day}</div>
                    </th>
                  );
                })}
                {summaryShifts.map(code => <th key={code} title={labelForUnit(code, "pit_bosses")} className="text-center px-1 py-2 min-w-8"><span className={`inline-flex min-w-6 h-6 items-center justify-center rounded px-1 text-[11px] font-mono ${getShiftColor(code)}`}>{code}</span></th>)}
              </tr>
              {renderDealerRows(pitBosses, "Pit Bosses", "border-purple-400 dark:border-purple-500/50 text-purple-600 dark:text-purple-400", "no-print", true)}
              {["All", ...pitBossesCodes].map((code, index) => (
                <tr key={code} className={cn("shift-summary", index === 0 && "border-t border-border", code !== "All" && !showBosses && "summary-hidden", "no-print")}>
                   <td colSpan={2} className="px-1 py-1 text-[11px] font-mono font-bold text-card-foreground sticky left-0 bg-card z-10"><span className={code === "All" ? "inline-flex items-center h-6 rounded px-2 bg-muted text-foreground" : `inline-flex items-center h-6 rounded px-2 ${getShiftColor(code)}`}>Σ {code}</span>{code === "All" && pitBossesCodes.length > 0 && <ShiftSummaryToggle expanded={showBosses} toggle={() => setShowBosses(v => !v)} />}</td>
                  <td className="schedule-hours" />
                  {days.map(day => {
                    const count = pitBosses.filter(d => {
                      const shift = getDisplayShift(d.id, day)?.shift;
                      return code === "All" ? !!shift && shiftsForUnit("pit_bosses").includes(shift) : shift === code;
                    }).length;
                     return <td key={day} {...dayProps(month, day)} className={cn("text-center px-0.5 py-1", isCurrentMonth && day === todayDay && ROTA_CURRENT_DAY_CELL)}><span className={count ? `inline-flex min-w-6 h-6 items-center justify-center rounded px-1 text-[11px] font-mono font-bold ${code === "All" ? "bg-muted text-foreground" : getShiftColor(code)}` : ""}>{count || ""}</span></td>;
                  })}
                  {summaryShifts.length > 0 && <td colSpan={summaryShifts.length} />}
                </tr>
              ))}
            </>
          )}
        </tbody>
      </table>
    </div>
    </>
  );
};

// =================== DAILY ATTENDANCE ===================
const AttendanceGrid = ({ month, readOnly = false, monthControl, legend, pitUnit, setPitUnit }: {
  pitUnit: PitUnitView; setPitUnit: (value: PitUnitView) => void;
  month: string; readOnly?: boolean; monthControl: React.ReactNode; legend: React.ReactNode;
}) => {
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const startDate = `${month}-01`;
  const endDate = `${month}-${String(daysInMonth).padStart(2, "0")}`;

  const { activeCasino: activeCasinoForAtt } = useCasino();
  const { data: dealers = [] } = useDealers();
  const { data: monthAttendance = [], isSuccess: attendanceLoaded, isFetching: attendanceFetching } = useDealerAttendanceRange(startDate, endDate);
  const { data: rota = [], isSuccess: rotaLoaded } = usePitRotaRange(startDate, endDate);
  const { data: closedDates = new Set<string>() } = useClosedBusinessDates(startDate, endDate);
  const { data: effectiveBusinessDate } = useEffectiveBusinessDate();
  const setAttendanceRaw = useSetDealerAttendance();
  const setAttendance = { mutate: (v: any) => {
    if (readOnly) { toast.error("Manager Access required to edit past months"); return; }
    setAttendanceRaw.mutate(v);
  } };

  const {order, sort} = useScheduleOrder();
  const dealerRoster = dealers.filter(d => d.is_active && !d.is_pit_boss);
  const bossRoster = dealers.filter(d => d.is_active && d.is_pit_boss);
  const dealersInUnit = pitUnit === "pit_bosses" ? [] : ordered(sortByCategory(dealerRoster, "category"), order, person => person.name || "");
  const bossesInUnit = pitUnit === "dealers" ? [] : ordered(sortByCategory(bossRoster, "category"), order, person => person.name || "");
  const [source, setSource] = useState<AttendanceSource>("all");
  const sources = useAttendanceSources(month, source);
  const sourceKey = (id: string, day: number) => attendanceDayKey(id, attendanceDate(month, day));
  const getDevice = (id: string, day: number) => sources.deviceDays.get(sourceKey(id, day));
  const matchesSource = (id: string, day: number) => matchesAttendanceSource(
    source, getDevice(id, day), sources.autoDays.get(sourceKey(id, day)),
  );
  const activeDealers = dealersInUnit.filter(dealer => days.some(day => matchesSource(dealer.id, day)));
  const pitBosses = bossesInUnit.filter(dealer => days.some(day => matchesSource(dealer.id, day)));

  const attHoursScope = usesDodomaShiftGrid(activeCasinoForAtt) ? "pit_dodoma" : usesArushaShiftGrid(activeCasinoForAtt) ? "pit_arusha" : "pit";
  const pitAttUnitHours = useUnitHoursMaps((activeCasinoForAtt as any)?.id, "pit");

  const dealerCodeHours = (dealerId: string) => {
    const d: any = dealers.find((x: any) => x.id === dealerId);
    return pitAttUnitHours(d?.is_pit_boss ? "pit_bosses" : "dealers");
  };

  const getRotaShift = (dealerId: string, day: number): string | null => {
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    const entry = rota.find((r: any) => r.dealer_id === dealerId && r.date === dateStr);
    if (!entry) return null;
    const s = String(entry.shift || "").toUpperCase();
    return isWorkingRotaCode(s, dealerCodeHours(dealerId)) ? s : null;
  };

  const todayDay = currentBusinessDayInMonth(month, effectiveBusinessDate || getBusinessDate()) ?? -1;
  const isCurrentMonth = todayDay !== -1;

  const getRecordedValue = (dealerId: string, day: number) => {
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    const entry = monthAttendance.find((a: any) => a.dealer_id === dealerId && a.date === dateStr);
    return entry ? String((entry as any).value) : "";
  };

  const getValue = (dealerId: string, day: number) => {
    if (!matchesSource(dealerId, day)) return "";
    if (source === "auto") return String(sources.autoDays.get(sourceKey(dealerId, day))!.auto_hours);
    return displayedAttendanceValue(getRecordedValue(dealerId, day), getDevice(dealerId, day));
  };

  // Parse attendance value into kind + numeric hours.
  // Supported: "" | A | S | SP | L | <n> | <n>S | <n>L
  const parseValue = parseAttValue;

  const handleSave = (dealerId: string, day: number, val: string) => {
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    const next = normalizeAttInput(val, dateStr >= SHIFT_CODES_FROM ? dealerCodeHours(dealerId) : undefined);
    if (next === null) return;
    setAttendance.mutate({ dealer_id: dealerId, date: dateStr, value: next });
  };


  // Auto-fill: a day is auto-filled with 9 hours ONLY if its business day has
  // been CLOSED (record exists in `business_day_closures`). The current open
  // business day is NEVER auto-filled — double-guarded with both
  // closedDates membership AND a hard check against today's business date.
  // Cells that already have any value (S, A, "{n}S", number) are skipped.
  const autoFilledRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (readOnly) return;
    if (!dealers.length) return;
    // CRITICAL: never auto-fill before attendance has actually been fetched.
    // Otherwise the effect can fire while `monthAttendance = []` (default) and
    // overwrite real A/S/SP entries in the DB with hours derived from rota.
    if (!attendanceLoaded || attendanceFetching) return;
    if (!rotaLoaded) return;
    if (!closedDates || closedDates.size === 0) return;

    const todayBd = effectiveBusinessDate || getBusinessDate();
    // Без known todayBd auto-fill вообще не работает — иначе stale cache может
    // подтянуть текущий открытый день и записать в него 9 часов.
    if (!todayBd) return;
    const allActive = [...dealersInUnit, ...bossesInUnit];
    for (const d of allActive) {
      for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${month}-${String(day).padStart(2, "0")}`;
        // HARD GUARD #1: never auto-fill the current open business day OR future.
        if (dateStr >= todayBd) continue;
        // HARD GUARD #2: closure record must exist for that date.
        if (!closedDates.has(dateStr)) continue;
        const key = `${d.id}|${dateStr}`;
        if (autoFilledRef.current.has(key)) continue;

        const rotaShift = getRotaShift(d.id, day);
        if (!rotaShift) continue;

        if (getRecordedValue(d.id, day) !== "") continue;

        // Shift-aware auto-fill hours — Extra shifts mirror their base shift
        // (EM=M, ESW=SW, EN=N) and the Arusha grid uses its own hours.
        const fillValue = String(predictedShiftHours(rotaShift, attHoursScope, dateStr >= SHIFT_CODES_FROM ? pitAttUnitHours((d as any).is_pit_boss ? "pit_bosses" : "dealers") : undefined) || 9);

        autoFilledRef.current.add(key);
        setAttendanceRaw.mutate({ dealer_id: d.id, date: dateStr, value: fillValue });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealers, monthAttendance, rota, month, readOnly, closedDates, effectiveBusinessDate]);

  const getDealerTotals = (dealerId: string) => {
    let shifts = 0;
    let hours = 0;
    let absent = 0;
    let sick = 0;
    let late = 0;
    days.forEach(day => {
      const val = getValue(dealerId, day);
      const p = parseValue(val);
      if (p.kind === "absent") { absent += 1; return; }
      if (p.kind === "sick") { sick += 1; return; }
      if (p.kind === "suspend") { absent += 1; return; }
      if (p.kind === "late") { late += 1; return; }
      if (p.kind === "hours" && p.hours > 0) {
        shifts += 1;
        hours += p.hours;
        return;
      }
      if (p.kind === "hours-sick" || p.kind === "hours-late") {
        // Counts both: worked hours AND the incident (sick / late).
        if (p.kind === "hours-sick") sick += 1; else late += 1;
        if (p.hours > 0) { shifts += 1; hours += p.hours; }
      }
    });
    return { shifts, hours, absent, sick, late };
  };


  const renderAttendanceRows = (dealerList: any[], label: string, accentColor: string) => (
    <>
      <tr>
        <td colSpan={days.length + 6} className="px-0 py-0 sticky left-0">
          <div className={`flex items-center gap-2 px-3 py-1 border-b-2 ${accentColor}`}>
            <span className="text-[10px] font-mono font-semibold uppercase tracking-wider">{label}</span>
            <span className="text-[10px] font-mono text-muted-foreground">({dealerList.length})</span>
          </div>
        </td>
      </tr>
      {dealerList.map((dealer: any, idx: number) => {
        const totals = getDealerTotals(dealer.id);
        return (
          <tr key={dealer.id} className={`border-b border-border last:border-0 ${idx % 2 === 0 ? "" : "bg-muted/10"}`}>
            <td className={`px-1 py-1 text-center sticky left-0 z-10 ${idx % 2 === 0 ? "bg-card" : "bg-card/95"}`}>
              <span className={`inline-flex items-center justify-center w-5 h-5 rounded text-[9px] font-mono font-bold ${CATEGORY_COLORS[dealer.category] || "text-muted-foreground bg-muted/20"}`}>
                {CATEGORY_LETTER[dealer.category] || "?"}
              </span>
            </td>
            <td className={`px-1 py-1 text-[13px] font-medium text-card-foreground sticky left-[28px] z-10 ${idx % 2 === 0 ? "bg-card" : "bg-card/95"}`}>
              <span className={`inline-flex items-center w-full rounded px-2 py-0.5 ${CATEGORY_ROW_TINT[dealer.is_pit_boss ? "pit_boss" : dealer.category] || ""}`}>
                <span className="text-muted-foreground font-mono mr-1.5">{idx + 1}.</span>{dealer.name}
              </span>
            </td>
            <td className="schedule-hours px-2 py-1 text-center"><span className="text-[10px] font-mono font-bold text-primary">{totals.hours ? formatAttendanceHours(totals.hours) : ""}</span></td>
            {days.map(day => {
              const val = getValue(dealer.id, day);
              const isToday = isCurrentMonth && day === todayDay;
              const dateObj = new Date(y, m - 1, day);
              const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
              const parsed = parseValue(val);
              const isStatus = isStatusCode(parsed.kind);
              const isHoursSick = parsed.kind === "hours-sick";
              const isHoursLate = parsed.kind === "hours-late";
              const isHours = parsed.kind === "hours";
              const rotaShift = getRotaShift(dealer.id, day);
              const isScheduled = !!rotaShift;
              const isEmpty = val === "";
              const cellTitle = isHoursSick
                ? `Sick — worked ${formatAttendanceHours(parsed.hours)} then went home`
                : isHoursLate ? `Late — worked ${formatAttendanceHours(parsed.hours)}` : undefined;
              return (
                <td key={day} {...dayProps(month, day)} className={`px-0.5 py-0.5 text-center border-l border-border/25 ${isToday ? ROTA_CURRENT_DAY_CELL : isWeekend ? "bg-muted/15" : ""}`}>
                  {!matchesSource(dealer.id, day) ? <span aria-hidden="true" className="text-muted-foreground/40"></span>
                    : getDevice(dealer.id, day) ? <DeviceAttendanceCell day={getDevice(dealer.id, day)!} />
                    : source === "auto" ? <span title="Auto" className="font-mono text-xs">{attendanceLabel(val)}</span>
                    : <CellPicker
                    value={val || null}
                    display={attendanceLabel(val) || ""}
                    title={cellTitle || (isHours ? (isExtraShift(rotaShift) ? "Extra shift · " : "Recorded · ") + attendanceLabel(val) : undefined) || (isScheduled && isEmpty ? "Planned " + rotaShift + " · No recorded time" : undefined)}

                    rows={[
                      { options: [
                        { value: "A", label: "A", className: ATT_COLORS["A"] },
                        { value: "S", label: "S", className: ATT_COLORS["S"] },
                        { value: "L", label: "L", className: ATT_COLORS["L"] },
                        { value: "SP", label: "SP", className: ATT_COLORS["SP"] },
                      ]},
                      { label: "Shifts", options: [
                        { value: "EM", label: "EM", className: UNIFIED_SHIFT_COLORS["EM"] },
                        { value: "ESW", label: "ESW", className: UNIFIED_SHIFT_COLORS["ESW"] },
                        { value: "EN", label: "EN", className: UNIFIED_SHIFT_COLORS["EN"] },
                      ]},
                      { label: "Hours", options: Array.from({ length: 12 }, (_, i) => i + 1).map(n => ({
                        value: String(n), label: String(n),
                        className: "bg-card-foreground/5 text-card-foreground",
                      }))},
                      { label: "Sick after Nh", options: [4,6,8,9,10,11,12].map(n => ({
                        value: `${n}S`, label: `${n}S`,
                        className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                      }))},
                      { label: "Late — worked Nh", options: [4,6,8,9,10,11,12].map(n => ({
                        value: `${n}L`, label: `${n}L`,
                        className: "bg-amber-400/20 text-amber-800 dark:text-amber-200",
                      }))},
                    ]}
                    onSelect={(v) => handleSave(dealer.id, day, v ?? "")}
                    onKeyDown={e => {
                      const k = e.key.toUpperCase();
                      if (k === "A" || k === "S" || k === "L") { e.preventDefault(); handleSave(dealer.id, day, k); return; }

                      if (k === "E") {
                        e.preventDefault();
                        const current = getValue(dealer.id, day);
                        // Attendance stores hours: Extra Middle/Swing = 11h, Extra Night = 8h
                        const next = current === "11" ? "8" : "11";
                        handleSave(dealer.id, day, next);
                        return;
                      }
                      if (/^[0-9]$/.test(k)) { e.preventDefault(); handleSave(dealer.id, day, k); return; }
                      if (k === "BACKSPACE" || k === "DELETE") { e.preventDefault(); handleSave(dealer.id, day, ""); return; }
                    }}
                    cellClassName={`w-full h-8 rounded text-xs font-mono font-semibold text-center focus:outline-none focus:ring-1 focus:ring-primary transition-colors ${
                      isStatus
                        ? ATT_COLORS[val] || ATT_COLORS["A"]
                        : isHoursLate ? "bg-transparent text-card-foreground font-bold ring-2 ring-amber-500/80 dark:ring-amber-400/80 ring-inset cursor-help"
                        : isHoursSick ? "bg-transparent text-card-foreground font-bold ring-2 ring-red-500/80 dark:ring-red-400/80 ring-inset cursor-help"

                        : isHours
                          ? isExtraShift(rotaShift)
                            ? "schedule-extra bg-transparent text-card-foreground font-bold"
                            : "bg-transparent text-card-foreground font-bold"
                        : "bg-transparent text-muted-foreground/40 hover:text-muted-foreground"
                    }`}
                  />}
                </td>
              );
            })}
            <td className="px-2 py-1 text-center"><span className="text-[10px] font-mono font-bold text-blue-600 dark:text-blue-400">{totals.shifts || ""}</span></td>
            <td className="px-2 py-1 text-center"><span className="text-[10px] font-mono font-bold text-rose-600 dark:text-rose-400">{totals.absent || ""}</span></td>
            <td className="px-2 py-1 text-center"><span className="text-[10px] font-mono font-bold text-amber-600 dark:text-amber-400">{totals.sick || ""}</span></td>
          </tr>
        );
      })}
    </>
  );

  const importPeople = [...dealersInUnit, ...bossesInUnit].map(dealer => ({ id: dealer.id, name: dealer.name }));

  return (
    <>
      <ScheduleToolbar title="Attendance" month={monthControl} actions={<>
        {!readOnly && <AttendanceImportDialog people={importPeople} month={month} compact
          onApply={async rows => {
            if (rows.some(row => sources.deviceDays.has(attendanceDayKey(row.id, row.date)))) {
              throw new Error("Edit attendance from a device through Corrections.");
            }
            for (const row of rows) {
              await setAttendanceRaw.mutateAsync({ dealer_id: row.id, date: row.date, value: row.value });
            }
          }} />}
        <ShiftCodesDialog defaultDept="pit" short />
      </>} />
      <div className="print-title hidden">{`Live Game Attendance — ${month}`}</div>
      <div className="no-print mb-3 flex flex-wrap items-center gap-2">
        <ScheduleDepartmentLinks />
        {sort}
        <PitUnitTabs value={pitUnit} onChange={setPitUnit} dealers={dealerRoster.length} pitBosses={bossRoster.length} />
        <AttendanceSourceFilters value={source} onChange={setSource} deviceEnabled={sources.deviceEnabled} />
      </div>
      {source !== "all" && <AttendanceSourceStatus loading={sources.loading} unavailable={sources.unavailable}
        empty={activeDealers.length + pitBosses.length === 0} />}
       <div onScroll={markScroll} className="cms-panel schedule-panel schedule-live overflow-x-auto print-target">
       <table {...gridEvents} data-mode="attendance" data-next-month={month > (effectiveBusinessDate || getBusinessDate()).slice(0, 7) || undefined} className="w-full min-w-max border-collapse table-fixed">
        <thead>
          <tr className="border-b border-border">
            <th className="text-center text-xs font-medium text-muted-foreground uppercase px-0.5 py-2 sticky left-0 bg-card z-10 w-7">C</th>
            <th className="text-left text-xs font-medium text-muted-foreground uppercase px-1 py-2 sticky left-[28px] bg-card z-10 w-[180px]">Employee</th>

            <th className="schedule-hours text-center text-[10px] font-medium text-muted-foreground uppercase px-1 py-2 w-8">Hours</th>
            {days.map(day => {
              const dateObj = new Date(y, m - 1, day);
              const weekday = WEEKDAYS[dateObj.getDay()];
              const isToday = isCurrentMonth && day === todayDay;
              const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
              return (
                <th key={day} {...dayProps(month, day)} className={`text-center px-0 py-1 border-l border-border/25 ${isToday ? ROTA_CURRENT_DAY_HEADER : isWeekend ? "bg-muted/30" : ""}`}>
                   <div className="text-[10px] text-muted-foreground leading-tight">{weekday}</div>
                  <div className={`text-xs font-mono leading-tight ${isToday ? "text-primary font-bold" : "text-card-foreground"}`}>{day}</div>
                </th>
              );
            })}
            <th className="text-center text-[10px] font-medium text-muted-foreground uppercase px-1 py-2 w-8">Σsh</th>
            <th className="text-center text-[10px] font-medium text-rose-600 dark:text-rose-400 uppercase px-1 py-2 w-8">A</th>
            <th className="text-center text-[10px] font-medium text-amber-600 dark:text-amber-400 uppercase px-1 py-2 w-8">S</th>
          </tr>
        </thead>
        <tbody>
          {renderAttendanceRows(activeDealers, "Dealers", "border-blue-400 dark:border-blue-500/50 text-blue-600 dark:text-blue-400")}
          {/* Summary: shifts per day — dealers only */}
          <tr className="border-t-2 border-border">
            <td colSpan={2} className="px-1 py-1 text-[11px] font-mono font-bold text-primary sticky left-0 bg-card z-10">Σ Shifts</td>
            <td className="schedule-hours" />
            {days.map(day => {
              const count = activeDealers.filter(d => {
                const v = getValue(d.id, day);
                const n = Number(v);
                return !isNaN(n) && n > 0;
              }).length;
              return <td key={day} {...dayProps(month, day)} className="text-center text-[11px] font-mono font-bold text-primary">{count || ""}</td>;
            })}
            <td colSpan={3} />
          </tr>
          {pitBosses.length > 0 && (
            <>
              <tr className="hidden print:table-row border-t-2 border-border bg-muted/20">
                <th className="text-center text-xs font-medium text-muted-foreground uppercase px-0.5 py-2 sticky left-0 bg-card z-10 w-7">C</th>
                <th className="text-left text-xs font-medium text-muted-foreground uppercase px-1 py-2 sticky left-[28px] bg-card z-10 w-[180px]">Employee</th>
                <th className="schedule-hours text-center text-[10px] font-medium text-muted-foreground uppercase px-1 py-2 w-8">Hours</th>
                {days.map(day => {
                  const dateObj = new Date(y, m - 1, day);
                  const weekday = WEEKDAYS[dateObj.getDay()];
                  const isToday = isCurrentMonth && day === todayDay;
                  const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
                  return (
                    <th key={day} {...dayProps(month, day)} className={`text-center px-0 py-1 ${isToday ? ROTA_CURRENT_DAY_HEADER : isWeekend ? "bg-muted/30" : ""}`}>
                      <div className="text-[8px] text-muted-foreground leading-tight">{weekday}</div>
                      <div className={`text-[10px] font-mono leading-tight ${isToday ? "text-primary font-bold" : "text-card-foreground"}`}>{day}</div>
                    </th>
                  );
                })}
                <th className="text-center text-[10px] font-medium text-muted-foreground uppercase px-1 py-2 w-8">Σsh</th>
                <th className="text-center text-[10px] font-medium text-rose-600 dark:text-rose-400 uppercase px-1 py-2 w-8">A</th>
                <th className="text-center text-[10px] font-medium text-amber-600 dark:text-amber-400 uppercase px-1 py-2 w-8">S</th>
              </tr>
              {renderAttendanceRows(pitBosses, "Pit Bosses", "border-purple-400 dark:border-purple-500/50 text-purple-600 dark:text-purple-400")}
            </>
          )}
        </tbody>
      </table>
    </div>
    {legend}
    </>
  );
};

export default Pit;

type PitUnitView = "all" | "dealers" | "pit_bosses";
function PitUnitTabs({ value, onChange, dealers, pitBosses }: {
  value: PitUnitView;
  onChange: (value: PitUnitView) => void;
  dealers: number;
  pitBosses: number;
}) {
  return (
    <ScheduleFilters<PitUnitView> label="Live Game units" value={value} onChange={onChange}
      options={[
        { key: "all", label: "All", count: dealers + pitBosses },
        { key: "dealers", label: "Dealers", count: dealers, dot: scheduleUnitDots.dealers },
        { key: "pit_bosses", label: "Pit Bosses", count: pitBosses, dot: scheduleUnitDots.pit_bosses },
      ]}
    />
  );
}
