import {it,expect} from "vitest";
import {isArushaDirectoryEnabled as enabled} from "./aruDirectory";
const site={id:"a",code:"ARU"};
it("limits directory rollout to an authenticated HR or Super Admin at the matching site",()=>{
 for(const role of ["hr","super_admin"])expect(enabled(site,"a","a",[role],"demo")).toBe(true);
 for(const role of ["manager","reception","finance_manager",""])expect(enabled(site,"a","a",[role],"demo")).toBe(false);
 for(const code of ["MWZ","DOD","MBY",""])expect(enabled({...site,code},"a","a",["super_admin"],"demo")).toBe(false);
 expect(enabled(site,"b","a",["hr"],"demo")).toBe(false);
 expect(enabled(site,"a","b",["hr"],"demo")).toBe(false);
 expect(enabled(null,"a","a",["hr"],"demo")).toBe(false);
 expect(enabled(site,"a","a",["hr"])).toBe(false);
});
