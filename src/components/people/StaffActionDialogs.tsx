import {isHrOperator} from "@/lib/hr-access";
import {useAuth} from "@/lib/auth-context";
import {StaffAttendanceManagement} from "./StaffAttendanceManagement";
import {displayDay} from "./staff-list-model";
import {attendanceSource} from "./staff-desk";
import {useEffect,useRef,useState} from "react";
import {CreditCard,LogIn,LogOut,Search,X,CheckCircle2} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Badge} from "@/components/ui/badge";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {getShiftColor} from "@/lib/shift-colors";
import {eatInputIso} from "./people-time";
import {peopleRpc,eat} from "./people-api";
import {usePeopleCommand} from "./use-people-command";
import {CONTROL} from "./people-types";
import {StaffPhoto} from "./StaffPhoto";
import {STAFF_ACTIONS,STAFF_STATUS,staffActions,personName,staffDepartment,shiftHours,suggestedPlan,type StaffAction,type StaffCardMatch,type StaffContext,type StaffRow,type StaffPlan} from "./staff-desk";

export function StaffCardScan({casinoId,onClose,onMatched,onRegister}:{casinoId:string;onClose:()=>void;onMatched:(match:StaffCardMatch,uid:string)=>void;onRegister?:(uid:string)=>void}){
 const [uid,setUid]=useState(""),[finding,setFinding]=useState(false),[error,setError]=useState(""),[unknown,setUnknown]=useState(false);const serial=useRef(0);
 useEffect(()=>()=>{serial.current++;},[]);
 async function find(e:React.FormEvent){
  e.preventDefault();if(finding||!uid.trim())return;const ticket=++serial.current;setFinding(true);setError("");setUnknown(false);
  try{const match=await peopleRpc<StaffCardMatch>("cms_staff_card_lookup",{p_casino:casinoId,p_uid:uid.trim()});if(ticket!==serial.current)return;
   if(!match.found){setUnknown(true);return;}if(!match.active){setError("This staff card is revoked. Use manual confirmation or ask a manager for a replacement.");return;}
   onMatched(match,uid.trim());
  }catch(e){if(ticket===serial.current)setError((e as Error).message);}finally{if(ticket===serial.current)setFinding(false);}
 }
 return <Dialog open onOpenChange={v=>{if(!v)onClose();}}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>Find staff by card</DialogTitle><DialogDescription>Scanning opens the staff profile. Choose the check-in or check-out action there.</DialogDescription></DialogHeader>
  <form onSubmit={find} className="flex gap-2"><Input autoFocus type="password" aria-label="Scan staff card" autoComplete="off" maxLength={128} value={uid} onChange={e=>{serial.current++;setFinding(false);setUid(e.target.value);setUnknown(false);setError("");}} placeholder="Scan staff card…" className="h-12"/><Button type="submit" disabled={finding||!uid.trim()} className="h-12"><Search className="w-4 h-4 mr-2"/>{finding?"Finding…":"Find"}</Button></form>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {unknown&&<div className="space-y-3"><p className="text-sm">Staff card not registered.</p>{onRegister&&<Button variant="outline" onClick={()=>onRegister(uid.trim())}>Register this staff card</Button>}</div>}
 </DialogContent></Dialog>;
}

export function StaffCheckInProfile({casinoId,station,row,now,restartId,canRestart,requested,initialAction,cardEntry,onClose,onSaved,onBusyChange}:{casinoId:string;station:string;row:StaffRow;now:string;restartId?:string;canRestart?:boolean;requested?:StaffPlan;initialAction:StaffAction;cardEntry?:string;onClose:()=>void;onSaved:(action?:StaffAction,recordedAt?:string)=>Promise<void>;onBusyChange?:(busy:boolean)=>void}){
 const [action,setAction]=useState(initialAction),[plan,setPlan]=useState(()=>requested?requested.plan_key:row.sessions.some(s=>s.planned&&!s.plan_key)&&row.plans.length?"choose":suggestedPlan(row.plans,now)),[reason,setReason]=useState(""),[byCard,setByCard]=useState(!!cardEntry),[uid,setUid]=useState(cardEntry||""),[verified,setVerified]=useState(!!cardEntry),[finding,setFinding]=useState(false),[error,setError]=useState("");
 const {roles}=useAuth();
 const [departureReason,setDepartureReason]=useState("");
 const [actualTime,setActualTime]=useState(""),[actualReason,setActualReason]=useState("");
 const [contextFingerprint,setContextFingerprint]=useState<string>();
 useEffect(()=>{let active=true; if(isHrOperator(roles)&&row.presence?.session_id)peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casinoId,p_session:row.presence.session_id}).then(c=>{if(active)setContextFingerprint(c.fingerprint)}).catch(()=>{});return()=>{active=false}},[casinoId,row.presence?.session_id,roles.join(",")]);
 const originalSession=useRef(row.presence?.session_id);
 const picked=requested&&row.plans.find(p=>p.employee_id===row.person.id&&p.plan_key===requested.plan_key&&
  p.starts_at===requested.starts_at&&p.ends_at===requested.ends_at&&p.shift_code===requested.shift_code&&p.plan_date===requested.plan_date);
 const otherSession=requested&&row.presence&&row.latest?.plan_key!==requested.plan_key;
 const unavailable=restartId?(!canRestart||row.presence?.session_id!==restartId):requested&&(!picked||otherSession||originalSession.current!==row.presence?.session_id||
  (!row.presence&&row.sessions.some(s=>s.planned&&!s.plan_key)));
 const summary=requested?row.sessions.find(s=>s.plan_key===requested.plan_key):row.latest;
 const serial=useRef(0),input=useRef<HTMLInputElement>(null),cmd=usePeopleCommand();const actions=staffActions(restartId?undefined:row.presence?.state),validAction=!unavailable&&actions.includes(action)&&(action!=="start"||!plan||row.plans.some(p=>p.plan_key===plan)),status=STAFF_STATUS[row.status];
 useEffect(()=>()=>{serial.current++;},[]);
 useEffect(()=>{if(byCard&&!verified)input.current?.focus();},[byCard,verified]);
 useEffect(()=>{onBusyChange?.(cmd.busy||finding);},[cmd.busy,finding,onBusyChange]);
 useEffect(()=>()=>{onBusyChange?.(false);},[onBusyChange]);
 async function find(e:React.FormEvent){
  e.preventDefault();if(finding||!uid.trim())return;const ticket=++serial.current;setFinding(true);setError("");setVerified(false);
  try{const match=await peopleRpc<StaffCardMatch>("cms_staff_card_lookup",{p_casino:casinoId,p_uid:uid.trim()});if(ticket!==serial.current)return;
   if(!match.found||!match.active)throw Error("Use an active personal staff card, or switch to manual confirmation.");
   if(match.employee?.id!==row.person.id)throw Error("This card belongs to a different staff member. Scan this employee's card.");
   setVerified(true);input.current?.select();
  }catch(e){if(ticket===serial.current)setError((e as Error).message);}finally{if(ticket===serial.current)setFinding(false);}
 }
 async function record(){
  if(!validAction||(byCard&&!verified))return;
  if(isHrOperator(roles)&&action==="end"&&departureReason){
   const descriptions:Record<string,string>={illness:"Illness reported at check-out",authorised:"Authorised early departure",personal:"Personal reason for departure",other:"Other reason for departure"};
   const result=await cmd.command("cms_staff_departure_save",{
    p_casino:casinoId,p_employee:row.person.id,p_session:row.presence?.session_id,
    p_time:actualTime?eatInputIso(actualTime):null,p_reason:actualReason.trim()||descriptions[departureReason],
    p_departure_reason:departureReason,p_fingerprint:contextFingerprint??null,p_previous:summary?.note_id??null,
   });
   if(result)await onSaved();
   return;
  }
  if(isHrOperator(roles)&&action!=="start"&&actualTime){
   if(!actualReason.trim())return;
   const result=await cmd.command("cms_staff_correction_save",{
    p_casino:casinoId,p_employee:row.person.id,p_session:row.presence?.session_id,
    p_changes:[{operation:"append_manual",event_kind:action,occurred_at:eatInputIso(actualTime)}],
    p_reason:actualReason.trim(),p_source_reference:actualReason.trim(),
    p_fingerprint:contextFingerprint??null,
   });
   if(result)await onSaved();
   return;
  }
  const args={p_casino:casinoId,p_kind:action,p_device:station,p_plan_key:action==="start"?plan||null:null,p_unplanned_reason:action==="start"&&!plan?reason.trim():null};
  const r=await cmd.command<{recorded_at:string}>(byCard?"cms_staff_presence_record":"cms_staff_manual_record",byCard?{...args,p_uid:uid.trim()}:{...args,p_employee:row.person.id});
  if(r)await onSaved(action,r.recorded_at);
 }
 const busy=cmd.busy||finding;
 return <section className="cms-panel p-4 sm:p-5 space-y-4" aria-label="Staff check-in profile">
  <div className="flex items-center justify-between"><h3 className="text-sm font-medium text-muted-foreground">Staff profile</h3><Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>{requested?"Back to rota":"Back to staff list"}</Button></div>
  <div className="flex items-start gap-4"><div className="flex-1 min-w-0 space-y-2"><div className="flex items-center flex-wrap gap-2"><Badge variant="outline">{staffDepartment(row.person)}</Badge><Badge className={status.className}>{status.label}</Badge></div><h2 className="text-xl sm:text-2xl font-bold break-words">{personName(row.person.label)}</h2>{row.person.position&&<p className="text-sm text-muted-foreground">{row.person.position}</p>}<p className="text-xs text-muted-foreground">{row.person.has_card?"Personal staff card registered":"Manual confirmation available"}</p>
  </div><StaffPhoto person={row.person} large/></div>
   {restartId&&!unavailable&&<p role="status">A new check-in will leave the previous shift incomplete for review.</p>}
   {requested&&<div className="rounded-md border px-3 py-2 text-sm">Selected shift · {requested.shift_code} · {displayDay(requested.plan_date)} · {shiftHours(requested,true)} EAT</div>}
   {summary?.events.length>0&&<p className="text-xs text-muted-foreground">Last source · {attendanceSource(summary.events[summary.events.length-1].method)}</p>}
   <dl className="grid grid-cols-2 gap-3 pt-2 text-sm"><div><dt className="text-muted-foreground text-xs">Check-in</dt><dd className="font-medium tabular-nums">{summary?summary.check_in_at?eat(summary.check_in_at):"Actual time unknown":"Not recorded"}</dd></div><div><dt className="text-muted-foreground text-xs">Check-out</dt><dd className="font-medium tabular-nums">{summary?.state==="ended"?summary.check_out_at?eat(summary.check_out_at):"Actual time unknown":"Not recorded"}</dd></div></dl>
   {summary?.classification==="visit"&&<Badge variant="outline">Visit</Badge>}
   {summary?.departure_reason&&<p className="text-sm">Departure reason · {summary.departure_reason}{summary.departure_note?" · "+summary.departure_note:""}</p>}
   {!otherSession&&row.presence?.state==="away"&&<p className="text-sm text-amber-600 dark:text-amber-400">Temporary exit: {row.presence.effective_last_event_at?eat(row.presence.effective_last_event_at):"Actual time unknown"}</p>}

  {unavailable?<p role="alert" className="text-sm text-amber-500">{otherSession?"The open session is not linked to this shift. Use Today to manage it.":"This shift is completed, unavailable or cannot be matched safely. Check Today or Corrections."}</p>:<>
  {!requested&&action!=="start"&&row.plans.length>0&&<div className="flex flex-wrap gap-2 text-sm">{row.plans.map(p=><span key={p.plan_key} className="inline-flex items-center gap-2 border rounded-md px-2 py-1"><Badge className={getShiftColor(p.shift_code)}>{p.shift_code}</Badge><span>{shiftHours(p)}</span></span>)}</div>}
  {actions.length>1&&<div className="flex gap-2 flex-wrap" aria-label="Staff action">{actions.map(a=><Button key={a} variant={action===a?"default":"outline"} disabled={busy} onClick={()=>{setAction(a);setActualTime("");setActualReason("");setDepartureReason("");}}>{STAFF_ACTIONS[a]}</Button>)}</div>}
  {plan==="choose"&&action==="start"?<p className="text-sm text-muted-foreground">Select the scheduled shift or choose an unplanned arrival.</p>:!validAction&&<p role="alert" className="text-sm text-destructive">Attendance changed. Close and reopen this profile before confirming.</p>}
  {!requested&&action==="start"&&<><label className="grid gap-1 text-sm max-w-lg">Scheduled shift<select className={CONTROL} value={plan} disabled={busy} onChange={e=>setPlan(e.target.value)}>{plan==="choose"&&<option value="choose" disabled>Choose a shift</option>}<option value="">Unplanned arrival</option>{row.plans.map(p=><option key={p.plan_key} value={p.plan_key}>{p.shift_code+" · "+shiftHours(p)}</option>)}</select></label>{!plan&&<label className="grid gap-1 text-sm max-w-lg">Reason for unplanned arrival<Input value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>}</>}
  <div className="border-t pt-4 space-y-3"><p className="text-sm font-medium">Confirm {STAFF_ACTIONS[action].toLowerCase()} now</p><p className="text-xs text-muted-foreground">Confirm directly or use their staff card. Card confirmation is optional.</p>
   <div className="flex gap-2 flex-wrap"><Button variant={!byCard?"secondary":"outline"} size="sm" disabled={busy} onClick={()=>{setByCard(false);setError("");}}>Manual confirmation</Button><Button variant={byCard?"secondary":"outline"} size="sm" disabled={busy} onClick={()=>setByCard(true)}><CreditCard className="w-4 h-4 mr-2"/>Use staff card</Button></div>
   {byCard&&<form onSubmit={find} className="flex gap-2 max-w-lg"><Input ref={input} type="password" autoComplete="off" aria-label="Confirm with staff card" placeholder="Scan this employee's card…" maxLength={128} disabled={cmd.busy} value={uid} onChange={e=>{serial.current++;setFinding(false);setUid(e.target.value);setVerified(false);setError("");}} className="h-12"/><Button type="submit" variant="outline" disabled={busy||!uid.trim()} className="h-12">{finding?"Checking…":"Check card"}</Button></form>}
   {byCard&&verified&&<p role="status" className="text-sm text-emerald-600 dark:text-emerald-400 flex items-center gap-2"><CheckCircle2 className="w-4 h-4"/>Staff card matched</p>}
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{cmd.error&&<p role="alert" className="text-sm text-destructive">{cmd.error}</p>}
   {isHrOperator(roles)&&action!=="start"&&<div className="grid gap-2 text-sm">
    {action==="end"&&<label>Departure reason<select className={CONTROL} value={departureReason} disabled={busy} onChange={e=>setDepartureReason(e.target.value)}>
     <option value="">Not specified</option><option value="illness">Illness</option><option value="authorised">Authorised departure</option><option value="personal">Personal reason</option><option value="other">Other</option>
    </select></label>}
    <label>Actual time (EAT)<Input type="datetime-local" value={actualTime} disabled={busy} onChange={e=>setActualTime(e.target.value)}/></label>
    <p className="text-xs text-muted-foreground">Leave empty to record the current time.</p>
    {(actualTime||departureReason==="other")&&<label>Reason and source<Input value={actualReason} disabled={busy} onChange={e=>setActualReason(e.target.value)}/></label>}
   </div>}
   <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-between pt-2"><Button variant="outline" className="h-12 sm:min-w-32" disabled={busy} onClick={onClose}><X className="w-4 h-4 mr-2"/>Cancel</Button><Button className="h-12 sm:min-w-56" disabled={busy||!validAction||((!!actualTime&&!departureReason||departureReason==="other")&&!actualReason.trim()||((!!actualTime||!!departureReason)&&action!=="start"&&!contextFingerprint))||row.person.active===false||(action==="start"&&!plan&&!reason.trim())||(byCard&&!verified)} onClick={()=>void record()}>{action==="start"||action==="return"?<LogIn className="w-4 h-4 mr-2"/>:<LogOut className="w-4 h-4 mr-2"/>}{cmd.busy?"Recording…":"Confirm "+STAFF_ACTIONS[action]}</Button></div>
   <p className="text-xs text-muted-foreground">The actual entry or exit time is saved when confirmed. Use Edit attendance time for an earlier or incorrect time.</p>
  </div>
  </>}
  {isHrOperator(roles)&&<StaffAttendanceManagement casinoId={casinoId} row={row} saved={async()=>{await onSaved();}}/>}
  {row.sessions.length>0&&<details className="border-t pt-3"><summary className="text-sm font-medium cursor-pointer">Today's entry / exit history</summary><div className="mt-3 space-y-3">{row.sessions.map(session=><ol key={session.session_id} className="border rounded-md divide-y">{session.events.map((event,i)=><li key={i} className="flex flex-wrap gap-2 justify-between p-3 text-sm"><span>{STAFF_ACTIONS[event.kind]}</span><span className="font-mono text-xs">{event.occurred_at?eat(event.occurred_at):"Actual time unknown"}</span><span className="text-xs text-muted-foreground">{attendanceSource(event.method)}{event.corrected?" · Corrected with review":""}</span></li>)}</ol>)}</div></details>}
 </section>;
}
