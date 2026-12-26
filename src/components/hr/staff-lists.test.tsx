import {it,expect,vi,afterEach} from "vitest";
import {render,screen,cleanup,fireEvent,within,waitFor} from "@testing-library/react";
import {MemoryRouter,Route,Routes} from "react-router-dom";
import {Candidates} from "./Candidates";
import {FormerEmployees} from "./StaffMobility";
import {StaffCorrectionsPage,StaffPresencePage} from "@/pages/People";
import {StaffNavigation} from "./StaffNavigation";
import {staffRows,type StaffBoard,type StaffContext} from "../people/staff-desk";
import {businessStaff,staffDay} from "../people/business-staff";
const rpc=vi.hoisted(()=>vi.fn());
vi.mock("../people/people-api",()=>({peopleRpc:rpc,PEOPLE_BUILD_ENABLED:true,eat:()=>""}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({user:{id:"demo"},roles:["super_admin"],casinoId:"demo"})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:"demo",code:"ARU",name:"Arusha"}})}));
vi.mock("@/hooks/use-license",()=>({useLicense:()=>({}),hasModule:()=>true}));
vi.mock("@/hooks/use-module-permissions",()=>({useMyModulePermissions:()=>({data:new Set()}),useMyEffectivePerms:()=>({data:[]})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{}}));
const people=["Avery Example","Bailey Sample","Cameron Demo","Dorian Sample","Eden Test"].map((label,i)=>({id:String(i),label,full_name:label,department:i%2?"Floor":"Pit",position:i%2?"Cashier":"Dealer"}));
const start="2026-12-17T18:00:00Z",finish="2026-12-18T03:00:00Z",early="2026-12-17T03:59:00Z";
const plans=people.map(p=>({employee_id:p.id,full_name:p.label,department:p.department,starts_at:start,ends_at:finish,shift_code:"N",plan_date:"2026-12-17",plan_key:"night"+p.id}));
const attendance=people.slice(0,4).map((p,i)=>({employee_id:p.id,session_id:"s"+i,plan_key:i===0?"night0":"other"+i,state:["inside","away","ended","inside"][i],check_in_at:i===3?early:start,check_out_at:i===2?"2026-12-17T19:00:00Z":null,last_event_at:i===3?early:"2026-12-17T19:00:00Z",events:[{kind:"start",occurred_at:i===3?early:start}]}));
const presence=attendance.filter(s=>s.state!=="ended").map(s=>({...s,effective_opened_at:s.check_in_at,effective_last_event_at:s.last_event_at}));
const raw={desk_version:2,date:"2026-12-17",observed_at:"2026-12-17T19:30:00Z",people,plans:[...plans,{...plans[0],plan_key:"yesterday",plan_date:"2026-12-16",starts_at:"2026-12-16T18:00:00Z",ends_at:"2026-12-17T03:00:00Z"}],attendance,presence};
const context={employees:people,sessions:[],proposals:[],events:[],actor_id:"demo",can_review:true};
const jobs=[{position:"Cashier",stage:"New"},{position:"Dealer",stage:"Reviewed"}];
const candidate={id:"demo",ref:507,name:"Rory Example",jobs,phone:"000 000 000",last:start};
const profile={...candidate,revision:12,applications:jobs.map((j,i)=>({...j,id:"app"+i,received:start}))};
const former=people.map(p=>({name:p.label,number:"EX"+p.id,left:"2026-11-01",department:p.department,position:p.position,site:"Arusha"}));

afterEach(()=>{cleanup();rpc.mockReset()});
const board=raw as unknown as StaffBoard;
function setup(write=true){
  rpc.mockImplementation(async(name,args)=>{
    if(name==="cms_people_capabilities")return {presence:true,staff_actual:true};
    if(name==="cms_staff_actual_desk")return board;
    if(name==="cms_staff_shift_decisions")return {can_decide:write,rows:[]};
    if(name==="cms_staff_correction_context")return context;
    if(name==="cms_staff_mobility"||name==="cms_former_staff")return former.map((row,index)=>({...row,profile:index===0?"former-0":null}));
    if(args.p_action==="List")return {write,rows:[candidate]};
    if(args.p_action==="Profile")return profile;
    if(args.p_action==="enabled"||args.p_action==="Application")return true;
    throw Error("Unexpected call");
  });
}
it("rolls at 07:00 EAT using server time and limits the desk to real marks",()=>{
  expect(staffDay("2026-12-18T03:59:59Z").date).toBe("2026-12-17");
  expect(staffDay("2026-12-18T04:00:00Z").date).toBe("2026-12-18");
  const view=businessStaff(board,staffRows(board,people),context);
  expect(view.entries.map(v=>v.state)).toEqual(["inside","away","out"]);
  expect(view.entries[1].exit).toBe(attendance[1].last_event_at);
  expect(view.prior.map(r=>r.person.id)).toEqual(["3"]);
  expect(view.plans.map(v=>v.status)).toEqual(["In",...Array(4).fill("No linked check-in")]);
  expect(view.plans[0].hours).toBe(540);
});
it("keeps a verified earlier departure after midnight and ignores voided shifts",()=>{
  const b={...board,date:"2026-12-18",observed_at:"2026-12-17T22:00:00Z",attendance:[],presence:[]};
  const sessions=people.slice(0,2).map((p,i)=>({id:"prior"+i,employee_id:p.id,full_name:p.label,state:"ended",
    projection:{state:"ended",voided:i===1,effective_opened_at:start,effective_last_event_at:"2026-12-17T20:00:00Z"}}));
  const view=businessStaff(b,staffRows(b,people),{...context,sessions} as StaffContext);
  expect(view.entries.map(v=>v.row.person.id)).toEqual(["0"]);
  expect(view.entries[0].exit).toBe("2026-12-17T20:00:00Z");
});
it("shows actual attendance only and opens corrections as a page",async()=>{
  setup();
  render(<MemoryRouter initialEntries={["/people/staff"]}><StaffNavigation><Routes>
    <Route path="/people/staff" element={<StaffPresencePage/>}/>
    <Route path="/people/staff/corrections" element={<StaffCorrectionsPage/>}/>
  </Routes></StaffNavigation></MemoryRouter>);
  const table=await screen.findByRole("table",{name:"Staff check-in list"});
  expect(within(table).getAllByRole("row")).toHaveLength(4);
  const checkedIn = within(table).getByText(people[0].label).closest("tr")!;
  expect(within(checkedIn).getAllByRole("button")).toHaveLength(1);
  expect(within(checkedIn).getByRole("button",{name:"Check-out Avery Example"})).toBeEnabled();
  expect(screen.queryByText("Staff cards")).toBeNull();
  expect(screen.queryByText("EXPECTED")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:/No check-in/}));
  const due = within(table).getByText(people[4].label).closest("tr")!;
  expect(within(due).getByText("N")).toBeVisible();
  expect(within(due).getByText("21:00")).toBeVisible();
  fireEvent.keyDown(await within(due).findByRole("button",{name:"Actions for "+people[4].label}),{key:"ArrowDown"});
  fireEvent.click(await screen.findByRole("menuitem",{name:"Manual check-in"}));
  const editor=screen.getByRole("form",{name:"Manual check-in for "+people[4].label});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(within(editor).getAllByLabelText("Reason")).toHaveLength(1);
  expect(rpc.mock.calls.some(([name])=>name.endsWith("_record"))).toBe(false);
  fireEvent.click(within(editor).getByRole("button",{name:"Cancel"}));
  fireEvent.click(screen.getByRole("link",{name:"Corrections"}));
  expect(await screen.findByRole("table",{name:"Attendance corrections"})).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button",{name:"New correction"})).toBeTruthy();
  fireEvent.click(screen.getByRole("link",{name:"Check-in"}));
  await screen.findByRole("table",{name:"Staff check-in list"});
  expect(screen.getByRole("button",{name:/No check-in/})).toHaveAttribute("aria-pressed","true");
  expect(rpc.mock.calls.some(([name])=>name.endsWith("_record"))).toBe(false);
});
it("keeps scheduled shifts and actual visits separate",async()=>{
  setup();
  render(<MemoryRouter initialEntries={["/people/staff?view=rota"]}><StaffNavigation/><StaffPresencePage/></MemoryRouter>);
  const table=await screen.findByRole("table",{name:"Staff rota"});
  expect(within(table).getAllByRole("row")).toHaveLength(6);
  fireEvent.click(screen.getByRole("link",{name:"Check-in"}));
  fireEvent.click(await screen.findByRole("button",{name:"Check in"}));
  const dialog=await screen.findByRole("dialog");
  expect(within(dialog).getByText(people[4].label)).toBeTruthy();
  expect(within(dialog).queryByText(people[0].label)).toBeNull();
});
it("requires explicit application selection and saves only the chosen status with the revision",async()=>{
  setup();
  render(<MemoryRouter><Candidates site="demo" employees={[]} canEdit/></MemoryRouter>);
  const application=await screen.findByRole("combobox",{name:"Application"});
  expect(screen.getByRole("button",{name:"OK"})).toBeDisabled();
  fireEvent.focus(application);
  await within(application).findByRole("option",{name:/Dealer/});
  fireEvent.change(application,{target:{value:"app1"}});
  fireEvent.change(screen.getByRole("combobox",{name:/Status for/}),{target:{value:"Waiting List"}});
  expect(rpc.mock.calls.some(([,args])=>args.p_action==="Application")).toBe(false);
  fireEvent.click(screen.getByRole("button",{name:"OK"}));
  await waitFor(()=>expect(rpc.mock.calls.some(([,args])=>args.p_action==="Application")).toBe(true));
  expect(rpc.mock.calls.filter(([,a])=>a.p_action==="Application")).toEqual([["cms_candidates",{
    p_casino:"demo",p_action:"Application",p_data:{id:"demo",revision:12,application:"app1",position:"Dealer",stage:"Waiting List"}
  }]]);
});
it("hides status editing without permission and uses the same directory layout for former staff",async()=>{
  setup(false);
  render(<MemoryRouter><Candidates site="demo" employees={[]} canEdit/><FormerEmployees site="demo"/></MemoryRouter>);
  for(const name of ["Former employees","Candidates"]){
    const table=await screen.findByRole("table",{name});
    expect(table.closest(".hr-dir .hr-table")).toBeTruthy();
  }
  expect(screen.queryByRole("button",{name:"OK"})).toBeNull();
});

it("hides old open visits and does not copy a status to the next plan",()=>{
  const next={...plans[0],plan_key:"later",starts_at:"2026-12-18T01:00:00Z"};
  const b={...board,plans:[...plans,next],attendance:attendance.map(a=>a.employee_id==="3"?{...a,plan_key:"night3"}:a)} as StaffBoard;
  const view=businessStaff(b,staffRows(b,people),context);
  expect(view.plans[3].status).toBe("No linked check-in");
  expect(view.plans[5].status).toBe("Upcoming");
  expect(view.entries.map(v=>v.row.person.id)).not.toContain("3");
});
it("counts an exit at the boundary without showing yesterday's arrival",()=>{
  const b={...board,observed_at:"2026-12-18T04:00:00Z",date:"2026-12-18",presence:[],
    attendance:[{...attendance[2],check_out_at:"2026-12-18T04:00:00Z"}]} as StaffBoard;
  const view=businessStaff(b,staffRows(b,people),context);
  expect(view.entries).toHaveLength(1);
  expect(view.entries[0]).toMatchObject({entry:null,exit:b.observed_at,state:"out"});
});

it("opens the permitted former employee by row and supports return to the list",async()=>{
  setup();
  render(<MemoryRouter initialEntries={["/staff/master?view=former"]}><FormerEmployees site="demo"/></MemoryRouter>);
  const link=await screen.findByRole("link",{name:people[0].label});
  fireEvent.click(link.closest("tr")!);
  expect(await screen.findByRole("heading",{name:people[0].label})).toBeTruthy();
  expect(screen.getByText("Former employee",{exact:true})).toBeTruthy();
  fireEvent.click(screen.getByRole("link",{name:/^Former employees$/}));
  expect(await screen.findByRole("table",{name:"Former employees"})).toBeTruthy();
  expect(screen.queryByRole("link",{name:people[1].label})).toBeNull();
});
