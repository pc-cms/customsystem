import { describe, expect, it } from "vitest";
import { type ShiftCode } from "@/hooks/use-shift-codes";
import { groupShiftLegend, sortShiftCodeRows } from "./shift-legend";

function shift(code: string, start_time: string | null, is_working = true): ShiftCode {
  return {
    id: code, code, start_time, is_working, end_time: "06:00", hours: 8,
    casino_id: "test", unit: null, department: "pit", color: null, sort_order: 0,
  };
}

describe("shift code presentation", () => {
  it("uses actual starts, sorts within each period, and separates codes without shifts", () => {
    const labels = {
      N: "20:00–06:00 · 10h", M: "18:00–05:00 · 11h", D: "12:00 · 9h",
      MO: "06:00 · 6h", B: "09:00 · 8h", A: "13:00 · 8h",
      L: "Leave · 0h", Unused: "unused",
    };
    const codes = ["N", "M", "B", "D", "MO", "L", "X", "A", "B"];
    const result = groupShiftLegend(codes, [shift("N", "19:15:00"), shift("A", "08:00", false)], labels);
    expect(result.Morning.map(x => x.code)).toEqual(["MO", "B"]);
    expect(result.Middle.map(x => x.code)).toEqual(["D"]);
    expect(result.Night.map(x => x.code)).toEqual(["M", "N"]);
    expect(result.Night[1].label).toBe("19:15–06:00 · 8h");
    expect(result.Other.map(x => x.code)).toEqual(["L", "X", "A"]);
    expect(result.Other[2].label).toBe("Non-working · 0h");
  });

  it("honors period boundaries and legacy hour-only labels", () => {
    const result = groupShiftLegend(
      ["N", "M", "LATE", "DAY", "EARLY", "LUNCH", "OFF", "BAD"],
      [shift("OFF", null, false), shift("BAD", "24:00")],
      { N: "18:00–06:00", M: "10–18", LATE: "04:59–10:00", DAY: "11:59–18:00", EARLY: "05:00–11:00", LUNCH: "12:00–20:00" },
    );
    expect(result.Morning.map(x => x.code)).toEqual(["EARLY", "M", "DAY"]);
    expect(result.Middle.map(x => x.code)).toEqual(["LUNCH"]);
    expect(result.Night.map(x => x.code)).toEqual(["LATE", "N"]);
    expect(result.Other.map(x => x.code)).toEqual(["OFF", "BAD"]);
  });

  it("sorts the editor's working rows by time without changing saved row order", () => {
    const rows = [shift("A", "20:00"), shift("O", "04:00", false), shift("Z", "07:00"), shift("B", null)];
    expect(sortShiftCodeRows(rows).map(row => row.code)).toEqual(["Z", "A", "O", "B"]);
    expect(rows.map(row => row.code)).toEqual(["A", "O", "Z", "B"]);
  });
});
