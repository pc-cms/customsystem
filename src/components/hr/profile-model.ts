import type { Employee } from "@/hooks/use-payroll";
import type { StaffBoard, StaffContext, StaffSession } from "../people/staff-desk";
import type { MatterSummary } from "../people/people-types";
import type { EffectivePerm } from "@/hooks/use-module-permissions";
import { breaks, type Session } from "./month";

export type LiveProfile = {
 board: StaffBoard | null;
 context: StaffContext | null;
 matters: MatterSummary[] | null;
};
export function profileAccess(admin:boolean, permissions?:EffectivePerm[]) {
 const allowed=(key:string,history=false)=>admin || !!permissions?.some(p=>p.module_key===key && p.can_view && (!history || p.day_horizon==="all"));
 return {
   live:allowed("staff_presence"), cases:allowed("disciplinary_cases",true),
   payroll:allowed("payroll",true), history:allowed("staff_master",true),
   issues:allowed("hr_warnings",true), pit:allowed("pit_rota",true), staff:allowed("staff_rota",true),
   tips:admin, notes:admin, tables:allowed("pit_breaklist",true)
 };
}
export type Access = ReturnType<typeof profileAccess>;
export const dayOf=(stamp:string)=>new Date(Date.parse(stamp)+10800000).toISOString().slice(0,10);
export const nextMonth=(m:string)=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7),1)).toISOString().slice(0,10);
export const showDate=(d?:string|null)=>d?new Date(d).toLocaleDateString("en-GB",{timeZone:"Africa/Dar_es_Salaam",day:"numeric",month:"short",year:"numeric"}):"—";
export function contractStatus(person:Employee,today:string) {
 const end=person.contract_end;
 if(!end||person.payroll_status!=="active")return "";
 return end<today?"Expired":end===today?"Ends today":Date.parse(end)-Date.parse(today)<=30*86400000?"Due soon":"";
}
export function staffSnapshot(live:LiveProfile|undefined,id:string){
 const at=live?.board;
 const presence=at?.presence.find(p=>p.employee_id===id);
 const plans=at?.plans.filter(p=>p.employee_id===id)??[];
 const records=at?.attendance?.filter(p=>p.employee_id===id)
   .sort((a,b)=>Date.parse(b.last_recorded_at)-Date.parse(a.last_recorded_at))??[];
 const latest=presence?records.find(r=>r.session_id===presence.session_id):records[0];
 const linked=latest?.plan_key?plans.filter(p=>p.plan_key===latest.plan_key):[];
 const plan=linked.length===1?linked[0]:undefined;
 const matters=live?.matters?.filter(m=>m.employee_id===id);
 const active=matters?.filter(m=>!["closed","cancelled"].includes(m.state)&&!m.referred);
 const corrections=live?.context?.proposals.filter(p=>p.employee_id===id);
 const employee=live?.context?.employees.find(e=>e.id===id);
 return {presence,plans,records,latest,plan,matters,active,corrections,employee};
}
export function clockFacts(s:StaffSession,plans:StaffBoard["plans"]){
 if(s.classification==="visit")return {seconds:0,late:null,breakTime:0};
 const slots=plans.filter(p=>!!s.plan_key && p.employee_id===s.employee_id && p.plan_key===s.plan_key);
 const start=Date.parse(s.check_in_at??""), end=Date.parse(s.check_out_at??"");
 const expected=Date.parse(slots.length===1?slots[0].starts_at??"":"");
 const valid=!s.has_unknown_times && Number.isFinite(start);
 const seconds=valid && s.state==="ended" && end>start?(end-start)/1000:null;
 const late=valid && Number.isFinite(expected)?Math.max(0,Math.floor((start-expected)/60000)):null;
 const events=s.events.map(e=>({...e,time:e.occurred_at}));
 const session:Session={id:s.session_id,employee_id:s.employee_id,day:"",shift:null,status:seconds==null?"open":"closed",seconds,events,start_at:s.check_in_at,end_at:s.check_out_at};
 return {seconds,late,breakTime:s.has_unknown_times?null:breaks(session)};
}

export function caseLinkTarget(cases:MatterSummary[],search:string){
 const params=new URLSearchParams(search);
 const employee=params.get("employee"),matter=params.get("matter");
 if(!employee||!matter)return;
 return cases.find(c=>c.employee_id===employee&&c.id===matter)?.id;
}
