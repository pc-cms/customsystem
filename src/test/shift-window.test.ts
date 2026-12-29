import {describe,it,expect} from "vitest";
import {shiftWindow,limitDate} from "@/lib/shift-window";
describe("operational history",()=>{
  it("limits the shift manager across New Year and preserves network roles",()=>{
    const window=shiftWindow(["shift_manager"],"2027-01-01");
    expect(window).toEqual({min:"2026-12-03",max:"2027-01-01"});
    expect(limitDate("2026-10-01",window)).toEqual("2026-12-03");
    expect(limitDate("2027-02-01",window)).toEqual("2027-01-01");
    for(const r of ["finance_manager","super_admin","boss"]) expect(shiftWindow(["shift_manager",r])).toBeNull();
    expect(shiftWindow(["manager"])).toBeNull();
  });
});
