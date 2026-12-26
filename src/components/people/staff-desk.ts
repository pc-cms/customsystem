export type StaffRollover={recorded_at:string;occurred_at:string;previous_state:string;actor_id:string|null;actor_name:string;reason:string};
export type StaffAction = "start" | "temporary_exit" | "return" | "end";
export const STAFF_ACTIONS: Record<StaffAction,string> = {start:"Check-in",temporary_exit:"Temporary exit",return:"Return",end:"Check-out"};
export type StaffPlan = {plan_key:string;employee_id:string;full_name:string;department:string;plan_date:string;shift_code:string;starts_at:string|null;ends_at:string|null};
export type StaffPresence = {session_id:string;employee_id:string;full_name:string;department:string;state:"inside"|"away";effective_opened_at?:string|null;effective_last_event_at:string|null;last_recorded_at:string;has_unknown_times:boolean;review_required:boolean;planned:boolean};
export type StaffPerson = {id:string;label:string;employee_no?:string|null;full_name?:string;department?:string;position?:string;photo_url?:string|null;has_card?:boolean;active?:boolean};
export type StaffEvent = {kind:StaffAction;occurred_at:string|null;recorded_at:string;method:string;corrected:boolean};
export type StaffSession = {rollover?:StaffRollover|null;note_id?:string|null;classification?:"work"|"visit";departure_reason?:string|null;departure_note?:string|null;session_id:string;plan_key?:string|null;employee_id:string;state:string;recorded_opened_at:string;check_in_at:string|null;check_out_at:string|null;last_event_at:string|null;last_recorded_at:string;has_unknown_times:boolean;planned:boolean;events:StaffEvent[]};
export type StaffBoard = {date:string;observed_at:string;plans:StaffPlan[];presence:StaffPresence[];desk_version?:number;people?:StaffPerson[];attendance?:StaffSession[]};
export type ManualChange = {operation:string;old_occurred_at?:string|null;old_kind?:StaffAction;target_event_id?:string;event_kind?:StaffAction;occurred_at?:string|null};
export type StaffProposal = {id:string;actor_id:string;employee_id:string;session_id:string|null;recorded_at:string;actor_name?:string;reason:string;source_reference:string;changes:ManualChange[];review:{approved:boolean;note:string}|null};
export type StaffContext = {can_save_direct?:boolean;fingerprint?:string;actor_id:string;can_review:boolean;can_review_own?:boolean;employees:StaffPerson[];sessions:{rollover?:StaffRollover|null;id:string;employee_id:string;state:string;full_name:string;last_event_at?:string;projection?:{state?:string;effective_opened_at?:string|null;effective_last_event_at?:string|null;voided?:boolean};plan_snapshot?:{plan_key?:string;shift_code?:string;plan_date?:string;starts_at?:string|null;ends_at?:string|null;work_kind?:string}|null}[];proposals:StaffProposal[];events:(StaffEvent & {event_id:string})[]};
export type StaffCardMatch = {found:boolean;active?:boolean;employee?:StaffPerson;plans?:StaffPlan[];presence?:StaffPresence|null;observed_at?:string};
export type StaffStatus = "inside"|"away"|"out"|"expected"|"not_checked_in";
export const STAFF_STATUS:Record<StaffStatus,{label:string;className:string}>={
 inside:{label:"IN",className:"bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"},
 away:{label:"TEMP OUT",className:"bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30"},
 out:{label:"OUT",className:"bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30"},
 expected:{label:"EXPECTED",className:"bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30"},
 not_checked_in:{label:"NO CHECK-IN",className:"bg-muted text-muted-foreground border-border"}
};
export type StaffRow = {person:StaffPerson;plans:StaffPlan[];presence?:StaffPresence;sessions:StaffSession[];latest?:StaffSession;status:StaffStatus};
const order:Record<StaffStatus,number>={inside:0,away:1,expected:2,out:3,not_checked_in:4};

export function deskTime(row:StaffRow,date:string){
 if(row.presence){
  const away=row.status==="away";
  const at=away?row.presence.effective_last_event_at:row.presence.effective_opened_at;
  if(!at)return "Time unknown";
  return (away?"Away since ":"Since ")+staffTime(at,date);
 }
 if(row.status==="out")return "Out "+staffTime(row.latest?.check_out_at,date);
 return row.status==="expected"?"Planned "+staffTime(row.plans[0]?.starts_at,date):"Unscheduled";
}

export function staffRows(board:StaffBoard,employees:StaffPerson[]):StaffRow[]{
 const people=new Map(employees.map(e=>[e.id,e]));
 for(const e of board.people||[])people.set(e.id,{...people.get(e.id),...e});
 for(const e of [...board.plans,...board.presence])if(!people.has(e.employee_id))people.set(e.employee_id,{id:e.employee_id,label:e.full_name+" · "+e.department,full_name:e.full_name,department:e.department,active:false});
 return [...people.values()].map(person=>{
  const presence=board.presence.find(p=>p.employee_id===person.id);
  const time=(s:StaffSession)=>Date.parse(s.last_event_at||s.check_in_at||"")||0;
  const sessions=(board.attendance||[]).filter(s=>s.employee_id===person.id&&s.events.length>0).sort((a,b)=>time(b)-time(a));
  const latest=presence?sessions.find(s=>s.session_id===presence.session_id):sessions[0];
  const used=new Set(sessions.map(s=>s.plan_key).filter(Boolean));
  const plans=board.plans.filter(p=>p.employee_id===person.id&&!used.has(p.plan_key)&&
   (p.plan_date===board.date||shiftPeriod(p,board.observed_at)==="now"))
   .sort((a,b)=>(a.starts_at||"~").localeCompare(b.starts_at||"~"));
  const pending=plans.filter(p=>shiftPeriod(p,board.observed_at)!=="earlier");
  const status:StaffStatus=presence?.state||(latest?.state==="ended"?"out":pending.length?"expected":"not_checked_in");
  return {person,plans:presence?board.plans.filter(p=>p.employee_id===person.id):pending,presence,sessions,latest,status};
 }).sort((a,b)=>order[a.status]-order[b.status]||staffDepartment(a.person).localeCompare(staffDepartment(b.person))||personName(a.person.label).localeCompare(personName(b.person.label)));
}
export function shiftPeriod(p:StaffPlan,now:string):"now"|"upcoming"|"earlier"|"unknown" {
 if(!p.starts_at||!p.ends_at)return "unknown";
 const at=Date.parse(now);return Date.parse(p.starts_at)>at?"upcoming":Date.parse(p.ends_at)<=at?"earlier":"now";
}
export const primaryStaffAction=(state?:string):StaffAction=>state==="away"?"return":state==="inside"?"end":"start";
export function staffActions(state?:string):StaffAction[] {return state==="inside"?["temporary_exit","end"]:state==="away"?["return","end"]:["start"];}
export function staffClock(s:string|null|undefined):string {return s?new Date(s).toLocaleTimeString("en-GB",{timeZone:"Africa/Dar_es_Salaam",hour:"2-digit",minute:"2-digit"}):"Unknown";}
const eatZone="Africa/Dar_es_Salaam";
const localDate=new Intl.DateTimeFormat("sv-SE",{timeZone:eatZone,year:"numeric",month:"2-digit",day:"2-digit"});
const shortDate=new Intl.DateTimeFormat("en-GB",{timeZone:eatZone,day:"numeric",month:"short"});
const fullDate=new Intl.DateTimeFormat("en-GB",{timeZone:eatZone,day:"numeric",month:"short",year:"numeric"});
export function dayLabel(day:string,today:string) {
 if(day===today)return "";
 // Compare calendar dates from the server, irrespective of the operator's browser zone.
 if(Date.parse(today)-Date.parse(day)===86400000)return "Yesterday";
 return shortDate.format(new Date(day+"T12:00:00+03:00"));
}
export function fullTime(s:string|null|undefined) {
 return s?fullDate.format(new Date(s))+" · "+staffClock(s)+" EAT":undefined;
}
export function shiftHours(p:StaffPlan,compact=false):string {
 if(!p.starts_at||!p.ends_at)return "Hours not configured";
 const overnight=localDate.format(new Date(p.starts_at))!==localDate.format(new Date(p.ends_at));
 return staffClock(p.starts_at)+" – "+staffClock(p.ends_at)+(overnight?(compact?" +1":" (+1 day)"):"");
}
export function staffTime(s:string|null|undefined,date:string):string {
 if(!s)return "Unknown";
 const label=dayLabel(localDate.format(new Date(s)),date);
 return staffClock(s)+(label?" · "+label:"");
}
export const personName=(label:string)=>label.split(" · ")[0];
export const staffDepartment=(person:StaffPerson)=>person.department||person.label.split(" · ").slice(1).join(" · ");
export function suggestedPlan(plans:StaffPlan[],now:string){return plans.find(p=>shiftPeriod(p,now)==="now")?.plan_key||plans.filter(p=>shiftPeriod(p,now)==="upcoming").sort((a,b)=>(a.starts_at||"").localeCompare(b.starts_at||""))[0]?.plan_key||"";}
export function attendanceSource(method:string){
 switch(method){
  case "manual_observation": return "Manual confirmation";
  case "manual_confirmed_record": return "Reviewed manual record";
  case "rfid_unverified": return "Staff card";
  case "anviz": return "Anviz terminal";
  case "hikvision": return "Hikvision terminal";
  default: return "Source unknown";
 }
}
export function staffDeskDevice(casinoId:string):string {
 try {const label=localStorage.getItem("cms.staff.station."+casinoId);if(label)return label.slice(0,64)+" (operator-declared)";let id=localStorage.getItem("cms.staff.browser-device");if(!id){id=crypto.randomUUID();localStorage.setItem("cms.staff.browser-device",id);}return "CMS browser "+id;}catch{return "CMS browser session "+crypto.randomUUID();}
}
