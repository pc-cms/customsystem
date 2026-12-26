import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {BusinessDesk} from "./BusinessDesk";
import {businessStaff} from "./business-staff";
import {staffRows,type StaffBoard,type StaffContext,type StaffPlan} from "./staff-desk";
import type {ShiftDecisionRow} from "./staff-shift-decisions";

const mock=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock("./people-api",()=>({peopleRpc:mock.rpc,eat:(value:string)=>value}));
vi.mock("@/components/SignedImage",()=>({SignedImage:()=>null}));

const day="2026-12-22";
const people=[{id:"avery",full_name:"Avery Example",label:"Avery Example · Floor",department:"Floor",active:true},
 {id:"bailey",full_name:"Bailey Example",label:"Bailey Example · Floor",department:"Floor",active:true}];
const plans:StaffPlan[]=people.map(person=>({plan_key:"shift-"+person.id,employee_id:person.id,plan_date:day,
 starts_at:day+"T06:00:00Z",ends_at:day+"T15:00:00Z",shift_code:"D",full_name:person.full_name,department:"Floor"}));
const board:StaffBoard={date:day,observed_at:day+"T10:00:00Z",people,plans,presence:[],attendance:[]};
const context:StaffContext={actor_id:"manager",can_review:true,employees:people,sessions:[],proposals:[],events:[]};
const tableRow=(name:string)=>screen.getByRole("row",{name:new RegExp(name)});

describe("per-shift decisions in Check-in",()=>{
 let entries:ShiftDecisionRow[];
 let canDecide:boolean;
 beforeEach(()=>{
  entries=[];canDecide=true;
  mock.rpc.mockImplementation(async(name,args)=>{
   if(name==="cms_staff_shift_decisions")return {can_decide:canDecide,rows:structuredClone(entries)};
   if(name==="cms_staff_shift_decide"){
    const plan=plans.find(row=>row.plan_key===args.p_plan_key)!;
    const row={...plan,id:"saved-"+args.p_decision,business_date:day,recorded_at:board.observed_at,
     decision:args.p_decision,status:args.p_decision,reason:args.p_reason};
    entries=[...entries.filter(item=>item.plan_key!==row.plan_key),row];
    return {id:row.id,decision:row.decision};
   }
   throw Error("Unexpected call "+name);
  });
 });
 afterEach(()=>{cleanup();mock.rpc.mockReset();});
 function desk(data=board){
  const rows=staffRows(data,people);
  return <MemoryRouter initialEntries={["/people/staff?filter=missing"]}>
   <BusinessDesk casinoId="aru" board={data} daily={businessStaff(data,rows,context)} rows={rows} rota={false}
    corrections={()=>{}} open={()=>{}} pending={0} canManage/>
  </MemoryRouter>;
 }
 it.each([["Mark absent","absent","Marked absent."],["Cancel shift","cancelled","Shift cancelled."]] as const)(
  "saves %s inline for the selected shift and retains the reason",async(label,action,notice)=>{
   render(desk());
   fireEvent.keyDown(await screen.findByRole("button",{name:"Actions for Avery Example"}),{key:"ArrowDown"});
   fireEvent.click(await screen.findByRole("menuitem",{name:label}));
   const form=await screen.findByRole("form",{name:label+" for Avery Example"});
   expect(screen.queryByRole("dialog")).toBeNull();
   const save=within(form).getByRole("button",{name:"Save"});
   expect(save).toBeDisabled();
   fireEvent.change(within(form).getByLabelText("Reason"),{target:{value:"Verified with shift manager"}});
   fireEvent.click(save);fireEvent.click(save);
   expect(await screen.findByText(notice)).toBeVisible();
   expect(within(await screen.findByRole("table",{name:"Shift decisions"})).getByText("Verified with shift manager")).toBeVisible();
   const writes=mock.rpc.mock.calls.filter(([method])=>method==="cms_staff_shift_decide");
   expect(writes).toHaveLength(1);
   expect(writes[0][1]).toMatchObject({p_employee:"avery",p_plan_key:plans[0].plan_key,p_plan_date:day,p_decision:action,
    p_reason:"Verified with shift manager",p_request:expect.any(String)});
   fireEvent.click(screen.getByRole("button",{name:/^No check-in/}));
   expect(screen.queryByRole("row",{name:/Avery Example/})).toBeNull();
   expect(tableRow("Bailey Example")).toBeVisible();
  },
 );
 it("does not expose decision actions when the API grants read only",async()=>{
  canDecide=false;
  render(desk());
  await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith("cms_staff_shift_decisions",{p_casino:"aru"}));
  expect(tableRow("Avery Example")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Mark absent"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Cancel shift"})).toBeNull();
 });
 it("shows a late check-in decision in review and withdraws it with the current audit id",async()=>{
  entries=[{...plans[0],business_date:day,recorded_at:board.observed_at,id:"late-absence",decision:"absent",status:"review",reason:"Original reason"}];
  render(desk());
  fireEvent.change(screen.getByRole("combobox",{name:"More attendance views"}),{target:{value:"Shift decisions"}});
  expect(within(await screen.findByRole("row",{name:/Avery Example/})).getByText("Needs review")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Withdraw decision"}));
  const form=screen.getByRole("form",{name:"Withdraw decision for Avery Example"});
  fireEvent.change(within(form).getByLabelText("Reason"),{target:{value:"Hikvision check-in confirmed"}});
  fireEvent.click(within(form).getByRole("button",{name:"Save"}));
  expect(await screen.findByText("Shift decision withdrawn.")).toBeVisible();
  expect(mock.rpc.mock.calls.find(([method])=>method==="cms_staff_shift_decide")?.[1])
   .toMatchObject({p_decision:"withdrawn",p_previous:"late-absence",p_reason:"Hikvision check-in confirmed"});
 });
 it("still offers absence after the shift ends, with no cancellation action",async()=>{
  render(desk({...board,observed_at:day+"T16:00:00Z"}));
  fireEvent.keyDown(await screen.findByRole("button",{name:"Actions for Avery Example"}),{key:"ArrowDown"});
  expect(await screen.findByRole("menuitem",{name:"Mark absent"})).toBeVisible();
  expect(screen.queryByRole("menuitem",{name:"Cancel shift"})).toBeNull();
 });
});
