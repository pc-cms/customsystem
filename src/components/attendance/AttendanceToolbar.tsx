import type { ReactNode } from "react";
import { Printer } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { usePeopleMenu } from "@/components/hr/people-menu";
import { Button } from "@/components/ui/button";
import { formatAttendanceHours, type AttendanceSource, type DeviceAttendanceDay } from "@/lib/attendance-sources";

export function printAttendance() {
  const page = document.documentElement;
  const dark = page.classList.contains("dark");
  if (dark) page.classList.remove("dark");
  try {
    window.print();
  } finally {
    if (dark) page.classList.add("dark");
  }
}

export function AttendanceToolbar({ title, month, actions }: { title: string; month: ReactNode; actions: ReactNode }) {
  return (
    <header className="no-print mb-3 grid gap-2 border-b border-border pb-2 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center">
      <h1 className="text-sm font-semibold">{title}</h1>
      <div className="max-w-full overflow-x-auto">
        <div className="mx-auto flex w-max items-center gap-1 whitespace-nowrap sm:gap-2">
          {month}
          <Button variant="outline" size="xs" onClick={printAttendance} className="shrink-0 gap-1"><Printer size={14} /> Print</Button>
          {actions}
        </div>
      </div>
    </header>
  );
}

export function AttendanceDepartmentSelect() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { enabled, departments, tabs } = usePeopleMenu();
  const entries = departments.flatMap(({ name, rows }) =>
    rows.filter(path => path.startsWith("/attendance/")).map(path => ({ path, name })));
  for (const tab of tabs["Monthly Attendance"]) entries.push({ path: tab.to, name: "Monthly" });
  if (!enabled || entries.length < 2 || !entries.some(entry => entry.path === pathname)) return null;
  return (
    <select aria-label="Attendance department" value={pathname} onChange={event => navigate(event.target.value)}
      className="h-8 rounded-md border border-border bg-background px-2 text-xs">
      {entries.map(entry => <option key={entry.path} value={entry.path}>{entry.name}</option>)}
    </select>
  );
}

export function AttendanceSourceFilters({ value, onChange, deviceEnabled }: {
  value: AttendanceSource; onChange: (source: AttendanceSource) => void; deviceEnabled: boolean;
}) {
  return (
    <div role="group" aria-label="Attendance source" className="inline-flex items-center gap-1 border-l border-border pl-2">
      {(["all", "auto", "device"] as const).map(source => (
        <Button key={source} type="button" size="xs" variant={value === source ? "secondary" : "ghost"}
          aria-pressed={value === source} disabled={source === "device" && !deviceEnabled}
          title={source === "auto" ? "Calculated Attendance hours without a manual override" : source === "device" ? "Check-in and actual hours from the terminal" : undefined}
          onClick={() => onChange(source)}>
          {source === "all" ? "All sources" : source === "auto" ? "Auto" : "Device"}
        </Button>
      ))}
    </div>
  );
}

export function AttendanceLegend({ children }: { children: ReactNode }) {
  return (
    <aside aria-label="Hours and shift codes" className="no-print mt-3 rounded-md border border-border bg-card px-3 py-2">
      <h2 className="mb-1 text-xs font-medium text-muted-foreground">Hours &amp; codes</h2>
      {children}
    </aside>
  );
}

const eatTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Dar_es_Salaam", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function DeviceAttendanceCell({ day }: { day: DeviceAttendanceDay }) {
  const time = day.checkIn ? eatTime.format(new Date(day.checkIn)) : null;
  const hours = day.seconds == null ? null : formatAttendanceHours(day.seconds / 3600);
  const title = [time && `Check In ${time} EAT`,
    hours != null ? `${hours} hours` : day.status === "review" ? "Needs review" : "Awaiting Check Out"
  ].filter(Boolean).join(" · ");
  return (
    <span className="inline-flex min-h-8 flex-col items-center justify-center rounded px-1 font-mono leading-tight text-primary"
      title={title} aria-label={title} data-attendance-source="device">
      <span className="text-xs font-semibold">{hours ?? (day.status === "review" ? "Review" : "IN")}</span>
      {hours == null && time && <span className="text-[9px] tabular-nums">{time}</span>}
    </span>
  );
}

export function AttendanceSourceStatus({ loading, unavailable, empty }: {
  loading: boolean; unavailable: boolean; empty: boolean;
}) {
  if (!loading && !unavailable && !empty) return null;
  return <p className="mb-2 text-sm text-muted-foreground" role="status">
    {loading ? "Loading attendance source…" : unavailable ? "This attendance source is unavailable." : "No attendance from this source."}
  </p>;
}
