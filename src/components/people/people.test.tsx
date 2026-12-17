import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
const m=vi.hoisted(()=>({site:"ARU",enabled:true,roles:["reception"],rpc:vi.fn(),guestWrites:vi.fn(),boardCalls:0,photos:vi.fn()}));
vi.mock("./people-api",()=>({get PEOPLE_BUILD_ENABLED(){return m.enabled;}, peopleRpc:(...args:unknown[])=>m.rpc(...args),eat:(v:string|null)=>v? v+" EAT":"Time not configured"}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:"aru",code:m.site}})}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({casinoId:"aru",user:{id:"operator"},roles:m.roles,isManager:false})}));
vi.mock("@/components/SignedImage",()=>({SignedImage:(props:{src:string;bucket:string;alt:string})=>{m.photos(props);return <img src="/synthetic-portrait.svg" alt={props.alt}/>;}}));
vi.mock("@/lib/logging",()=>({logAction:vi.fn()}));
vi.mock("@/hooks/use-module-permissions",()=>({useModuleAccess:()=>true,useModuleWrite:()=>true}));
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
import type {StaffBoard,StaffPerson,StaffSession} from "./staff-desk";
let board:StaffBoard;
const person:StaffPerson={id:"employee",label:"Synthetic Employee · Floor",full_name:"Synthetic Employee",department:"Floor",position:"Receptionist",photo_url:"employee/synthetic.jpg",has_card:true,active:true};
const now=()=>new Date().toISOString();
const stamp=(hours:number)=>new Date(Date.now()+hours*3600000).toISOString();
const employees:StaffPerson[]=[person,{id:"left",label:"Synthetic Left Staff · Security",full_name:"Synthetic Left Staff",department:"Security",position:"Guard",photo_url:null,has_card:false,active:true},{id:"inside",label:"Synthetic Inside Staff · Floor",full_name:"Synthetic Inside Staff",department:"Floor",position:"Cashier",photo_url:"inside/synthetic.jpg",has_card:false,active:true}];
function fixture():StaffBoard{
 const date=new Date(Date.now()+10800000).toISOString().slice(0,10);
 const plans=employees.map((e,i)=>({plan_key:"staff:plan-"+e.id,employee_id:e.id,full_name:e.full_name!,department:e.department!,shift_code:i===1?"N":"D",plan_date:date,starts_at:stamp(-5),ends_at:stamp(4)}));
 const session=(id:string,state:string):StaffSession=>({session_id:"session-"+id,employee_id:id,state,recorded_opened_at:stamp(-4),check_in_at:stamp(-4),check_out_at:state==="ended"?stamp(-1):null,last_event_at:state==="ended"?stamp(-1):stamp(-4),last_recorded_at:now(),has_unknown_times:false,planned:true,events:[{kind:"start",occurred_at:stamp(-4),recorded_at:stamp(-4),method:"manual_observation",corrected:false},...(state==="ended"?[{kind:"end" as const,occurred_at:stamp(-1),recorded_at:stamp(-1),method:"manual_observation",corrected:false}]:[])]});
 return{desk_version:2,date,observed_at:now(),people:employees,plans,presence:[{session_id:"session-inside",employee_id:"inside",full_name:"Synthetic Inside Staff",department:"Floor",state:"inside",effective_opened_at:stamp(-4),effective_last_event_at:stamp(-4),last_recorded_at:now(),has_unknown_times:false,review_required:false,planned:true}],attendance:[session("left","ended"),session("inside","inside")]};
}
function mount(Page:React.ComponentType,path:string){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={[path]}><Page/></MemoryRouter></QueryClientProvider>);}
async function openManual(id="Synthetic Employee"){fireEvent.click(await screen.findByRole("button",{name:"Check-in "+id}));await screen.findByRole("region",{name:"Staff check-in profile"});}
async function scan(){fireEvent.click(await screen.findByRole("button",{name:"Scan staff card"}));const input=screen.getByLabelText("Scan staff card");fireEvent.change(input,{target:{value:"SYNTHETIC-STAFF-CARD"}});fireEvent.submit(input.closest("form")!);await screen.findByRole("button",{name:"Confirm Check-in"});}
beforeEach(()=>{
 localStorage.clear();sessionStorage.clear();m.site="ARU";m.enabled=true;m.roles=["reception"];m.rpc.mockReset();m.guestWrites.mockReset();m.photos.mockReset();m.boardCalls=0;board=fixture();const requests=new Map<string,unknown>();
 m.rpc.mockImplementation(async(name:string,args:Record<string,unknown>={})=>{
  if(name==="cms_people_capabilities")return{presence:true,intake:true,cases:true};
  if(name==="cms_staff_checkin_desk"){m.boardCalls++;return structuredClone(board);}
  if(name==="cms_staff_correction_context")return {actor_id:"operator",can_review:m.roles.includes("manager"),employees,sessions:[],events:[],proposals:[]};
  if(name==="cms_staff_card_lookup")return {found:true,active:true,employee:person,plans:board.plans.filter(p=>p.employee_id===person.id),presence:board.presence.find(p=>p.employee_id===person.id)||null,observed_at:board.observed_at};
  if(name==="cms_staff_manual_record"||name==="cms_staff_presence_record"){
   const request=String(args.p_request);if(requests.has(request))return requests.get(request);
   const id=String(args.p_employee||person.id),e=employees.find(e=>e.id===id)!,time=now();const index=board.presence.findIndex(p=>p.employee_id===id);const event={kind:args.p_kind as "start"|"end"|"return"|"temporary_exit",occurred_at:time,recorded_at:time,method:name==="cms_staff_manual_record"?"manual_observation":"rfid_unverified",corrected:false};
   if(args.p_kind==="start"){board.attendance!.push({session_id:"new-"+id,employee_id:id,state:"inside",recorded_opened_at:time,check_in_at:time,check_out_at:null,last_event_at:time,last_recorded_at:time,has_unknown_times:false,planned:!!args.p_plan_key,events:[event]});board.presence.push({session_id:"new-"+id,employee_id:id,full_name:e.full_name!,department:e.department!,state:"inside",effective_opened_at:time,effective_last_event_at:time,last_recorded_at:time,has_unknown_times:false,review_required:false,planned:!!args.p_plan_key});}
   else{const session=board.attendance!.find(s=>s.session_id===board.presence[index]?.session_id)!;session.events.push(event);session.last_event_at=time;session.last_recorded_at=time;if(args.p_kind==="end"){session.state="ended";session.check_out_at=time;board.presence.splice(index,1);}else{session.state=args.p_kind==="temporary_exit"?"away":"inside";board.presence[index]={...board.presence[index],state:session.state as "inside"|"away",effective_last_event_at:time};}}
   const result={recorded_at:time};requests.set(request,result);return result;
  }
  if(name==="cms_staff_card_manage_v2")return{done:true};
  if(name==="cms_case_inbox_v2")return[{id:"case",employee_id:"employee",incident_ids:["source-incident"],full_name:"Synthetic Employee",department:"Floor",state:"queued",version:1,referred:false,created_at:now()}];
  if(name==="cms_case_link_options")return{employees:[],managers:[],hr:[]};
  if(name==="cms_case_workflow")return{version:2};if(name==="cms_people_policy_get")return null;
  if(name==="cms_case_detail_v2")return {actor_id:"operator",can_hr:false,server_now:now(),matter:{id:"case",manager_id:"operator",state:"queued",version:1,subject_snapshot:{full_name:"Synthetic Employee",department:"Floor"}},incidents:[{id:"source-incident",snapshot:{}}],events:[],files:[],documents:[],services:[],explanations:[],hearings:[],decisions:[],decision_reviews:[],warnings:[],referrals:[]};
  throw Error("Unexpected RPC: "+name);
 });
});
afterEach(cleanup);
describe("guest-style staff check-in through real Reception",()=>{
 it("keeps guest check-in as default and makes no staff requests",()=>{mount(Reception,"/reception?tab=checkin");expect(screen.getByPlaceholderText("Search player or scan RFID...")).toBeInTheDocument();expect(m.rpc).not.toHaveBeenCalled();});
 it.each(["MWZ","DOD","MBY"])("uses the staff desk at %s without recording an event",async code=>{
  m.site=code;
  mount(Reception,"/reception?tab=staff");
  expect(await screen.findByLabelText("Shift filter")).toBeTruthy();
  expect(m.guestWrites).not.toHaveBeenCalled();
  expect(m.rpc.mock.calls.every(([fn])=>["cms_people_capabilities","cms_staff_checkin_desk","cms_staff_correction_context"].includes(fn))).toBe(true);
 });
 it("keeps the existing reception desk outside recognised locations",async()=>{
  m.site="UNKNOWN";
  mount(Reception,"/reception?tab=staff");
  expect(await screen.findByLabelText("Staff list scope")).toBeTruthy();
  expect(screen.queryByLabelText("Shift filter")).toBeNull();
 });
 it("hides Staff when its build flag is off",()=>{m.enabled=false;mount(Reception,"/reception?tab=checkin");expect(screen.queryByRole("tab",{name:"Staff"})).toBeNull();expect(m.rpc).not.toHaveBeenCalled();});
 it("combines actual marks, department, shift, status and name; keeps a reset only for active filters",async()=>{
  mount(Reception,"/reception?tab=staff");
  const list=await screen.findByRole("table",{name:"Staff check-in list"});
  const select=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name,{exact:true}),{target:{value}});
  expect(screen.queryByText("Reset filters")).toBeNull();
  select("Department","Floor");select("Shift filter","D");select("In / Out","in");
  fireEvent.click(screen.getByRole("button",{name:/^IN /}));
  select("Search staff","Inside");
  expect(list.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(list).toHaveTextContent("Synthetic Inside Staff");
  select("In / Out","out");
  expect(list.querySelectorAll("tbody tr")).toHaveLength(0);
  fireEvent.click(screen.getByText("Reset filters"));
  expect(list.querySelectorAll("tbody tr")).toHaveLength(3);
  expect(screen.queryByText("Reset filters")).toBeNull();
 });
 it("orders by actual In, Out, Shift and Status without putting missing marks first",async()=>{
  board.presence[0].effective_opened_at=stamp(-2);
  board.attendance!.push({...board.attendance![0],employee_id:"employee",session_id:"second-out",check_in_at:stamp(-3),check_out_at:stamp(-0.5)});
  mount(Reception,"/reception?tab=staff");
  const list=await screen.findByRole("table",{name:"Staff check-in list"});
  const first=()=>list.querySelector("tbody tr");
  const click=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));
  click("In");expect(first()).toHaveTextContent("Synthetic Left Staff");
  click("In");expect(first()).toHaveTextContent("Synthetic Inside Staff");
  click("Out");expect(first()).toHaveTextContent("Synthetic Left Staff");
  click("Out");expect(first()).toHaveTextContent("Synthetic Employee");
  click("Shift");click("Shift");expect(first()).toHaveTextContent("Synthetic Left Staff");
  click("Status");expect(first()).toHaveTextContent("Synthetic Inside Staff");
  expect(screen.queryByText("Reset filters")).toBeNull();
 });
 it("keeps rota independent and rolls the displayed EAT date at midnight",async()=>{
  board.date="2026-12-14";board.observed_at="2026-12-14T20:59:59Z";
  const overnight={...board.plans[1],plan_date:board.date,starts_at:"2026-12-14T21:55:00+03:00",ends_at:"2026-12-15T06:05:00+03:00"};
  board.plans=[overnight];
  mount(Reception,"/reception?tab=staff");
  await screen.findByText("14 Dec 2026 · 23:59 EAT");
  fireEvent.change(screen.getByLabelText("Search staff"),{target:{value:"Inside"}});
  fireEvent.mouseDown(screen.getByRole("tab",{name:"Today's rota"}),{button:0,ctrlKey:false});
  const list=await screen.findByRole("table",{name:"Today's staff rota"});
  expect(list).toHaveTextContent("Synthetic Left Staff");
  expect(screen.queryByText("Full day")).toBeNull();
  expect(screen.queryByText("Roster date")).toBeNull();
  expect(screen.queryByLabelText("Shift start date")).toBeNull();
  board.date="2026-12-15";board.observed_at="2026-12-14T21:00:01Z";
  board.plans=[overnight,{...fixture().plans[0],plan_date:board.date,starts_at:"2026-12-15T14:00:00+03:00",ends_at:"2026-12-15T15:30:00+03:00"}];
  fireEvent.click(screen.getByLabelText("Refresh staff desk"));
  await screen.findByText("15 Dec 2026 · 00:00 EAT");
  const table=screen.getByRole("table",{name:"Today's staff rota"});
  expect(table.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(table).toHaveTextContent("Yesterday");
  fireEvent.change(screen.getByLabelText("Group or sort rota"),{target:{value:"za"}});
  expect(table.querySelector("tbody tr")).toHaveTextContent("Security");
  const select=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
  select("Shift start date","2026-12-15");expect(table).not.toHaveTextContent("Synthetic Left Staff");
  select("Shift start date","2026-12-14");select("Department","Security");select("Shift period","now");
  expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(table).toHaveTextContent("Synthetic Left Staff");
  fireEvent.click(screen.getByText("Reset filters"));
  expect(table.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(screen.queryByText("Reset filters")).toBeNull();
 });
 it("displays short EAT marks with exact labels, including the previous year and an open shift",async()=>{
  board.date="2027-01-01";board.observed_at="2027-01-01T04:00:00Z";
  board.presence[0].effective_opened_at="2026-12-31T20:59:00Z";
  board.presence[0].review_required=true;
  board.attendance![0].check_in_at="2026-12-30T08:45:00Z";
  board.attendance![0].check_out_at="2026-12-31T21:00:00Z";
  mount(Reception,"/reception?tab=staff");
  const list=await screen.findByRole("table",{name:"Staff check-in list"});
  expect(list.querySelector('time[title="31 Dec 2026 · 23:59 EAT"]')?.textContent).toBe("23:59 · Yesterday");
  expect(list.querySelector('time[title="1 Jan 2027 · 00:00 EAT"]')?.textContent).toBe("00:00");
  expect(list.querySelector('time[title="30 Dec 2026 · 11:45 EAT"]')?.textContent).toBe("11:45 · 30 Dec");
  expect(list).toHaveTextContent("Check open shift");
  expect(screen.getByRole("img",{name:"Check open shift"})).toHaveAttribute("title","Check open shift");
  expect(screen.getByRole("columnheader",{name:"Position"})).toBeTruthy();
  expect(list.querySelector("tbody tr td:nth-child(2)")).toHaveTextContent("Cashier");
 });
 it("uses the same staff search and department first on every tab, with no repeated headings",async()=>{
  m.roles=["manager"];
  const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>{
   const result=await base(n,a);
   if(n!=="cms_staff_correction_context")return result;
   return {...result,proposals:employees.map(e=>({id:e.id,employee_id:e.id,actor_id:"other",changes:[],recorded_at:now(),reason:"Test record",review:null}))};
  });
  mount(Reception,"/reception?tab=staff");
  await screen.findByRole("table",{name:"Staff check-in list"});
  for(const name of ["Today","Today's rota","Staff cards",/^Corrections\s*3$/]){
   fireEvent.mouseDown(screen.getByRole("tab",{name}),{button:0,ctrlKey:false});
   const search=await screen.findByPlaceholderText("Search staff");
   expect(search.parentElement?.parentElement?.querySelector("select")).toBe(screen.getByLabelText("Department"));
   expect(screen.queryByRole("heading",{name:/^(Staff cards|Attendance correction reviews)$/})).toBeNull();
   fireEvent.change(search,{target:{value:"Guard"}});
   fireEvent.change(screen.getByLabelText("Department"),{target:{value:"Security"}});
   const matches=()=>search.closest('[role="tabpanel"]')!.querySelectorAll("tbody tr, h4");
   const names=()=>Array.from(matches()).map(el=>el.textContent).join(" ");
   expect(names()).toContain("Synthetic Left Staff");
   expect(names()).not.toContain("Synthetic Inside Staff");
   expect(screen.getByRole("tab",{name:/^Corrections\s*3$/})).toBeTruthy();
   fireEvent.click(screen.getByText("Reset filters"));
   expect(names()).toContain("Synthetic Inside Staff");
  }
 });
 it("sorts every visible staff heading without opening a profile or writing attendance",async()=>{
  m.roles=["manager"];
  mount(Reception,"/reception?tab=staff");
  const table=await screen.findByRole("table",{name:"Staff check-in list"});
  function checkHeaders(t:HTMLElement,n:number){
   const heads=t.querySelectorAll("thead th");
   expect(heads.length).toBe(n);
   for(const head of heads){
    const btn=head.querySelector("button")!;
    expect(btn).toBeTruthy();
    fireEvent.click(btn);
    const initial=head.getAttribute("aria-sort");
    expect(["ascending","descending"]).toContain(initial);
    fireEvent.click(btn);
    expect(head.getAttribute("aria-sort")).toBe(initial==="ascending"?"descending":"ascending");
   }
  }
  checkHeaders(table,8);
  const sort=(field:string,value:string)=>fireEvent.change(screen.getByLabelText(field),{target:{value}});
  const first=()=>table.querySelector("tbody tr");
  sort("Sort staff","position");expect(first()).toHaveTextContent("Cashier");
  sort("Sort staff","position-desc");expect(first()).toHaveTextContent("Receptionist");
  sort("Sort staff","department-desc");expect(first()).toHaveTextContent("Security");
  sort("Sort staff","department");expect(first()).toHaveTextContent("Floor");
  sort("Sort staff","action-desc");expect(first()).toHaveTextContent("Check-out");
  sort("Sort staff","action");expect(first()).toHaveTextContent("Check-in");
  fireEvent.mouseDown(screen.getByRole("tab",{name:"Staff cards"}),{button:0,ctrlKey:false});
  const cards=await screen.findByRole("table",{name:"Staff cards"});
  checkHeaders(cards,5);
  sort("Sort staff cards","position");expect(cards.querySelector("tbody tr")).toHaveTextContent("Cashier");
  sort("Sort staff cards","position-desc");expect(cards.querySelector("tbody tr")).toHaveTextContent("Receptionist");
  sort("Sort staff cards","action-desc");expect(cards.querySelector("tbody tr")).toHaveTextContent("Replace");
  sort("Sort staff cards","action");expect(cards.querySelector("tbody tr")).toHaveTextContent("Register");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(m.rpc.mock.calls.map(([name])=>name).filter(n=>!["cms_people_capabilities","cms_staff_checkin_desk","cms_staff_correction_context"].includes(n))).toEqual([]);
 });
 it("sorts actual rota rows both ways within department, with filtered overnight hours",async()=>{
  board.date="2026-12-15";board.observed_at="2026-12-14T21:30:00Z";
  board.plans=board.plans.map((p,i)=>({...p,department:i===0?"Pit":"Floor",
   plan_date:i===2?"2026-12-14":board.date,starts_at:i===2?"2026-12-14T23:30:00+03:00":"2026-12-15T00:10:00+03:00",
   ends_at:"2026-12-15T05:00:00+03:00"}));
  mount(Reception,"/reception?tab=staff");
  fireEvent.mouseDown(await screen.findByRole("tab",{name:"Today's rota"}),{button:0,ctrlKey:false});
  const table=await screen.findByRole("table",{name:"Today's staff rota"});
  const first=()=>table.querySelector("tbody tr");
  const select=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
  const click=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));
  expect(first()).toHaveTextContent("Synthetic Inside Staff");
  expect(screen.getByRole("columnheader",{name:"Position"})).toBeTruthy();
  expect(first()).toHaveTextContent("Cashier");
  expect(first()).toHaveTextContent("23:30 – 05:00 +1");
  click("Department");expect(first()).toHaveTextContent("Pit");
  click("Department");expect(first()).toHaveTextContent("Floor");
  select("Group or sort rota","flat");click("Department");expect(first()).toHaveTextContent("Floor");
  click("Department");expect(first()).toHaveTextContent("Pit");
  select("Group or sort rota","za");expect(first()).toHaveTextContent("Pit");
  select("Department","Floor");select("Shift period","now");select("Search staff","synthetic");
  expect(table.querySelectorAll("tbody tr")).toHaveLength(2);
  for(const name of ["Planned hours","Staff","Position","Shift","Current staff status"]){
   if(name!=="Planned hours")click(name);
   expect(screen.getByRole("columnheader",{name})).toHaveAttribute("aria-sort","ascending");
   expect(first()).toHaveTextContent("Synthetic Inside Staff");
   click(name);
   expect(first()).toHaveTextContent("Synthetic Left Staff");
   expect(screen.getByRole("columnheader",{name})).toHaveAttribute("aria-sort","descending");
  }
  select("Sort rota rows","start");expect(first()).toHaveTextContent("Synthetic Inside Staff");
  select("Sort rota rows","start-desc");expect(first()).toHaveTextContent("Synthetic Left Staff");
  select("Rota shift code","D");
  select("Filter current staff status","inside");
  expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(first()).toHaveTextContent("Synthetic Inside Staff");
  select("Rota shift code","N");
  expect(table.querySelectorAll("tbody tr")).toHaveLength(0);
  expect(screen.getByText("No scheduled shifts match these filters.")).toBeTruthy();
  fireEvent.click(screen.getByText("Reset filters"));
  expect(first()).toHaveTextContent("Pit");
 });
 it("shows all card rows and sorts safe numbers naturally, with blanks last in both directions",async()=>{
  m.roles=["manager"];
  const staff=Array.from({length:35},(_,i)=>({id:"internal-"+i,label:"Sample "+i+" · "+(i===0?"Pit":"Floor"),
    employee_no:i===1?"A10":i===2?"A2":i===3?"567890ab-1234-4321-9012-0123456789ab":null,has_card:i===1}));
  const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_correction_context"
   ?{actor_id:"operator",can_review:true,employees:staff,sessions:[],events:[],proposals:[]}:base(n,a));
  mount(Reception,"/reception?tab=staff");
  fireEvent.mouseDown(await screen.findByRole("tab",{name:"Staff cards"}),{button:0,ctrlKey:false});
  const table=await screen.findByRole("table",{name:"Staff cards"});
  const first=()=>table.querySelector("tbody tr");
  const select=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name,{selector:"select,input"}),{target:{value}});
  const click=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));
  expect(table.querySelectorAll("tbody tr")).toHaveLength(35);
  expect(screen.getByRole("columnheader",{name:"Position"})).toBeTruthy();
  expect(first()?.querySelector("td:nth-child(3)")?.textContent).toBe("\u2014");
  expect(table).not.toHaveTextContent("internal-");
  expect(table).not.toHaveTextContent("567890ab");
  expect(first()).toHaveTextContent("Sample 0");
  click("Employee");expect(first()).toHaveTextContent("Sample 34");
  click("Employee No.");expect(first()).toHaveTextContent("A2");
  click("Employee No.");expect(first()).toHaveTextContent("A10");
  click("Department");expect(first()).toHaveTextContent("Floor");
  click("Department");expect(first()).toHaveTextContent("Pit");
  click("Card status");expect(first()).toHaveTextContent("Not registered");
  click("Card status");expect(first()).toHaveTextContent("A10");
  select("Department","Floor");select("Card status","Registered");select("Search staff","a10");
  expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(first()).toHaveTextContent("Replace");
  expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_card_manage_v2")).toBe(false);
 });
 it("shows a photo/name/status list with departments and actual In/Out times",async()=>{
  mount(Reception,"/reception?tab=staff");const table=await screen.findByRole("table",{name:"Staff check-in list"});expect(table.querySelectorAll("tbody tr")).toHaveLength(3);
  expect(await screen.findByRole("img",{name:"Synthetic Employee"})).toBeTruthy();expect(m.photos.mock.calls.some(([p])=>p.src==="employee/synthetic.jpg"&&p.bucket==="employee-photos")).toBe(true);
  const left=screen.getByRole("button",{name:"Open profile for Synthetic Left Staff"}).closest("tr")!;expect(left).toHaveTextContent("OUT");expect(left).toHaveTextContent("Out");
  fireEvent.change(screen.getByLabelText("Department",{exact:true}),{target:{value:"Floor"}});expect(table.querySelectorAll("tbody tr")).toHaveLength(2);expect(screen.queryByRole("button",{name:"Open profile for Synthetic Left Staff"})).toBeNull();
 });
 it("opens a guest-like profile and permits manual check-in without any card",async()=>{
  board.people=board.people!.map(p=>p.id==="employee"?{...p,has_card:false}:p);mount(Reception,"/reception?tab=staff");await openManual();expect(screen.getByRole("heading",{name:"Synthetic Employee"})).toBeTruthy();expect(screen.getByText("Card confirmation is optional.",{exact:false})).toBeTruthy();
  expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_manual_record")).toBe(false);fireEvent.click(screen.getByRole("button",{name:"Confirm Check-in"}));await screen.findByText(/Check-in recorded/);
  expect(m.rpc.mock.calls.find(c=>c[0]==="cms_staff_manual_record")?.[1]).toMatchObject({p_employee:"employee",p_kind:"start",p_plan_key:"staff:plan-employee"});expect(m.rpc.mock.calls.some(c=>["cms_staff_card_lookup","cms_staff_correction_propose","cms_staff_correction_review"].includes(c[0]))).toBe(false);expect(m.guestWrites).not.toHaveBeenCalled();
 });
 it("keeps a card scan read-only until the explicit check-in confirmation",async()=>{
  mount(Reception,"/reception?tab=staff");await scan();expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_presence_record")).toBe(false);expect(screen.getByText("Staff card matched")).toBeTruthy();fireEvent.click(screen.getByRole("button",{name:"Confirm Check-in"}));await screen.findByText(/Check-in recorded/);
  expect(m.rpc.mock.calls.find(c=>c[0]==="cms_staff_presence_record")?.[1]).toMatchObject({p_casino:"aru",p_uid:"SYNTHETIC-STAFF-CARD",p_kind:"start",p_plan_key:"staff:plan-employee"});
 });
 it("rejects another employee's card in the selected profile",async()=>{
  const base=m.rpc.getMockImplementation()!;m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_card_lookup"?{found:true,active:true,employee:employees[2]}:base(n,a));mount(Reception,"/reception?tab=staff");await openManual();fireEvent.click(screen.getByRole("button",{name:"Use staff card"}));const input=screen.getByLabelText("Confirm with staff card");fireEvent.change(input,{target:{value:"OTHER-STAFF-CARD"}});fireEvent.submit(input.closest("form")!);expect(await screen.findByRole("alert")).toHaveTextContent("different staff member");expect(screen.getByRole("button",{name:"Confirm Check-in"})).toBeDisabled();expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_presence_record")).toBe(false);
 });
 it("prioritizes actual presence, separates planned time and shows automatic sources without a punch button",async()=>{
  const current=board.attendance!.find(s=>s.employee_id==="inside")!;
  current.events[0].method="hikvision";
  mount(Reception,"/reception?tab=staff");
  const list=await screen.findByRole("table",{name:"Staff check-in list"});
  expect(list.querySelector("tbody tr")).toHaveTextContent("Synthetic Inside Staff");
  expect(list.querySelector("tbody tr")).toHaveTextContent("Since ");
  expect(screen.getByRole("button",{name:"Check-in Synthetic Employee"}).closest("tr")).toHaveTextContent("Planned ");
  fireEvent.click(screen.getByRole("button",{name:"Open profile for Synthetic Inside Staff"}));
  expect(await screen.findByText(/Last source · Hikvision terminal/)).toBeTruthy();
  expect(screen.queryByRole("button",{name:/Hikvision/})).toBeNull();
 });
 it.each(["manual","card"])("uses only the second shift selected in Rota via %s",async method=>{
  const first=board.plans[0];
  board.plans.push({...first,shift_code:"N",plan_key:"second",starts_at:stamp(5),ends_at:stamp(10)});
  mount(Reception,"/reception?tab=staff");
  fireEvent.mouseDown(await screen.findByRole("tab",{name:"Today's rota"}),{button:0,ctrlKey:false});
  await screen.findByRole("table",{name:"Today's staff rota"});
  fireEvent.click(screen.getAllByRole("button",{name:"Synthetic Employee"})[1]);
  expect(await screen.findByText(/Selected shift · N/)).toBeTruthy();
  expect(screen.queryByLabelText(/Scheduled shift/)).toBeNull();
  if(method==="card"){
   fireEvent.click(screen.getByRole("button",{name:"Use staff card"}));
   const input=screen.getByLabelText("Confirm with staff card");
   fireEvent.change(input,{target:{value:"SYNTHETIC-CARD"}});
   fireEvent.submit(input.closest("form")!);
   await screen.findByText("Staff card matched");
  }
  fireEvent.click(screen.getByRole("button",{name:"Confirm Check-in"}));
  await screen.findByText(/Check-in recorded/);
  const calls=m.rpc.mock.calls.filter(([n])=>n===(method==="manual"?"cms_staff_manual_record":"cms_staff_presence_record"));
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toMatchObject({p_kind:"start",p_plan_key:"second"});
  expect(screen.getByRole("table",{name:"Today's staff rota"})).toBeVisible();
 });
 it("does not reuse a completed rota slot or close another open session",async()=>{
  const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_correction_context"
   ?{...await base(n,a),sessions:board.attendance!.map(s=>({id:s.session_id,employee_id:s.employee_id,plan_snapshot:{plan_key:"staff:plan-"+s.employee_id}}))}:base(n,a));
  board.plans.push({...board.plans[2],plan_key:"future",starts_at:stamp(2),ends_at:stamp(3)});
  mount(Reception,"/reception?tab=staff");
  fireEvent.mouseDown(await screen.findByRole("tab",{name:"Today's rota"}),{button:0,ctrlKey:false});
  fireEvent.click(await screen.findByRole("button",{name:"Synthetic Left Staff"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("completed");
  expect(screen.queryByRole("button",{name:"Confirm Check-in"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Back to rota"}));
  fireEvent.click((await screen.findAllByRole("button",{name:"Synthetic Inside Staff"}))[1]);
  expect(await screen.findByRole("alert")).toHaveTextContent("not linked");
  expect(screen.queryByRole("button",{name:"Confirm Check-out"})).toBeNull();
 });
 it("sends one correction for review, with unknown time retained and no edit to a live punch",async()=>{
  m.roles=["manager"];
  const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_correction_propose"?{ok:true}:base(n,a));
  mount(Reception,"/reception?tab=staff");
  await screen.findByRole("table",{name:"Staff check-in list"});
  fireEvent.mouseDown(screen.getByRole("tab",{name:"Corrections"}),{button:0,ctrlKey:false});
  fireEvent.click(await screen.findByRole("button",{name:"New correction"}));
  const choose=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
  choose("Employee","employee");choose("Shift","new");choose("Reason","Reader unavailable");choose("Supporting record","Signed log");
  fireEvent.click(screen.getByLabelText("Time unknown"));
  fireEvent.click(screen.getByRole("button",{name:"Send for review"}));
  await screen.findByText("Correction saved.");
  expect(m.rpc.mock.calls.find(([n])=>n==="cms_staff_correction_propose")?.[1]).toMatchObject({p_employee:"employee",p_session:null,p_changes:[{event_kind:"start",operation:"append_manual",occurred_at:null}]});
  expect(m.rpc.mock.calls.some(([n])=>n==="cms_staff_manual_record"||n==="cms_staff_correction_review")).toBe(false);
 });
 it("shows a time correction with its source and prevents self review",async()=>{
  m.roles=["manager"];
  const base=m.rpc.getMockImplementation()!;
  const proposal={id:"internal-proposal",employee_id:"employee",session_id:"internal-session",recorded_at:now(),reason:"Late record",source_reference:"Signed log 7",changes:[{operation:"change_time",target_event_id:"internal-event",occurred_at:stamp(-1)}],review:null};
  m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_correction_review"?{ok:true}:n==="cms_staff_correction_context"?
   {...await base(n,a),proposals:[{...proposal,actor_id:"other"},{...proposal,id:"own",actor_id:"operator"}],events:[{event_id:"internal-event",kind:"start",occurred_at:stamp(-2),recorded_at:stamp(-2),method:"manual_observation"}]}:base(n,a));
  mount(Reception,"/reception?tab=staff");
  await screen.findByRole("table",{name:"Staff check-in list"});
  fireEvent.mouseDown(screen.getByRole("tab",{name:/Corrections/}),{button:0,ctrlKey:false});
  fireEvent.click(await screen.findByRole("button",{name:"Review"}));
  await screen.findByText("Recorded events");
  expect(screen.getByRole("dialog")).toHaveTextContent("Signed log 7");
  expect(screen.getByRole("dialog")).not.toHaveTextContent("internal-");
  fireEvent.click(screen.getByRole("button",{name:"Approve"}));
  fireEvent.change(screen.getByLabelText("Review note"),{target:{value:"Verified"}});
  expect(screen.getByRole("button",{name:"Confirm approval"})).toBeDisabled();
  fireEvent.click(screen.getByLabelText("I checked the supporting record."));
  fireEvent.click(screen.getByRole("button",{name:"Confirm approval"}));
  await screen.findByText("Correction saved.");
  expect(m.rpc.mock.calls.find(([n])=>n==="cms_staff_correction_review")?.[1]).toMatchObject({p_proposal:"internal-proposal",p_approve:true,p_confirmed_actual_record:true});
 });
 it("checks overnight correction order and sends a single EAT batch for independent review",async()=>{
  m.roles=["hr"];
  const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_correction_propose"?{ok:true}:base(n,a));
  mount(Reception,"/reception?tab=staff");
  await screen.findByRole("table",{name:"Staff check-in list"});
  fireEvent.mouseDown(screen.getByRole("tab",{name:"Corrections"}),{button:0,ctrlKey:false});
  fireEvent.click(await screen.findByRole("button",{name:"New correction"}));
  const choose=(name:string,value:string,i=0)=>fireEvent.change(screen.getAllByLabelText(name)[i],{target:{value}});
  const press=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));
  choose("Employee","employee");choose("Shift","new");
  choose("Actual time (EAT)","2026-12-09T21:55");
  choose("Reason","Offline");choose("Supporting record","Door log");
  const actions=["temporary_exit","return","end"];
  for(const [i,t] of ["01:00","01:20","00:50"].entries()){
   press("+ Add another event");
   choose("Staff action",actions[i],i);
   choose("Actual time (EAT)","2026-12-10T"+t,i+1);
  }
  press("Send for review");
  expect(await screen.findByRole("alert")).toHaveTextContent("Check event dates");
  expect(m.rpc.mock.calls.some(([n])=>n==="cms_staff_correction_propose")).toBe(false);
  choose("Actual time (EAT)","2026-12-10T06:05",3);press("Send for review");
  await screen.findByText("Correction saved.");
  const calls=m.rpc.mock.calls.filter(([n])=>n==="cms_staff_correction_propose");
  expect(calls).toHaveLength(1);
  expect(calls[0][1].p_changes.map((c:{occurred_at:string})=>c.occurred_at)).toEqual(["2026-12-09T21:55:00+03:00","2026-12-10T01:00:00+03:00","2026-12-10T01:20:00+03:00","2026-12-10T06:05:00+03:00"]);
 });
 it("keeps checkout visible and selects the second rota slot for a later check-in",async()=>{
  const earlier=board.plans.find(p=>p.employee_id==="left")!;
  const previous=board.attendance!.find(s=>s.employee_id==="left")!;
  const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_correction_context"
   ?{...await base(n,a),sessions:[{id:previous.session_id,employee_id:"left",plan_snapshot:{plan_key:earlier.plan_key}}]}:base(n,a));
  board.plans.push({...earlier,plan_key:"staff:second",starts_at:stamp(1),ends_at:stamp(3)});
  mount(Reception,"/reception?tab=staff");
  const button=await screen.findByRole("button",{name:"Check-in Synthetic Left Staff"});
  expect(button.closest("tr")).toHaveTextContent("Next planned");
  fireEvent.click(button);
  expect(await screen.findByLabelText(/Scheduled shift/)).toHaveValue("staff:second");
 });
 it("does not guess the rota slot when a session has fallen outside the context window",async()=>{
  const left=board.attendance!.find(s=>s.employee_id==="left")!;left.planned=true;
  const earlier=board.plans.find(p=>p.employee_id==="left")!;
  board.plans.push({...earlier,plan_key:"staff:second",starts_at:stamp(1),ends_at:stamp(3)});
  mount(Reception,"/reception?tab=staff");
  fireEvent.click(await screen.findByRole("button",{name:"Check-in Synthetic Left Staff"}));
  const selector=await screen.findByLabelText(/Scheduled shift/);
  expect(selector).toHaveValue("choose");
  expect(screen.getByRole("button",{name:"Confirm Check-in"})).toBeDisabled();
  fireEvent.change(selector,{target:{value:"staff:second"}});
  expect(screen.getByRole("button",{name:"Confirm Check-in"})).toBeEnabled();
 });
 it("records checkout while retaining the original entry time",async()=>{
  const before=board.attendance!.find(s=>s.employee_id==="inside")!.check_in_at;mount(Reception,"/reception?tab=staff");fireEvent.click(await screen.findByRole("button",{name:"Check-out Synthetic Inside Staff"}));fireEvent.click(await screen.findByRole("button",{name:"Confirm Check-out"}));await screen.findByText(/Check-out recorded/);
  const session=board.attendance!.find(s=>s.employee_id==="inside")!;expect(session.check_in_at).toBe(before);expect(session.check_out_at).toBeTruthy();expect(session.events.map(e=>e.kind)).toEqual(["start","end"]);expect(m.rpc.mock.calls.find(c=>c[0]==="cms_staff_manual_record")?.[1]).toMatchObject({p_kind:"end",p_employee:"inside"});
 });
 it("records temporary exit and return as distinct explicit actions",async()=>{
  mount(Reception,"/reception?tab=staff");fireEvent.click(await screen.findByRole("button",{name:"Open profile for Synthetic Inside Staff"}));fireEvent.click(screen.getByRole("button",{name:"Temporary exit"}));fireEvent.click(screen.getByRole("button",{name:"Confirm Temporary exit"}));await screen.findByText(/Temporary exit recorded/);
  fireEvent.click(screen.getByRole("button",{name:"Open profile for Synthetic Inside Staff"}));fireEvent.click(screen.getByRole("button",{name:"Return"}));fireEvent.click(screen.getByRole("button",{name:"Confirm Return"}));await screen.findByText(/Return recorded/);expect(board.attendance!.find(s=>s.employee_id==="inside")?.events.map(e=>e.kind)).toEqual(["start","temporary_exit","return"]);
 });
 it("retries an uncertain committed response with the same request ID",async()=>{
  let attempts=0;const base=m.rpc.getMockImplementation()!;m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>{const r=await base(n,a);if(n==="cms_staff_manual_record"&&attempts++===0)throw Error("Synthetic lost response");return r;});mount(Reception,"/reception?tab=staff");await openManual();fireEvent.click(screen.getByRole("button",{name:"Confirm Check-in"}));await screen.findByRole("alert");fireEvent.click(screen.getByRole("button",{name:"Confirm Check-in"}));await screen.findByText(/Check-in recorded/);
  const calls=m.rpc.mock.calls.filter(c=>c[0]==="cms_staff_manual_record");expect(calls).toHaveLength(2);expect(calls[0][1].p_request).toBe(calls[1][1].p_request);expect(board.attendance!.filter(s=>s.employee_id==="employee")).toHaveLength(1);
 });
 it("does not duplicate a saved fact when the subsequent refresh fails",async()=>{
  let saved=false;const base=m.rpc.getMockImplementation()!;m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>{if(n==="cms_staff_manual_record")saved=true;else if(n==="cms_staff_checkin_desk"&&saved)throw Error("Synthetic refresh failure");return base(n,a);});mount(Reception,"/reception?tab=staff");await openManual();fireEvent.click(screen.getByRole("button",{name:"Confirm Check-in"}));expect(await screen.findByRole("alert")).toHaveTextContent("Action recorded; staff list could not be refreshed");expect(m.rpc.mock.calls.filter(c=>c[0]==="cms_staff_manual_record")).toHaveLength(1);
 });
 it("requires only the missing reason for an unplanned manual arrival",async()=>{
  board.plans=board.plans.filter(p=>p.employee_id!=="employee");mount(Reception,"/reception?tab=staff");fireEvent.change(await screen.findByLabelText("Search staff"),{target:{value:"Synthetic Employee"}});await openManual();expect(screen.getByRole("button",{name:"Confirm Check-in"})).toBeDisabled();fireEvent.change(screen.getByLabelText("Reason for unplanned arrival"),{target:{value:"Observed extra duty"}});fireEvent.click(screen.getByRole("button",{name:"Confirm Check-in"}));await screen.findByText(/Check-in recorded/);const args=m.rpc.mock.calls.find(c=>c[0]==="cms_staff_manual_record")?.[1];expect(args).toMatchObject({p_plan_key:null,p_unplanned_reason:"Observed extra duty"});expect(args).not.toHaveProperty("p_occurred_at");
 });
 it("renders today's rota as rows with department, shift and planned hours",async()=>{
  const early=board.plans.find(p=>p.employee_id==="left")!;early.starts_at=stamp(-8);early.ends_at=stamp(-5);board.plans.push({...early,plan_key:"staff:second-left",shift_code:"D",starts_at:stamp(2),ends_at:stamp(5)});
  mount(Reception,"/reception?tab=staff");await screen.findByRole("table",{name:"Staff check-in list"});fireEvent.mouseDown(screen.getByRole("tab",{name:"Today's rota"}),{button:0,ctrlKey:false});const table=await screen.findByRole("table",{name:"Today's staff rota"});expect(table.querySelectorAll("tbody tr")).toHaveLength(4);expect(screen.getByRole("columnheader",{name:"Current staff status"})).toBeTruthy();const splitRows=[...table.querySelectorAll("tbody tr")].filter(r=>r.textContent?.includes("Synthetic Left Staff"));expect(splitRows).toHaveLength(2);for(const row of splitRows)expect(row).toHaveTextContent("OUT");expect(screen.getByRole("columnheader",{name:"Department"})).toBeTruthy();expect(screen.getByRole("columnheader",{name:"Shift"})).toBeTruthy();expect(screen.getByRole("columnheader",{name:"Planned hours"})).toBeTruthy();fireEvent.change(screen.getByLabelText("Department"),{target:{value:"Security"}});expect(table.querySelectorAll("tbody tr")).toHaveLength(2);expect(table).toHaveTextContent("Synthetic Left Staff");
 });
 it("preserves the server-off and missing-backend gates",async()=>{
  const base=m.rpc.getMockImplementation()!;m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_checkin_desk"?{date:board.date,observed_at:board.observed_at,plans:[],presence:[]}:base(n,a));mount(Reception,"/reception?tab=staff");expect(await screen.findByRole("alert")).toHaveTextContent("staff check-in update is being installed");expect(screen.queryByRole("table",{name:"Staff check-in list"})).toBeNull();
 });
 it("does not request staff data when the server feature flag is off",async()=>{m.rpc.mockResolvedValue({presence:false,intake:false,cases:false});mount(Reception,"/reception?tab=staff");await waitFor(()=>expect(m.rpc).toHaveBeenCalled());expect(m.rpc.mock.calls.every(c=>c[0]==="cms_people_capabilities")).toBe(true);});
 it("carries an unknown scanned card into existing employee registration",async()=>{
  m.roles=["manager"];const base=m.rpc.getMockImplementation()!;m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_card_lookup"?{found:false}:base(n,a));mount(Reception,"/reception?tab=staff");fireEvent.click(await screen.findByRole("button",{name:"Scan staff card"}));const input=screen.getByLabelText("Scan staff card");fireEvent.change(input,{target:{value:"SYNTHETIC-NEW-CARD"}});fireEvent.submit(input.closest("form")!);fireEvent.click(await screen.findByRole("button",{name:"Register this staff card"}));fireEvent.click(await screen.findByRole("button",{name:/Synthetic Left Staff.*Register card/}));expect(screen.getByLabelText("New personal staff card")).toHaveValue("SYNTHETIC-NEW-CARD");fireEvent.click(screen.getByRole("button",{name:"Register personal staff card"}));await screen.findByText("Personal staff card registered.");expect(m.rpc.mock.calls.find(c=>c[0]==="cms_staff_card_manage_v2")?.[1]).toMatchObject({p_employee:"left",p_uid:"SYNTHETIC-NEW-CARD"});
 });
});
describe("existing disciplinary entry points",()=>{
 it("retains the manager next-step workflow",async()=>{m.roles=["manager"];mount(DisciplinaryCasesPage,"/people/cases");fireEvent.click(await screen.findByRole("button",{name:/Synthetic Employee.*Floor/}));await screen.findByRole("heading",{name:"Review the reported facts"});fireEvent.click(screen.getByRole("button",{name:"Start fact review"}));await waitFor(()=>expect(m.rpc.mock.calls.some(c=>c[0]==="cms_case_workflow")).toBe(true));});
 it("keeps CCTV intake separate from the HR inbox",async()=>{m.roles=["surveillance"];mount(Incidents,"/incidents");await screen.findByRole("heading",{name:"Disciplinary matters"});expect(m.rpc.mock.calls.some(c=>c[0]==="cms_case_inbox_v2")).toBe(false);});
});
describe("profile photo and movement safeguards",()=>{
 it("keeps malformed and cross-person photos from breaking manual check-in",async()=>{
  board.people=board.people!.map(p=>p.id==="employee"?{...p,photo_url:"https://synthetic.invalid/storage/v1/object/public/employee-photos/employee/%ZZ"}:p);
  mount(Reception,"/reception?tab=staff");await openManual();expect(screen.queryByRole("img",{name:"Synthetic Employee"})).toBeNull();expect(screen.getByRole("button",{name:"Confirm Check-in"})).toBeEnabled();
 });
 it("ignores a late card lookup after a different card is entered",async()=>{
  let reply:(v:unknown)=>void=()=>{};const base=m.rpc.getMockImplementation()!;m.rpc.mockImplementation(async(n:string,a:Record<string,unknown>)=>n==="cms_staff_card_lookup"?new Promise(resolve=>{reply=resolve;}):base(n,a));
  mount(Reception,"/reception?tab=staff");fireEvent.click(await screen.findByRole("button",{name:"Scan staff card"}));const input=screen.getByLabelText("Scan staff card");fireEvent.change(input,{target:{value:"OLD"}});fireEvent.submit(input.closest("form")!);await waitFor(()=>expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_card_lookup")).toBe(true));fireEvent.change(input,{target:{value:"NEW"}});reply({found:true,active:true,employee:person,plans:board.plans});await waitFor(()=>expect(screen.getByRole("button",{name:"Find"})).toBeEnabled());expect(screen.queryByRole("region",{name:"Staff check-in profile"})).toBeNull();expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_presence_record")).toBe(false);
 });
});
