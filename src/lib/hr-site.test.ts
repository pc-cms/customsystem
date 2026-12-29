import { expect, it } from "vitest";
import { siteMode, hrSitePermissions } from "./hr-site";
it("keeps operational rights at the assigned site",()=>expect(siteMode(true,true)).toBe("regular"));
it("retains HR only at a former secondary site",()=>expect(siteMode(false,true)).toBe("hr"));
it("denies a site without either assignment",()=>expect(siteMode(false,false)).toBe("denied"));
it("does not inherit the Manager permission union at HR sites",()=>{
  const rows=["finance_wallets","pit_attendance","staff_attendance","incidents","disciplinary_cases","payroll","staff_master"]
    .map(module_key=>({module_key,can_write:module_key!=="staff_master"}));
  expect(hrSitePermissions(rows)).toEqual([{module_key:"incidents",can_write:false},
    {module_key:"disciplinary_cases",can_write:true},{module_key:"staff_master",can_write:false}]);
});
