import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@/components/hr/month";
import { peopleRpc } from "@/components/people/people-api";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { attendanceDayKey, deviceAttendanceDays, checkInAttendanceDays, decemberExportBlock, type AttendanceSource } from "@/lib/attendance-sources";
import { useMonthlyAttendance } from "./use-attendance-monthly";

export function useAttendanceSources(month: string, source: AttendanceSource, enabled = true) {
  const { activeCasino } = useCasino();
  const { casinoId, user, roles } = useAuth();
  const firstDay = month.length === 7 ? `${month}-01` : month;
  const deviceEnabled = enabled && activeCasino?.code === "ARU" && activeCasino.id === casinoId
    && !!user && roles.some(role => ["hr", "manager", "super_admin"].includes(role));
  const device = useQuery({
    queryKey: ["attendance-device", casinoId, user?.id, roles, firstDay],
    enabled: deviceEnabled,
    queryFn: () => peopleRpc<Session[]>("cms_staff_actual_month", { p_casino: casinoId, p_month: firstDay }),
    retry: false,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const auto = useMonthlyAttendance(firstDay, enabled && source === "auto");
  const deviceDays = useMemo(() => deviceAttendanceDays(deviceEnabled ? device.data ?? [] : []), [deviceEnabled, device.data]);
  const checkInDays = useMemo(() => checkInAttendanceDays(deviceEnabled ? device.data ?? [] : []), [deviceEnabled, device.data]);
  const autoDays = useMemo(() => new Map((auto.data ?? []).map(row => [
    attendanceDayKey(row.employee_id, row.d), row,
  ])), [auto.data]);
  return {
    deviceDays, checkInDays, autoDays, deviceEnabled,
    checkInsLoading: deviceEnabled && device.isPending,
    checkInsUnavailable: !deviceEnabled || device.isError,
    checkInExportBlock: () => decemberExportBlock(true, {...device,isError:!deviceEnabled||device.isError}),
    refreshCheckIns: () => deviceEnabled ? device.refetch() : undefined,
    loading: source === "auto" ? auto.isLoading : source === "device" && deviceEnabled && device.isLoading,
    unavailable: source === "auto" ? auto.isError : source === "device" && (!deviceEnabled || device.isError),
  };
}
