import {useEffect,useState} from "react";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from "@/components/ui/dialog";
import {peopleRpc,eat} from "./people-api";
import {checkoutTimeFromShift,eatInputIso} from "./people-time";
import {correctionHint,correctionSequenceIssue,openShiftHint,type CorrectionHint} from "./staff-correction-hint";
import {reviewEligible} from "./staff-corrections-model";
import {usePeopleCommand} from "./use-people-command";
import {attendanceSource,STAFF_ACTIONS,type ManualChange,type StaffAction,type StaffContext,type StaffProposal} from "./staff-desk";

type Events=StaffContext["events"];
type Draft={operation:string;target:string;kind:StaffAction|"";time:string;unknown:boolean};
const blank=(kind:StaffAction|""=""):Draft=>({operation:"append_manual",target:"",kind,time:"",unknown:false});
const inputClass="w-full min-w-0 bg-background border rounded-md px-2 text-sm";
const field=inputClass+" h-10";
const compactField=inputClass+" h-8";
const when=(time?:string|null)=>time?eat(time):"Time unknown";

export function ChangeList({changes,events=[]}:{changes:ManualChange[];events?:Events}){
 return <ul className="text-sm space-y-1">{changes.map((c,i)=>{
  const event=events.find(e=>e.event_id===c.target_event_id);
  const label=c.old_kind?STAFF_ACTIONS[c.old_kind]+" · "+when(c.old_occurred_at):event?STAFF_ACTIONS[event.kind]+" · "+when(event.occurred_at):"Attendance event";
  return <li key={i}>{c.event_kind?STAFF_ACTIONS[c.event_kind]+" · "+when(c.occurred_at):
   c.operation==="void"?"Void "+label:label+" → "+when(c.occurred_at)}</li>;
 })}</ul>;
}

function RecordedEventSources({events}:{events:Events}){
 if(!events.length)return null;
 return <ul aria-label="Recorded attendance sources" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
  {events.map(event=><li key={event.event_id}>
   {STAFF_ACTIONS[event.kind]} · {when(event.occurred_at)} · {attendanceSource(event.method)}
  </li>)}
 </ul>;
}

function encode(d:Draft):ManualChange {
 return {operation:d.operation,...(d.operation==="append_manual"?{event_kind:d.kind||undefined}:{target_event_id:d.target}),
  ...(d.operation==="void"?{}:{occurred_at:d.unknown?null:eatInputIso(d.time)})};
}

const validate=(events:Events,changes:ManualChange[])=>correctionSequenceIssue(events,changes)?.detail||"";

const rejectionOptions=["Duplicate attendance","Not a worked shift","Incorrect employee or time","Supporting record is insufficient"] as const;
type Props={inline?:boolean;simpleReview?:boolean;hint?:CorrectionHint;missingCheckout?:boolean;missingCheckIn?:boolean;initialDecision?:"approve"|"reject";searchHistory?:boolean;initialEmployee?:string;initialSession?:string;context:StaffContext;casinoId:string;proposal?:StaffProposal;close:()=>void;saved:(approved?:boolean)=>Promise<void>};
export function StaffCorrectionEditor({inline,simpleReview,hint,missingCheckout,missingCheckIn,initialDecision,searchHistory,initialEmployee,initialSession,context,casinoId,proposal,close,saved}:Props){
 const [employee,setEmployee]=useState(proposal?.employee_id||initialEmployee||"");
 const [session,setSession]=useState(proposal?.session_id||initialSession||(proposal?"new":""));
 const [history,setHistory]=useState<{session:string;events:Events;fingerprint?:string}|null>(null);
 const [drafts,setDrafts]=useState<Draft[]>([blank(initialSession==="new"?"start":"")]);
 const [reason,setReason]=useState(""),[source,setSource]=useState(""),[confirmed,setConfirmed]=useState(false);
 const [rejection,setRejection]=useState("");
 const [decision,setDecision]=useState<"approve"|"reject"|null>(initialDecision??null);
 const cmd=usePeopleCommand(),setError=cmd.setError;
 const [term,search]=useState(""),[period,setPeriod]=useState("");
 const [older,loadRows]=useState<StaffContext["sessions"]|null>(null);
 const [unavailable,failed]=useState(false);
 useEffect(()=>{
  let live=true;
  failed(false);loadRows(null);
  if(period&&employee&&searchHistory){
   peopleRpc<{id:string;employee_id:string;name:string;start_at:string|null;shift:string;status:string}[]>("cms_staff_actual_month",{p_casino:casinoId,p_month:period+"-01"})
    .then(rows=>{if(live)loadRows(rows.filter(r=>r.employee_id===employee).map(r=>({id:r.id,employee_id:r.employee_id,state:r.status,full_name:r.name,projection:{effective_opened_at:r.start_at},plan_snapshot:{shift_code:r.shift}})))})
    .catch(()=>{if(live)failed(true)});
  }
  return ()=>{live=false};
 },[period,employee,casinoId,searchHistory]);
 const sessions=period?(older||[]):context.sessions.filter(s=>s.employee_id===employee);
 const events=session==="new"?[]:history?.session===session?history.events:null;
 const canReview=!!proposal&&reviewEligible(context,proposal)&&
  context.proposals.some(p=>p.id===proposal.id&&!p.review);
 const approve=decision==="approve";
 const directDecision=!!(inline&&initialDecision);
 const reviewReady=canReview&&decision&&(!approve||((confirmed||directDecision)&&events&&!validate(events,proposal.changes)));
 const checkoutDraft=drafts[0];
 const shiftAnchor=missingCheckout?events?.find(event=>event.occurred_at)?.occurred_at:undefined;
 const checkoutAt=missingCheckout&&checkoutDraft?checkoutTimeFromShift(shiftAnchor,checkoutDraft.time):null;
 const checkoutReady=!!events?.length&&!!checkoutAt;
 const checkInAt=missingCheckIn?Date.parse(eatInputIso(checkoutDraft.time)):NaN;
 const checkInPending=Number.isFinite(checkInAt)&&context.proposals.some(item=>!item.review&&item.employee_id===employee&&
  item.changes.some(change=>change.operation==="append_manual"&&change.event_kind==="start"&&
   !!change.occurred_at&&Date.parse(change.occurred_at)===checkInAt));
 const people=new Map(context.employees.map(e=>[e.id,e.label]));
 for(const s of context.sessions)if(!people.has(s.employee_id))people.set(s.employee_id,s.full_name);
 const employeeLabel=people.get(employee);
 useEffect(()=>{
  let live=true;
  setHistory(null);setError("");
  if(session&&session!=="new"){
   peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casinoId,p_session:session}).then(c=>{
    if(live)setHistory({session,events:c.events,fingerprint:c.fingerprint});
   }).catch(e=>{if(live)setError(e.message);});
  }
  return ()=>{live=false;};
 },[casinoId,session,setError]);
 function chooseSession(id:string){
  setSession(id);setDrafts([blank(id==="new"?"start":"")]);setReason("");setSource("");setError("");
 }
 function change(i:number,patch:Partial<Draft>){
  setDrafts(ds=>ds.map((d,j)=>i===j?{...d,...patch}:d));setError("");
 }
 async function save(explicitDecision=false){
  if(cmd.busy||!reason.trim())return;
  if(proposal){
   if(!reviewReady||(directDecision&&!explicitDecision))return;
   await cmd.command("cms_staff_correction_review",{p_proposal:proposal.id,p_approve:approve,
    p_confirmed_actual_record:approve&&(confirmed||explicitDecision),p_note:reason.trim()},saved);
   return;
  }
  if(!events||(!context.can_save_direct&&!missingCheckout&&session!=="new"&&!source.trim())||!employeeLabel||!session)return;
  if(missingCheckout&&!checkoutReady)return;
  if(missingCheckIn&&(!Number.isFinite(checkInAt)||checkInPending))return;
  if(session!=="new"&&!sessions.some(s=>s.id===session)){setError("The shift list has changed. Select a shift again.");return;}
  const changes:ManualChange[]=missingCheckout
   ?[{operation:"append_manual",event_kind:"end",occurred_at:checkoutAt}]
   :drafts.map(encode);
  const error=validate(events,changes);
  if(error){setError(error);return;}
  await cmd.command(context.can_save_direct?"cms_staff_correction_save":"cms_staff_correction_propose",{p_casino:casinoId,p_employee:employee,p_session:session==="new"?null:session,
   ...(context.can_save_direct?{p_fingerprint:history?.fingerprint??null}:{}),p_changes:changes,p_reason:reason.trim(),p_source_reference:(context.can_save_direct||missingCheckout||session==="new"?reason:source).trim()},saved);
 }
 const sessionContext=context.sessions.find(item=>item.id===proposal?.session_id);
 const localHint=proposal&&events?correctionHint(proposal,{
  events,state:sessionContext?.projection?.state||sessionContext?.state,
  openedAt:sessionContext?.projection?.effective_opened_at,
  scheduledStart:sessionContext?.plan_snapshot?.starts_at,scheduledEnd:sessionContext?.plan_snapshot?.ends_at,
  extra:sessionContext?.plan_snapshot?.work_kind==="extra",unlinked:sessionContext?.plan_snapshot===null,duplicate:hint?.label==="Duplicate request",
 }):hint;
 const displayedHint=localHint?.label==="Attendance correction"?hint||localHint:localHint;
 const invalidReview=displayedHint?.blockApproval?displayedHint.next:"";
 async function finishReview(approved:boolean){
  if(!proposal||!canReview||cmd.busy||(approved?(!events||!!invalidReview):!rejection))return;
  await cmd.command("cms_staff_correction_review",{
   p_proposal:proposal.id,p_approve:approved,p_confirmed_actual_record:approved,
   p_note:approved?"Approved after reviewing the supporting record.":rejection,
  },()=>saved(approved));
 }
 function submit(e:React.FormEvent){
  e.preventDefault();
  void save();
 }
 if(missingCheckIn)return <section aria-label="Correct check-in" className="rounded-md border bg-muted/20 p-2">
  <p className="mb-2 text-sm"><strong>Missing check-in</strong> · {employeeLabel||"Staff member"}</p>
  <form onSubmit={submit}>
   <fieldset disabled={cmd.busy} className="grid min-w-0 gap-2 text-sm sm:grid-cols-[minmax(12rem,1fr)_minmax(14rem,2fr)_auto] sm:items-end">
    <label className="block">Actual check-in (EAT)<input type="datetime-local" className={compactField} value={checkoutDraft.time}
     required onChange={e=>change(0,{time:e.target.value})}/></label>
    <label className="block">Reason and source<input className={compactField} required value={reason}
     placeholder="Example: Verified in the terminal log" onChange={e=>setReason(e.target.value)}/></label>
    <div className="flex flex-wrap items-center gap-2">
     <Button type="button" variant="ghost" size="compact" onClick={close}>Cancel</Button>
     <Button type="submit" size="compact" disabled={!employeeLabel||!reason.trim()||!Number.isFinite(checkInAt)||checkInPending}>{context.can_save_direct?"Save":"Submit correction"}</Button>
    </div>
    {checkInPending&&<p role="status" className="col-span-full text-muted-foreground">A correction for this check-in is already pending.</p>}
    {cmd.error&&<p role="alert" className="col-span-full text-destructive">{cmd.error}</p>}
   </fieldset>
  </form>
 </section>;
 if(missingCheckout)return <section aria-label="Correct check-out" className="rounded-md border bg-muted/20 p-2">
  <p className="mb-2 text-xs text-muted-foreground">{openShiftHint(shiftAnchor).next}</p>
  <form onSubmit={submit}>
   <fieldset disabled={cmd.busy} className="grid min-w-0 gap-2 text-sm sm:grid-cols-[minmax(10rem,1fr)_minmax(14rem,2fr)_auto] sm:items-start">
    <div>
     <label className="block">Check-out time (EAT)<input type="time" className={compactField} value={checkoutDraft.time}
      disabled={!!events&&!shiftAnchor} required onChange={e=>change(0,{time:e.target.value})}/></label>
     {checkoutAt&&<p className="mt-1 text-xs tabular-nums text-muted-foreground">{eat(checkoutAt)}</p>}
    </div>
    <label className="block">Reason<input className={compactField} required value={reason}
     placeholder="Reason and any source checked" onChange={e=>setReason(e.target.value)}/></label>
    <div className="flex flex-wrap items-center gap-2 sm:pt-4">
     <Button type="button" variant="ghost" size="compact" onClick={close}>Cancel</Button>
     <Button type="submit" size="compact" disabled={!checkoutReady||!reason.trim()||!employeeLabel}>{context.can_save_direct?"Save":"Submit correction"}</Button>
    </div>
    {!!events?.length&&<div className="col-span-full"><RecordedEventSources events={events}/></div>}
    {!events&&!cmd.error&&<p role="status" className="col-span-full text-xs text-muted-foreground">Loading recorded attendance…</p>}
    {events?.length===0&&<p role="alert" className="col-span-full text-destructive">No recorded check-in is available for this shift.</p>}
    {!!events?.length&&!shiftAnchor&&<p className="col-span-full text-xs text-muted-foreground">The shift date is missing. Find a dated check-in before correcting this shift.</p>}
    {cmd.error&&<p role="alert" className="col-span-full text-destructive">{cmd.error}</p>}
   </fieldset>
  </form>
 </section>;
 if(simpleReview&&proposal){
  return <section aria-label={approve?"Approve correction":"Reject correction"} className="space-y-2 rounded-md border bg-muted/20 p-2.5 text-sm">
   <div className="min-w-0 break-words">
    <p className="font-medium">{displayedHint?.label||"Attendance correction"} · {employeeLabel||"Staff member"}</p>
    <ChangeList changes={proposal.changes} events={events||[]}/>
    <p className="text-muted-foreground">{proposal.reason}</p>
    {proposal.source_reference!==proposal.reason&&<p className="text-xs text-muted-foreground">{proposal.source_reference}</p>}
   </div>
   {events&&<RecordedEventSources events={events}/>}
   {approve&&!events&&!cmd.error&&<p role="status" className="text-xs text-muted-foreground">Loading recorded attendance…</p>}
   {invalidReview&&<p className="text-xs text-muted-foreground">{invalidReview}</p>}
   {!canReview&&<p role="alert">This request is no longer available for a decision.</p>}
   <div className="flex flex-wrap items-center gap-2">
    {!approve&&<select aria-label="Rejection reason" className="min-w-0 max-w-full rounded-md border bg-background px-2 h-8"
     value={rejection} disabled={!canReview||cmd.busy} onChange={ev=>setRejection(ev.target.value)}>
     <option value="">Choose reason to reject</option>
     {rejectionOptions.map(note=><option key={note}>{note}</option>)}
    </select>}
    <Button type="button" size="compact" variant={approve?"default":"outline"}
     disabled={!canReview||cmd.busy||(approve?(!events||!!invalidReview):!rejection)}
     onClick={()=>void finishReview(approve)}>{approve?"Approve correction":"Reject correction"}</Button>
    <Button type="button" variant="ghost" size="compact" disabled={cmd.busy} onClick={close}>Cancel</Button>
   </div>
   {cmd.error&&<p role="alert" className="text-destructive">{cmd.error}</p>}
  </section>;
 }
 if(directDecision&&proposal)return <section aria-label={approve?"Approve correction":"Reject correction"} className="space-y-1.5 rounded-md border bg-muted/20 p-2 text-sm">
  {approve&&<div className="break-words">
   <ChangeList changes={proposal.changes} events={events||[]}/>
   <p className="whitespace-pre-wrap">{proposal.reason}</p>
   {proposal.source_reference!==proposal.reason&&<p className="text-muted-foreground whitespace-pre-wrap">Reference · {proposal.source_reference}</p>}
   {events&&validate(events,proposal.changes)&&<p role="alert" className="text-destructive">This correction can no longer be approved.</p>}
  </div>}
  {events&&<RecordedEventSources events={events}/>}
  <div className="flex flex-wrap items-end gap-2">
   <label className="min-w-48 flex-1">Reason<input className={compactField} value={reason} disabled={cmd.busy} onChange={e=>setReason(e.target.value)}/></label>
   <Button type="button" variant="ghost" size="compact" disabled={cmd.busy} onClick={close}>Cancel</Button>
   <Button type="button" size="compact" disabled={cmd.busy||!reason.trim()||!reviewReady} onClick={()=>void save(true)}>
    {approve?"Confirm source & approve":"Confirm rejection"}
   </Button>
  </div>
  {approve&&!events&&!cmd.error&&<p role="status" className="text-xs text-muted-foreground">Loading recorded attendance…</p>}
  {!canReview&&<p role="alert">A decision is no longer available for this request.</p>}
  {cmd.error&&<p role="alert" className="text-destructive">{cmd.error}</p>}
 </section>;
 const title=initialDecision==="approve"?"Approve correction":initialDecision==="reject"?"Reject correction":proposal?"Review correction":"New correction";
 const form=<form onSubmit={submit}><fieldset disabled={cmd.busy} className="min-w-0 space-y-3 text-sm">
    {proposal?<div className="font-medium">{employeeLabel||"Staff member"} · {eat(proposal.recorded_at)}</div>:<>
     {searchHistory&&<input className={field} type="search" placeholder="Search staff" aria-label="Search staff" value={term} onChange={e=>{search(e.target.value);setEmployee("");chooseSession("");loadRows(null)}}/>}
     <label className="block">Employee<select required className={field} value={employee} onChange={e=>{setEmployee(e.target.value);loadRows(null);chooseSession("");}}>
      <option value="">Select employee</option>
      {[...people].filter(([,name])=>name.toLowerCase().includes(term.trim().toLowerCase())).map(([id,label])=><option key={id} value={id}>{label}</option>)}
     </select></label>
     {searchHistory&&employee&&<label className="block">Search all shifts by month<input type="month" className={field} value={period} onChange={e=>{setPeriod(e.target.value);loadRows(null);chooseSession("")}}/></label>}
     {period&&employee&&<p role="status">{unavailable?"History unavailable for this month.":!older?"Loading shifts…":older.length+(older.length===1?" shift found":" shifts found")}</p>}
     {employee&&<label className="block">Shift<select required className={field} value={session} onChange={e=>chooseSession(e.target.value)}>
      <option value="">Select shift</option>
      {sessions.map(s=><option key={s.id} value={s.id}>{s.plan_snapshot?.shift_code||"Shift"} · {s.projection?.effective_opened_at?eat(s.projection.effective_opened_at):"Last recorded "+when(s.last_event_at)} · {s.projection?.state||s.state}</option>)}
      {!period&&context.employees.some(e=>e.id===employee)&&<option value="new">New shift · missing check-in</option>}
     </select></label>}
     {employee&&!period&&!initialEmployee&&context.sessions.length>=200&&<p className="text-xs text-muted-foreground">Recent shifts only. Open Attendance for older records. Do not recreate a missing older shift.</p>}
    </>}
    {session&&!events&&!cmd.error&&<p role="status">Loading events…</p>}
    {!!events?.length&&<div className="space-y-1"><p className="font-medium">Recorded attendance</p>
     {events.map((ev,i)=><div className="text-xs" key={ev.event_id}>{i+1}. {STAFF_ACTIONS[ev.kind]} · {when(ev.occurred_at)} · {attendanceSource(ev.method)}
      <span className="block text-muted-foreground">Recorded {eat(ev.recorded_at)}{ev.corrected?" · Corrected":""}</span></div>)}
    </div>}
    {inline&&proposal&&events?.length===0&&<p className="text-muted-foreground">No attendance events recorded for this shift.</p>}
    {proposal?<div className="space-y-2 rounded-md border p-3 break-words">
     <p className="font-medium">Proposed change</p>
     <ChangeList changes={proposal.changes} events={events||[]}/>
     <p>Reason · {proposal.reason}</p><p>Source · {proposal.source_reference}</p>
     {!canReview?<p role="alert">A decision is no longer available for this request.</p>:<>
      {events&&validate(events,proposal.changes)&&<p role="alert">Check the original events. This change can no longer be approved.</p>}
      {!initialDecision&&<div className="flex gap-2">{(["approve","reject"] as const).map(value=>
       <Button type="button" key={value} aria-pressed={decision===value} variant={decision===value?"default":"outline"}
        onClick={()=>{setDecision(value);setConfirmed(false);}}>{value==="approve"?"Approve":"Reject"}</Button>)}</div>}
      {approve&&<label className="flex gap-2 items-start"><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I checked the supporting record.</label>}
     </>}
    </div>:events&&<>
     {drafts.map((d,i)=><div key={i} className="border rounded-md p-3 space-y-2">
      <div className="flex items-center gap-2">
       {events.length?<select aria-label="Change" className={field} value={d.operation} onChange={e=>change(i,{...blank(),operation:e.target.value})}>
        <option value="append_manual">Add missing event</option>
        {!!events.length&&<><option value="change_time">Correct time</option><option value="void">Void event · keep original</option></>}
       </select>:<span className="font-medium">{i===0&&session==="new"?"Check-in":"Add missing event"}</span>}
       {drafts.length>1&&!(session==="new"&&i===0)&&<Button variant="ghost" size="sm" type="button" onClick={()=>setDrafts(ds=>ds.filter((_,j)=>i!==j))}>Remove</Button>}
      </div>
      {session==="new"&&i===0?null:d.operation==="append_manual"?<select required aria-label="Staff action" className={field} value={d.kind} onChange={e=>change(i,{kind:e.target.value as StaffAction})}>
       <option value="">Choose action</option>
       {Object.entries(STAFF_ACTIONS).filter(([k])=>session!=="new"||k!=="start").map(([k,label])=><option key={k} value={k}>{label}</option>)}
      </select>:<select aria-label="Recorded event" className={field} value={d.target} required onChange={e=>change(i,{target:e.target.value})}>
       <option value="">Select event</option>
       {events.map((ev,j)=><option key={ev.event_id} value={ev.event_id}>{j+1}. {STAFF_ACTIONS[ev.kind]} · {when(ev.occurred_at)}</option>)}
      </select>}
      {d.operation!=="void"&&<>
       <label className="block">Actual time (EAT)<input className={field} required={!d.unknown} disabled={d.unknown} type="datetime-local" value={d.time} onChange={e=>change(i,{time:e.target.value})}/></label>
       <label className="flex gap-2 items-center"><input type="checkbox" checked={d.unknown} onChange={e=>change(i,{unknown:e.target.checked,time:""})}/>Time unknown</label>
      </>}
     </div>)}
     <Button variant="outline" type="button" size="sm" disabled={drafts.length>=50} onClick={()=>setDrafts(ds=>[...ds,blank()])}>+ Add another event</Button>
    </>}
    {(events||proposal)&&<>
     <label className="block">{proposal?(inline?"Decision note":"Review note"):context.can_save_direct||session==="new"?"Reason and source":"Reason"}<input className={field} required value={reason} onChange={e=>setReason(e.target.value)}/></label>
     {!proposal&&!context.can_save_direct&&session!=="new"&&<label className="block">Supporting record<input className={field} placeholder="Signed log or other source reference" required value={source} onChange={e=>setSource(e.target.value)}/></label>}
    </>}
    {cmd.error&&<p role="alert" className="text-destructive">{cmd.error}</p>}
    <div className="flex flex-wrap gap-2 justify-end">
     <Button type="button" variant="outline" onClick={close}>Cancel</Button>
     <Button type="submit" disabled={!reason.trim()||(proposal?!reviewReady:!events||(!context.can_save_direct&&session!=="new"&&!source.trim())||!employeeLabel)}>
      {cmd.busy?"Saving…":!proposal?(context.can_save_direct?"Save":inline?"Submit correction":"Send for review"):decision==="reject"?"Confirm rejection":approve?"Confirm approval":"Choose a decision"}
     </Button>
    </div>
   </fieldset></form>;
 if(inline) return <section aria-label={title} className="max-w-2xl space-y-2 rounded-md border bg-muted/20 p-3">
  <h2 className="font-semibold">{title}</h2>
  {form}
 </section>;
 return <Dialog open onOpenChange={v=>{if(!v&&!cmd.busy)close();}}>
  <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
   <DialogHeader><DialogTitle>{title}</DialogTitle>
    <DialogDescription>{proposal?"Check the source and the proposed change before deciding.":context.can_save_direct?"Save the actual time and reason. Changes are recorded in the history.":"Attendance changes when an authorised user approves."}</DialogDescription>
   </DialogHeader>
   {form}
  </DialogContent>
 </Dialog>;
}
