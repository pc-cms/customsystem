import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { Link, MemoryRouter } from "react-router-dom";
import { StaffNavigation } from "./StaffNavigation";
import { ScheduleFilters, scheduleAction, scheduleUnitDots } from "@/components/schedule/ScheduleControls";
import { Button } from "@/components/ui/button";
import { ScheduleDepartmentLinks, AttendanceSourceFilters, ScheduleToolbar } from "@/components/attendance/AttendanceToolbar";
import { blocks, groupPeople, peopleMenu, sectionOf } from "./people-menu";

const state = vi.hoisted(()=>({hrSiteOnly:false,roles:["super_admin"], code:"ARU", site:"demo", denied:""}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({hrSiteOnly:state.hrSiteOnly,roles:state.roles,user:{id:"u"},casinoId:"demo"})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:state.site,code:state.code,name:"Site"}})}));
vi.mock("@/hooks/use-module-permissions",()=>({useMyModulePermissions:()=>({data:new Set(["incidents","staff_presence","pit_rota","pit_attendance","staff_rota","staff_attendance","staff_master"])})}));
vi.mock("@/hooks/use-license",()=>({useLicense:()=>({}),hasModule:(_:unknown,key:string)=>key!==state.denied}));
afterEach(()=>{cleanup();state.hrSiteOnly=false;state.roles=["super_admin"];state.site="demo";state.code="ARU";state.denied=""});
const open = (path:string)=> render(<MemoryRouter initialEntries={[path]}><StaffNavigation/></MemoryRouter>);
const labels=()=>Array.from(document.querySelectorAll("nav:not(.hr-section-navigation) > .staff-tab a, nav[aria-label$=departments] a")).map(a=>a.textContent);
const current=()=>document.querySelector("nav:not(.hr-section-navigation) [aria-current=page]")?.textContent;

it.each(["ARU","DOD","MBY","MWZ"])("keeps attendance flags separate from Staff at %s",code=>{
  state.code=code;
  open("/staff/master");
  expect(labels()).not.toContain("Attendance issues");
  expect(labels()).not.toContain("Rota");
  for(const title of ["Payroll","Advances","Cases","CCTV","Attendance"]) expect(labels()).not.toContain(title);
  expect(screen.queryByRole("combobox")).toBeNull();
  if(code==="ARU"){
    expect(labels()).toContain("Directory");
    fireEvent.click(screen.getByRole("link",{name:"Attendance"}));
    expect(labels()).toEqual(["Check-in","Corrections","Monthly"]);
    fireEvent.click(screen.getByRole("link",{name:"Employees"}));
    expect(current()).toBe("Directory");
    return;
  }
  fireEvent.click(screen.getByText("Check-in"));
  expect(current()).toBe("Check-in");
  fireEvent.click(screen.getByText("Employee List"));
  expect(current()).toBe("Employee List");
});
it("keeps the Reception Rota navigation",async ()=>{
  const path = "/people/staff?view=rota";
  for(const mobile of [false,true]){
    render(<MemoryRouter initialEntries={[path]}><StaffNavigation mobile={mobile}/></MemoryRouter>);
    expect(screen.queryByLabelText("Department rota and attendance")).toBeNull();
    if(mobile){
      fireEvent.keyDown(screen.getByRole("button",{name:"Staff pages"}),{key:"Enter"});
      await screen.findByRole("menuitem",{name:"Check-in"});
      expect(screen.queryByRole("menuitem",{name:"Rota"})).toBeNull();
      expect(screen.queryByRole("menuitem",{name:"Incidents"})).toBeNull();
    }
    expect(screen.queryByText("Departments")).toBeNull();
    expect(document.querySelector('a[href^="/rota/"],a[href^="/attendance/floor"]')).toBeNull();
    cleanup();
  }
});
it("stays inside Payroll on period and advance details",()=>{
  open("/payroll/period");
  expect(labels()).toEqual(["Periods","Advances","Dashboard","Loans","Bank export","Settings"]);
  expect(current()).toBe("Periods");
  fireEvent.click(screen.getByText("Advances"));
  expect(current()).toBe("Advances");
});
it.each([
  ...["live", "floor", "security", "office", "management"].map(dept => ["attendance", dept] as const),
  ...["live", "floor", "security", "office", "management"].map(dept => ["rota", dept] as const),
])("shows %s department links with no Staff header on %s", (mode, dept) => {
  const path = `/${mode}/${dept}`;
  render(<MemoryRouter initialEntries={[path]}>
    <StaffNavigation />
    <StaffNavigation mobile />
    <ScheduleDepartmentLinks mode={mode} />
  </MemoryRouter>);
  expect(document.querySelector(".staff-shell")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
  const departmentLabels = ["Live", "Floor", "Security", "Office", "Management"];
  expect(labels()).toEqual(departmentLabels);
  expect(document.querySelector("[aria-current=page]")).toHaveAttribute("href", path);
  fireEvent.click(screen.getByRole("link", { name: "Live" }));
  expect(current()).toBe("Live");
});

it("shows only permitted schedule destinations", () => {
  state.roles = ["hr"];
  state.denied = "staff_attendance";
  const view = render(<MemoryRouter initialEntries={["/attendance/live"]}><ScheduleDepartmentLinks /></MemoryRouter>);
  expect(screen.getByRole("link", { name: "Live" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Floor" })).toBeNull();
  state.roles = ["super_admin"];
  state.denied = "";
  view.rerender(<MemoryRouter initialEntries={["/attendance/live"]}><ScheduleDepartmentLinks /></MemoryRouter>);
  expect(screen.getByRole("link", { name: "Management" })).toBeVisible();
});

it.each(["Attendance", "Rota"] as const)("keeps the month and compact actions separate on %s", title => {
  render(<ScheduleToolbar title={title} month={<span>December 2026</span>} actions={<>
    <Button {...scheduleAction("lock")}>Lock month</Button>
    <Button {...scheduleAction("template")}>Template</Button>
    <Button {...scheduleAction("import")}>Import</Button>
    <Button {...scheduleAction("codes")}>Codes</Button>
  </>} />);
  const actions = screen.getByRole("group", { name: title + " actions" });
  expect(screen.getByRole("heading", { name: title })).toBeVisible();
  expect(actions).not.toContainElement(screen.getByText("December 2026"));
  const buttons = Array.from(actions.querySelectorAll("button"));
  expect(buttons.map(button => button.textContent?.trim())).toEqual(["Print", "Lock month", "Template", "Import", "Codes"]);
  buttons.forEach(button => expect(button).toHaveClass("h-8"));
  expect(new Set(buttons.map(button => button.className)).size).toBe(5);
});

it.each([
  ["Live Game units", "dealers", "Dealers", 17],
  ["Staff units", "bartender", "Bar", 0],
] as const)("uses the same accessible count and selection in %s", (group, key, label, count) => {
  const choose = vi.fn();
  const options = [{ key: "all", label: "All", count }, { key, label, count, dot: scheduleUnitDots[key] }];
  const view = render(<ScheduleFilters<string> label={group} value="all" options={options} onChange={choose} />);
  expect(screen.getByRole("group", { name: group })).toBeVisible();
  const chip = screen.getByRole("button", { name: `${label} ${count}` });
  expect(chip).toHaveClass("h-8");
  expect(chip.querySelector("[aria-hidden=true]")).toHaveClass(scheduleUnitDots[key]);
  expect(chip).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(chip);
  expect(choose).toHaveBeenCalledWith(key);
  view.rerender(<ScheduleFilters<string> label={group} value={key} options={options} onChange={choose} />);
  expect(chip).toHaveAttribute("aria-pressed", "true");
});

it("shows independent Auto and Device filters and respects device availability", () => {
  const choose = vi.fn();
  const screenView = render(<AttendanceSourceFilters value="all" onChange={choose} deviceEnabled={false} />);
  expect(screen.getByRole("button", { name: "Device" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Auto" }));
  expect(choose).toHaveBeenCalledWith("auto");
  screenView.rerender(<AttendanceSourceFilters value="auto" onChange={choose} deviceEnabled />);
  expect(screen.getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Device" }));
  expect(choose).toHaveBeenCalledWith("device");
});
it("keeps CCTV active on the legacy inbox link",()=>{
  open("/people/cases?view=inbox");
  expect(labels()).toEqual(["CCTV","Manager","HR","Cases","HR policy"]);
  expect(current()).toBe("CCTV");
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.click(screen.getByText("Cases"));
  expect(current()).toBe("Cases");
});
it("gives the approved manager the HR navigation",()=>{
  expect(peopleMenu(["manager"],()=>true,"ARU").tabs.Incidents.map(t=>t.label)).toEqual([
    "CCTV","Manager","HR","Attendance","Cases","HR policy"
  ]);
  expect(peopleMenu(["hr"],path=>path!=="/people/cases","ARU").tabs.Incidents.map(t=>t.label))
    .toEqual(["CCTV","Manager","HR","Attendance"]);
});
it("keeps surveillance in the register without the private case workspace",()=>{
  state.roles=["surveillance"]; open("/incidents");
  expect(labels()).toEqual(["CCTV","Manager","HR"]);
  expect(screen.queryByText("Payroll")).toBeNull();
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
  expect(menu.tabs.Incidents[0].to).toBe("/people/cases?view=hr");
  expect(menu.tabs.Payroll.some(t=>t.label==="Bank export")).toBe(false);
  expect(menu.departments.some(d=>d.name==="Management")).toBe(true);
  expect(menu.departments.flatMap(d=>d.rows)).not.toContain("/attendance/floor");
  expect(peopleMenu(["shift_manager"],()=>true).tabs.Incidents.some(t=>t.to==="/hr/warnings")).toBe(true);
  const items=[{to:"/people/staff",label:"Staff Check-in",section:"STAFF"}];
  expect(groupPeople(items,peopleMenu(["reception"],()=>true),"/people/staff","HR")).toEqual(items);
});

it("returns via local tabs without duplicating the sidebar",()=>{
  open("/incidents");
  fireEvent.click(screen.getByText("Attendance"));
  fireEvent.change(screen.getByLabelText("Attendance view"),{target:{value:"/hr/warnings"}});
  expect(screen.getByLabelText("Attendance view")).toHaveValue("/hr/warnings");
  fireEvent.click(screen.getByRole("link",{name:"Incidents"}));
  expect(current()).toBe("CCTV");
  cleanup();open("/payroll/settings");
  fireEvent.click(screen.getByRole("link",{name:"Periods"}));
  expect(current()).toBe("Periods");
});
it("uses the case inbox when HR can view issues but not the CCTV journal",()=>{
  const menu=peopleMenu(["hr"],p=>["/people/cases","/hr/warnings","/staff/master"].includes(p));
  expect(menu.tabs.Incidents.map(t=>t.label)).toEqual(["HR Inbox","CCTV archive","Attendance","Cases","HR policy"]);
});

it("shows HR review and policy to managers",()=>{
  expect(peopleMenu(["manager"],()=>true,"ARU").tabs.Incidents.map(t=>t.label)).toEqual(["CCTV","Manager","HR","Attendance","Cases","HR policy"]);
  expect(peopleMenu(["hr"],p=>p!=="/people/cases","ARU").tabs.Incidents.map(t=>t.label)).toEqual(["CCTV","Manager","HR","Attendance"]);
});
it("shows the same staff pages for all approved operator roles",()=>{
  vi.stubEnv("VITE_CANDIDATES","true");
  try {
    const staff=(roles:string[],access=true)=>peopleMenu(roles,()=>access).tabs.Staff.map(t=>t.label);
    expect(staff(["manager"])).toContain("Candidates");
    expect(staff(["manager"])).not.toContain("HR inbox");
    expect(staff(["manager"],false)).not.toContain("HR inbox");
    expect(staff(["reception"])).not.toContain("HR inbox");
    expect(staff(["hr"])).toContain("Candidates");
    expect(staff(["hr","manager"])).not.toContain("HR inbox");
  } finally { vi.unstubAllEnvs(); }
});

it("keeps a single plain title on desktop across sidebar transitions",()=>{
  render(<MemoryRouter initialEntries={["/staff/master"]}><Link to="/incidents">Sidebar</Link><StaffNavigation/></MemoryRouter>);
  const shell=document.querySelector(".staff-shell");
  expect(shell?.getAttribute("data-section")).toBe("Employees");
  fireEvent.click(screen.getByText("Sidebar"));
  expect(document.querySelector(".staff-shell")).toBe(shell);
  expect(shell?.getAttribute("data-section")).toBe("Incidents");
  expect(shell?.querySelector("button[aria-haspopup=menu]")).toBeNull();
  expect(current()).toBe("CCTV");
});
it("keeps the correct tab for a trailing slash",()=>{
  open("/people/staff/?view=rota");
  expect(current()).toBe("Check-in");
});
it("returns a candidate deep link to the candidate list",async()=>{
  vi.stubEnv("VITE_CANDIDATES","true");
  try {
    open("/staff/master?view=candidates&candidate=sample");
    fireEvent.click(screen.getByRole("link",{name:"Candidates"}));
    expect(current()).toBe("Candidates");
  } finally {vi.unstubAllEnvs();}
});
it("offers the staff pages but no office shortcuts to reception on mobile",async()=>{
  state.roles=["reception"];
  render(<MemoryRouter initialEntries={["/people/staff"]}><StaffNavigation mobile/></MemoryRouter>);
  expect(screen.queryByRole("button",{name:"Staff pages"})).toBeNull();
  expect(screen.queryByRole("link",{name:"Rota"})).toBeNull();
});

it("keeps the desktop section links and monthly controls together across HR",()=>{
  open("/attendance/monthly");
  const nav=screen.getByRole("navigation",{name:"HR sections"});
  expect(nav.querySelector("[aria-current]")).toHaveTextContent("Attendance");
  expect(document.getElementById("monthly-navigation")).toBeTruthy();
  for(const section of ["Overview","Payroll","Incidents","Employees","Attendance"]){
    fireEvent.click(nav.querySelectorAll("a")[["Overview","Employees","Attendance","Incidents","Payroll"].indexOf(section)]);
    expect(nav.querySelector("[aria-current]")).toHaveTextContent(section);
  }
});
it("preserves the standalone mobile schedule",()=>{
  render(<MemoryRouter initialEntries={["/attendance/monthly"]}><StaffNavigation mobile/></MemoryRouter>);
  expect(document.querySelector(".staff-shell")).toBeNull();
});

it.each(["surveillance","manager","hr","super_admin"])("keeps the three role tabs visible and navigable for %s", role=>{
  state.roles=[role];
  open("/incidents?cctv=Queue&pending=1");
  expect(current()).toBe("Manager");
  const navigation=screen.getByRole("navigation",{name:"Incidents navigation"});
  for(const name of ["CCTV","Manager","HR"]){
    const link=Array.from(navigation.querySelectorAll("a")).find(a=>a.textContent===name)!;
    expect(link).toBeVisible();
    fireEvent.click(link);
    expect(current()).toBe(name);
  }
});

it("does not expose Manager from the retained HR site header",()=>{
 state.roles=["hr"]; state.hrSiteOnly=true;
 open("/incidents?cctv=HR");
 const tabs=Array.from(document.querySelectorAll("#incident-navigation a"),el=>el.textContent);
 expect(tabs).toContain("HR");
 expect(tabs).not.toContain("Manager");
});

it.each([
  ["surveillance","CCTV"], ["manager","Manager"], ["hr","HR"], ["super_admin","CCTV"]
])("opens the role lane from the Incidents section for %s", (role, lane) => {
  state.roles=[role];
  open("/hr");
  fireEvent.click(screen.getByRole("link",{name:/^Incidents$/}));
  expect(current()).toBe(lane);
  expect(labels().slice(0,3)).toEqual(["CCTV","Manager","HR"]);
  expect(labels()).not.toContain("Register");
  if(role==="manager") expect(labels()).toEqual(["CCTV","Manager","HR"]);
});

it("shows all three mobile lane links with one active tab and no dropdown", () => {
  state.roles=["manager"];
  render(<MemoryRouter initialEntries={["/incidents"]}><StaffNavigation mobile/></MemoryRouter>);
  expect(labels()).toEqual(["CCTV","Manager","HR"]);
  expect(current()).toBe("Manager");
  expect(screen.queryByRole("button",{name:"Incidents pages"})).toBeNull();
  fireEvent.click(screen.getByRole("link",{name:/^CCTV$/}));
  expect(current()).toBe("CCTV");
});
