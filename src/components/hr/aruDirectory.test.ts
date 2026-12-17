import {it,expect} from "vitest";
import {isStaffDirectoryEnabled as enabled,staffUiAtSite} from "./aruDirectory";

it.each(["ARU","MWZ","DOD","MBY"])("limits the directory at %s to assigned HR, Finance or Super Admin with the matching assignment",code=>{
 const site={id:"site-"+code,code};
 const id=site.id;
 for(const role of ["hr","super_admin","finance_manager"])expect(enabled(site,id,id,[role],"demo")).toBe(true);
 for(const role of ["manager","reception",""])expect(enabled(site,id,id,[role],"demo")).toBe(false);
 expect(enabled(site,"other",id,["hr"],"demo")).toBe(false);
 expect(enabled(site,id,"other",["hr"],"demo")).toBe(false);
 expect(enabled(site,id,id,["hr"])).toBe(false);
 expect(staffUiAtSite(site,"other")).toBe(false);
 expect(staffUiAtSite(site,null)).toBe(false);
});
it("keeps unidentified sites on the existing screens",()=>{
 for(const site of [null,{id:"a",code:""},{id:"a",code:"unknown"},{id:"a"}]){
  expect(enabled(site,"a","a",["super_admin"],"demo")).toBe(false);
  expect(staffUiAtSite(site,"a")).toBe(false);
 }
});
