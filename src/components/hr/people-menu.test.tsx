import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { StaffNavigation } from "./StaffNavigation";
import { blocks, groupPeople, peopleMenu, sectionOf } from "./people-menu";

const state = vi.hoisted(()=>({roles:["super_admin"], code:"ARU", site:"demo", denied:""}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:state.roles,user:{id:"u"},casinoId:"demo"})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:state.site,code:state.code,name:"Site"}})}));
vi.mock("@/hooks/use-module-permissions",()=>({useMyModulePermissions:()=>({data:new Set(["incidents","staff_presence"])})}));
vi.mock("@/hooks/use-license",()=>({useLicense:()=>({}),hasModule:(_:unknown,key:string)=>key!==state.denied}));
afterEach(()=>{cleanup();state.roles=["super_admin"];state.site="demo";state.denied=""});
const open = (path:string)=> render(<MemoryRouter initialEntries={[path]}><StaffNavigation/></MemoryRouter>);
const labels=()=>screen.queryAllByRole("link").map(a=>a.textContent);
const current=()=>document.querySelector("[aria-current=page]")?.textContent;

it.each(["ARU","DOD","MBY","MWZ"])("keeps attendance flags separate from Staff at %s",code=>{
  state.code=code;
  open("/staff/master");
  expect(labels()).not.toContain("Attendance issues");
  expect(labels()).toContain("Rota");
  for(const title of ["Payroll","Advances","Cases","CCTV Reports","Monthly Attendance"]) expect(labels()).not.toContain(title);
  fireEvent.change(screen.getByRole("combobox"),{target:{value:"/attendance/floor"}});
  expect(screen.getByRole("combobox").getAttribute("aria-current")).toBe("page");
  fireEvent.click(screen.getByText("Employee List"));
  expect(current()).toBe("Employee List");
});
it("stays inside Payroll on period and advance details",()=>{
  open("/payroll/period");
  expect(labels()).toEqual(["Periods","Advances","Dashboard","Loans","Bank export","Settings"]);
  expect(current()).toBe("Periods");
  fireEvent.click(screen.getByText("Advances"));
  expect(current()).toBe("Advances");
});
it("keeps the monthly controls on the sheet without duplicate tabs",()=>{
  open("/attendance/monthly");
  expect(screen.getByText("Monthly Attendance")).toBeTruthy();
  expect(labels()).toEqual([]);
});
it("keeps the CCTV inbox and warnings inside Incidents",()=>{
  open("/people/cases?view=inbox");
  expect(labels()).toEqual(["CCTV Reports","Cases"]);
  expect(current()).toBe("Cases");
  fireEvent.change(screen.getByLabelText("More incident tools"),{target:{value:"/people/cases?view=reports"}});
  expect(screen.getByLabelText("More incident tools")).toHaveProperty("value","/people/cases?view=reports");
});
it("keeps the CCTV entry for surveillance without HR access",()=>{
  state.roles=["surveillance"]; open("/incidents");
  expect(labels()).toEqual(["CCTV Reports"]);
});
it("honours site and licence checks even for an admin",()=>{
  state.site="other";open("/staff/master");expect(labels()).toEqual([]);
  cleanup();state.site="demo";state.denied="hr_warnings";open("/incidents");
  expect(labels()).not.toContain("Attendance issues");
});
it("keeps all five department groups beside the four HR entries",()=>{
  const menu=peopleMenu(["super_admin"],()=>true);
  const groups=["live","floor","security","office","management"].map(unit=>"__dept:"+unit+"__");
  const paths=[...new Set(Object.values(menu.tabs).flat().map(t=>t.to.split("?")[0])),"/staff/playlist",...groups,"/guest"];
  const items=paths.map(to=>({to,label:to,section:"HR",blockActive:false}));
  for(const path of ["/hr/warnings","/people/cases","/hr/advances","/attendance/monthly","/people/staff","/rota/live","/attendance/office","/payroll/demo"]){
    const result=groupPeople(items,menu,path,"HR");
    expect(result.map(i=>i.label)).toEqual([...blocks,...groups,"/guest"]);
    expect(result.filter(i=>i.blockActive).map(i=>i.label)).toEqual(menu.departments.some(d=>d.rows.includes(path)) ? [] : [sectionOf(path)]);
  }
});
it("keeps fallback access and hides management and denied destinations",()=>{
  const menu=peopleMenu(["hr"],p=>!["/incidents","/payroll/bank-export","/attendance/floor"].includes(p));
  expect(menu.tabs.Incidents[0].to).toBe("/people/cases");
  expect(menu.tabs.Payroll.some(t=>t.label==="Bank export")).toBe(false);
  expect(menu.departments.some(d=>d.name==="Management")).toBe(false);
  expect(menu.departments.flatMap(d=>d.rows)).not.toContain("/attendance/floor");
  expect(peopleMenu(["shift_manager"],()=>true).tabs.Incidents.some(t=>t.to==="/hr/warnings")).toBe(false);
  const items=[{to:"/people/staff",label:"Staff Check-in",section:"STAFF"}];
  expect(groupPeople(items,peopleMenu(["reception"],()=>true),"/people/staff","HR")).toEqual(items);
});

async function returnFromMenu(name:string){
  expect(screen.queryByRole("button",{name:/^Back to /})).toBeNull();
  fireEvent.keyDown(screen.getByRole("button",{name:/HR sections/}),{key:"Enter"});
  fireEvent.click(await screen.findByRole("menuitem",{name}));
}
it("returns from the section menu without a standalone back button",async()=>{
  open("/incidents");
  fireEvent.change(screen.getByLabelText("More incident tools"),{target:{value:"/hr/warnings"}});
  expect(screen.getByLabelText("More incident tools")).toHaveProperty("value","/hr/warnings");
  await returnFromMenu("Back to CCTV Reports");
  expect(current()).toBe("CCTV Reports");
  cleanup();open("/payroll/settings");
  await returnFromMenu("Back to Periods");
  expect(current()).toBe("Periods");
});
it("uses the case inbox when HR can view issues but not the CCTV journal",()=>{
  const menu=peopleMenu(["hr"],p=>["/people/cases","/hr/warnings","/staff/master"].includes(p));
  expect(menu.tabs.Incidents.map(t=>t.label)).toEqual(["Cases","Warnings & reports","Attendance issues"]);
});

it("keeps manager inbox controls independent of HR records",()=>{
  vi.stubEnv("VITE_CANDIDATES","true");
  try {
    const staff=(roles:string[],access=true)=>peopleMenu(roles,()=>access).tabs.Staff.map(t=>t.label);
    expect(staff(["manager"])).toContain("HR inbox");
    expect(staff(["manager"])).not.toContain("Candidates");
    expect(staff(["manager"],false)).not.toContain("HR inbox");
    expect(staff(["reception"])).not.toContain("HR inbox");
    expect(staff(["hr"])).toContain("Candidates");
    expect(staff(["hr","manager"])).not.toContain("HR inbox");
  } finally { vi.unstubAllEnvs(); }
});

it("keeps one header and a working return path across HR sections",async()=>{
  open("/staff/master");
  const shell=document.querySelector(".staff-shell");
  expect(shell?.firstElementChild?.classList.contains("staff-section")).toBe(true);
  fireEvent.keyDown(screen.getByRole("button",{name:/HR sections/}),{key:"Enter"});
  fireEvent.click(await screen.findByRole("menuitem",{name:"Incidents"}));
  expect(document.querySelector(".staff-shell")).toBe(shell);
  expect(current()).toBe("CCTV Reports");
  await returnFromMenu("Back to Employee List");
  expect(current()).toBe("Employee List");
});
it("keeps the correct tab for a trailing slash",()=>{
  open("/people/staff/?view=rota");
  expect(current()).toBe("Rota");
});
it("returns a candidate deep link to the candidate list",async()=>{
  vi.stubEnv("VITE_CANDIDATES","true");
  try {
    open("/staff/master?view=candidates&candidate=sample");
    await returnFromMenu("Back to Candidates");
    expect(current()).toBe("Candidates");
  } finally {vi.unstubAllEnvs();}
});
it("offers the staff pages but no office shortcuts to reception on mobile",async()=>{
  state.roles=["reception"];
  render(<MemoryRouter initialEntries={["/people/staff"]}><StaffNavigation mobile/></MemoryRouter>);
  fireEvent.keyDown(screen.getByRole("button",{name:/HR sections/}),{key:"Enter"});
  await screen.findByRole("menuitem",{name:"Rota"});
  expect(screen.getAllByRole("menuitem").map(item=>item.textContent)).toEqual(["Check-in","Rota"]);
});
