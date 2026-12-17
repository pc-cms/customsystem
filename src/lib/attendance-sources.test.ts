import { describe, expect, it } from "vitest";
import type { Session } from "@/components/hr/month";
import type { MonthlyAttendanceRow } from "@/hooks/use-attendance-monthly";
import {
  attendanceDayKey, deviceAttendanceDays, displayedAttendanceValue, formatAttendanceHours, matchesAttendanceSource,
} from "./attendance-sources";

const start = "2026-12-18T18:10:00+03:00";
const closed = "2026-12-19T02:25:00+03:00";
const date = "2026-12-18";

const session = (overrides: Partial<Session> = {}): Session => ({
  id: "shift", employee_id: "employee", day: date, shift: "N",
  start_at: start, end_at: closed, status: "closed", seconds: 29700,
  events: [
    { kind: "start", time: start, method: "hikvision", corrected: false },
    { kind: "end", time: closed, method: "hikvision", corrected: false },
  ],
  ...overrides,
});

const row = (auto: number, manual: number | null, raw: string | null): MonthlyAttendanceRow => ({
  employee_id: "employee", full_name: "Synthetic Staff", department: "Floor", job_position: null,
  is_pit_boss: false, dealer_category: null, photo_url: null, d: date, auto_hours: auto,
  manual_hours: manual, effective_hours: manual ?? auto, raw_value: raw, is_holiday: false, holiday_multiplier: 1,
});

const key = attendanceDayKey("employee", date);

describe("attendance sources", () => {
  it("keeps recorded historical hours and applies the device date to an overnight shift", () => {
    const days = deviceAttendanceDays([session(), session()]);
    expect(days.size).toBe(1);
    expect(days.get(key)).toEqual({ checkIn: start, status: "closed", seconds: 29700 });
    expect(displayedAttendanceValue("9", days.get(attendanceDayKey("employee", "2026-12-17")))).toBe("9");
    expect(displayedAttendanceValue("9", days.get(key))).toBe("8.25");
    expect(formatAttendanceHours(29701 / 3600)).toBe("8.25");
  });

  it("does not show planned hours as measured when a device shift is open or requires review", () => {
    const open = session({ status: "open", seconds: null, end_at: null, events: [session().events[0]] });
    const device = deviceAttendanceDays([open]).get(key);
    expect(device).toEqual({ checkIn: start, status: "open", seconds: null });
    expect(displayedAttendanceValue("9", device)).toBe("");
    const review = deviceAttendanceDays([open, session({ id: "other", status: "review", seconds: null })]).get(key);
    expect(review?.status).toBe("review");
    expect(displayedAttendanceValue("9", review)).toBe("");
  });

  it("filters posted Auto hours and real Device events independently", () => {
    const device = deviceAttendanceDays([session()]).get(key);
    const manualEvents = session().events.map(event => ({ ...event, method: "manual_observation" }));
    expect(deviceAttendanceDays([session({ events: manualEvents })]).size).toBe(0);
    expect(matchesAttendanceSource("auto", undefined, row(9, null, "9"))).toBe(true);
    expect(matchesAttendanceSource("auto", undefined, row(9, 8, "9"))).toBe(false);
    expect(matchesAttendanceSource("auto", undefined, row(9, null, null))).toBe(false);
    expect(matchesAttendanceSource("auto", device, row(9, null, "9"))).toBe(false);
    expect(matchesAttendanceSource("device", device, row(9, 8, "9"))).toBe(true);
    expect(matchesAttendanceSource("device", undefined, row(9, null, "9"))).toBe(false);
    expect(matchesAttendanceSource("all", undefined, row(9, 8, "9"))).toBe(true);
  });
});
