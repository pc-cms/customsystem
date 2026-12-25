import type { StaffAction, StaffPlan } from "../people/staff-desk";
import type { MonthlyAttendanceRow } from "@/hooks/use-attendance-monthly";

export type Session = {
 id:string;plan_key?:string|null;employee_id:string;day:string;shift:string|null;start_at:string|null;end_at:string|null;
 status:"closed"|"open"|"review"|"visit";classification?:"work"|"visit";departure_reason?:string|null;departure_note?:string|null;seconds:number|null;
 events:{kind:StaffAction;time:string|null;method:string;corrected:boolean}[];
};
export type Leave = {id:string;employee_id:string;first_day:string;last_day:string;kind:string;days:number;
 requester:string;log:{actor:string;action:string;reason:string;at_time:string}[]};
export type Balance={earned:number;used:number;sold:number;approved:number};
export const available=(b:Balance)=>b.earned-b.used-b.sold-b.approved;
export type Month = {balances?:Record<string,Balance>;from_day:string;plans:StaffPlan[];actual:Session[];leave:Leave[]};
export type Day = {source:MonthlyAttendanceRow;slots:StaffPlan[];shifts:Session[];leave?:Leave};
export const todayEAT=()=>new Date(Date.now()+10800000).toISOString().slice(0,10);
export const duration=(seconds:number|null)=>{
 if(seconds==null||!Number.isFinite(seconds))return "—";
 const m=Math.floor(Math.abs(seconds)/60);
 return (seconds<0?"−":"")+Math.floor(m/60)+":"+String(m%60).padStart(2,"0");
};
export function breaks(s:Session){
 let total=0;
 for(const [i,e] of s.events.entries()){
  if(e.kind!=="temporary_exit")continue;
  const next=s.events[i+1];
  if(!e.time||!next?.time||!["return","end"].includes(next.kind))return null;
  const dt=Date.parse(next.time)-Date.parse(e.time);
  if(!Number.isFinite(dt)||dt<0)return null;
  total+=dt/1000;
 }
 return total;
}
export function timing(s:Session,slots:StaffPlan[]){
 const matched=slots.filter(p=>s.plan_key?p.plan_key===s.plan_key:s.plan_key===undefined&&slots.length===1&&s.shift===p.shift_code);
 const p=matched.length===1?matched[0]:undefined;
 if(!p?.starts_at||!p.ends_at||s.status==="review"||s.status==="visit"||!s.start_at)return {late:null,early:null};
 return {late:Math.max(0,(Date.parse(s.start_at)-Date.parse(p.starts_at))/1000),
  early:s.status==="closed"&&s.end_at?Math.max(0,(Date.parse(p.ends_at)-Date.parse(s.end_at))/1000):null};
}
export function daily(d:Day){
 const recorded=d.shifts.length>0;
 const issue=d.shifts.some(s=>s.status==="review"||s.status==="closed"&&!(Number(s.seconds)>0));
 const open=d.shifts.some(s=>s.status==="open");
 const seconds=d.shifts.reduce((n,s)=>n+(s.status==="closed"?s.seconds||0:0),0);
 const actual=recorded&&!issue&&!open?seconds:null;
 const plan=d.slots.some(s=>!s.starts_at||!s.ends_at||!(Date.parse(s.ends_at)>Date.parse(s.starts_at)))?null:
 d.slots.reduce((n,s)=>n+(Date.parse(s.ends_at!)-Date.parse(s.starts_at!))/1000,0);
 const code=(d.source.raw_value||"").trim().toUpperCase();
 const label=issue?"Review":open?"Open":d.leave&&recorded?"Leave conflict":d.leave?d.leave.kind:recorded?
  (!d.slots.length?"Unplanned":d.slots.length!==d.shifts.length?"Check slots":"Closed"):
  plan==null?"Check plan":d.slots.length?(d.source.d<todayEAT()?"No check-in":"Expected"):"";
 const mismatched=recorded&&d.slots.length>0&&(d.shifts.length!==d.slots.length||d.shifts.some(s=>s.plan_key!==undefined&&(!s.plan_key||!d.slots.some(p=>p.plan_key===s.plan_key)))||new Set(d.shifts.map(s=>s.plan_key).filter(Boolean)).size<d.shifts.filter(s=>s.plan_key).length);
 const diff=actual!=null&&plan!=null&&!mismatched?actual-plan:null;
 const spans=d.shifts.map(s=>timing(s,d.slots));
 return {...d,plan,actual,diff,label:mismatched&&label==="Closed"?"Check slots":label,code,early:spans.some(t=>Number(t.early)>0),late:spans.some(t=>Number(t.late)>0)||/^(?:\d+(?:\.\d+)?)?L$/.test(code),
  sick:/^(?:\d+(?:\.\d+)?)?S$/.test(code),absent:code==="A",suspended:code==="SP"};
}
export function monthly(rows:MonthlyAttendanceRow[],month:Month,masterHours=false){
 const index=new Map<string,Day>();
 const byPerson=new Map<string,Day[]>();
 for(const source of rows){
  if(source.d<month.from_day)continue;
  const key=source.employee_id+":"+source.d;
  if(index.has(key))continue;
  const d:Day={source,slots:[],shifts:[]};
  index.set(key,d);
  if(!byPerson.has(source.employee_id))byPerson.set(source.employee_id,[]);
  byPerson.get(source.employee_id)!.push(d);
 }
 for(const s of month.plans)index.get(s.employee_id+":"+s.plan_date)?.slots.push(s);
 const seen=new Set<string>();
 for(const s of month.actual){
  if(!seen.has(s.id))index.get(s.employee_id+":"+s.day)?.shifts.push(s);
  seen.add(s.id);
 }
 for(const l of month.leave)if(l.log.at(-1)?.action==="Approved"){
  for(const d of byPerson.get(l.employee_id)||[])if(d.source.d>=l.first_day&&d.source.d<=l.last_day)d.leave=l;
 }
 return Array.from(byPerson,([id,list])=>{
  const days=list.map(day=>{
   const result=daily(day);
   if(!masterHours)return result;
   const actual=day.source.effective_hours>0?Math.round(day.source.effective_hours*3600):null;
   return {...result,actual,diff:actual!=null&&result.diff!=null&&result.plan!=null?actual-result.plan:null};
  }).sort((a,b)=>a.source.d.localeCompare(b.source.d));
  const matched=days.filter(d=>d.diff!=null);
  const count=(fn:(d:ReturnType<typeof daily>)=>boolean)=>days.filter(fn).length;
  const closed=days.flatMap(d=>d.shifts.filter(s=>s.status==="closed"&&Number(s.seconds)>0));
  const pauses=closed.map(breaks);
  return {id,name:list[0].source.full_name,department:list[0].source.department,days,
   plan:days.every(d=>d.plan!=null)?days.reduce((a,d)=>a+d.plan!,0):null,
   actual:masterHours?(days.some(d=>d.actual!=null)?days.reduce((n,d)=>n+(d.actual??0),0):null):
    closed.length?closed.reduce((n,s)=>n+s.seconds!,0):null,
   pause:closed.length&&pauses.every(t=>t!=null)?pauses.reduce<number>((a,b)=>a+b!,0):null,
   diff:matched.length?matched.reduce((a,d)=>a+d.diff!,0):null,late:count(d=>d.late),early:count(d=>d.early),sick:count(d=>d.sick),
   absent:count(d=>d.absent),suspended:count(d=>d.suspended),leave:count(d=>!!d.leave),
   check:count(d=>["Open","Review","Leave conflict","Check slots","Check plan","No check-in","Unplanned"].includes(d.label)),
   sheet:Math.round(days.reduce((n,d)=>n+Number(d.source.effective_hours||0),0)*3600)};
 });
}

/** Validate the entire file before the first per-cell write to the legacy sheet. */
export function checkSheetImport(sheet:MonthlyAttendanceRow[],input:{id:string;date:string;value:string}[]){
 const cells=new Map(sheet.map(r=>[r.employee_id+":"+r.d,r]));
 const seen=new Set<string>();
 for(const r of input){
  const key=r.id+":"+r.date;
  const c=cells.get(key);
  if(!c)return "A row is outside the current timesheet. Reload the file.";
  if(seen.has(key))return "Duplicate employee and date. Keep one value per day.";
  if(c.manual_hours!=null)return "A day has manual hours. Review it in the timesheet before importing.";
  if(!/^(?:A|SP|[SL]|\d+(?:\.\d+)?[SL]?)$/.test(r.value)||parseFloat(r.value)>24)return "Invalid timesheet code or hours outside 0–24.";
  seen.add(key);
 }
 return "";
}
