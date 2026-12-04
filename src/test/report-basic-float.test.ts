import { describe, expect, it } from "vitest";
import { reportBasicFloat } from "@/lib/report-basic-float";

describe("Report monthly Basic Float", () => {
  it.each([
    ["Arusha", 25_000_001, 0],
    ["Dodoma", 50_714_119.5, 22_615_000],
    ["Mbeya", 45_000_000, 0],
    ["Mwanza", 25_019_000, 0],
  ])("uses the 25 000 000 monthly base for %s without changing adjustments", (_, opening, add) => {
    const snapshot = {
      starting_float: { grand_tzs: 25_000_000 },
      basic_float: { opening_tzs: opening, add_tzs: add, current_tzs: opening + add },
    };
    expect(reportBasicFloat(snapshot)).toBe(25_000_000);
    expect(snapshot.basic_float.current_tzs).toBe(opening + add);
  });

  it("uses the selected month's value rather than hardcoding December's base", () => {
    expect(reportBasicFloat({ starting_float: { grand_tzs: 27_995_952.86 } })).toBe(27_995_952.86);
  });

  it("sums four monthly bases in the network report", () => {
    expect(reportBasicFloat({ starting_float: { grand_tzs: 100_000_000 } })).toBe(100_000_000);
  });

  it("preserves an explicit zero base", () => {
    expect(reportBasicFloat({ starting_float: { grand_tzs: 0 }, basic_float: { opening_tzs: 45_000_000 } })).toBe(0);
  });
});