import {createPortal} from "react-dom";
import {useStaffHeaderSlot} from "../hr/staff-view";

import type { ReactNode } from "react";
import { Printer } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { usePeopleMenu } from "@/components/hr/people-menu";
import { Button } from "@/components/ui/button";
import { ScheduleFilters, scheduleAction } from "@/components/schedule/ScheduleControls";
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

export function ScheduleToolbar({ title, month, actions }: {
  title: "Attendance" | "Rota"; month: ReactNode; actions: ReactNode;
}) {
  const host = useStaffHeaderSlot("monthly-navigation", title==="Attendance");
  const toolbar = (
    <header className="no-print mb-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 gap-y-2 border-b border-border pb-2">
      <h1 className="col-start-1 row-start-1 text-sm font-semibold">{title}</h1>
      <div className="col-start-2 row-start-1 flex items-center justify-self-center whitespace-nowrap">{month}</div>
      <div role="group" aria-label={`${title} actions`} className="col-span-3 row-start-2 min-w-0 max-w-full justify-self-end overflow-x-auto lg:col-span-1 lg:col-start-3 lg:row-start-1">
        <div className="flex w-max items-center gap-1.5 whitespace-nowrap px-px py-px">
          <Button {...scheduleAction("print")} onClick={printAttendance}><Printer size={14} /> Print</Button>
          {actions}
        </div>
      </div>
    </header>
  );
  return host ? createPortal(toolbar,host) : toolbar;
}

export function ScheduleDepartmentLinks({ mode = "attendance" }: { mode?: "attendance" | "rota" }) {
  const { pathname } = useLocation();
  const current = pathname.replace(/\/+$/, "");
  const { enabled, departments, tabs } = usePeopleMenu();
  const entries = departments.flatMap(({ name, rows }) =>
    rows.filter(path => path.startsWith(`/${mode}/`)).map(path => ({ path, name })));
  if (mode === "attendance") {
    for (const tab of tabs["Attendance"]) entries.push({ path: tab.to, name: "Monthly" });
  }
  if (!enabled || entries.length === 0) return null;
  return (
    <nav aria-label={mode === "rota" ? "Rota departments" : "Attendance departments"} className="no-print flex flex-wrap items-center gap-1">
      {entries.map(({ path, name }) => (
        <Button key={path} asChild size="xs" variant={path === current ? "default" : "outline"}>
          <Link to={path} aria-current={path === current ? "page" : undefined}>{name}</Link>
        </Button>
      ))}
    </nav>
  );
}

export function AttendanceSourceFilters({ value, onChange, deviceEnabled, deviceUnavailableReason }: {
  value: AttendanceSource; onChange: (source: AttendanceSource) => void; deviceEnabled: boolean; deviceUnavailableReason?: string;
}) {
  return (
    <ScheduleFilters label="Attendance source" className="border-l border-border pl-2" value={value} onChange={onChange}
      options={[
        { key: "all", label: "All sources" },
        { key: "auto", label: "Auto", dot: "bg-sky-400", title: "Calculated Attendance hours without a manual override" },
        {
          key: "device", label: "Device", dot: "bg-emerald-400", disabled: !deviceEnabled,
          title: deviceUnavailableReason ?? "Check-in and actual hours from the terminal",
        },
      ]}
    />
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
