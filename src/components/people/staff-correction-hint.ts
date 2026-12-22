import {attendanceSource,STAFF_ACTIONS,type ManualChange,type StaffAction,type StaffEvent,type StaffProposal} from "./staff-desk";

type Evidence = {
 events?: (StaffEvent & {event_id?:string})[];
 state?: string;
 openedAt?: string | null;
 scheduledStart?: string | null;
 scheduledEnd?: string | null;
 extra?: boolean;
 unlinked?: boolean;
 duplicate?: boolean;
};
export type CorrectionHint = {label:string; evidence:string; next:string; blockApproval?:boolean};

const clock=new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Dar_es_Salaam",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
export const correctionTime=(value:string)=>clock.format(new Date(value));
const eat=(value:string)=>correctionTime(value)+" EAT";
const instant=(value?:string|null)=>value?Date.parse(value):NaN;
const hintSource=(event:StaffEvent)=>event.method==="hikvision"?"Hikvision":attendanceSource(event.method);
const recorded=(event:StaffEvent)=>`${STAFF_ACTIONS[event.kind]} ${event.occurred_at?eat(event.occurred_at):"time unknown"} · ${attendanceSource(event.method)}`;

export function openShiftHint(openedAt?:string|null, checkIn?:StaffEvent):CorrectionHint {
 return {
  label:"Missing check-out",
  evidence:checkIn?.occurred_at
   ?`Open since ${eat(checkIn.occurred_at)} · ${hintSource(checkIn)}`
   :openedAt?`Open since ${eat(openedAt)}`:"Shift is still open",
  next:"No check-out recorded. Verify the actual exit time.",
 };
}

export function hasUnverifiedTime(changes:ManualChange[]){
 return changes.some(change=>["append_manual","change_time"].includes(change.operation)&&!Number.isFinite(instant(change.occurred_at)));
}

// Apply edits in ledger order before appending any new events.
export function correctionSequenceIssue(events:(StaffEvent & {event_id?:string})[],changes:ManualChange[]){
 const edits=new Map<string,ManualChange>();
 for(const change of changes){
  if(!change.target_event_id)continue;
  if(edits.has(change.target_event_id))return {label:"Duplicate correction",detail:"The same attendance event is selected twice."};
  if(!events.some(event=>event.event_id===change.target_event_id))return {label:"Attendance changed",detail:"The selected event is no longer available."};
  edits.set(change.target_event_id,change);
 }
 const sequence=events.flatMap(event=>{
  const edit=event.event_id?edits.get(event.event_id):undefined;
  return edit?.operation==="void"?[]:[{event_kind:event.kind,occurred_at:edit?edit.occurred_at:event.occurred_at}];
 });
 let previous=-Infinity;
 let allowed:StaffAction[]=["start"];
 const seen=new Set<string>();
 for(const item of [...sequence,...changes.filter(change=>change.operation==="append_manual")]){
  const time=instant(item.occurred_at);
  if(Number.isFinite(time)){
   const key=`${item.event_kind}:${time}`;
   if(seen.has(key))return {label:"Duplicate attendance",detail:"The same event and time are already recorded."};
   seen.add(key);
  }
  if(!item.event_kind||!allowed.includes(item.event_kind)||time<previous||(item.occurred_at&&!Number.isFinite(time)))
   return {label:"Events out of order",detail:"Check the order and times of entries, exits and returns."};
  allowed=item.event_kind==="end"?[]:item.event_kind==="temporary_exit"?["return","end"]:["temporary_exit","end"];
  if(Number.isFinite(time))previous=time;
 }
 return null;
}

export function correctionHint(proposal:StaffProposal, input:Evidence = {}):CorrectionHint {
 const {events,state,openedAt,scheduledStart,scheduledEnd,extra,unlinked,duplicate}=input;
 const start=events?.find(event=>event.kind==="start");
 const end=events?.slice().reverse().find(event=>event.kind==="end");
 const open=state==="inside"||state==="away"||(!state&&!!start&&!end);
 const added=proposal.changes.filter(change=>change.operation==="append_manual");
 const addingStart=added.some(change=>change.event_kind==="start");
 const addingEnd=added.some(change=>change.event_kind==="end");
 const unknown=hasUnverifiedTime(proposal.changes);
 const evidence=start?recorded(start):"";
 const requireTime="Verify the actual time. If confirmed, reject this request and submit the verified time.";
 const decide="Check the supporting record before approving.";
 const replacement="Verify the source. Reject and submit a corrected request if needed.";
 const blocked=(hint:CorrectionHint)=>({...hint,blockApproval:!proposal.review});
 if(!proposal.review){
  if(duplicate)return blocked({label:"Duplicate request",evidence:"An earlier pending request has the same change.",next:"Reject this duplicate."});
  const canInspectTargets=!proposal.changes.some(change=>change.target_event_id)||events?.some(event=>"event_id" in event);
  const issue=events&&canInspectTargets&&correctionSequenceIssue(events,proposal.changes);
  if(issue)return blocked({label:issue.label,evidence:issue.detail+(evidence?` · ${evidence}`:""),next:replacement});
 }
 if(addingEnd&&(open||!end)){
  const hint=open?openShiftHint(openedAt,start)
   :{label:"Missing check-out",evidence:evidence||"Check-out was reported missing"};
  if(proposal.review)return {...hint,next:""};
  return unknown?blocked({...hint,next:open?"No check-out recorded. Verify exit time.":requireTime})
   :{...hint,next:open?"Verify the actual exit time.":decide};
 }
 if(addingStart&&!start){
  return {label:"Missing check-in",evidence:scheduledStart?`Scheduled start ${eat(scheduledStart)}`:"Check-in was reported missing",
   next:proposal.review?"":unknown?requireTime:decide,blockApproval:unknown&&!proposal.review};
 }
 const actualStart=instant(start?.occurred_at);
 const planStart=instant(scheduledStart);
 const direction=actualStart>planStart?"Late check-in":"Check-in differs from plan";
 if(start&&(extra||unlinked))return {
  label:extra?"Extra shift":"No linked Rota shift",evidence,
  next:proposal.review?"":unknown?requireTime:extra?"Verify the actual hours for this extra shift.":"Check Rota and verify the recorded hours.",
  blockApproval:unknown&&!proposal.review,
 };
 if(Number.isFinite(actualStart)&&Number.isFinite(planStart)&&actualStart!==planStart)
  return {label:direction,evidence:`${evidence} · Scheduled ${eat(scheduledStart!)}`,next:proposal.review?"":unknown?requireTime:decide,blockApproval:unknown&&!proposal.review};
 const actualEnd=instant(end?.occurred_at);
 const planEnd=instant(scheduledEnd);
 if(end&&Number.isFinite(actualEnd)&&Number.isFinite(planEnd)&&actualEnd!==planEnd)
  return {label:"Check-out differs from plan",evidence:`${recorded(end)} · Scheduled ${eat(scheduledEnd!)}`,next:proposal.review?"":unknown?requireTime:decide,blockApproval:unknown&&!proposal.review};
 const label=added.some(change=>change.event_kind==="temporary_exit")?"Missing temporary exit":
  added.some(change=>change.event_kind==="return")?"Missing return":
  proposal.changes.some(change=>change.operation==="void")?"Void attendance event":
  proposal.changes.some(change=>change.operation==="change_time")?"Correct recorded time":"Attendance correction";
 return {label,evidence,next:proposal.review?"":unknown?requireTime:decide,blockApproval:unknown&&!proposal.review};
}

export function duplicateCorrection(proposal:StaffProposal, proposals:StaffProposal[]){
 const signature=(item:StaffProposal)=>JSON.stringify(item.changes.map(change=>[
  change.operation,change.event_kind,change.target_event_id,Number.isFinite(instant(change.occurred_at))?instant(change.occurred_at):null,
 ]));
 return !proposal.review&&proposals.some(other=>!other.review&&other.id!==proposal.id&&
  other.employee_id===proposal.employee_id&&other.session_id===proposal.session_id&&
  (Date.parse(other.recorded_at)<Date.parse(proposal.recorded_at)||
   (other.recorded_at===proposal.recorded_at&&other.id<proposal.id))&&
  signature(other)===signature(proposal));
}
