import { describe, expect, it } from "vitest";
import { officeExpenseDateBlocked as blocked } from "./office-expense-date";
const dec={from:"2026-12-01",to:"2026-12-31"};
const jan={from:"2027-01-01",to:"2027-01-31"};
const today="2027-01-01";
describe("Office expense accounting dates",()=>{
  it("allows a Manager to create a Dec 31 expense in open December despite cage-day lag",()=>{
    expect(blocked("2026-12-31",today,dec,false,true,today,"2026-12-30",true)).toBe(false);
  });
  it("rejects closed/unopened/unknown historical dates",()=>{
    expect(blocked("2026-12-31",today,dec,true,true,today,today,true)).toBe(true);
    expect(blocked("2026-12-31",today,dec,false,true,today,today,false)).toBe(true);
  });
  it("rejects outside selected month or future date",()=>{
    expect(blocked(today,today,dec,false,true,today,today,true)).toBe(true);
    expect(blocked("2027-01-02",today,jan,false,true,today,today,true)).toBe(true);
  });
  it("preserves the operational-day mismatch guard for today's Manager entry",()=>{
    expect(blocked(today,today,jan,false,true,today,"2026-12-31",true)).toBe(true);
    expect(blocked(today,today,jan,false,true,today,today,true)).toBe(false);
  });
  it("does not cap Finance Manager by a lagging cage day",()=>{
    expect(blocked("2026-12-31",today,dec,false,false,today,"2026-12-30",true)).toBe(false);
  });
});
