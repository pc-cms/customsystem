import { expect, it } from "vitest";
import { rules, topic } from "./incident-routing";
const report = { incident_date: "2026-05-01", incident: "Procedure", department: "game", comments: null };
it("offers 42 different review categories and never forces a code from a generic or ambiguous description", () => {
  expect(new Set(rules.map((r) => r[0])).size).toBe(42);
  expect(topic(report)).toBe("Manual review");
  expect(topic({ ...report, comments: "Overpayment" })).toMatch(/^T06/);
  expect(topic({ ...report, comments: "Overpayment and late bet" })).toBe("Manual review");
  expect(topic({ ...report, comments: "Prevented overpayment" })).toBe("Manual review");
  expect(topic({ ...report, department: "Floor", comments: "Overpayment" })).toBe("Manual review");
  expect(topic({ ...report, incident_date: "0001-10-28" })).toBe("Check date");
});

import { archiveEnd, staffMentions } from "./incident-routing";
it("offers only unique complete staff names and never assigns a short name",()=>{
 const list=[{id:"d",label:"Sample Dealer · Pit"},{id:"i",label:"Sample Inspector · Pit"}];
 const row={dealer_name:" SAMPLE   Dealer ", inspector_name:"Sample",employees:"Sample Inspector"};
 expect(staffMentions(row,list).map(x=>x.match?.id)).toEqual(["d",undefined,"i"]);
 expect(staffMentions(row,[...list,{...list[0],id:"double"}])[0].match).toBeUndefined();
 expect(staffMentions({},list)).toEqual([]);
});
it("extends the fixed archive window for Arusha only",()=>{
 expect(archiveEnd(false)).toEqual("2026-12-15T19:24:19.165553Z");
 expect(archiveEnd(true)).toEqual("2026-12-16T19:20:48.766366Z");
});
