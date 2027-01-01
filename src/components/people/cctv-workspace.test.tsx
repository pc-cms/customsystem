import Incidents from "@/pages/Incidents";
import { CctvHistory } from "./CctvHistory";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { StaffNavigation } from "../hr/StaffNavigation";
import { CctvWorkspace } from "./CctvWorkspace";
const state = vi.hoisted(() => ({ code:"ARU",mismatch:false,roles: ["manager"], write: true, rpc: vi.fn(), source:vi.fn(), all:false }));
vi.mock("./people-api", () => ({ PEOPLE_BUILD_ENABLED:true,peopleRpc: state.rpc }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ roles: state.roles, user: { id: "operator" }, casinoId: state.code==="ARU"?"aru":state.code }),
}));
vi.mock("@/hooks/use-module-permissions", () => ({
  useModuleWrite: () => state.write,
  useMyEffectivePerms: () => ({data:state.all?[{module_key:"incidents",can_view:true,day_horizon:"all"}]:[]}),
  useMyModulePermissions: () => ({
    data: new Set(["staff_presence", "employee_playlist", "incidents", "disciplinary_cases"]),
  }),
}));
vi.mock("@/lib/casino-context", () => ({
  useCasino: () => ({ activeCasino: { id: state.mismatch?"other":state.code==="ARU"?"aru":state.code, code: state.code, name: "Synthetic" } }),
}));
vi.mock("@/hooks/use-license", () => ({ useLicense: () => ({}), hasModule: () => true }));
vi.mock("@/components/SignedImage", () => ({ SignedImage: () => null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {from:state.source,auth:{onAuthStateChange:vi.fn()}} }));
vi.mock("@/hooks/use-dealers",()=>({usePitRota:()=>({}),useDealers:()=>({})}));
vi.mock("@/hooks/use-staff",()=>({useStaffMembers:()=>({})}));
vi.mock("@/hooks/use-tables",()=>({useGamingTables:()=>({})}));
vi.mock("@/hooks/use-incidents",async original=>({...(await original<typeof import("@/hooks/use-incidents")>()),useIncidents:()=>({data:[]}),useCreateIncident:()=>({})}));
const list = {
  managers: [{ id: "m", label: "Manager A" }],
  types: [{ id: "f", area: "floor", label: "Service", active: true }],
  tables: [],
  staff: [
    { id: "p", name: "Sample", department: "Floor", position: "Server", plans: [{ key: "slot1", code: "A" }] },
  ],
};
function mount(route = "/incidents") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <QueryClientProvider client={new QueryClient()}>
        <CctvWorkspace site="aru" legacy={<div>Original journal</div>} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  state.roles = ["manager"];
  state.code="ARU";state.mismatch=false;state.write = true; state.all=false; state.source.mockReset();
  state.rpc
    .mockReset()
    .mockImplementation(async (name) =>
      name === "cms_report_board" ? null : name === "cms_cctv_report_options" ? list : name === "cms_cctv_write" ? { id: "demo1" } : [],
    );
});
afterEach(cleanup);
it.each([false,true])("saves one incident from either entry point (dialog=%s)", async (dialog) => {
  state.roles=["surveillance"];
  mount();
  await screen.findByRole("button",{name:"New incident"});
  expect(screen.getAllByRole("form",{name:"New report"})).toHaveLength(1);
  expect(screen.queryByLabelText("More CCTV views")).toBeNull();
  if (dialog) {
    fireEvent.click(screen.getByRole("button", { name: "New incident" }));
    expect(screen.getByRole("dialog",{name:"New incident"})).toBeTruthy();
  }
  fireEvent.change(screen.getByLabelText("Area"),{target:{value:"floor"}});
  fireEvent.change(screen.getByLabelText(/^Type/), { target: { value: "f" } });
  fireEvent.change(screen.getByLabelText("Find staff"),{target:{value:"unknown"}});
  expect(screen.queryByRole("option",{name:/Sample/})).toBeNull();
  fireEvent.change(screen.getByLabelText("Find staff"),{target:{value:"Server"}});
  expect(screen.getByRole("option",{name:/Sample/})).toHaveProperty("value","p");
  fireEvent.change(screen.getByLabelText("Manager on duty"), { target: { value: "m" } });
  fireEvent.change(screen.getByLabelText(/^Participants/), { target: { value: "p" } });
  fireEvent.change(screen.getByLabelText(/^Observed facts/), { target: { value: "Synthetic observation" } });
  await waitFor(()=>expect(screen.getByRole("button", {name:"Send for review"})).toHaveProperty("disabled",false));
  fireEvent.click(screen.getByRole("button", { name: "Send for review" }));
  await waitFor(()=>expect(state.rpc.mock.calls.map(([name])=>name)).toContain("cms_cctv_write"));
  await waitFor(() => expect(screen.getByText(/Saved #DEMO1/)).toBeTruthy());
  const calls = state.rpc.mock.calls.filter(([name]) => name === "cms_cctv_write");
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toMatchObject({
    p_casino: "aru",
    p_action: "Record",
    p_data: { type: "f", area: "floor", kind: "Incident", manager: "m", people: [{ id: "p", plan: "slot1", duty: "Employee" }] },
  });
});
it("keeps the journal available without the site feature", async () => {
  state.rpc.mockRejectedValue(new Error("disabled"));
  mount();
  expect(await screen.findByText("Original journal")).toBeTruthy();
  expect(state.rpc.mock.calls.map(([name]) => name).sort()).toEqual(["cms_cctv_report_options", "cms_report_board"]);
});
it("does not offer authoring or catalogue controls to read-only staff", async () => {
  state.write = false;
  mount();
  await screen.findByRole("button",{name:"Refresh CCTV"});
  expect(screen.queryByText("New report")).toBeNull();
  expect(screen.queryByText("Types")).toBeNull();
});
it("retains the selected Rota tab without exposing employee or case links to Reception", () => {
  state.roles = ["reception"];
  render(
    <MemoryRouter initialEntries={["/people/staff?view=rota"]}>
      <StaffNavigation />
    </MemoryRouter>,
  );
  expect(screen.getByRole("link", {name:"Check-in"}).getAttribute("aria-current")).toBe("page");
  expect(screen.getAllByRole("link").map((l) => l.textContent)).toEqual(["Check-in"]);
});

it("keeps bookmarked journals readable with one way back to Reports",async()=>{
 state.roles=["surveillance"];
 mount("/incidents?cctv=Journal");
 expect(await screen.findByText("Original journal")).toBeTruthy();
 expect(screen.queryByLabelText("More CCTV views")).toBeNull();
 expect(screen.queryByRole("button",{name:/New report|New incident/})).toBeNull();
 fireEvent.click(screen.getByRole("link",{name:"Reports"}));
 expect(await screen.findByRole("button",{name:"New incident"})).toBeTruthy();
 expect(screen.queryByText("Original journal")).toBeNull();
});

it.each(["/incidents","/incidents?cctv=Manager%20Inbox"])(
 "limits even an admin to the current workspace action at %s",async(route)=>{
 state.roles=["super_admin"];
 state.rpc.mockImplementation(async name=>name==="cms_report_board"?null:name==="cms_cctv_report_options"
   ? {...list,managers:[{id:"operator",label:"Verified manager"}]} : []);
 mount(route);
 expect(await screen.findByRole("button",{name:"New incident"})).toBeTruthy();
 expect(screen.queryByRole("button",{name:"New report"})).toBeNull();
 if(route==="/incidents") expect(screen.getByRole("link",{name:"Old"})).toHaveAttribute("href","/people/cases?view=inbox");
});

it.each([true,false])("opens only a verified participant's source under incident access %s",async allowed=>{
  state.all=allowed;
  state.roles=allowed?["manager"]:["hr"];
  const eq=vi.fn().mockReturnThis();
  state.source.mockReturnValue({select:vi.fn().mockReturnThis(),eq,maybeSingle:async()=>({data:{incident:"Synthetic facts"}})});
  const report={employee:"p",id:"source",at:"2026-12-16T12:00",state:"Logged",type:"Table check",matter:"case"};
  state.rpc.mockResolvedValue([report,{...report,employee:"another",type:"Other employee"}]);
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><CctvHistory id="p" site="aru" actor="operator" month="2026-12"/></QueryClientProvider></MemoryRouter>);
  const summary=await screen.findByText(/Table check/);
  expect(screen.queryByText(/Other employee/)).toBeNull();
  expect(state.source).not.toHaveBeenCalled();
  fireEvent.click(summary);
  await waitFor(()=>expect(summary.parentElement).toHaveProperty("open",true));
  if(allowed){
    expect(await screen.findByText("Synthetic facts")).toBeTruthy();
    expect(eq.mock.calls).toEqual([["casino_id","aru"],["id","source"]]);
  } else expect(state.source).not.toHaveBeenCalled();
  expect(screen.getByRole("link",{name:/Case history/})).toHaveAttribute("href","/people/cases?employee=p&matter=case&section=history");
  expect(screen.getByRole("link",{name:"Evidence & attachments"})).toHaveAttribute("href","/people/cases?employee=p&matter=case&section=files");
});

it("unlocks only the author's pending report and relocks after one scoped update", async()=>{
  state.roles=["surveillance"];
  const own={id:"own",employee:"p",author:true,at:"2026-12-16T12:00",area:"floor",name:"Sample",
    kind:"Incident",state:"To review",type:"Service",facts:"Original description"};
  state.rpc.mockImplementation(async name=>name==="cms_report_board"?null:name==="cms_cctv_report_options"?list:
    name==="cms_cctv_note"?{history:[]}:name==="cms_cctv_feed"?[own,{...own,id:"peer",author:false},{...own,id:"reviewed",state:"Reviewed"}]:[]);
  const eq=vi.fn().mockReturnThis(),update=vi.fn().mockReturnThis();
  state.source.mockReturnValue({update,eq,select:vi.fn().mockReturnThis(),single:async()=>({data:{id:"own"}})});
  mount();
  expect(await screen.findAllByRole("button",{name:"Unlock"})).toHaveLength(1);
  fireEvent.click(screen.getByRole("button",{name:"Unlock"}));
  fireEvent.change(screen.getByLabelText("Incident description"),{target:{value:"Revised description"}});
  fireEvent.click(screen.getByRole("button",{name:"Save & lock"}));
  await waitFor(()=>expect(screen.queryByLabelText("Incident description")).toBeNull());
  expect(update).toHaveBeenCalledExactlyOnceWith({incident:"Revised description"});
  expect(eq.mock.calls).toEqual([["id","own"],["casino_id","aru"],["created_by","operator"],["incident","Original description"]]);
});

import {peopleMenu} from "../hr/people-menu";
const localEntry = (role:string, route="/incidents", code="DOD")=>{
  state.roles=[role]; state.code=code;
  state.rpc.mockImplementation(async name=>name==="cms_cctv_report_options"
    ? {...list,managers:[{id:"operator",label:"Test Manager"}]}
    : name==="cms_case_link_options" ? {employees:[{id:"p",label:"Sample"}],managers:[{id:"operator",label:"Test Manager"}],hr:[{id:"controller",label:"Test HR"}]}
    : name==="cms_cctv_feed" ? [
      {id:"local1",at:"2026-12-29T12:00",name:"Assigned",state:"To review",mine:true,employee:"p",manager:"operator",canReview:true,area:"floor"},
      {id:"local2",at:"2026-12-29T13:00",name:"Other duty",state:"To review",mine:false,employee:"p",manager:"other",canReview:false,area:"floor"}]
    : name==="cms_cctv_write" ? {id:"synthetic"} : name==="cms_report_board"?null:[]);
  render(<MemoryRouter initialEntries={[route]}><QueryClientProvider client={new QueryClient()}>
    <StaffNavigation/><Incidents/>
  </QueryClientProvider></MemoryRouter>);
};
it.each(["DOD","MBY","MWZ"])("opens assigned queue from /incidents at %s",async code=>{
  localEntry("manager","/incidents",code);
  expect(await screen.findByText("Assigned")).toBeTruthy();
  expect(screen.queryByText("Other duty")).toBeNull();
  expect(screen.getByRole("link",{name:"Manager Inbox"})).toBeTruthy();
  expect(screen.queryByRole("link",{name:"HR Inbox"})).toBeNull();
  expect(screen.queryByRole("button",{name:"New report"})).toBeNull();
  expect(state.rpc.mock.calls.some(([n,v])=>n==="cms_cctv_feed"&&v.p_casino===code)).toBe(true);
  expect(state.rpc.mock.calls.some(([n])=>n==="cms_incident_lane")).toBe(false);
  fireEvent.click(screen.getByRole("button",{name:/Review →/}));
  expect(await screen.findByText(/Send to HR/)).toBeTruthy();
});
it("opens manager entry inline and binds author to current site",async()=>{
 localEntry("manager","/incidents?cctv=Manager%20Inbox");
 fireEvent.click(await screen.findByRole("button",{name:"New incident"}));
 expect(screen.getByRole("form",{name:"New incident"}).closest("tr")).toBeTruthy();
 fireEvent.change(screen.getByLabelText("Area"),{target:{value:"floor"}});
 fireEvent.change(screen.getByLabelText(/^Type/),{target:{value:"f"}});
 fireEvent.change(screen.getByLabelText(/^Staff/),{target:{value:"p"}});
 fireEvent.change(screen.getByLabelText(/^Observed facts/),{target:{value:"TEST"}});
 const save=screen.getByRole("button",{name:/Save & choose HR/});
 await waitFor(()=>expect(save).toHaveProperty("disabled",false));
 fireEvent.click(save);
 await waitFor(()=>expect(state.rpc.mock.calls.find(([n])=>n==="cms_cctv_write")?.[1]).toMatchObject({p_casino:"DOD",p_action:"Record",p_data:{manager:"operator",kind:"Incident"}}));
 const send=await screen.findByRole("button",{name:"Create case & send to HR"});
 await waitFor(()=>expect(send).toHaveProperty("disabled",false));
 fireEvent.click(send);
 await waitFor(()=>expect(state.rpc.mock.calls.find(([n])=>n==="cms_case_open_v2")?.[1]).toMatchObject({p_casino:"DOD",p_incident:"synthetic",p_employee:"p",p_manager:"operator",p_hr:"controller"}));
});
it("CCTV cannot enter manager review even with a manager URL",async()=>{
 localEntry("surveillance","/incidents?cctv=Manager%20Inbox");
 fireEvent.click(await screen.findByRole("button",{name:"New report"}));
 expect(screen.getByRole("form",{name:"New report"}).closest("tr")).toBeTruthy();
 expect(screen.queryByText(/Send to HR/)).toBeNull();
 expect(screen.queryByRole("link",{name:"Manager Inbox"})).toBeNull();
});
it("a mismatched branch never queries the local feed",()=>{
 state.mismatch=true;localEntry("manager");
 expect(screen.getByText(/Select an assigned branch/)).toBeTruthy();
 expect(state.rpc).not.toHaveBeenCalled();
});
it.each(["hr","shift_manager","finance_manager","surveillance"])("no manager inbox for %s",r=>{
 expect(peopleMenu([r],()=>true,"DOD").tabs.Incidents.map(t=>t.label)).not.toContain("Manager Inbox");
});
it("cannot create or transfer with write disabled",async()=>{
 state.write=false;localEntry("manager");
 expect(await screen.findByText("Assigned")).toBeTruthy();
 expect(screen.queryByRole("button",{name:"New incident"})).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:/View →/}));
 expect(screen.queryByText(/Send to HR/)).toBeNull();
});

it.each(["shift_manager","hr","finance_manager"])("keeps %s outside manager actions on a direct URL",role=>{
 localEntry(role,"/incidents?cctv=Manager%20Inbox");
 expect(screen.queryByRole("link",{name:"Manager Inbox"})).toBeNull();
 expect(screen.queryByRole("button",{name:/New incident|New report|Send to HR/})).toBeNull();
 expect(state.rpc.mock.calls.some(([n])=>["cms_cctv_write","cms_case_open_v2","cms_cctv_feed"].includes(n))).toBe(false);
});

it("finds inactive and cross-department local staff in a report, not a standalone incident", async () => {
 state.roles=["surveillance"];
 const expanded={...list,staff:[...list.staff,
  {id:"inactive-staff",name:"Historical Staff",department:"Office",position:"Clerk",payrollStatus:"inactive",present:null,plans:[]},
  {id:"another-person",name:"Historical Staff",department:"Floor",position:"Server",payrollStatus:"active",present:false,plans:[]},
  {id:"same-a",name:"Duplicate",department:"Office",position:"Clerk",payrollStatus:"inactive",present:null,plans:[]},
  {id:"same-b",name:"Duplicate",department:"Office",position:"Clerk",payrollStatus:"inactive",present:null,plans:[]}]};
 state.rpc.mockImplementation(async name=>name==="cms_report_board"?null:name==="cms_cctv_report_options"?expanded:name==="cms_cctv_write"?{id:"report1"}:[]);
 mount();
 await screen.findByRole("button",{name:"New incident"});
 fireEvent.change(screen.getByLabelText("Area"),{target:{value:"floor"}});
 fireEvent.change(screen.getByLabelText("Find staff"),{target:{value:"Historical Staff"}});
 expect(screen.queryByRole("option",{name:/Historical Staff.*Inactive/})).toBeNull();
 fireEvent.change(screen.getByLabelText("Record as"),{target:{value:"Observation"}});
 fireEvent.change(screen.getByLabelText("Find staff"),{target:{value:"Historical Staff"}});
 expect(screen.getByRole("option",{name:/Historical Staff.*Office.*Inactive/})).toHaveProperty("value","inactive-staff");
 expect(screen.getByRole("option",{name:/Historical Staff.*Floor.*Active/})).toHaveProperty("value","another-person");
 fireEvent.change(screen.getByLabelText("Find staff"),{target:{value:"Duplicate"}});
 expect(screen.getAllByRole("option",{name:/Duplicate/}).every(o=>(o as HTMLOptionElement).disabled)).toBe(true);
 fireEvent.change(screen.getByLabelText("Find staff"),{target:{value:"Historical Staff"}});
 fireEvent.change(screen.getByLabelText(/^Type/),{target:{value:"f"}});
 fireEvent.change(screen.getByLabelText(/^Participants/),{target:{value:"inactive-staff"}});
 fireEvent.change(screen.getByLabelText(/^Observed facts/),{target:{value:"Synthetic report"}});
 await waitFor(()=>expect(screen.getByRole("button",{name:"Save observation"})).toHaveProperty("disabled",false));
 fireEvent.click(screen.getByRole("button",{name:"Save observation"}));
 await waitFor(()=>expect(state.rpc.mock.calls.map(([name])=>name)).toContain("cms_cctv_write"));
 expect(state.rpc.mock.calls.find(([name])=>name==="cms_cctv_write")?.[1]).toMatchObject({
  p_casino:"aru",p_action:"Record",p_data:{area:"floor",kind:"Observation",people:[{id:"inactive-staff",duty:"Employee",plan:""}]}
 });
});
