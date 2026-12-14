import { describe, it, expect } from "vitest";
import { parseAttValue, pitBossHours, tipsDayHours, normalizeAttInput, isWorkingRotaCode, attCodeHoursForDate } from "@/lib/attendance-code";

describe("locked periods keep the old pit boss rule 11/11/8/8", () => {
  it("middle shift = 11 even if attendance says 9", () => expect(pitBossHours(parseAttValue("9"), "M")).toBe(11));
  it("night shift = 8 even if attendance says 12", () => expect(pitBossHours(parseAttValue("12"), "N")).toBe(8));
  it("sick keeps 0", () => expect(pitBossHours(parseAttValue("S"), "M")).toBe(0));
  it("late partial keeps actual", () => expect(pitBossHours(parseAttValue("6L"), "M")).toBe(6));
  it("locked period: pit boss N with 10 in Attendance stays 8", () =>
    expect(tipsDayHours(parseAttValue("10"), "N", { isPitBoss: true, legacyPitBossRule: true })).toBe(8));
});

describe("Tips & Bonuses hours follow Attendance", () => {
  it("open period: pit boss N with 10 in Attendance = 10", () =>
    expect(tipsDayHours(parseAttValue("10"), "N", { isPitBoss: true, legacyPitBossRule: false })).toBe(10));
  it("dealer hours are the Attendance value, locked or not", () =>
    expect(tipsDayHours(parseAttValue("9"), "M", { isPitBoss: false, legacyPitBossRule: true })).toBe(9));
  it("typing N uses the configured 10 hours", () => expect(normalizeAttInput("N", { N: 10 })).toBe("10"));
  it("typing a new configured code is accepted", () => expect(normalizeAttInput("SUN", { SUN: 9 })).toBe("9"));
  it("a code that is not configured keeps the built-in hours", () => expect(normalizeAttInput("N", { M: 11 })).toBe("8"));
  it("configured codes do not apply before their start date", () => {
    expect(attCodeHoursForDate("2026-08-31", "2026-09-01", { N: 10 })).toBeUndefined();
    expect(attCodeHoursForDate("2026-09-01", "2026-09-01", { N: 10 })).toEqual({ N: 10 });
  });
  it("a non-working rota code is not a scheduled shift", () => {
    expect(isWorkingRotaCode("M", { M: 0, N: 9 })).toBe(false);
    expect(isWorkingRotaCode("O", { N: 9 })).toBe(false);
    expect(isWorkingRotaCode("N", { M: 0, N: 9 })).toBe(true);
  });
});
