import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {MemoryRouter,Route,Routes} from "react-router-dom";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {desktopPeople,peopleMenu} from "./people-menu";
import {StaffNavigation} from "./StaffNavigation";
import HrWorkspace from "./HrWorkspace";
import {CameraDirectory} from "./CameraDirectory";

const state=vi.hoisted(()=>({roles:["manager"],site:"aru",rpc:vi.fn(),write:true}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:state.roles,user:{id:"u"},casinoId:"aru"})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:state.site,code:"ARU",name:"Arusha"}})}));
vi.mock("@/hooks/use-module-permissions",()=>({useModuleWrite:()=>state.write,useMyModulePermissions:()=>({data:new Set(["staff_master","staff_presence","employee_playlist","disciplinary_cases","incidents","payroll","hr_warnings"])})}));
vi.mock("@/hooks/use-license",()=>({useLicense:()=>({}),hasModule:()=>true}));
vi.mock("../people/people-api",()=>({peopleRpc:state.rpc}));
vi.mock("../people/CctvHistory",()=>({CctvHistory:({id}:{id:string})=><p>History {id}</p>}));
vi.mock("../people/StaffPhoto",()=>({StaffPhoto:()=>null}));
afterEach(()=>{cleanup();state.site="aru";state.write=true;state.rpc.mockReset()});
function mount(role:string,url="/hr"){
 state.roles=[role];
 state.rpc.mockImplementation(async (name:string)=>{
  if(name==="cms_case_link_options")return {employees:[],managers:[],hr:[]};
  if(name==="cms_hr_today")return {day:"2026-10-14",contracts:2,corrections:1,issues:1,rows:[{name:"Example",department:"Floor",planned:null,entered:null,status:"No check-in",shift:"Night"}]};
  if(name==="cms_hr_cctv_directory")return [{name:"Example",department:"Pit",position:"Dealer",id:"e"}];
  if(name==="cms_incident_lane")return {pending:1,rows:[{id:"one",at:"2026-10-14T16:30",staff:"Demo",type:"Procedure",tasks:[{number:"CASE-1",name:"Example",stage:"Case",state:"queued"}]}]};
  if(name==="cms_observations")return [{id:"two",staff:"Example",type:"Observation",at:"2026-10-14T12:00"}];
  return [];
 });
 render(<MemoryRouter initialEntries={[url]}><QueryClientProvider client={new QueryClient()}><StaffNavigation><main>
  <Routes><Route path="/hr" element={<HrWorkspace/>}/><Route path="/incidents" element={<p>Functional incident lane</p>}/><Route path="/staff/playlist" element={<CameraDirectory site="aru"/>}/></Routes>
 </main></StaffNavigation></QueryClientProvider></MemoryRouter>);
}
it.each(["manager","hr","surveillance"])("one sidebar link retains department entries for %s",role=>{
 const menu=peopleMenu([role],()=>true,"ARU");
 const links=["/staff/master","/staff/playlist","/people/staff","/incidents","/people/cases","/payroll","__dept:live__"].map(to=>({to,label:to,section:to.startsWith("__")?"STAFF":"HR"}));
 expect(desktopPeople(links,menu,"/hr","HR").map(i=>i.to)).toEqual(["/hr","__dept:live__"]);
});
it("does not read an unassigned site",()=>{
 state.site="other";mount("manager");expect(screen.getByRole("alert")).toBeVisible();expect(state.rpc).not.toHaveBeenCalled();
});
it("limits CCTV to operational queries and linked cases",async()=>{
 mount("surveillance");
 fireEvent.click(await screen.findByText("Linked cases"));
 const table=await screen.findByRole("table",{name:"Incident register"});
 expect(await within(table).findByText(/CASE-1/)).toBeVisible();
 expect(within(table).getByRole("link")).toHaveAttribute("href",expect.stringContaining("incident=one"));
 expect(screen.queryByText(/Payroll|Contracts|Candidates|New incident|New case|Case workspace/)).toBeNull();
 expect(screen.getByText(/New report/)).toBeVisible();
 fireEvent.click(screen.getByText("Employees"));
 expect(await screen.findByText("Dealer")).toBeVisible();
 fireEvent.click(screen.getByRole("link",{name:"Example"}));
 expect(screen.getByText("History e")).toBeVisible();
 expect(screen.queryByText(/Transfer|Salary|Terminate|Team note|Export/)).toBeNull();
 fireEvent.click(screen.getByText("Directory"));
 expect(screen.getByText("Dealer")).toBeVisible();
 expect(state.rpc.mock.calls.every(([name])=>["cms_hr_today","cms_hr_cctv_directory","cms_incident_lane","cms_observations"].includes(name))).toBe(true);
});
it("HR can read CCTV report progress without a report intake action",async()=>{
 mount("hr");await screen.findByText(/Contracts/);
 expect(screen.queryByText(/New report|New incident/)).toBeNull();
 expect(state.rpc).toHaveBeenCalledWith("cms_observations",expect.objectContaining({p_pending:false}));
});
it("filters coverage by shift and opens manager incident creation",async()=>{
 mount("manager");
 expect(await screen.findByText(/New incident/)).toHaveAttribute("href",expect.stringContaining("create=incident"));
 fireEvent.click(await screen.findByText("Night"));
 expect(await screen.findByText("Example")).toBeVisible();
 fireEvent.change(screen.getByLabelText("shift"),{target:{value:"Day"}});
 expect(screen.queryByText("Example")).toBeNull();
});
it("keeps bookmarked register filters and opens the Manager work queue from Incidents",async()=>{
 state.write=false;mount("manager","/hr?view=register");
 expect(await screen.findByText("Procedure")).toBeVisible();
 expect(screen.queryByText(/New incident|New case/)).toBeNull();
 expect(state.rpc.mock.calls.some(([n])=>n==="cms_case_link_options")).toBe(false);
 fireEvent.change(screen.getByLabelText("Record type"),{target:{value:"Case"}});
 fireEvent.change(screen.getByLabelText("Search register"),{target:{value:"CASE-1"}});
 expect(screen.getByLabelText("Record type")).toHaveValue("Case");
 expect(screen.getByLabelText("Search register")).toHaveValue("CASE-1");
 fireEvent.click(screen.getByText("Overview"));fireEvent.click(screen.getByText("Incidents"));
 expect(screen.getByText("Functional incident lane")).toBeVisible();
 expect(screen.getByRole("link",{name:/^Manager$/})).toHaveAttribute("aria-current","page");

});

it.each(["manager","hr","super_admin"])("opens a direct case from the register as %s", async role=>{
 mount(role,"/hr?view=register");
 fireEvent.click(await screen.findByText("+ New case"));
 expect(await screen.findByRole("dialog")).toBeVisible();
 fireEvent.click(screen.getByText("Cancel"));
 expect(screen.queryByRole("dialog")).toBeNull();
 expect(state.rpc.mock.calls.some(([n])=>n==="cms_case_direct")).toBe(false);
});
