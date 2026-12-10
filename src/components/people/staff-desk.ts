export type StaffAction = "start" | "temporary_exit" | "return" | "end";
export const STAFF_ACTIONS: Record<StaffAction,string> = {start:"Check in",temporary_exit:"Temporary exit",return:"Return",end:"End shift"};
export type StaffPlan = {plan_key:string;employee_id:string;full_name:string;department:string;plan_date:string;shift_code:string;starts_at:string|null;ends_at:string|null};
export type StaffPresence = {session_id:string;employee_id:string;full_name:string;department:string;state:"inside"|"away";effective_last_event_at:string|null;last_recorded_at:string;has_unknown_times:boolean;review_required:boolean;planned:boolean};
export type StaffBoard = {date:string;observed_at:string;plans:StaffPlan[];presence:StaffPresence[]};
export type StaffPerson = {id:string;label:string};
export type ManualChange = {operation:string;event_kind?:StaffAction;occurred_at?:string|null};
export type StaffProposal = {id:string;actor_id:string;employee_id:string;session_id:string|null;recorded_at:string;reason:string;source_reference:string;changes:ManualChange[];review:{approved:boolean;note:string}|null};
export type StaffContext = {actor_id:string;can_review:boolean;employees:StaffPerson[];sessions:{id:string;employee_id:string;state:string;full_name:string}[];proposals:StaffProposal[];events:unknown[]};
export type StaffCardMatch = {found:boolean;active?:boolean;employee?:StaffPerson;plans?:StaffPlan[];presence?:StaffPresence|null;observed_at?:string};
export function shiftPeriod(p:StaffPlan,now:string):"now"|"upcoming"|"earlier"|"unknown" {
  if(!p.starts_at||!p.ends_at)return "unknown";
  const at=Date.parse(now);
  return Date.parse(p.starts_at)>at?"upcoming":Date.parse(p.ends_at)<=at?"earlier":"now";
}
export function staffActions(state?:string):StaffAction[] {
  return state==="inside"?["temporary_exit","end"]:state==="away"?["return","end"]:["start"];
}
export function staffClock(s:string|null|undefined):string {
  return s?new Date(s).toLocaleTimeString("en-GB",{timeZone:"Africa/Dar_es_Salaam",hour:"2-digit",minute:"2-digit"}):"Time unknown";
}
export function shiftHours(p:StaffPlan):string {
  if(!p.starts_at||!p.ends_at)return "Hours not configured";
  const day=(s:string)=>new Date(s).toLocaleDateString("en-CA",{timeZone:"Africa/Dar_es_Salaam"});
  return staffClock(p.starts_at)+" – "+staffClock(p.ends_at)+(day(p.starts_at)!==day(p.ends_at)?" (+1 day)":"");
}
export const personName=(label:string)=>label.split(" · ")[0];

export function staffDeskDevice(casinoId:string):string {
 try {const label=localStorage.getItem("cms.staff.station."+casinoId);if(label)return label.slice(0,64)+" (operator-declared)";let id=localStorage.getItem("cms.staff.browser-device");if(!id){id=crypto.randomUUID();localStorage.setItem("cms.staff.browser-device",id);}return "CMS browser "+id;}catch{return "CMS browser session "+crypto.randomUUID();}
}
