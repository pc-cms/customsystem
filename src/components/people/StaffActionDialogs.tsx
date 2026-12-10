import {useRef,useState} from "react";
import {CreditCard,LogIn,LogOut,User,Search} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Badge} from "@/components/ui/badge";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {peopleRpc} from "./people-api";
import {usePeopleCommand} from "./use-people-command";
import {CONTROL} from "./people-types";
import {STAFF_ACTIONS,staffActions,personName,shiftHours,shiftPeriod,type StaffAction,type StaffCardMatch,type StaffPerson,type StaffPresence,type StaffPlan} from "./staff-desk";
function suggestedPlan(plans:StaffPlan[],now:string){return plans.find(p=>shiftPeriod(p,now)==="now")?.plan_key||plans.filter(p=>shiftPeriod(p,now)==="upcoming").sort((a,b)=>(a.starts_at||"").localeCompare(b.starts_at||""))[0]?.plan_key||"";}

export function StaffCardScan({casinoId,station,open,onClose,onSaved,onRegister}:{casinoId:string;station:string;open:boolean;onClose:()=>void;onSaved:()=>Promise<void>;onRegister?:(uid:string)=>void}){
 const [uid,setUid]=useState(""),[match,setMatch]=useState<StaffCardMatch|null>(null),[finding,setFinding]=useState(false),[error,setError]=useState(""),[plan,setPlan]=useState(""),[reason,setReason]=useState("");
 const lookupSerial=useRef(0),cmd=usePeopleCommand();
 async function find(e:React.FormEvent){
  e.preventDefault();if(finding||!uid.trim())return;const serial=++lookupSerial.current;setFinding(true);setError("");setMatch(null);
  try{const r=await peopleRpc<StaffCardMatch>("cms_staff_card_lookup",{p_casino:casinoId,p_uid:uid.trim()});if(serial!==lookupSerial.current)return;setMatch(r);setPlan(suggestedPlan(r.plans||[],r.observed_at||new Date().toISOString()));}
  catch(e){if(serial===lookupSerial.current)setError((e as Error).message);}
  finally{if(serial===lookupSerial.current)setFinding(false);}
 }
 function changeUid(value:string){lookupSerial.current++;setFinding(false);setUid(value);setMatch(null);setError("");}
 async function record(action:StaffAction){
  if(!match?.active||!station)return;
  const result=await cmd.command("cms_staff_presence_record",{p_casino:casinoId,p_uid:uid.trim(),p_kind:action,p_device:station,p_plan_key:action==="start"?plan||null:null,p_unplanned_reason:action==="start"&&!plan?reason.trim():null});
  if(result){onClose();await onSaved();}
 }
 return <Dialog open={open} onOpenChange={v=>{if(!v&&!cmd.busy)onClose();}}><DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Staff card check-in / out</DialogTitle><DialogDescription>Scan the card, check the person, then tap the action happening now.</DialogDescription></DialogHeader>
  <form onSubmit={find} className="flex gap-2"><Input autoFocus type="password" aria-label="Scan staff card" autoComplete="off" value={uid} maxLength={128} onChange={e=>changeUid(e.target.value)} placeholder="Scan staff card…" className="h-12 text-base"/><Button disabled={finding||cmd.busy||!uid.trim()} type="submit"><Search className="w-4 h-4 mr-2"/>{finding?"Finding…":"Find"}</Button></form>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{cmd.error&&<p role="alert" className="text-sm text-destructive">{cmd.error}</p>}
  {match&&!match.found&&<div className="cms-panel p-4"><p className="font-medium">Staff card not registered</p><p className="text-sm text-muted-foreground">Link it to an existing employee in Staff cards.</p>{onRegister&&<Button variant="outline" className="mt-3" onClick={()=>onRegister(uid.trim())}>Register this staff card</Button>}</div>}
  {match?.found&&match.employee&&<><div className="cms-panel p-4 flex gap-3 items-center"><div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center"><User className="w-6 h-6 text-primary"/></div><div className="flex-1 min-w-0"><p className="font-semibold truncate">{personName(match.employee.label)}</p><p className="text-sm text-muted-foreground">{match.employee.label.split(" · ").slice(1).join(" · ")}</p></div><Badge variant={match.active?"secondary":"destructive"}>{match.active?"Active card":"Revoked"}</Badge></div>
   {!match.active?<p role="alert">This card cannot record attendance. Ask a manager for a replacement.</p>:<div className="space-y-4">
    {!match.presence&&<><label className="grid gap-1 text-sm">Scheduled shift<select className={CONTROL} value={plan} onChange={e=>setPlan(e.target.value)}><option value="">Unplanned arrival</option>{match.plans?.map(p=><option key={p.plan_key} value={p.plan_key}>{p.shift_code+" · "+shiftHours(p)}</option>)}</select></label>{!plan&&<label className="grid gap-1 text-sm">Reason for unplanned arrival<Input required value={reason} onChange={e=>setReason(e.target.value)}/></label>}</>}
    <div className="grid grid-cols-2 gap-2">{staffActions(match.presence?.state).map(a=><Button key={a} disabled={cmd.busy||(a==="start"&&!plan&&!reason.trim())} onClick={()=>void record(a)} className="h-12" variant={a==="end"?"outline":"default"}>{a==="start"||a==="return"?<LogIn className="w-4 h-4 mr-2"/>:<LogOut className="w-4 h-4 mr-2"/>}{cmd.busy?"Recording…":STAFF_ACTIONS[a]+" now"}</Button>)}</div>
   </div>}
  </>}
 </DialogContent></Dialog>;
}

export function StaffManualEntry({casinoId,station,employee,presence,plans,onClose,onSaved}:{casinoId:string;station:string;employee:StaffPerson;presence?:StaffPresence;plans:StaffPlan[];onClose:()=>void;onSaved:()=>Promise<void>}){
 const [plan,setPlan]=useState(()=>suggestedPlan(plans,new Date().toISOString())),[reason,setReason]=useState(""),cmd=usePeopleCommand();
 async function record(action:StaffAction){
  const result=await cmd.command("cms_staff_manual_record",{p_casino:casinoId,p_employee:employee.id,p_kind:action,p_device:station,p_plan_key:action==="start"?plan||null:null,p_unplanned_reason:action==="start"&&!plan?reason.trim():null});
  if(result){onClose();await onSaved();}
 }
 return <Dialog open onOpenChange={v=>{if(!v&&!cmd.busy)onClose();}}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Staff check-in / out</DialogTitle><DialogDescription>Record the action you are observing now.</DialogDescription></DialogHeader>
  <div className="cms-panel p-4 flex gap-3 items-center"><div className="w-12 h-12 rounded-full bg-primary/10 grid place-items-center"><User className="w-6 h-6 text-primary"/></div><div className="min-w-0"><p className="font-semibold truncate">{personName(employee.label)}</p><p className="text-sm text-muted-foreground">{employee.label.split(" · ").slice(1).join(" · ")}</p></div></div>
  {cmd.error&&<p role="alert" className="text-sm text-destructive">{cmd.error}</p>}
  {!presence&&<><label className="grid gap-1 text-sm">Scheduled shift<select className={CONTROL} value={plan} onChange={e=>setPlan(e.target.value)}><option value="">Unplanned arrival</option>{plans.map(p=><option key={p.plan_key} value={p.plan_key}>{p.shift_code+" · "+shiftHours(p)}</option>)}</select></label>{!plan&&<label className="grid gap-1 text-sm">Reason for unplanned arrival<Input value={reason} onChange={e=>setReason(e.target.value)} placeholder="Why is this person attending outside the rota?"/></label>}</>}
  <div className="grid grid-cols-2 gap-2">{staffActions(presence?.state).map(a=><Button key={a} disabled={cmd.busy||(a==="start"&&!plan&&!reason.trim())} onClick={()=>void record(a)} className="h-12" variant={a==="end"?"outline":"default"}>{a==="start"||a==="return"?<LogIn className="w-4 h-4 mr-2"/>:<LogOut className="w-4 h-4 mr-2"/>}{cmd.busy?"Recording…":STAFF_ACTIONS[a]+" now"}</Button>)}</div>
  <p className="text-xs text-muted-foreground">For an earlier or incorrect record, use Attendance corrections. Existing events stay in the history.</p>
 </DialogContent></Dialog>;
}
