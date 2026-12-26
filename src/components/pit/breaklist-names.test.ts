import { expect, it } from "vitest";
import { breaklistNames } from "./breaklist-names";
it("uses only the shortest distinguishing surname prefixes for this roster", () => {
  const rows = ["  Alex   Morgan ", "Jo Mena", "Jo West", "jo Vale Mesa", "Sam"].map((name,i)=>({id:String(i),name}));
  expect(rows.map(p=>breaklistNames(rows).get(p.id))).toEqual(["Alex","Jo Men","Jo W","jo Mes","Sam"]);
  expect(breaklistNames([rows[1]]).get("1")).toBe("Jo");
});
it("keeps identical names distinct when the sort changes", () => {
  const rows = ["b","a"].map(id=>({id,name:"Ali Cruz"}));
  expect(breaklistNames(rows)).toEqual(breaklistNames([...rows].reverse()));
  expect(new Set(breaklistNames(rows).values()).size).toBe(2);
});
it("prefers family names over middle names", () => {
  const rows = [{id:"1",name:"Joe Alex",surname:"Hunt"},{id:"2",name:"Joe Beth",surname:"Miller"}];
  expect([...breaklistNames(rows).values()]).toEqual(["Joe H","Joe M"]);
});
