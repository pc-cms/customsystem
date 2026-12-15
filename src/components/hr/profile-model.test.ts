import {expect,it} from "vitest";
import type {MatterSummary} from "../people/people-types";
import {caseLinkTarget,clockFacts,staffSnapshot,profileAccess,nextMonth,contractStatus,dayOf} from "./profile-model";
import type {StaffSession, StaffPlan, StaffAction} from "../people/staff-desk";
import type {Employee} from "@/hooks/use-payroll";
import type {EffectivePerm} from "@/hooks/use-module-permissions";

const slot={employee_id:"a",plan_key:"night",starts_at:"2026-12-13T21:50:00+03:00"} as StaffPlan;
const times=["13T21:55","14T01:00","14T01:20","14T06:05"].map(d=>"2026-12-"+d+":00+03:00");
const night={session_id:"1",employee_id:"a",plan_key:"night",state:"ended",check_in_at:times[0],check_out_at:times[3],
 events:(["start","temporary_exit","return","end"] as StaffAction[]).map((kind,i)=>({kind,occurred_at:times[i],recorded_at:times[i],method:i?"card":"manual",corrected:false})),
 has_unknown_times:false,last_recorded_at:times[3]} as StaffSession;
const second={...night,plan_key:"pm",session_id:"2",check_in_at:"2026-12-14T14:00:00+03:00",check_out_at:"2026-12-14T15:30:00+03:00",events:[],last_recorded_at:"2026-12-14T12:30:00Z"};
it("keeps consecutive shifts separate, breaks outside the elapsed interval calculation",()=>{
 expect(clockFacts(night,[slot])).toEqual({seconds:29400,late:5,breakTime:1200});
 expect(clockFacts(second,[slot])).toEqual({seconds:5400,late:null,breakTime:0});
 expect(clockFacts({...night,state:"inside",check_out_at:null},[slot]).seconds).toBeNull();
 expect(clockFacts({...night,has_unknown_times:true},[slot]).seconds).toBeNull();
});
it("never guesses a late start from other staff, missing or duplicated plan keys",()=>{
 for(const plans of [[slot,slot],[{...slot,employee_id:"b"}],[]])expect(clockFacts(night,plans).late).toBeNull();
 expect(clockFacts({...night,plan_key:null},[]).late).toBeNull();
});
it("isolates desk records, including the second slot for one employee",()=>{
 const at=staffSnapshot({board:{plans:[slot],attendance:[night,{...second,employee_id:"b"},second],date:"2026-12-14",observed_at:times[3],presence:[]},context:null,matters:null},"a");
 expect(at.latest?.session_id).toBe("2");
 expect(at.records).toHaveLength(2);
 expect(at.plan).toBeUndefined();
});
it("does not infer payroll access or history from limited visibility",()=>{
 expect(profileAccess(false).payroll).toBe(false);
 expect(profileAccess(false,[{module_key:"payroll",can_view:true,day_horizon:"today"} as EffectivePerm]).payroll).toBe(false);
 expect(profileAccess(false,[{module_key:"staff_master",can_view:true,day_horizon:"all"} as EffectivePerm]).cases).toBe(false);
 expect(profileAccess(true).payroll).toBe(true);
});
it("handles EAT rollover, month change and the last contract day",()=>{
 expect(dayOf("2026-12-31T21:00:00Z")).toBe("2027-01-01");
 expect(nextMonth("2026-12")).toBe("2027-01-01");
 expect(contractStatus({contract_end:"2026-12-15",payroll_status:"active"} as Employee,"2026-12-15")).toBe("Ends today");
});
it("requires an exact employee and matter pair already present in the authorised inbox",()=>{
 const allowed=[{id:"case1",employee_id:"p1"} as MatterSummary];
 expect(caseLinkTarget(allowed,"?employee=p1&matter=case1")).toBe("case1");
 expect(caseLinkTarget(allowed,"?employee=p2&matter=case1")).toBeUndefined();
 expect(caseLinkTarget(allowed,"?employee=p1&matter=case2")).toBeUndefined();
 expect(caseLinkTarget([],"?employee=p1&matter=case1")).toBeUndefined();
});
