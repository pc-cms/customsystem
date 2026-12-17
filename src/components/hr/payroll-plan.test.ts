import {expect,it} from "vitest";
import {payrollPlan} from "./payroll-plan";
import type {Day} from "./month";
const day=(value:string|null=null):Day=>({source:{employee_id:"synthetic",d:"2026-12-09",raw_value:value,effective_hours:0,manual_hours:null,is_holiday:true} as Day["source"],slots:[{plan_key:"n",employee_id:"synthetic",full_name:"Synthetic",department:"Office",plan_date:"2026-12-09",shift_code:"N",starts_at:"2026-12-09T19:00:00Z",ends_at:"2026-12-10T03:00:00Z"}],shifts:[]});
it("treats empty attendance as a planned night, never absent or proven holiday work",()=>{
 const p=payrollPlan([day()]);expect(p).toMatchObject({scheduled:1,proposedDays:1,proposedHours:8,absent:0,blankScheduled:1,night:1,holidayPlanned:1,holidayRecorded:0});
});
it("excludes explicit absence, keeps approved leave separate and flags work during leave",()=>{
 const a=day("A"),leave=day();leave.leave={kind:"Annual"} as Day["leave"];
 expect(payrollPlan([a,leave])).toMatchObject({proposedDays:0,absent:1,leave:1});
 leave.source.effective_hours=4;expect(payrollPlan([leave]).conflicts).toBe(1);
});
it("does not infer absence or off-day from missing Rota",()=>{
 const d=day();d.slots=[];expect(payrollPlan([d])).toMatchObject({proposedDays:0,absent:0,noPlan:1});
});
it("honours a manual zero or partial hours without altering the plan",()=>{
 const d=day();d.source.manual_hours=0;expect(payrollPlan([d]).proposedHours).toBe(0);
 d.source.manual_hours=3;expect(payrollPlan([d]).proposedHours).toBe(3);
 d.source.raw_value="A";expect(payrollPlan([d]).conflicts).toBe(1);
});
it("does not pay from broken or ambiguous night durations",()=>{
 const d=day();d.slots[0].ends_at=null;expect(payrollPlan([d])).toMatchObject({invalidPlans:1,proposedHours:null});
});

it.each(["Annual","Sick","Unpaid"])("keeps %s leave out of proposed worked days",kind=>{
 const d=day();d.leave={kind} as Day["leave"];expect(payrollPlan([d])).toMatchObject({proposedDays:0,leave:1,absent:0});
});
