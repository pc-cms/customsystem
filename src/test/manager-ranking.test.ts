import { describe, it, expect } from "vitest";
import {rankManagers} from "@/components/reports/manager-days";
import { formatDayManagers, filterRankingDays } from "@/lib/manager-ranking";

const day = (managers: { id: string; shift: string }[]) => ({
  casino_id: "c", business_date: "2026-11-01", live: 1000, slots: 200, drop: 10000,
  managers: managers.map((m) => ({ ...m, name: m.id })),
});

describe("By Day filters", () => {
  const days = [day([{ id: "a", shift: "N" }, { id: "b", shift: "M" }]), { ...day([{ id: "b", shift: "N" }]), casino_id: "d", live: -100, slots: 0 }];
  const all = { casino: "all", manager: "all", live: "all", slots: "all", search: "" };
  const names = (id: string) => id === "c" ? "Arusha" : "Dodoma";
  it("combines casino and manager filters without changing the day's managers", () => {
    const filtered = filterRankingDays(days, { ...all, casino: "c", manager: "a" }, names);
    expect(filtered).toEqual([days[0]]);
    expect(filtered[0].managers).toHaveLength(2);
    expect(rankManagers(filtered,new Map()).rows).toEqual([]);
  });
  it("filters positive, negative and zero results independently", () => {
    expect(filterRankingDays(days, { ...all, live: "positive" }, names)).toEqual([days[0]]);
    expect(filterRankingDays(days, { ...all, live: "negative", slots: "zero" }, names)).toEqual([days[1]]);
    expect(filterRankingDays(days, { ...all, slots: "negative" }, names)).toEqual([]);
  });
  it("searches names case-insensitively and trims spaces", () => {
    expect(filterRankingDays(days, { ...all, search: " ARUSHA " }, names)).toEqual([days[0]]);
    expect(filterRankingDays(days, { ...all, search: "b (M)" }, names)).toEqual([days[0]]);
  });
});

describe("manager ranking", () => {
  const entries=[day([{id:"a",shift:"N"},{id:"b",shift:"M"}])];
  const facts=(signer:string|null)=>new Map([["c",[{id:"s",day:"2026-11-01",signer,closed:true,amount:1000,drop_amount:10000}]]]);
  it("uses the signer without splitting, excluding ambiguous assignments",()=>{
    expect(rankManagers(entries,facts("b")).rows).toMatchObject([{id:"b",live:1000,drop:10000,hold:10}]);
    expect(rankManagers(entries,facts(null))).toEqual({rows:[],skipped:1});
    expect(rankManagers([day([])],facts("b")).rows).toEqual([]);
    expect(rankManagers([day([{id:"a",shift:"M"}])],facts(null)).rows[0].rotaOnly).toBe(1);
  });
  it("lists the day's managers night first, then middle", () => {
    expect(formatDayManagers([{ name: "Zed", shift: "M" }, { name: "Bob", shift: "N" }, { name: "Amy", shift: "N" }]))
      .toBe("Amy (N), Bob (N), Zed (M)");
    expect(formatDayManagers([])).toBe("");
  });
});
