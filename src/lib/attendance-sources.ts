import type { Session } from "@/components/hr/month";
import type { MonthlyAttendanceRow } from "@/hooks/use-attendance-monthly";

export type AttendanceSource = "all" | "auto" | "device";

export type DeviceAttendanceDay = {
  checkIn: string | null;
  status: "open" | "closed" | "review";
  seconds: number | null;
};

export const attendanceDayKey = (employeeId: string, day: string) => `${employeeId}:${day}`;
export const attendanceDate = (month: string, day: number) => `${month}-${String(day).padStart(2, "0")}`;

export function deviceAttendanceDays(sessions: Session[]): Map<string, DeviceAttendanceDay> {
  const groups = new Map<string, Session[]>();
  const seen = new Set<string>();
  for (const session of sessions) {
    if (seen.has(session.id)) continue;
    seen.add(session.id);
    const key = attendanceDayKey(session.employee_id, session.day);
    const group = groups.get(key) ?? [];
    group.push(session);
    groups.set(key, group);
  }

  const days = new Map<string, DeviceAttendanceDay>();
  for (const [key, group] of groups) {
    const device = group.filter(session => session.events.some(event => event.method === "hikvision"));
    if (!device.length) continue;
    const checkIn = device
      .flatMap(session => session.events.filter(event => event.kind === "start" && event.method === "hikvision"))
      .map(event => event.time)
      .filter((time): time is string => !!time && Number.isFinite(Date.parse(time)))
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
    const review = group.some(session => session.status === "review"
      || (session.status === "closed" && !(Number.isFinite(session.seconds) && session.seconds! > 0)));
    const status = review ? "review" : group.some(session => session.status === "open") ? "open" : "closed";
    const seconds = status === "closed" ? group.reduce((sum, session) => sum + (session.seconds ?? 0), 0) : null;
    days.set(key, { checkIn, status, seconds });
  }
  return days;
}

// Auto is the existing calculated value in Monthly Attendance, without a manual override.
export function isAutoAttendance(row: MonthlyAttendanceRow | undefined): boolean {
  return !!row && row.manual_hours == null && row.auto_hours > 0 && !!row.raw_value?.trim();
}

export function matchesAttendanceSource(
  source: AttendanceSource, device: DeviceAttendanceDay | undefined, row: MonthlyAttendanceRow | undefined,
): boolean {
  if (source === "all") return true;
  return source === "device" ? !!device : !device && isAutoAttendance(row);
}

export function displayedAttendanceValue(recorded: string, device: DeviceAttendanceDay | undefined): string {
  if (!device) return recorded;
  return device.seconds == null ? "" : String(device.seconds / 3600);
}

export const formatAttendanceHours = (hours: number) => String(Number(hours.toFixed(2)));
