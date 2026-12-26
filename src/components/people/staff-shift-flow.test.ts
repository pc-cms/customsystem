import {describe,it,expect} from "vitest";
import {staffRows,type StaffBoard,type StaffContext,type StaffSession} from "./staff-desk";
import {businessStaff} from "./business-staff";
import {openShiftRows} from "./staff-corrections-model";
const person={id:"synthetic",label:"Synthetic Example",full_name:"Synthetic Example",department:"Office",active:true};
const old:StaffSession={session_id:"old",employee_id:person.id,plan_key:"staff:old",state:"inside",recorded_opened_at:"2026-12-25T09:00:00+03:00",check_in_at:"2026-12-25T09:00:00+03:00",check_out_at:null,last_event_at:"2026-12-25T09:00:00+03:00",last_recorded_at:"2026-12-25T09:00:00+03:00",has_unknown_times:false,planned:true,events:[{kind:"start",occurred_at:"2026-12-25T09:00:00+03:00",recorded_at:"2026-12-25T09:00:00+03:00",method:"hikvision",corrected:false}]};
const plan={employee_id:person.id,full_name:person.full_name,department:"Office",plan_key:"staff:new",plan_date:"2026-12-26",shift_code:"D",starts_at:"2026-12-26T09:00:00+03:00",ends_at:"2026-12-26T18:00:00+03:00"};
const context:StaffContext={actor_id:"operator",can_review:true,employees:[person],sessions:[{id:"old",employee_id:person.id,state:"incomplete",full_name:person.full_name}],events:[],proposals:[]};
describe("HR shift visibility",()=>{
 it("shows today's missing planned shift even when yesterday still has presence",()=>{
  const board:StaffBoard={date:"2026-12-26",observed_at:"2026-12-26T12:00:00+03:00",people:[person],plans:[plan],attendance:[old],presence:[{session_id:old.session_id,employee_id:person.id,full_name:person.full_name,department:"Office",state:"inside",effective_opened_at:old.check_in_at,effective_last_event_at:old.last_event_at,last_recorded_at:old.last_recorded_at,has_unknown_times:false,review_required:true,planned:true}]};
  const daily=businessStaff(board,staffRows(board,[person]),context);
  expect(daily.missing.map(x=>x.plan.plan_key)).toEqual([plan.plan_key]);
  expect(daily.prior).toHaveLength(1);
 });
 it("keeps earlier Incomplete available for correction without inventing current presence",()=>{
  const incomplete={...old,state:"incomplete"};
  const current={...old,session_id:"new",state:"inside",plan_key:plan.plan_key,check_in_at:plan.starts_at,last_event_at:plan.starts_at,events:[{...old.events[0],occurred_at:plan.starts_at}]};
  const board:StaffBoard={date:"2026-12-26",observed_at:"2026-12-26T12:00:00+03:00",people:[person],plans:[plan],attendance:[incomplete,current],presence:[{session_id:"new",employee_id:person.id,full_name:person.full_name,department:"Office",state:"inside",effective_opened_at:plan.starts_at,effective_last_event_at:plan.starts_at,last_recorded_at:plan.starts_at,has_unknown_times:false,review_required:false,planned:true}]};
  const rows=staffRows(board,[person]);const daily=businessStaff(board,rows,context);
  expect(daily.missing).toHaveLength(0);
  const history=openShiftRows(daily.prior,context,true,rows);
  expect(history).toHaveLength(1);expect(history[0]).toMatchObject({id:"old",state:"incomplete",correctable:true});
  expect(history[0].row.presence).toBeUndefined();expect(history[0].row.latest?.check_out_at).toBeNull();
  expect(rows[0].presence?.session_id).toBe("new");
 });
 it("does not call an unplanned person absent",()=>{
  const board:StaffBoard={date:"2026-12-26",observed_at:"2026-12-26T12:00:00+03:00",people:[person],plans:[],attendance:[],presence:[]};
  expect(businessStaff(board,staffRows(board,[person]),context).missing).toEqual([]);
 });
});

it.each(["inside","away"] as const)("offers ARU check-in at 07:00 after %s without Rota",state=>{
 const board:StaffBoard={date:"2026-12-26",observed_at:"2026-12-26T06:59:59+03:00",people:[person],plans:[],attendance:[],
  presence:[{session_id:"old",employee_id:person.id,full_name:person.full_name,department:"Office",state,effective_opened_at:old.check_in_at,
   effective_last_event_at:old.last_event_at,last_recorded_at:old.last_recorded_at,has_unknown_times:false,review_required:true,planned:false}]};
 const eligible=(code="ARU",ctx=context)=>businessStaff(board,staffRows(board,[person]),ctx,code).restart.has("old");
 expect(eligible()).toBe(false);
 board.observed_at="2026-12-26T07:00:00+03:00";
 expect(eligible()).toBe(true);
 expect(eligible("DOD")).toBe(false);
 expect(eligible("ARU",{...context,sessions:[{...context.sessions[0],plan_snapshot:{ends_at:"2026-12-26T08:00:00+03:00"}}]})).toBe(false);
 board.presence[0].has_unknown_times=true;
 expect(eligible()).toBe(false);
});
