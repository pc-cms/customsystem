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

function attendanceDays(sessions: Session[], deviceOnly: boolean): Map<string, DeviceAttendanceDay> {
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
    const device = deviceOnly ? group.filter(session => session.events.some(event => event.method === "hikvision")) : group;
    if (!device.length) continue;
    const checkIn = device
      .flatMap(session => session.events.filter(event => event.kind === "start" && (!deviceOnly || event.method === "hikvision")))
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

export const deviceAttendanceDays = (sessions: Session[]) => attendanceDays(sessions, true);
export const checkInAttendanceDays = (sessions: Session[]) => attendanceDays(sessions, false);

export function decemberAttendanceBasis(date: string, arusha: boolean): "rota" | "checkin" | null {
  if (!date.startsWith("2026-12-")) return null;
  return arusha && date >= "2026-12-21" ? "checkin" : "rota";
}

export function decemberAttendanceRows(
  rows: MonthlyAttendanceRow[], arusha: boolean, checkIns: ReadonlyMap<string, DeviceAttendanceDay>,
): MonthlyAttendanceRow[] {
  return rows.map(row => {
    const basis = decemberAttendanceBasis(row.d, arusha);
    if (!basis) return row;
    if (basis === "rota") return {...row, manual_hours: null, effective_hours: row.auto_hours};
    const shift = checkIns.get(attendanceDayKey(row.employee_id, row.d));
    const code = row.raw_value?.trim().toUpperCase() ?? "";
    return {
      ...row, auto_hours: 0, manual_hours: null,
      effective_hours: shift?.status === "closed" ? (shift.seconds ?? 0) / 3600 : 0,
      raw_value: !shift && ["A", "S", "L", "SP"].includes(code) ? code : null,
    };
  });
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

/** Only format the screen. Raw values remain decimal for editing, totals and exports. */
export function formatAttendanceHours(hours: number) {
  const minutes = Math.round(Math.abs(hours) * 60);
  const whole = (hours < 0 && minutes ? "−" : "") + Math.floor(minutes / 60);
  return minutes % 60 ? whole + ":" + String(minutes % 60).padStart(2, "0") : whole;
}

export function attendanceLabel(raw: string) {
  const match = /^(\d+(?:\.\d+)?)([SL]?)$/i.exec(raw.trim());
  return match ? formatAttendanceHours(Number(match[1])) + match[2] : raw;
}

type ExportQuery = {
  isFetching: boolean; isError: boolean; isFetchedAfterMount: boolean; dataUpdatedAt: number;
};
export function decemberExportBlock(required: boolean, query: ExportQuery, now = Date.now()): string | null {
  if (!required) return null;
  if (query.isFetching) return "Refreshing Check-in / Check-out. Excel is temporarily unavailable.";
  if (query.isError) return "Check-in / Check-out could not be loaded. Refresh before exporting.";
  if (!query.isFetchedAfterMount || !query.dataUpdatedAt || now - query.dataUpdatedAt > 60_000)
    return "Check-in / Check-out needs a fresh load before exporting.";
  return null;
}
