import { describe, expect, it } from "vitest";
import { managerTransactionWindow as window, managerTransactionDateAllowed as allowed } from "./manager-transaction-date";
const dec={from:"2026-12-01",to:"2026-12-31"};
const jan={from:"2027-01-01",to:"2027-01-31"};
const today="2027-01-01";
describe("Manager Add Transaction",()=>{
  it("allows all dates in the selected previous open month",()=>{
    const w=window(dec,today,true,false);
    expect(w).toEqual({min:dec.from,max:dec.to});
    expect(allowed("2026-12-15",w)).toBe(true);
    expect(allowed(today,w)).toBe(false);
    expect(allowed("2026-11-30",w)).toBe(false);
  });
  it("rejects closed and not-opened old months",()=>{
    expect(window(dec,today,true,true)).toBeNull();
    expect(window(dec,today,false,false)).toBeNull();
  });
  it("preserves current posting while forbidding future dates",()=>{
    for(const open of [true,false]){
      const w=window(jan,today,open,false);
      expect(allowed(today,w)).toBe(true);
      expect(allowed("2027-01-02",w)).toBe(false);
      expect(allowed("",w)).toBe(false);
    }
    expect(window(jan,today,true,true)).toBeNull();
  });
  it("allows earlier days of a current open month, but not future days",()=>{
    const w=window(jan,"2027-01-20",true,false);
    expect(allowed("2027-01-01",w)).toBe(true);
    expect(allowed("2027-01-21",w)).toBe(false);
  });
});
