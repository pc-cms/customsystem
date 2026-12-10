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
import {DisciplinaryCasesPage} from "@/pages/People";
const now=new Date().toISOString();
const board={date:new Date(Date.now()+10800000).toISOString().slice(0,10),observed_at:now,plans:[{plan_key:"staff:plan",employee_id:"employee",full_name:"Synthetic Employee",department:"Floor",shift_code:"D",plan_date:new Date(Date.now()+10800000).toISOString().slice(0,10),starts_at:new Date(Date.now()-3600000).toISOString(),ends_at:new Date(Date.now()+28800000).toISOString()}],presence:[]};
function mount(Page:React.ComponentType,path:string){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={[path]}><Page/></MemoryRouter></QueryClientProvider>);}
async function scan(){
 fireEvent.click(await screen.findByRole("button",{name:"Scan staff card"}));
 const input=screen.getByLabelText("Scan staff card");
 fireEvent.change(input,{target:{value:"SYNTHETIC-STAFF-CARD"}});
 fireEvent.submit(input.closest("form")!);
 await screen.findByRole("button",{name:"Check in now"});
}
beforeEach(()=>{
 localStorage.clear();m.enabled=true;m.roles=["reception"];m.rpc.mockReset();m.guestWrites.mockReset();m.boardCalls=0;
 m.rpc.mockImplementation(async(name:string)=>{
  if(name==="cms_people_capabilities")return{presence:true,intake:true,cases:true};
  if(name==="cms_staff_board_v2"){m.boardCalls++;return board;}
  if(name==="cms_staff_card_lookup")return{found:true,active:true,employee:{id:"employee",label:"Synthetic Employee · Floor"},plans:board.plans,presence:null,observed_at:board.observed_at};
  if(name==="cms_staff_presence_record"||name==="cms_staff_manual_record")return{recorded_at:new Date().toISOString()};
  if(name==="cms_case_inbox_v2")return[{id:"case",employee_id:"employee",incident_ids:["source-incident"],full_name:"Synthetic Employee",department:"Floor",state:"queued",version:1,referred:false,created_at:now}];
  if(name==="cms_case_link_options")return{employees:[],managers:[],hr:[]};
  if(name==="cms_case_workflow")return{version:2};
  if(name==="cms_people_policy_get")return null;
  if(name==="cms_staff_correction_context")return {actor_id:"operator",can_review:false,employees:[{id:"employee",label:"Synthetic Employee · Floor",has_card:true}],sessions:[],events:[],proposals:[]};
  if(name==="cms_case_detail_v2")return {actor_id:"operator",can_hr:false,server_now:now,matter:{id:"case",manager_id:"operator",state:"queued",version:1,subject_snapshot:{full_name:"Synthetic Employee",department:"Floor"}},incidents:[{id:"source-incident",snapshot:{}}],events:[],files:[],documents:[],services:[],explanations:[],hearings:[],decisions:[],decision_reviews:[],warnings:[],referrals:[]};
  throw Error("Unexpected RPC: "+name);
 });
});
afterEach(cleanup);
describe("real CMS entry pages with synthetic services",()=>{
 it("keeps guest check-in as the default without loading a staff list",()=>{
  mount(Reception,"/reception?tab=checkin");
  expect(screen.getByPlaceholderText("Search player or scan RFID...")).toBeInTheDocument();
  expect(screen.queryByRole("region",{name:"Staff roster and presence"})).not.toBeInTheDocument();
  expect(m.rpc).not.toHaveBeenCalled();
 });
 it("hides Staff entirely when the build flag is off",()=>{
  m.enabled=false;mount(Reception,"/reception?tab=checkin");
  expect(screen.queryByRole("tab",{name:"Staff"})).not.toBeInTheDocument();
  expect(m.rpc).not.toHaveBeenCalled();
 });
 it("previews the card and writes only after an explicit staff action",async()=>{
  mount(Reception,"/reception?tab=staff");await scan();
  expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_presence_record")).toBe(false);
  fireEvent.click(screen.getByRole("button",{name:"Check in now"}));
  await screen.findByText("Staff attendance updated.");
  const call=m.rpc.mock.calls.find(c=>c[0]==="cms_staff_presence_record");
  expect(call?.[1]).toMatchObject({p_casino:"aru",p_uid:"SYNTHETIC-STAFF-CARD",p_kind:"start",p_plan_key:"staff:plan"});
  expect(call?.[1].p_device).toMatch(/^CMS browser /);
  expect(call?.[1].p_request).toMatch(/^[0-9a-f-]{36}$/);
  expect(m.guestWrites).not.toHaveBeenCalled();
 });
 it("reuses the request UUID after an uncertain card response",async()=>{
  let attempts=0;const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:unknown)=>{if(n==="cms_staff_presence_record"&&attempts++===0)throw Error("Synthetic lost reply");return base(n,a);});
  mount(Reception,"/reception?tab=staff");await scan();
  fireEvent.click(screen.getByRole("button",{name:"Check in now"}));await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button",{name:"Check in now"}));await screen.findByText("Staff attendance updated.");
  const calls=m.rpc.mock.calls.filter(c=>c[0]==="cms_staff_presence_record");
  expect(calls).toHaveLength(2);expect(calls[0][1].p_request).toBe(calls[1][1].p_request);
 });
 it("does not duplicate a saved action when the subsequent desk refresh fails",async()=>{
  let saved=false;const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:unknown)=>{if(n==="cms_staff_presence_record")saved=true;else if(n==="cms_staff_board_v2"&&saved)throw Error("Synthetic refresh failure");return base(n,a);});
  mount(Reception,"/reception?tab=staff");await scan();fireEvent.click(screen.getByRole("button",{name:"Check in now"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Action recorded; staff desk could not be refreshed");
  expect(m.rpc.mock.calls.filter(c=>c[0]==="cms_staff_presence_record")).toHaveLength(1);
 });
 it("uses existing employee/rota data for a direct manual check-in with no approval stage",async()=>{
  mount(Reception,"/reception?tab=staff");
  fireEvent.change(await screen.findByLabelText("Search staff"),{target:{value:"Synthetic"}});
  fireEvent.click(await screen.findByRole("button",{name:/Synthetic Employee.*Report attendance/}));
  fireEvent.click(await screen.findByRole("button",{name:"Check in now"}));
  await screen.findByText("Staff attendance updated.");
  expect(m.rpc.mock.calls.find(c=>c[0]==="cms_staff_manual_record")?.[1]).toMatchObject({p_employee:"employee",p_kind:"start",p_plan_key:"staff:plan"});
  expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_correction_propose"||c[0]==="cms_staff_correction_review")).toBe(false);
 });
 it("does not expose staff data if the server flag is off",async()=>{
  m.rpc.mockResolvedValue({presence:false,intake:false,cases:false});mount(Reception,"/reception?tab=staff");
  await waitFor(()=>expect(m.rpc).toHaveBeenCalled());
  expect(screen.queryByRole("region",{name:"Staff roster and presence"})).not.toBeInTheDocument();
  expect(m.rpc.mock.calls.every(c=>c[0]==="cms_people_capabilities")).toBe(true);
 });
 it("gives the manager a meaningful next step in the dedicated case inbox",async()=>{
  m.roles=["manager"];mount(DisciplinaryCasesPage,"/people/cases");
  fireEvent.click(await screen.findByRole("button",{name:/Synthetic Employee.*Floor/}));
  await screen.findByRole("heading",{name:"Review the reported facts"});
  fireEvent.change(screen.getByRole("textbox",{name:"Scope and reason for fact review *"}),{target:{value:"Synthetic review scope"}});
  fireEvent.click(screen.getByRole("button",{name:"Start fact review"}));
  await waitFor(()=>expect(m.rpc.mock.calls.some(c=>c[0]==="cms_case_workflow")).toBe(true));
  expect(m.rpc.mock.calls.find(c=>c[0]==="cms_case_workflow")?.[1]).toMatchObject({p_matter:"case",p_action:"begin_review",p_expected_version:1});
  expect(m.guestWrites).not.toHaveBeenCalled();
 });
 it("keeps CCTV intake compact and never reads the HR inbox for CCTV",async()=>{
  m.roles=["surveillance"];mount(Incidents,"/incidents");
  await screen.findByRole("heading",{name:"Disciplinary matters"});
  expect(m.rpc.mock.calls.some(c=>c[0]==="cms_case_inbox_v2")).toBe(false);
  expect(screen.queryByRole("tab",{name:"HR policy"})).not.toBeInTheDocument();
 });
});

describe("staff desk reuses CMS data safely",()=>{
 it("keeps completed night shifts out of the default current rota",async()=>{
  const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:unknown)=>n==="cms_staff_board_v2"?{...board,plans:[...board.plans,{...board.plans[0],plan_key:"old",employee_id:"old",full_name:"Synthetic Finished Night",starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()-3600000).toISOString()}]}:base(n,a));
  mount(Reception,"/reception?tab=staff");
  fireEvent.mouseDown(await screen.findByRole("tab",{name:"Today's rota"}),{button:0,ctrlKey:false});
  expect(await screen.findByText("Synthetic Employee")).toBeTruthy();
  expect(screen.queryByText("Synthetic Finished Night")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Earlier"}));
  expect(await screen.findByText("Synthetic Finished Night")).toBeTruthy();
  expect(m.rpc.mock.calls.every(c=>!["cms_staff_presence_record","cms_staff_manual_record"].includes(c[0]))).toBe(true);
 });
 it("requires only the missing unplanned reason for manual arrival, retaining its retry key",async()=>{
  let attempts=0;const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:unknown)=>{
   if(n==="cms_staff_board_v2")return {...board,plans:[]};
   if(n==="cms_staff_manual_record"&&attempts++===0)throw Error("Synthetic lost response");
   return base(n,a);
  });
  mount(Reception,"/reception?tab=staff");fireEvent.change(await screen.findByLabelText("Search staff"),{target:{value:"Synthetic"}});
  fireEvent.click(await screen.findByRole("button",{name:/Synthetic Employee.*Report attendance/}));
  expect(screen.getByRole("button",{name:"Check in now"})).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Reason for unplanned arrival"),{target:{value:"Observed additional duty"}});
  fireEvent.click(screen.getByRole("button",{name:"Check in now"}));await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button",{name:"Check in now"}));await screen.findByText("Staff attendance updated.");
  const calls=m.rpc.mock.calls.filter(c=>c[0]==="cms_staff_manual_record");expect(calls).toHaveLength(2);expect(calls[0][1].p_request).toBe(calls[1][1].p_request);
  expect(calls[0][1]).toMatchObject({p_employee:"employee",p_plan_key:null,p_unplanned_reason:"Observed additional duty"});
  expect(calls[0][1]).not.toHaveProperty("p_occurred_at");
 });
 it("passes an unknown card into manager registration without asking for another scan",async()=>{
  m.roles=["manager"];const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:unknown)=>{
   if(n==="cms_staff_card_lookup")return{found:false};
   if(n==="cms_staff_correction_context")return{actor_id:"operator",can_review:true,employees:[{id:"employee",label:"Synthetic Employee · Floor",has_card:false}],sessions:[],events:[],proposals:[]};
   if(n==="cms_staff_card_manage_v2")return{registered:true};
   return base(n,a);
  });
  mount(Reception,"/reception?tab=staff");fireEvent.click(await screen.findByRole("button",{name:"Scan staff card"}));
  const input=screen.getByLabelText("Scan staff card");fireEvent.change(input,{target:{value:"SYNTHETIC-NEW-CARD"}});fireEvent.submit(input.closest("form")!);
  fireEvent.click(await screen.findByRole("button",{name:"Register this staff card"}));
  fireEvent.click(await screen.findByRole("button",{name:/Synthetic Employee.*Register card/}));
  expect(screen.getByLabelText("New personal staff card")).toHaveValue("SYNTHETIC-NEW-CARD");
  fireEvent.click(screen.getByRole("button",{name:"Register personal staff card"}));await screen.findByText("Personal staff card registered.");
  expect(m.rpc.mock.calls.find(c=>c[0]==="cms_staff_card_manage_v2")?.[1]).toMatchObject({p_employee:"employee",p_uid:"SYNTHETIC-NEW-CARD",p_action:"issue"});
  expect(m.guestWrites).not.toHaveBeenCalled();
 });
 it("discards a stale card preview when a different card is entered",async()=>{
  let finish:(value:unknown)=>void=()=>{};const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:unknown)=>n==="cms_staff_card_lookup"?new Promise(resolve=>{finish=resolve;}):base(n,a));
  mount(Reception,"/reception?tab=staff");fireEvent.click(await screen.findByRole("button",{name:"Scan staff card"}));
  const input=screen.getByLabelText("Scan staff card");fireEvent.change(input,{target:{value:"OLD-CARD"}});fireEvent.submit(input.closest("form")!);
  await waitFor(()=>expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_card_lookup")).toBe(true));
  fireEvent.change(input,{target:{value:"NEW-CARD"}});finish({found:true,active:true,employee:{id:"old",label:"Stale Card Person · Floor"},plans:[],presence:null});
  await waitFor(()=>expect(screen.getByRole("button",{name:"Find"})).toBeEnabled());
  expect(screen.queryByText("Stale Card Person")).toBeNull();expect(screen.queryByRole("button",{name:"Check in now"})).toBeNull();
 });
});
