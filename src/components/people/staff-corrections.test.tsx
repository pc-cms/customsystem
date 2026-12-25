import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {MemoryRouter,Route,Routes} from "react-router-dom";
import type {StaffBoard,StaffContext,StaffProposal} from "./staff-desk";
import {correctionRows,filterCorrections,openShiftRows,reviewEligible,sortCorrections,sortOpenShifts} from "./staff-corrections-model";
import {checkoutTimeFromShift} from "./people-time";
import {businessStaff} from "./business-staff";
import {staffRows} from "./staff-desk";

const m=vi.hoisted(()=>({rpc:vi.fn(),roles:["manager"]}));
vi.mock("./people-api",()=>({peopleRpc:m.rpc,PEOPLE_BUILD_ENABLED:true,eat:(v:string|null)=>v?v.slice(0,16).replace("T"," ")+" EAT":"Time not configured"}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({user:{id:"me"},roles:m.roles,casinoId:"aru"})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:"aru",code:"ARU",name:"Arusha"}})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{}}));
vi.mock("@/components/layout/PageShell",()=>({PageShell:({children}:{children:React.ReactNode})=><main>{children}</main>}));
vi.mock("@/components/layout/PageHeader",()=>({PageHeader:({title}:{title:string})=><h1>{title}</h1>}));
import {StaffCorrectionsPage,StaffPresencePage} from "@/pages/People";

const people=[["a","Avery Example","Pit"],["b","Bailey Sample","Floor"],["c","Cameron Demo","Security"],["d","Dorian Sample","Floor"]]
 .map(([id,name,department])=>({id,label:name+" · "+department,full_name:name,department,position:"Staff"}));
const proposal=(id:string,employee:string,actor:string,at:string,changes:StaffProposal["changes"],review:StaffProposal["review"]=null):StaffProposal=>
 ({id,employee_id:employee,actor_id:actor,session_id:null,recorded_at:at,reason:"Reason "+id+" with the full explanation kept",source_reference:"Signed log "+id,changes,review});
const proposals=[
 proposal("p1","b","other","2026-12-18T08:00:00Z",[{operation:"append_manual",event_kind:"start",occurred_at:"2026-12-17T15:00:00Z"}]),
 proposal("p2","a","me","2026-12-18T10:00:00Z",[{operation:"append_manual",event_kind:"end",occurred_at:null}]),
 proposal("p3","c","other","2026-12-18T09:00:00Z",[{operation:"change_time",target_event_id:"e1",occurred_at:"2026-12-16T05:00:00Z"}],{approved:true,note:"Checked"}),
 proposal("p4","b","other","2026-12-18T07:00:00Z",[{operation:"void",target_event_id:"e2"}],{approved:false,note:"No record"}),
];
const context:StaffContext={actor_id:"me",can_review:true,can_review_own:true,employees:people,events:[],proposals,
 sessions:[{id:"old",employee_id:"d",state:"inside",full_name:"Dorian Sample"}]};
const board={desk_version:2,date:"2026-12-18",observed_at:"2026-12-18T12:00:00Z",people,plans:[],
 attendance:[{employee_id:"d",session_id:"old",state:"inside",check_in_at:"2026-12-16T06:00:00Z",check_out_at:null,last_event_at:"2026-12-16T06:00:00Z",
  events:[{kind:"start",occurred_at:"2026-12-16T06:00:00Z"}]}],
 presence:[{employee_id:"d",session_id:"old",state:"inside",full_name:"Dorian Sample",department:"Floor",
  effective_opened_at:"2026-12-16T06:00:00Z",effective_last_event_at:"2026-12-16T06:00:00Z"}]} as unknown as StaffBoard;
const ids=(rows:{id:string}[])=>rows.map(r=>r.id);

describe("corrections list rules",()=>{
 const rows=correctionRows(context);
 it("lists one row per correction, newest first by default",()=>{
  expect(rows).toHaveLength(4);
  expect(ids(sortCorrections(rows,"submitted",true))).toEqual(["p2","p3","p1","p4"]);
 });
 it("sorts by employee, department, actual time and status",()=>{
  expect(ids(sortCorrections(rows,"employee",false))).toEqual(["p2","p1","p4","p3"]);
  expect(ids(sortCorrections(rows,"department",true))).toEqual(["p3","p2","p1","p4"]);
  // Unknown and not-applicable actual times stay last in both directions.
  expect(ids(sortCorrections(rows,"actual",false))).toEqual(["p3","p1","p2","p4"]);
  expect(ids(sortCorrections(rows,"actual",true))).toEqual(["p1","p3","p2","p4"]);
  expect(ids(sortCorrections(rows,"status",false))).toEqual(["p2","p1","p3","p4"]);
 });
 it("filters by staff, department, status and requested change",()=>{
  const none={term:"",department:"",status:"",type:""};
  expect(ids(filterCorrections(rows,{...none,term:"bailey"}))).toEqual(["p1","p4"]);
  expect(ids(filterCorrections(rows,{...none,department:"Pit"}))).toEqual(["p2"]);
  expect(ids(filterCorrections(rows,{...none,status:"Pending"}))).toEqual(["p1","p2"]);
  expect(ids(filterCorrections(rows,{...none,status:"mine"}))).toEqual(["p1","p2"]);
  expect(ids(filterCorrections(rows,{...none,status:"waiting"}))).toEqual([]);
  expect(ids(filterCorrections(rows,{...none,type:"void"}))).toEqual(["p4"]);
  expect(ids(filterCorrections(rows,{...none,type:"end",status:"Approved"}))).toEqual([]);
 });
 it("honors scoped decision rights, including the configured rule about the author",()=>{
  expect(reviewEligible(context,proposals[0])).toBe(true);
  expect(reviewEligible(context,proposals[1])).toBe(true);
  expect(reviewEligible({...context,can_review_own:undefined},proposals[1])).toBe(false);
  expect(reviewEligible(context,proposals[2])).toBe(false);
  expect(reviewEligible({actor_id:"me",can_review:false},proposals[0])).toBe(false);
 });
 it("keeps earlier open shifts visible and correctable only by a manager with the session",()=>{
  const prior=businessStaff(board,staffRows(board,people),context).prior;
  const open=openShiftRows(prior,context,true);
  expect(ids(sortOpenShifts(open,"opened",false))).toEqual(["old"]);
  expect(open[0].correctable).toBe(true);
  expect(open[0].checkoutRequested).toBe(false);
  const pendingCheckout=proposal("pending-end","d","me","2026-12-18T08:00:00Z",[{operation:"append_manual",event_kind:"end",occurred_at:null}]);
  expect(openShiftRows(prior,{...context,proposals:[{...pendingCheckout,session_id:"old"}]},true)[0].checkoutRequested).toBe(true);
  expect(openShiftRows(prior,context,false)[0].correctable).toBe(false);
  expect(openShiftRows(prior,{...context,sessions:[]},true)[0].correctable).toBe(false);
 });
});

it("infers the checkout date in EAT, including month-end and midnight",()=>{
 expect(checkoutTimeFromShift("2026-12-31T16:00:00Z","23:30")).toBe("2026-12-31T23:30:00+03:00");
 expect(checkoutTimeFromShift("2026-12-31T16:00:00Z","00:30")).toBe("2027-01-01T00:30:00+03:00");
 expect(checkoutTimeFromShift("2026-12-31T22:00:00Z","06:00")).toBe("2027-01-01T06:00:00+03:00");
 expect(checkoutTimeFromShift(null,"06:00")).toBeNull();
});
describe("corrections page",()=>{
 let review:ReturnType<typeof vi.fn>,propose:ReturnType<typeof vi.fn>;
 beforeEach(()=>{
  m.roles=["manager"];review=vi.fn();propose=vi.fn();
  m.rpc.mockImplementation(async(name:string,args:Record<string,unknown>)=>{
   if(name==="cms_people_capabilities")return m.roles[0]==="finance_manager"?{presence:false,staff_corrections:true}:{presence:true,staff_actual:true};
   if(name==="cms_staff_actual_desk")return structuredClone(board);
   if(name==="cms_staff_correction_context")return structuredClone(args.p_session?{...context,events:[{event_id:"old-start",kind:"start",method:"hikvision",occurred_at:"2026-12-16T06:00:00Z",recorded_at:"2026-12-16T06:00:00Z"}]}:context);
   if(name==="cms_staff_correction_propose"){propose(args);return {id:"new-proposal"};}
   if(name==="cms_staff_correction_review"){review(args);await new Promise(done=>setTimeout(done,20));return {ok:true};}
   throw Error("Unexpected call "+name);
  });
 });
 afterEach(()=>{cleanup();m.rpc.mockReset();});
 const mount=(path:string)=>render(<MemoryRouter initialEntries={[path]}><Routes>
  <Route path="/people/staff" element={<StaffPresencePage/>}/>
  <Route path="/people/staff/corrections" element={<StaffCorrectionsPage/>}/>
 </Routes></MemoryRouter>);
 const names=(table:HTMLElement)=>within(table).getAllByRole("row").slice(1).map(r=>r.querySelector("td")!.textContent);
 it("opens directly as a page with actionable requests first and sorts from the headers",async()=>{
  mount("/people/staff/corrections");
  const table=await screen.findByRole("table",{name:"Attendance corrections"});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("link",{name:"Back to Check-in"})).toHaveAttribute("href","/people/staff");
  expect(names(table)).toEqual(["Avery Example","Bailey Sample","Cameron Demo","Bailey Sample"]);
  expect(within(table).getByRole("columnheader",{name:"Status"})).toHaveAttribute("aria-sort","ascending");
  expect(within(table).getAllByRole("columnheader").at(-1)).toHaveTextContent("Action");
  expect(within(table).getByText("Unknown")).toBeTruthy();
  fireEvent.click(within(table).getByRole("button",{name:"Employee"}));
  expect(within(table).getByRole("columnheader",{name:"Employee"})).toHaveAttribute("aria-sort","ascending");
  expect(names(table)[3]).toBe("Cameron Demo");
  fireEvent.click(within(table).getByRole("button",{name:"Employee"}));
  expect(names(table)[0]).toBe("Cameron Demo");
  for(const label of ["Department","Issue",/Proposed/,"Status"]){
   fireEvent.click(within(table).getByRole("button",{name:label}));
   expect(within(table).getByRole("columnheader",{name:label})).toHaveAttribute("aria-sort","ascending");
  }
 });
 it("filters by staff, department, status and requested change",async()=>{
  mount("/people/staff/corrections");
  const table=await screen.findByRole("table",{name:"Attendance corrections"});
  fireEvent.change(screen.getByLabelText("Status"),{target:{value:"Pending"}});
  expect(names(table)).toEqual(["Avery Example","Bailey Sample"]);
  fireEvent.change(screen.getByLabelText("Requested change"),{target:{value:"end"}});
  expect(names(table)).toEqual(["Avery Example"]);
  fireEvent.change(screen.getByLabelText("Department"),{target:{value:"Floor"}});
  fireEvent.click(screen.getByText("Reset filters"));
  expect(names(table)).toEqual(["Avery Example","Bailey Sample","Cameron Demo","Bailey Sample"]);
  fireEvent.change(screen.getByLabelText("Department"),{target:{value:"Floor"}});
  expect(names(table)).toEqual(["Bailey Sample","Bailey Sample"]);
  fireEvent.change(screen.getByLabelText("Search staff"),{target:{value:"nobody"}});
  expect(screen.getByText("No corrections match these filters.")).toBeTruthy();
 });
 it("shows a decision for any pending proposal once the server enables it",async()=>{
  mount("/people/staff/corrections");
  await screen.findByRole("table",{name:"Attendance corrections"});
  const own=screen.getByRole("row",{name:/Avery Example/});
  expect(within(own).getByRole("button",{name:"Reject"})).toBeEnabled();
  expect(within(own).queryByRole("button",{name:"Approve"})).toBeNull();
  expect(within(own).getByText(/Verify the actual time/)).toBeVisible();
  expect(screen.queryByText("Another approver must decide")).toBeNull();
  const decided=screen.getByRole("row",{name:/Cameron Demo/});
  expect(within(decided).queryByRole("button",{name:"Approve"})).toBeNull();
  fireEvent.click(within(decided).getByRole("button",{name:"Reason for Cameron Demo"}));
  expect(within(await screen.findByRole("region",{name:"Reason and source"})).getByText("Decision note · Checked")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("View details")).toBeNull();

  const row=screen.getByRole("row",{name:/Bailey Sample.*Pending/});
  const action=within(row).getByRole("button",{name:"Approve"});
  fireEvent.click(action);
  const editor=await screen.findByRole("region",{name:"Approve correction"});
  expect(editor.closest("tr")?.previousElementSibling).toBe(action.closest("tr"));
  expect(screen.queryByRole("dialog")).toBeNull();
  const confirm=within(editor).getByRole("button",{name:"Approve correction"});
  expect(confirm).toBeEnabled();
  expect(within(editor).queryByRole("checkbox")).toBeNull();
  expect(within(editor).queryByRole("textbox")).toBeNull();
  expect(review).not.toHaveBeenCalled();
  fireEvent.click(confirm);fireEvent.click(confirm);
  await waitFor(()=>expect(screen.queryByRole("region",{name:"Approve correction"})).toBeNull());
  expect(review).toHaveBeenCalledTimes(1);
  expect(review.mock.calls[0][0]).toMatchObject({p_proposal:"p1",p_approve:true,p_confirmed_actual_record:true,p_note:"Approved after reviewing the supporting record."});
  expect(await screen.findByText("Correction approved.")).toBeTruthy();
 });
 it("rejects inline with a standard reason and never claims the record was verified",async()=>{
  mount("/people/staff/corrections");
  await screen.findByRole("table",{name:"Attendance corrections"});
  fireEvent.click(within(screen.getByRole("row",{name:/Bailey Sample.*Pending/})).getByRole("button",{name:"Reject"}));
  const editor=await screen.findByRole("region",{name:"Reject correction"});
  const confirm=within(editor).getByRole("button",{name:"Reject correction"});
  expect(confirm).toBeDisabled();
  expect(within(editor).queryByRole("checkbox")).toBeNull();
  fireEvent.change(within(editor).getByLabelText("Rejection reason"),{target:{value:"Not a worked shift"}});
  fireEvent.click(confirm);
  expect(await screen.findByText("Correction rejected.")).toBeTruthy();
  expect(review.mock.calls[0][0]).toMatchObject({p_proposal:"p1",p_approve:false,p_confirmed_actual_record:false,p_note:"Not a worked shift"});
 });
 it("corrects the selected shift with only a reason and verified time",async()=>{
  mount("/people/staff/corrections?tab=open");
  await screen.findByRole("table",{name:"Open shifts from earlier days"});
  const shift=screen.getByRole("button",{name:"Correct"});
  fireEvent.click(shift);
  const editor=await screen.findByRole("region",{name:"Correct check-out"});
  expect(editor.closest("tr")?.previousElementSibling).toBe(shift.closest("tr"));
  const sources=await within(editor).findByRole("list",{name:"Recorded attendance sources"});
  expect(within(sources).getByText(/Hikvision terminal/)).toBeTruthy();
  expect(within(editor).queryByRole("combobox")).toBeNull();
  expect(within(editor).queryByRole("searchbox")).toBeNull();
  expect(editor.querySelector('input[type="date"],input[type="month"],input[type="datetime-local"]')).toBeNull();
  const save=within(editor).getByRole("button",{name:"Submit correction"});
  fireEvent.change(within(editor).getByLabelText("Reason"),{target:{value:"Verified exit in Reception register"}});
  expect(save).toBeDisabled();
  expect(within(editor).queryByLabelText("Time unknown")).toBeNull();
  fireEvent.change(within(editor).getByLabelText("Check-out time (EAT)"),{target:{value:"06:30"}});
  await waitFor(()=>expect(save).toBeEnabled());
  fireEvent.submit(editor.querySelector("form")!);
  expect(await screen.findByText("Check-out correction submitted.")).toBeTruthy();
  expect(propose).toHaveBeenCalledTimes(1);
  expect(propose.mock.calls[0][0]).toMatchObject({p_employee:"d",p_session:"old",
   p_changes:[{operation:"append_manual",event_kind:"end",occurred_at:"2026-12-17T06:30:00+03:00"}],
   p_reason:"Verified exit in Reception register",p_source_reference:"Verified exit in Reception register"});
  expect(screen.queryByRole("dialog")).toBeNull();
 });
 it("accepts one reason and source for a new check-in",async()=>{
  mount("/people/staff/corrections");
  fireEvent.click(await screen.findByRole("button",{name:"New correction"}));
  const editor=await screen.findByRole("region",{name:"New correction"});
  fireEvent.change(within(editor).getByLabelText("Employee"),{target:{value:"a"}});
  fireEvent.change(within(editor).getByLabelText("Shift"),{target:{value:"new"}});
  fireEvent.change(within(editor).getByLabelText("Actual time (EAT)"),{target:{value:"2026-12-17T10:31"}});
  fireEvent.change(within(editor).getByLabelText("Reason and source"),{target:{value:"Extra shift · Hikvision log"}});
  expect(within(editor).queryByLabelText("Supporting record")).toBeNull();
  fireEvent.click(within(editor).getByRole("button",{name:"Submit correction"}));
  await waitFor(()=>expect(propose).toHaveBeenCalledTimes(1));
  expect(propose.mock.calls[0][0]).toMatchObject({p_employee:"a",p_session:null,
    p_reason:"Extra shift · Hikvision log",p_source_reference:"Extra shift · Hikvision log"});
 });
 it("opens the two-field check-in correction with the employee already selected",async()=>{
  mount("/people/staff/corrections?employee=a&action=check-in");
  const editor=await screen.findByRole("region",{name:"Correct check-in"});
  expect(within(editor).getByText(/Avery Example/)).toBeVisible();
  expect(within(editor).queryByRole("combobox")).toBeNull();
  const save=within(editor).getByRole("button",{name:"Submit correction"});
  fireEvent.change(within(editor).getByLabelText("Reason and source"),{target:{value:"Verified in terminal log"}});
  expect(save).toBeDisabled();
  fireEvent.change(within(editor).getByLabelText("Actual check-in (EAT)"),{target:{value:"2026-12-18T10:31"}});
  fireEvent.click(save);
  await waitFor(()=>expect(propose).toHaveBeenCalledTimes(1));
  expect(propose.mock.calls[0][0]).toMatchObject({p_employee:"a",p_session:null,
   p_changes:[{operation:"append_manual",event_kind:"start",occurred_at:"2026-12-18T10:31:00+03:00"}]});
 });
 it("shows earlier open shifts to reception without allowing edits",async()=>{
  m.roles=["reception"];
  mount("/people/staff/corrections?tab=open");
  const table=await screen.findByRole("table",{name:"Open shifts from earlier days"});
  expect(names(table)).toEqual(["Dorian Sample"]);
  expect(screen.queryByRole("button",{name:"New correction"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Correct"})).toBeNull();
  expect(within(table).getByText("Dorian Sample")).toBeTruthy();
 });
 it("loads corrections for Finance without loading the Check-in workspace",async()=>{
  m.roles=["finance_manager"];
  mount("/people/staff/corrections?tab=open");
  const table=await screen.findByRole("table",{name:"Attendance corrections"});
  expect(within(table).getAllByRole("button",{name:"Reject"})).toHaveLength(2);
  expect(screen.queryByRole("tab",{name:/Open shifts/})).toBeNull();
  expect(screen.getByRole("button",{name:"New correction"})).toBeVisible();
  expect(m.rpc.mock.calls.map(([name])=>name)).not.toContain("cms_staff_actual_desk");
 });
 it("replaces the popup: Staff Check-in opens the page",async()=>{
  mount("/people/staff");
  fireEvent.click(await screen.findByRole("button",{name:/^Corrections/}));
  expect(await screen.findByRole("table",{name:"Attendance corrections"})).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button",{name:"New correction"})).toBeTruthy();
 });
});
