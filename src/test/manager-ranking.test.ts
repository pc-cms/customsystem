import { describe, it, expect } from "vitest";
import { rankManagers, formatDayManagers } from "@/lib/manager-ranking";

const day = (managers: { id: string; shift: string }[]) => ({
  casino_id: "c", business_date: "2026-11-01", live: 1000, slots: 200, drop: 10000,
  managers: managers.map((m) => ({ ...m, name: m.id })),
});

describe("manager ranking", () => {
  it("night only gets 100%", () => {
    const [r] = rankManagers([day([{ id: "a", shift: "N" }])]);
    expect(r.total).toBe(1200);
  });
  it("night and middle split 50/50", () => {
    const rows = rankManagers([day([{ id: "a", shift: "N" }, { id: "b", shift: "M" }])]);
    expect(rows.map((r) => r.total)).toEqual([600, 600]);
    expect(rows[0].live).toBe(500);
    expect(rows[0].drop).toBe(5000);
    expect(rows[0].hold).toBe(10);
  });
  it("day without night/middle managers counts for nobody", () => {
    expect(rankManagers([day([])])).toEqual([]);
  });
  it("lists the day's managers night first, then middle", () => {
    expect(formatDayManagers([{ name: "Zed", shift: "M" }, { name: "Bob", shift: "N" }, { name: "Amy", shift: "N" }]))
      .toBe("Amy (N), Bob (N), Zed (M)");
    expect(formatDayManagers([])).toBe("");
  });
});
