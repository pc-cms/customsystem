import { it, expect } from "vitest";
import { managerReport, hold, type ShiftFact } from "./manager-days";
const day = "2026-12-01",
  days = [
    {
      date: day,
      cells: { A: { drop: 100, result: 40 }, B: { drop: 200, result: -10 } },
    },
  ];
const n = { id: "a", name: "Alex", shift: "N" },
  m = { id: "b", name: "Morgan", shift: "M" };
const a = {
  id: "1",
  day,
  signer: "Alex",
  amount: 38,
  drop_amount: 250,
  closed: true,
};
const b = { ...a, id: "2", signer: "Morgan", amount: -8, drop_amount: 50 };
const read = (
  facts: ShiftFact[] = [a, b],
  assigned = [n, m],
  who = "",
  one = false,
) =>
  managerReport(
    days,
    [{ label: "Game", tables: one ? ["A"] : ["A", "B"] }],
    new Map([[day, assigned]]),
    who,
    true,
    facts,
    true,
    one,
  );
it("uses signed results before filtering", () => {
  expect(read().ranking.map((r) => r.result)).toEqual([38, -8]);
  expect(read([a, b], [n, m], "b").rows[0]).toMatchObject({
    result: -8,
    drop: 50,
  });
});
it("does not allocate duplicate imported days", () =>
  expect(read([a, { ...b, amount: 30 }]).skipped).toBe(1));
it("rejects ambiguous people and incomplete shifts", () => {
  expect(read([a, b], [n, { ...m, name: n.name }]).shifts).toBe(0);
  expect(read([{ ...a, closed: false }, b]).shifts).toBe(0);
});
it("never guesses a split for one table", () =>
  expect(read([a, b], [n, m], "", true).shifts).toBe(0));
it("matches individual tables on a sole verified shift", () =>
  expect(
    read([{ ...a, amount: 30, drop_amount: 300 }], [n], "a", true).ranking[0],
  ).toMatchObject({ drop: 100, result: 40, shifts: 1 }));
it("keeps unassigned days in the ordinary table report", () =>
  expect(
    managerReport(
      days,
      [{ label: "G", tables: ["A", "B"] }],
      new Map(),
      "",
      false,
    ).rows[0].result,
  ).toBe(30));
it("preserves negative percentages and null hold", () => {
  expect(hold(50, -8)).toBe("-16.0%");
  expect(hold(0, 0)).toBe("—");
});
it("separates the player peak from table purchases", () => {
 const fact={...a,amount:30,drop_amount:275};
 const report=(v:number)=>managerReport(days,[{label:"Game",tables:["A","B"]}],new Map([[day,[n]]]),"",false,[fact],true,false,new Map([[day,v]]));
 expect(report(275).ranking[0]).toMatchObject({result:30,drop:275});
 expect(report(274).skipped).toBe(1);
});
it("labels roster-only shifts and never overwrites a conflicting signature",()=>{
 const missing={...a,amount:30,signer:null};
 expect(read([missing],[n]).rotaOnly).toBe(1);
 expect(read([missing],[n,m]).skipped).toBe(1);
 expect(read([{...missing,signer:"Other"}],[n]).skipped).toBe(1);
 expect(read([{...a,amount:30}],[n,m]).ranking.map(r=>r.label)).toEqual(["Alex"]);
});
