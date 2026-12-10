import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
const m=vi.hoisted(()=>({enabled:true,roles:["reception"],rpc:vi.fn(),guestWrites:vi.fn(),boardCalls:0}));
vi.mock("./people-api",()=>({get PEOPLE_BUILD_ENABLED(){return m.enabled;}, peopleRpc:(...args:unknown[])=>m.rpc(...args),eat:(v:string|null)=>v? v+" EAT":"Time not configured"}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({casinoId:"aru",user:{id:"operator"},roles:m.roles,isManager:false})}));
vi.mock("@/lib/logging",()=>({logAction:vi.fn()}));
vi.mock("@/hooks/use-module-permissions",()=>({useModuleAccess:()=>true}));
vi.mock("@/hooks/use-casino-data",()=>({usePlayers:()=>({data:[]}),useVisitsToday:()=>({data:[]})}));
vi.mock("@/hooks/use-last-visit",()=>({useLastVisitsByPlayers:()=>({data:new Map()})}));
vi.mock("@/hooks/use-business-day-closure",()=>({useEffectiveBusinessDate:()=>({data:"2026-12-09"})}));
vi.mock("@/hooks/use-mobile",()=>({useIsMobile:()=>false}));
vi.mock("@/components/player/PlayerPreviewHeader",()=>({PlayerPreviewHeader:()=>null}));
vi.mock("@/components/layout/PageShell",()=>({PageShell:({children}:{children:React.ReactNode})=><main>{children}</main>,PageSection:({children}:{children:React.ReactNode})=><section>{children}</section>}));
vi.mock("@/components/layout/PageHeader",()=>({PageHeader:({title,belowHeader}:{title:string;belowHeader?:React.ReactNode})=><><h1>{title}</h1>{belowHeader}</>}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:()=>{throw Error("unmocked production call");},from:(...args:unknown[])=>{m.guestWrites(...args);throw Error("unexpected guest mutation");}}}));
vi.mock("@/hooks/use-incidents",()=>({useIncidents:()=>({data:[],isLoading:false}),useCreateIncident:()=>({mutate:vi.fn(),isPending:false}),useUpdateIncidentFollowup:()=>({mutateAsync:vi.fn()})}));
vi.mock("@/hooks/use-dealers",()=>({usePitRota:()=>({data:[]}),useDealers:()=>({data:[]})}));
vi.mock("@/hooks/use-staff",()=>({useStaffMembers:()=>({data:[]})}));
vi.mock("@/hooks/use-tables",()=>({useGamingTables:()=>({data:[]})}));
import Reception from "@/pages/Reception";
import Incidents from "@/pages/Incidents";
const board={date:"2026-12-09",observed_at:"2026-12-09T18:00:00Z",plans:[{plan_key:"staff:plan",employee_id:"employee",full_name:"Synthetic Employee",department:"Floor",shift_code:"N",plan_date:"2026-12-09",starts_at:"2026-12-09T17:00:00Z",ends_at:"2026-12-10T05:00:00Z"}],presence:[]};
function mount(Page:React.ComponentType,path:string){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={[path]}><Page/></MemoryRouter></QueryClientProvider>);}
beforeEach(()=>{
 m.enabled=true;m.roles=["reception"];m.rpc.mockReset();m.guestWrites.mockReset();m.boardCalls=0;
 m.rpc.mockImplementation(async(name:string)=>{
  if(name==="cms_people_capabilities")return{presence:true,intake:true,cases:true};
  if(name==="cms_staff_board_v2"){m.boardCalls++;return board;}
  if(name==="cms_staff_presence_record")return{recorded_at:"2026-12-09T18:01:00Z"};
  if(name==="cms_case_inbox_v2")return[{id:"case",employee_id:"employee",incident_ids:["source-incident"],full_name:"Synthetic Employee",department:"Floor",state:"queued",version:1,referred:false,created_at:"2026-12-09T18:00:00Z"}];
  if(name==="cms_case_link_options")return{employees:[],managers:[],hr:[]};
  if(name==="cms_case_workflow")return{version:2};
  if(name==="cms_people_policy_get")return null;
  if(name==="cms_staff_correction_context")return {actor_id:"operator",can_review:false,employees:[],sessions:[],events:[],proposals:[]};
  if(name==="cms_case_detail_v2")return {actor_id:"operator",can_hr:false,server_now:"2026-12-09T18:00:00Z",matter:{id:"case",manager_id:"operator",state:"queued",version:1,subject_snapshot:{full_name:"Synthetic Employee",department:"Floor"}},incidents:[{id:"source-incident",snapshot:{}}],events:[],files:[],documents:[],services:[],explanations:[],hearings:[],decisions:[],decision_reviews:[],warnings:[],referrals:[]};
  throw Error("Unexpected RPC: "+name);
 });
});
afterEach(()=>cleanup());
describe("real CMS entry pages with synthetic services",()=>{
 it("/reception preserves guest input when build flag is off",()=>{
  m.enabled=false;mount(Reception,"/reception?tab=checkin");
  expect(screen.getByPlaceholderText("Search player or scan RFID...")).toBeInTheDocument();
  expect(screen.queryByRole("region",{name:"Staff roster and presence"})).not.toBeInTheDocument();
  expect(m.rpc).not.toHaveBeenCalled();
 });
 it("/reception renders roster separately and records only explicit staff action",async()=>{
  mount(Reception,"/reception?tab=checkin");
  await screen.findByRole("region",{name:"Staff roster and presence"});
  await screen.findByText("Who is scheduled today");
  expect(screen.getByPlaceholderText("Search player or scan RFID...")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox",{name:"Planned shift"}),{target:{value:"staff:plan"}});
  fireEvent.change(screen.getByLabelText("Station / reader reference"),{target:{value:"SYN-ARU-R01"}});
  fireEvent.change(screen.getByLabelText("Personal staff card"),{target:{value:"SYNTHETIC-STAFF-CARD"}});
  fireEvent.click(screen.getByRole("button",{name:"Record selected action"}));
  await screen.findByRole("status");
  const call=m.rpc.mock.calls.find(c=>c[0]==="cms_staff_presence_record");
  expect(call?.[1]).toMatchObject({p_casino:"aru",p_uid:"SYNTHETIC-STAFF-CARD",p_kind:"start",p_plan_key:"staff:plan",p_device:"SYN-ARU-R01 (operator-declared, unverified)"});
  expect(call?.[1].p_request).toMatch(/^[0-9a-f-]{36}$/);
  expect(m.guestWrites).not.toHaveBeenCalled();
 });
 it("retains request UUID after an uncertain save and retries same payload",async()=>{
  let attempts=0;
  const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(name:string,args:unknown)=>{if(name==="cms_staff_presence_record"&&attempts++===0)throw Error("Synthetic lost reply");return base(name,args);});
  mount(Reception,"/reception?tab=checkin");
  await screen.findByText("Who is scheduled today");
  fireEvent.change(screen.getByRole("combobox",{name:"Planned shift"}),{target:{value:"staff:plan"}});
  fireEvent.change(screen.getByLabelText("Station / reader reference"),{target:{value:"SYN-ARU-R01"}});
  fireEvent.change(screen.getByLabelText("Personal staff card"),{target:{value:"SYNTHETIC-STAFF-CARD"}});
  fireEvent.click(screen.getByRole("button",{name:"Record selected action"}));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button",{name:"Record selected action"}));
  await screen.findByRole("status");
  const calls=m.rpc.mock.calls.filter(c=>c[0]==="cms_staff_presence_record");
  expect(calls).toHaveLength(2);expect(calls[0][1].p_request).toBe(calls[1][1].p_request);
 });
 it("separates a saved action from a subsequent roster refresh failure",async()=>{
  let saved=false;const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(name:string,args:unknown)=>{if(name==="cms_staff_presence_record")saved=true;else if(name==="cms_staff_board_v2"&&saved)throw Error("Synthetic refresh failure");return base(name,args);});
  mount(Reception,"/reception?tab=checkin");
  await screen.findByText("Who is scheduled today");
  fireEvent.change(screen.getByRole("combobox",{name:"Planned shift"}),{target:{value:"staff:plan"}});
  fireEvent.change(screen.getByLabelText("Station / reader reference"),{target:{value:"SYN-ARU-R01"}});
  fireEvent.change(screen.getByLabelText("Personal staff card"),{target:{value:"SYNTHETIC-STAFF-CARD"}});
  fireEvent.click(screen.getByRole("button",{name:"Record selected action"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Action recorded; current roster could not be refreshed.");
  expect(m.rpc.mock.calls.filter(c=>c[0]==="cms_staff_presence_record")).toHaveLength(1);
 });
 it("requires an explicit station reference before recording a staff scan",async()=>{
  localStorage.clear(); mount(Reception,"/reception?tab=checkin");
  await screen.findByText("Who is scheduled today");
  fireEvent.change(screen.getByLabelText("Personal staff card"),{target:{value:"SYNTHETIC-STAFF-CARD"}});
  expect(screen.getByRole("button",{name:"Record selected action"})).toBeDisabled();
  expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_presence_record")).toBe(false);
 });
 it("does not reveal staff panel if server flag rejects access",async()=>{
  m.rpc.mockResolvedValue({presence:false,intake:false,cases:false});
  mount(Reception,"/reception?tab=checkin");
  await waitFor(()=>expect(m.rpc).toHaveBeenCalled());
  expect(screen.queryByRole("region",{name:"Staff roster and presence"})).not.toBeInTheDocument();
  expect(m.rpc.mock.calls.every(c=>c[0]==="cms_people_capabilities")).toBe(true);
 });
 it("/incidents gives assigned manager an inbox and keeps intake journal",async()=>{
  m.roles=["manager"];mount(Incidents,"/incidents");
  await screen.findByText("Assigned manager inbox / HR oversight");
  expect(screen.getByRole("heading",{name:"Incidents"})).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button",{name:/Synthetic Employee.*Floor.*Queued allegation/}));
  fireEvent.change(await screen.findByRole("combobox",{name:"Record action"}),{target:{value:"begin_review"}});
  fireEvent.change(screen.getByRole("textbox",{name:"Scope and reason for fact review *"}),{target:{value:"Synthetic facts review"}});
  fireEvent.click(screen.getByRole("button",{name:"Record selected action"}));
  await waitFor(()=>expect(m.rpc.mock.calls.some(c=>c[0]==="cms_case_workflow")).toBe(true));
  expect(m.rpc.mock.calls.find(c=>c[0]==="cms_case_workflow")?.[1]).toMatchObject({p_matter:"case",p_action:"begin_review",p_expected_version:1});
  expect(m.guestWrites).not.toHaveBeenCalled();
 });
 it("CCTV can link a case without reading HR inbox",async()=>{
  m.roles=["surveillance"];mount(Incidents,"/incidents");
  await screen.findByText("Incident-linked disciplinary matters");
  expect(screen.queryByText("Assigned manager inbox / HR oversight")).not.toBeInTheDocument();
  expect(m.rpc.mock.calls.some(c=>c[0]==="cms_case_inbox_v2")).toBe(false);
 });
});
