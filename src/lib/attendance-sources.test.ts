import { describe, expect, it } from "vitest";
import type { Session } from "@/components/hr/month";
import type { MonthlyAttendanceRow } from "@/hooks/use-attendance-monthly";
import {
  attendanceDayKey, checkInAttendanceDays, decemberAttendanceBasis, decemberAttendanceRows, decemberExportBlock, deviceAttendanceDays, displayedAttendanceValue, formatAttendanceHours, matchesAttendanceSource,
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
    expect(formatAttendanceHours(29701 / 3600)).toBe("8:15");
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

describe("December Attendance Master policy", () => {
  it("switches Arusha on December 21 and keeps the rota elsewhere", () => {
    expect(decemberAttendanceBasis("2026-12-20", true)).toBe("rota");
    expect(decemberAttendanceBasis("2026-12-21", true)).toBe("checkin");
    expect(decemberAttendanceBasis("2026-12-31", true)).toBe("checkin");
    expect(decemberAttendanceBasis("2026-12-21", false)).toBe("rota");
    expect(decemberAttendanceBasis("2027-01-01", true)).toBeNull();
  });

  it("uses the recorded rota before the switch and exact ledger hours thereafter", () => {
    const start = "2026-12-21T20:00:00+03:00";
    const end = "2026-12-22T04:30:00+03:00";
    const historical = { ...row(9, 7, "9"), d: "2026-12-20" };
    const actual = { ...row(10, 7, "10"), d: "2026-12-21" };
    const checkIns = checkInAttendanceDays([session({
      day: actual.d, start_at: start, end_at: end, seconds: 30600,
      events: [{kind:"start",time:start,method:"hikvision",corrected:false},{kind:"end",time:end,method:"manual_confirmed_record",corrected:true}],
    })]);
    expect(decemberAttendanceRows([historical, actual], true, checkIns).map(r=>r.effective_hours)).toEqual([9, 8.5]);
    expect(decemberAttendanceRows([historical, actual], false, checkIns).map(r=>r.effective_hours)).toEqual([9, 10]);
  });

  it("does not use rota hours for missing and open shifts after the switch", () => {
    const post = { ...row(9, 8, "9"), d: "2026-12-21" };
    const open = checkInAttendanceDays([session({
      day: post.d, status: "open", end_at: null, seconds: null,
      events: [{kind:"start",time:"2026-12-21T10:00:00+03:00",method:"manual_observation",corrected:false}],
    })]);
    expect(open.get(attendanceDayKey("employee", post.d))?.checkIn).toBe("2026-12-21T10:00:00+03:00");
    expect(decemberAttendanceRows([post], true, open)[0]).toMatchObject({effective_hours:0,raw_value:null,manual_hours:null});
    expect(decemberAttendanceRows([post], true, new Map())[0]).toMatchObject({effective_hours:0,raw_value:null});
    expect(decemberAttendanceRows([{...post,raw_value:"S"}], true, new Map())[0].raw_value).toBe("S");
  });
});

describe("December Arusha Excel readiness", () => {
  const now = 100_000;
  const ready = {isFetching:false,isError:false,isFetchedAfterMount:true,dataUpdatedAt:now};
  it("accepts a fresh successful response even when the result has no check-ins", () => {
    expect(decemberExportBlock(true,ready,now)).toBeNull();
  });
  it.each([
    {isFetching:true},
    {isError:true},
    {isFetchedAfterMount:false},
    {dataUpdatedAt:now-60_001},
    {dataUpdatedAt:0},
  ])("blocks incomplete and stale snapshots %o only where required", change=>{
    const query={...ready,...change};
    expect(decemberExportBlock(true,query,now)).not.toBeNull();
    expect(decemberExportBlock(false,query,now)).toBeNull();
  });
});

it.each([[4, "4"], [196, "196"], [0.5, "0:30"], [164.45, "164:27"], [6.2, "6:12"], [8.7, "8:42"], [37.8, "37:48"], [8.999, "9"], [0, "0"]])("formats %s as elapsed time", (hours, label) => {
  expect(formatAttendanceHours(hours)).toBe(label);
});
