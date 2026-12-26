import {STAFF_ACTIONS,personName,staffDepartment,type ManualChange,type StaffContext,type StaffProposal,type StaffRow} from "./staff-desk";
import {byText} from "./staff-list-model";

export type CorrectionStatus="Pending"|"Approved"|"Rejected";
// Filter values: the requested staff action for added events, otherwise the operation.
export const CORRECTION_TYPES:Record<string,string>={start:"Check-in",temporary_exit:"Temporary exit",return:"Return",
 end:"Check-out",change_time:"Correct time",void:"Void event"};
export const changeKey=(c:ManualChange)=>c.operation==="append_manual"?c.event_kind||"append_manual":c.operation;
export const changeLabel=(c:ManualChange)=>c.operation==="append_manual"?"Add "+(c.event_kind?STAFF_ACTIONS[c.event_kind]:"event"):
 CORRECTION_TYPES[c.operation]||c.operation.replace(/_/g," ");

export type CorrectionRow={id:string;proposal:StaffProposal;employee:string;department:string;submitted:number;
 changes:{key:string;label:string;time:string|null|undefined}[];actual:number|null;status:CorrectionStatus;
 reviewable:boolean};

// Keep the older server rule until the location returns the new decision capability.
export function reviewEligible(context:Pick<StaffContext,"actor_id"|"can_review"|"can_review_own">,p:StaffProposal){
 return context.can_review&&!p.review&&(context.can_review_own===true||p.actor_id!==context.actor_id);
}

export function correctionRows(context:StaffContext):CorrectionRow[]{
 const people=new Map(context.employees.map(e=>[e.id,e]));
 return context.proposals.map(p=>{
  const person=people.get(p.employee_id);
  const changes=p.changes.map(c=>({key:changeKey(c),label:changeLabel(c),time:c.operation==="void"?undefined:c.occurred_at??null}));
  const times=changes.map(c=>c.time?Date.parse(c.time):NaN).filter(Number.isFinite);
  const reviewable=reviewEligible(context,p);
  const status:CorrectionStatus=!p.review?"Pending":p.review.approved?"Approved":"Rejected";
  return {id:p.id,proposal:p,
   employee:person?person.full_name||personName(person.label):context.sessions.find(s=>s.employee_id===p.employee_id)?.full_name||"Staff member",
   department:person?staffDepartment(person):"",submitted:Date.parse(p.recorded_at)||0,changes,
   actual:times.length?Math.min(...times):null,status,reviewable};
 });
}

export type CorrectionFilter={term:string;department:string;status:string;type:string};
export function filterCorrections(rows:CorrectionRow[],f:CorrectionFilter){
 const term=f.term.trim().toLowerCase();
 const matchesStatus=(r:CorrectionRow)=>{
  if(f.status==="mine")return r.reviewable;
  if(f.status==="waiting")return r.status==="Pending"&&!r.reviewable;
  return !f.status||r.status===f.status;
 };
 return rows.filter(r=>(!f.department||r.department===f.department)&&matchesStatus(r)&&
  (!f.type||r.changes.some(c=>c.key===f.type))&&(!term||(r.employee+" "+r.department).toLowerCase().includes(term)));
}

// Missing values stay at the end in both directions.
function ordered<T>(rows:T[],value:(row:T)=>string|number|null,desc:boolean,tie:(a:T,b:T)=>number){
 return [...rows].sort((a,b)=>{
  const x=value(a),y=value(b);
  if(x==null||y==null)return Number(x==null)-Number(y==null)||tie(a,b);
  const delta=typeof x==="number"&&typeof y==="number"?x-y:byText(String(x),String(y));
  return (desc?-delta:delta)||tie(a,b);
 });
}

export const CORRECTION_SORTS=["employee","department","submitted","type","issue","actual","status"] as const;
export type CorrectionSort=typeof CORRECTION_SORTS[number];
const statusRank:Record<CorrectionStatus,number>={Pending:1,Approved:2,Rejected:3};
export function sortCorrections(rows:CorrectionRow[],key:CorrectionSort,desc:boolean,guidance?:ReadonlyMap<string,{label:string}>){
 const value=(r:CorrectionRow)=>key==="status"?(r.reviewable?0:statusRank[r.status]):key==="issue"?guidance?.get(r.id)?.label||null:key==="type"?r.changes[0]?.label||null:key==="employee"||key==="department"?r[key]||null:r[key];
 return ordered(rows,value,desc,(a,b)=>b.submitted-a.submitted||byText(a.id,b.id));
}

export type OpenShiftRow={id:string;row:StaffRow;employee:string;department:string;openedAt:string|null;opened:number|null;last:number|null;
 state:"inside"|"away"|"incomplete";correctable:boolean;checkoutRequested:boolean};
export function openShiftRows(prior:StaffRow[],context:StaffContext,canManage:boolean,allRows:StaffRow[]=[]):OpenShiftRow[]{
 const requested=new Set(context.proposals.filter(p=>!p.review&&p.changes.some(c=>c.operation==="append_manual"&&c.event_kind==="end")).map(p=>p.session_id));
 const active:OpenShiftRow[]=prior.filter(r=>r.presence).map(row=>{
  const p=row.presence!,openedAt=p.effective_opened_at??null;
  return {id:p.session_id,row,employee:row.person.full_name||personName(row.person.label),department:staffDepartment(row.person),
   openedAt,opened:openedAt?Date.parse(openedAt):null,last:p.effective_last_event_at?Date.parse(p.effective_last_event_at):null,state:p.state,
   checkoutRequested:requested.has(p.session_id),
   correctable:canManage&&context.sessions.some(s=>s.id===p.session_id&&s.employee_id===row.person.id)};
 });
 const incomplete:OpenShiftRow[]=allRows.flatMap(row=>row.sessions.filter(s=>s.state==="incomplete").map(s=>({
  id:s.session_id,row:{...row,presence:undefined,latest:{...s,rollover:context.sessions.find(item=>item.id===s.session_id)?.rollover},sessions:[s]},
  employee:row.person.full_name||personName(row.person.label),department:staffDepartment(row.person),
  openedAt:s.check_in_at,opened:s.check_in_at?Date.parse(s.check_in_at):null,last:s.last_event_at?Date.parse(s.last_event_at):null,
  state:"incomplete",checkoutRequested:requested.has(s.session_id),
  correctable:canManage&&context.sessions.some(item=>item.id===s.session_id&&item.employee_id===row.person.id),
 })));
 return [...active,...incomplete];
}
export const OPEN_SORTS=["employee","department","opened","last","status"] as const;
export type OpenSort=typeof OPEN_SORTS[number];
export function sortOpenShifts(rows:OpenShiftRow[],key:OpenSort,desc:boolean){
 const value=(r:OpenShiftRow)=>key==="status"?r.state:r[key]??null;
 return ordered(rows,value,desc,(a,b)=>byText(a.employee,b.employee)||byText(a.id,b.id));
}
