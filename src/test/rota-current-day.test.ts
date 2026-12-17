import { describe, expect, it } from "vitest";
import { currentBusinessDayInMonth } from "@/lib/rota-current-day";

describe("currentBusinessDayInMonth", () => {
  it("returns the current business day in the displayed month", () => {
    expect(currentBusinessDayInMonth("2026-12", "2026-12-17")).toBe(17);
  });

  it("does not highlight another month", () => {
    expect(currentBusinessDayInMonth("2026-11", "2026-12-17")).toBeNull();
    expect(currentBusinessDayInMonth("2027-01", "2026-12-17")).toBeNull();
  });
});
