import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { Link, MemoryRouter } from "react-router-dom";
import { StaffNavigation } from "./StaffNavigation";
import { ScheduleFilters, scheduleAction, scheduleUnitDots } from "@/components/schedule/ScheduleControls";
import { Button } from "@/components/ui/button";
import { ScheduleDepartmentLinks, AttendanceSourceFilters, ScheduleToolbar } from "@/components/attendance/AttendanceToolbar";
import { blocks, groupPeople, peopleMenu, sectionOf } from "./people-menu";

const state = vi.hoisted(()=>({roles:["super_admin"], code:"ARU", site:"demo", denied:""}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:state.roles,user:{id:"u"},casinoId:"demo"})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:state.site,code:state.code,name:"Site"}})}));
vi.mock("@/hooks/use-module-permissions",()=>({useMyModulePermissions:()=>({data:new Set(["incidents","staff_presence","pit_rota","pit_attendance","staff_rota","staff_attendance","staff_master"])})}));
vi.mock("@/hooks/use-license",()=>({useLicense:()=>({}),hasModule:(_:unknown,key:string)=>key!==state.denied}));
afterEach(()=>{cleanup();state.roles=["super_admin"];state.site="demo";state.code="ARU";state.denied=""});
const open = (path:string)=> render(<MemoryRouter initialEntries={[path]}><StaffNavigation/></MemoryRouter>);
const labels=()=>screen.queryAllByRole("link").map(a=>a.textContent);
const current=()=>document.querySelector("[aria-current=page]")?.textContent;

it.each(["ARU","DOD","MBY","MWZ"])("keeps attendance flags separate from Staff at %s",code=>{
  state.code=code;
  open("/staff/master");
  expect(labels()).not.toContain("Attendance issues");
  expect(labels()).toContain("Rota");
  for(const title of ["Payroll","Advances","Cases","CCTV Reports","Monthly Attendance"]) expect(labels()).not.toContain(title);
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.click(screen.getByText("Rota"));
  expect(current()).toBe("Rota");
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
      await screen.findByRole("menuitem",{name:"Rota"});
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
  ...["live", "floor", "security", "office", "management", "monthly"].map(dept => ["attendance", dept] as const),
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
  expect(labels()).toEqual(mode === "attendance" ? [...departmentLabels, "Monthly"] : departmentLabels);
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
it("keeps the CCTV inbox and warnings inside Incidents",()=>{
  open("/people/cases?view=inbox");
  expect(labels()).toEqual(["CCTV Reports","HR Inbox","CCTV review","Attendance issues","Warnings & reports","HR policy"]);
  expect(current()).toBe("CCTV review");
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.click(screen.getByText("Warnings & reports"));
  expect(current()).toBe("Warnings & reports");
});
it("keeps manager cases separate from HR review and policy",()=>{
  expect(peopleMenu(["manager"],()=>true,"ARU").tabs.Incidents.map(t=>t.label)).toEqual([
    "CCTV Reports","Case inbox","Attendance issues","Warnings & reports"
  ]);
  expect(peopleMenu(["hr"],path=>path!=="/people/cases","ARU").tabs.Incidents.map(t=>t.label))
    .toEqual(["CCTV Reports","Attendance issues"]);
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

it("returns via local tabs without duplicating the sidebar",()=>{
  open("/incidents");
  fireEvent.click(screen.getByText("Attendance issues"));
  expect(current()).toBe("Attendance issues");
  fireEvent.click(screen.getByRole("link",{name:"CCTV Reports"}));
  expect(current()).toBe("CCTV Reports");
  cleanup();open("/payroll/settings");
  fireEvent.click(screen.getByRole("link",{name:"Periods"}));
  expect(current()).toBe("Periods");
});
it("uses the case inbox when HR can view issues but not the CCTV journal",()=>{
  const menu=peopleMenu(["hr"],p=>["/people/cases","/hr/warnings","/staff/master"].includes(p));
  expect(menu.tabs.Incidents.map(t=>t.label)).toEqual(["Case inbox","CCTV inbox","Attendance issues","Warnings & reports","HR policy"]);
});

it("keeps HR-only review and policy out of the manager menu",()=>{
  expect(peopleMenu(["manager"],()=>true,"ARU").tabs.Incidents.map(t=>t.label)).toEqual(["CCTV Reports","Case inbox","Attendance issues","Warnings & reports"]);
  expect(peopleMenu(["hr"],p=>p!=="/people/cases","ARU").tabs.Incidents.map(t=>t.label)).toEqual(["CCTV Reports","Attendance issues"]);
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

it("keeps a single plain title on desktop across sidebar transitions",()=>{
  render(<MemoryRouter initialEntries={["/staff/master"]}><Link to="/incidents">Sidebar</Link><StaffNavigation/></MemoryRouter>);
  const shell=document.querySelector(".staff-shell");
  expect(shell?.firstElementChild?.tagName).toBe("STRONG");
  fireEvent.click(screen.getByText("Sidebar"));
  expect(document.querySelector(".staff-shell")).toBe(shell);
  expect(shell?.firstElementChild?.textContent).toBe("Incidents");
  expect(shell?.querySelector("button[aria-haspopup=menu]")).toBeNull();
  expect(current()).toBe("CCTV Reports");
});
it("keeps the correct tab for a trailing slash",()=>{
  open("/people/staff/?view=rota");
  expect(current()).toBe("Rota");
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
  fireEvent.keyDown(screen.getByRole("button",{name:"Staff pages"}),{key:"Enter"});
  await screen.findByRole("menuitem",{name:"Rota"});
  expect(screen.getAllByRole("menuitem").map(item=>item.textContent)).toEqual(["Check-in","Rota"]);
});
