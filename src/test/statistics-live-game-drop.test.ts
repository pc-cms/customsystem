import { describe, expect, it } from "vitest";
import { clubPokerInByDay, statisticsLiveGameDrop, closedStatisticsDays } from "@/lib/statistics-live-game-drop";

describe("Statistics Live Game: displayed Drop only", () => {
  it("aggregates only supplied Club Poker raw IN per day", () => {
    expect(clubPokerInByDay([
      { business_date: "2026-11-01", in_at_table: 30 },
      { business_date: "2026-11-01", in_at_table: "20" },
      { business_date: "2026-12-01", in_at_table: 7 },
    ])).toEqual({ "2026-11-01": 50, "2026-12-01": 7 });
  });
  it("subtracts raw Club Poker IN, retains regular drop and permits zero", () => {
    expect(statisticsLiveGameDrop(120, 20)).toBe(100);
    expect(statisticsLiveGameDrop(120, 0)).toBe(120);
    expect(statisticsLiveGameDrop(20, 20)).toBe(0);
  });
  it("uses weighted Drop with unchanged result and player result", () => {
    const rows = [{ raw: 100, club: 20, result: 10, playerResult: -5 },
      { raw: 200, club: 30, result: 20, playerResult: -10 }];
    const drops = rows.map(r => statisticsLiveGameDrop(r.raw, r.club));
    expect(drops).toEqual([80, 170]);
    expect(rows.reduce((sum, r) => sum + r.result, 0) / drops.reduce((a,b)=>a+b,0)*100).toBe(12);
    expect(rows.map(r=>r.playerResult)).toEqual([-5,-10]);
  });
  it("does not calculate or reject an open business day", () => {
    const rows = [{business_date:"2026-12-01", raw:100, club:20}, {business_date:"2026-12-02",raw:10,club:20}];
    expect(closedStatisticsDays(rows,["2026-12-01"]).map(r=>statisticsLiveGameDrop(r.raw,r.club))).toEqual([80]);
  });
  it("rejects missing, invalid or excessive source data", () => {
    expect(() => clubPokerInByDay([{business_date:"2026-11-01",in_at_table:null}])).toThrow();
    expect(() => clubPokerInByDay([{business_date:"bad",in_at_table:10}])).toThrow();
    expect(() => statisticsLiveGameDrop(10, 11)).toThrow();
    expect(() => statisticsLiveGameDrop(10, -1)).toThrow();
  });
});

