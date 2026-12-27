import { scheduleStatusColors } from "@/components/attendance/schedule-grid";
import { TodayButton, useScheduleOrder } from "@/components/attendance/ScheduleTools";
/**
 * Management Rota / Attendance — one network-wide page for all casinos.
 * Blocks: each casino, OFFICE, CCTV. Slot-based, so managers can be moved
 * between cities without touching the roster.
 */
import { useMemo, useState } from "react";
import { useCasino } from "@/lib/casino-context";
import VacationPlanner from "@/components/management/VacationPlanner";
import ShiftCodesDialog from "@/components/shifts/ShiftCodesDialog";
import type { MgmtBlock } from "@/hooks/use-management-rota";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ScheduleFilters } from "@/components/schedule/ScheduleControls";
import { AttendanceSourceFilters, ScheduleDepartmentLinks, ScheduleToolbar } from "@/components/attendance/AttendanceToolbar";
import { ShiftCodesLegend } from "@/components/shifts/ShiftCodesLegend";
import { Button } from "@/components/ui/button";
import ManagementGrid from "@/components/management/ManagementGrid";
import { useAuth } from "@/lib/auth-context";
import { useSessionState } from "@/hooks/use-session-state";
import { getBusinessDate } from "@/lib/business-day";
import { useEffectiveBusinessDate } from "@/hooks/use-business-day-closure";
import { MGMT_SHIFT_LABELS } from "@/hooks/use-management-rota";
import { useShiftCodes } from "@/hooks/use-shift-codes";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const NETWORK_ROLES = ["super_admin", "boss", "general_manager", "finance_manager", "hr"];
const CASINO_ROLES = ["manager", "shift_manager"];
const EDIT_ROLES = [...NETWORK_ROLES, ...CASINO_ROLES];

export default function ManagementSchedulePage({ mode }: { mode: "rota" | "attendance" }) {
  const { roles } = useAuth();
  const { data: serverBusinessDate } = useEffectiveBusinessDate();
  const businessToday = serverBusinessDate || getBusinessDate();
  const currentMonth = useMemo(() => businessToday.slice(0, 7), [businessToday]);
  const { activeCasinoId: scheduleSite } = useCasino();
  const [month, setMonth] = useSessionState<string>("month", currentMonth, "schedule:" + scheduleSite);

  const isCctvUser = roles.includes("surveillance");
  const canEdit = roles.some((r) => EDIT_ROLES.includes(r)) || isCctvUser;
  const cctvOnly = isCctvUser && !roles.some((r) => EDIT_ROLES.includes(r));
  const { activeCasinoId } = useCasino();
  const { data: configured } = useShiftCodes(activeCasinoId, "management");
  const legendCodes = configured.length ? configured.map(code => code.code) : Object.keys(MGMT_SHIFT_LABELS);
  const [attendanceSource, setAttendanceSource] = useState<"all" | "auto">("all");
  const isNetwork = roles.some((r) => NETWORK_ROLES.includes(r));
  const isCasinoMgr = roles.some((r) => CASINO_ROLES.includes(r));
  const canEditBlock = (block: MgmtBlock, casinoId: string | null) => {
    if (isNetwork) return true;
    if (block === "cctv") return isCctvUser;
    if (block === "casino") return isCasinoMgr && !!activeCasinoId && casinoId === activeCasinoId;
    return false;
  };
  const {order, sort} = useScheduleOrder();
  const [view, setView] = useState<"schedule" | "vacations">("schedule");

  const navigateMonth = (delta: number) => {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };

  const monthLabel = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    return `${MONTH_NAMES[m - 1]} ${y}`;
  }, [month]);

  return (
    <div>
      <ScheduleToolbar title={mode === "rota" ? "Rota" : "Attendance"} month={
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-xs" aria-label="Previous month" onClick={() => navigateMonth(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-24 text-center text-sm font-semibold">{monthLabel}</span>
          <Button variant="ghost" size="icon-xs" aria-label="Next month" onClick={() => navigateMonth(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          {view === "schedule" && <TodayButton reset={() => setMonth(currentMonth)} />}
        </div>
      } actions={<ShiftCodesDialog defaultDept="management" short />} />

      <div className="no-print mb-3 flex flex-wrap items-center gap-2">
        <ScheduleDepartmentLinks mode={mode} />
        {view === "schedule" && sort}
        <ScheduleFilters<"schedule" | "vacations"> label="Management view" value={view} onChange={setView}
          options={[{ key: "schedule", label: "Schedule" }, { key: "vacations", label: "Vacations" }]} />
        {mode === "attendance" && view === "schedule" && (
          <AttendanceSourceFilters value={attendanceSource} deviceEnabled={false}
            deviceUnavailableReason="Device marks require Management profiles linked to Staff Master"
            onChange={source => { if (source !== "device") setAttendanceSource(source); }} />
        )}
      </div>

      {view === "schedule" ? (
        <>
          <ManagementGrid order={order} month={month} mode={mode} businessToday={businessToday} canEdit={canEdit} cctvOnly={cctvOnly}
            canEditBlock={canEditBlock} attendanceSource={attendanceSource} />
          <ShiftCodesLegend attendance={mode === "attendance"} codes={[...legendCodes, "ARU"]} configured={configured} labels={{ ...MGMT_SHIFT_LABELS, ARU: "CCTV 18:00–06:00" }}>
            {mode === "attendance" && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {([["A", "Absent"], ["L", "Leave"], ["S", "Sick"]] as const).map(([code, label]) => (
                  <span key={code} className={`rounded px-2 py-0.5 font-mono text-[10px] ${scheduleStatusColors[code]}`}>
                    <strong>{code}</strong> {label}
                  </span>
                ))}
              </div>
            )}
            <p className="mt-2 text-[10px] text-muted-foreground">
              Type {mode === "attendance" ? "A / L / S" : "D M N L · CCTV: city letter"} · Space = next · Backspace = clear
            </p>
          </ShiftCodesLegend>
        </>
      ) : (
        <div className="print-target">
          <VacationPlanner year={Number(month.slice(0, 4))} />
        </div>
      )}
    </div>
  );
}
