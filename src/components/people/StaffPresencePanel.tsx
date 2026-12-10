import {useEffect,useRef,useState} from "react";
import {Search,User,CreditCard,CalendarDays,UserCheck,RefreshCw,Clock,ShieldCheck} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Badge} from "@/components/ui/badge";
import {Tabs,TabsContent,TabsList,TabsTrigger} from "@/components/ui/tabs";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {useAuth} from "@/lib/auth-context";
import {peopleRpc,eat} from "./people-api";
import {usePeopleCommand} from "./use-people-command";
import {StaffCardPanel} from "./StaffCardPanel";
import {StaffCorrectionPanel} from "./StaffCorrectionPanel";
import {StaffCardScan,StaffManualEntry} from "./StaffActionDialogs";
import {STAFF_ACTIONS,shiftPeriod,shiftHours,personName,staffDeskDevice,type StaffBoard,type StaffContext,type StaffPerson,type StaffProposal} from "./staff-desk";

export function StaffPresencePanel({casinoId}:{casinoId:string}){
 const {roles}=useAuth(),canManage=roles.some(r=>["manager","hr","super_admin"].includes(r));
 const [board,setBoard]=useState<StaffBoard|null>(null),[context,setContext]=useState<StaffContext|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[station,setStation]=useState(""),[query,setQuery]=useState(""),[department,setDepartment]=useState("all"),[tab,setTab]=useState("desk"),[rota,setRota]=useState("now"),[scan,setScan]=useState(false),[registrationUid,setRegistrationUid]=useState(""),[manual,setManual]=useState<StaffPerson|null>(null);
 const serial=useRef(0),live=useRef(true);
 useEffect(()=>{setStation(staffDeskDevice(casinoId));},[casinoId]);
 async function refresh(wasSaved=false){
  const ticket=++serial.current;
  try{const[b,c]=await Promise.all([peopleRpc<StaffBoard>("cms_staff_board_v2",{p_casino:casinoId}),peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casinoId,p_session:null})]);if(live.current&&ticket===serial.current){setBoard(b);setContext(c);setError("");}}
  catch(e){if(live.current&&ticket===serial.current){setBoard(null);setContext(null);setError(wasSaved?"Action recorded; staff desk could not be refreshed. Reload before recording another action.":(e as Error).message);}}
 }
 useEffect(()=>{live.current=true;void refresh();const timer=setInterval(()=>void refresh(),15000);return()=>{live.current=false;clearInterval(timer);};
 // The location key remounts this panel; pending requests are invalidated on cleanup.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[casinoId]);
 async function saved(){setNotice("Staff attendance updated.");await refresh(true);}
 const pending=context?.proposals.filter(p=>!p.review)||[],term=query.trim().toLocaleLowerCase();
 const people=context?.employees.filter(e=>e.label.toLocaleLowerCase().includes(term))||[];
 const departments=[...new Set(board?.plans.map(p=>p.department)||[])].sort();
 const present=board?.presence.filter(p=>(p.full_name+" "+p.department).toLocaleLowerCase().includes(term))||[];
 const plans=board?.plans.filter(p=>(p.full_name+" "+p.department+" "+p.shift_code).toLocaleLowerCase().includes(term)&&(department==="all"||p.department===department)&&(rota==="all"||shiftPeriod(p,board.observed_at)===rota))||[];

 function employee(id:string,label:string){setManual(context?.employees.find(e=>e.id===id)||{id,label});}
 return <section aria-label="Staff roster and presence" className="space-y-4">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Staff check-in / out</h2><p className="text-xs text-muted-foreground">EAT · Scheduled shifts and recorded attendance are separate.</p></div><div className="flex items-center gap-2"><Button variant="outline" size="icon" aria-label="Refresh staff desk" onClick={()=>void refresh()}><RefreshCw className="w-4 h-4"/></Button></div></div>
  {error&&<div role="alert" className="cms-panel p-4 text-sm text-destructive">{error}<Button variant="outline" className="ml-3" onClick={()=>void refresh()}>Retry</Button></div>}
  {notice&&<p role="status" className="text-sm text-primary">{notice}</p>}
  <Tabs value={tab} onValueChange={setTab}>
   <TabsList className="w-full justify-start overflow-x-auto h-auto flex-wrap gap-1">
    <TabsTrigger value="desk"><UserCheck className="w-4 h-4 mr-2"/>Check-in / out</TabsTrigger>
    <TabsTrigger value="rota"><CalendarDays className="w-4 h-4 mr-2"/>Today's rota</TabsTrigger>
    <TabsTrigger value="cards"><CreditCard className="w-4 h-4 mr-2"/>Staff cards</TabsTrigger>
    <TabsTrigger value="confirmations"><ShieldCheck className="w-4 h-4 mr-2"/>{canManage?"Corrections":"My corrections"}{pending.length>0&&<Badge className="ml-2" variant="secondary">{pending.length}</Badge>}</TabsTrigger>
   </TabsList>
   {!board&&!error&&<div className="cms-panel p-8 text-center text-sm text-muted-foreground">Loading staff desk…</div>}
   {board&&context&&<>
    <TabsContent value="desk" className="space-y-4">
     <div className="grid gap-3 sm:grid-cols-3">{[[String(board.presence.filter(p=>p.state==="inside").length),"Recorded in"],[String(board.presence.filter(p=>p.state==="away").length),"Temporarily out"],[String(pending.length),"Corrections pending"]].map(([n,label])=><div key={label} className="cms-panel p-4"><p className="text-2xl font-semibold tabular-nums">{n}</p><p className="text-xs text-muted-foreground mt-1">{label}</p></div>)}</div>
     <div className="flex flex-col sm:flex-row gap-2"><div className="relative flex-1"><Search className="absolute left-3 top-4 w-4 h-4 text-muted-foreground"/><Input aria-label="Search staff" placeholder="Search staff by name or department…" className="pl-10 h-12 text-base" value={query} onChange={e=>setQuery(e.target.value)}/></div><Button className="h-12 px-5" onClick={()=>setScan(true)}><CreditCard className="w-4 h-4 mr-2"/>Scan staff card</Button></div>
     {term?<div className="cms-panel divide-y divide-border max-h-[48vh] overflow-y-auto" aria-label="Staff search results">{people.slice(0,40).map(e=><button key={e.id} className="w-full flex gap-3 items-center p-3 text-left hover:bg-muted/50" onClick={()=>setManual(e)}><div className="w-10 h-10 rounded-full bg-muted grid place-items-center shrink-0"><User className="w-5 h-5"/></div><div className="min-w-0 flex-1"><p className="font-medium truncate">{personName(e.label)}</p><p className="text-xs text-muted-foreground truncate">{e.label.split(" · ").slice(1).join(" · ")}</p></div><span className="text-xs text-primary">Report attendance</span></button>)}{people.length===0&&<p className="p-6 text-center text-sm text-muted-foreground">No staff found. Check Staff Master if the employee is missing.</p>}{people.length>40&&<p className="p-3 text-xs text-muted-foreground">Type a more specific name to narrow the results.</p>}</div>:<>
      <div className="flex items-center justify-between"><h3 className="font-semibold">Recorded staff presence</h3><span className="text-xs text-muted-foreground">Updated {eat(board.observed_at)}</span></div>
      {present.length===0?<div className="cms-panel p-8 text-center text-muted-foreground"><UserCheck className="w-8 h-8 mx-auto mb-2"/><p>No open staff shifts recorded.</p><p className="text-xs mt-1">Scan a card or find a staff member to report their arrival.</p></div>:<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 max-h-[48vh] overflow-y-auto pr-1">{present.map(p=><button key={p.employee_id} onClick={()=>employee(p.employee_id,p.full_name+" · "+p.department)} className="cms-panel p-4 text-left hover:bg-muted/40"><div className="flex gap-3 items-center"><div className="w-10 h-10 rounded-full bg-primary/10 text-primary grid place-items-center shrink-0"><User className="w-5 h-5"/></div><div className="min-w-0 flex-1"><p className="font-medium truncate">{p.full_name}</p><p className="text-xs text-muted-foreground">{p.department}</p></div><Badge variant={p.state==="inside"?"secondary":"outline"}>{p.state==="inside"?"Recorded in":"Temporarily out"}</Badge></div><p className="text-xs text-muted-foreground mt-3">{p.effective_last_event_at?eat(p.effective_last_event_at):"Actual time unknown"}{!p.planned?" · Unplanned":""}</p>{p.review_required&&<p className="text-xs text-amber-500 mt-1">Open shift needs review</p>}</button>)}</div>}
      <Button variant="outline" onClick={()=>setTab("rota")}><CalendarDays className="w-4 h-4 mr-2"/>See who's scheduled today</Button>
     </>}
     <p className="text-xs text-muted-foreground">Card use and manual observations are recorded separately. Neither changes payroll.</p>
    </TabsContent>
    <TabsContent value="rota" className="space-y-3">
     <div className="flex flex-wrap gap-2 items-center"><div className="flex gap-1 flex-wrap">{[["now","Scheduled now"],["upcoming","Next shifts"],["earlier","Earlier"],["unknown","Hours missing"],["all","Full day"]].map(([value,label])=><Button key={value} size="sm" variant={rota===value?"default":"outline"} onClick={()=>setRota(value)}>{label}</Button>)}</div><select aria-label="Staff department" className="border rounded-md bg-background h-9 px-2 text-sm ml-auto" value={department} onChange={e=>setDepartment(e.target.value)}><option value="all">All departments</option>{departments.map(d=><option key={d}>{d}</option>)}</select></div>
     <Input aria-label="Search today's rota" placeholder="Search name, department or shift…" value={query} onChange={e=>setQuery(e.target.value)}/>
     <div className="flex justify-between items-center"><h3 className="font-semibold">Who is scheduled today</h3><Badge variant="outline">{plans.length} shift{plans.length===1?"":"s"}</Badge></div>
     <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 max-h-[55vh] overflow-y-auto pr-1" aria-label="Today's staff rota">{plans.map(p=>{const actual=board.presence.find(x=>x.employee_id===p.employee_id);return <button key={p.plan_key} className="cms-panel p-4 text-left hover:bg-muted/40" onClick={()=>employee(p.employee_id,p.full_name+" · "+p.department)}><div className="flex gap-3 items-start"><div className="w-10 h-10 rounded-full bg-muted grid place-items-center shrink-0"><User className="w-5 h-5"/></div><div className="flex-1 min-w-0"><p className="font-medium truncate">{p.full_name}</p><p className="text-xs text-muted-foreground">{p.department}</p></div><Badge variant="outline">{p.shift_code}</Badge></div><p className="flex items-center gap-1 text-sm mt-3"><Clock className="w-3.5 h-3.5 text-muted-foreground"/>{shiftHours(p)}</p><div className="mt-2 flex flex-wrap gap-2"><Badge variant={actual?"secondary":"outline"}>{actual?actual.state==="inside"?"Recorded in":"Temporarily out":"No open attendance"}</Badge>{p.plan_date!==board.date&&<span className="text-xs text-muted-foreground">Overnight from {p.plan_date}</span>}</div></button>;})}</div>
     {plans.length===0&&<div className="cms-panel p-6 text-sm text-muted-foreground text-center">No scheduled shifts in this view.</div>}
     <p className="text-xs text-muted-foreground">Rota is the plan. An employee is not marked present just because they are scheduled.</p>
    </TabsContent>
    <TabsContent value="cards">{canManage?<StaffCardPanel employees={context.employees} initialUid={registrationUid} onSaved={async()=>{setRegistrationUid("");await saved();}}/>:<div className="cms-panel p-6"><h3 className="font-semibold">Personal staff card registration</h3><p className="text-sm text-muted-foreground mt-2">A manager or HR links a card to the existing employee profile and revokes lost cards. Use your own Reception account for check-in / out.</p><Button className="mt-4" variant="outline" onClick={()=>setScan(true)}><CreditCard className="w-4 h-4 mr-2"/>Check a staff card</Button></div>}</TabsContent>
    <TabsContent value="confirmations"><StaffManualRequests context={context} casinoId={casinoId} onSaved={saved}/>{canManage&&<details className="mt-5"><summary className="cursor-pointer text-sm font-medium">Attendance history and corrections</summary><div className="mt-3"><StaffCorrectionPanel casinoId={casinoId}/></div></details>}</TabsContent>
   </>}
  </Tabs>
  {scan&&<StaffCardScan key={casinoId} casinoId={casinoId} station={station} open onClose={()=>setScan(false)} onSaved={saved} onRegister={canManage?(uid=>{setRegistrationUid(uid);setScan(false);setTab("cards");}):undefined}/>}
  {manual&&<StaffManualEntry key={manual.id} casinoId={casinoId} station={station} employee={manual} plans={board?.plans.filter(p=>p.employee_id===manual.id)||[]} presence={board?.presence.find(p=>p.employee_id===manual.id)} onClose={()=>setManual(null)} onSaved={saved}/>}
 </section>;
}

function StaffManualRequests({context,onSaved}:{context:StaffContext;casinoId:string;onSaved:()=>Promise<void>}){
 const [selected,setSelected]=useState<StaffProposal|null>(null),[approve,setApprove]=useState(true),[note,setNote]=useState(""),[confirmed,setConfirmed]=useState(false),cmd=usePeopleCommand();
 const pending=context.proposals.filter(p=>!p.review),recent=context.proposals.filter(p=>p.review).slice(0,10);
 function open(p:StaffProposal,value:boolean){setSelected(p);setApprove(value);setNote("");setConfirmed(false);}
 return <div className="space-y-3"><div><h3 className="font-semibold">Attendance correction reviews</h3><p className="text-sm text-muted-foreground">Changes to an existing attendance record need a different manager or HR to check the source.</p></div>
  {pending.length===0&&<div className="cms-panel p-6 text-center text-sm text-muted-foreground">No corrections awaiting confirmation.</div>}
  {pending.map(p=><div key={p.id} className="cms-panel p-4 space-y-2"><div className="flex justify-between gap-3"><h4 className="font-medium">{context.employees.find(e=>e.id===p.employee_id)?.label||"Staff member"}</h4><Badge variant="outline">Awaiting confirmation</Badge></div><p className="text-sm">{p.changes.map(c=>(c.event_kind?STAFF_ACTIONS[c.event_kind]:"Attendance correction")+" · "+(c.occurred_at?eat(c.occurred_at):"Actual time unknown")).join("; ")}</p><p className="text-xs text-muted-foreground">{p.reason} · reported {eat(p.recorded_at)}</p>
   {context.can_review&&(p.actor_id!==context.actor_id?<div className="flex gap-2"><Button size="sm" onClick={()=>open(p,true)}>Confirm actual record</Button><Button size="sm" variant="outline" onClick={()=>open(p,false)}>Reject report</Button></div>:<p className="text-xs text-muted-foreground">Another manager or HR must confirm your report.</p>)}
  </div>)}
  {recent.length>0&&<details><summary className="text-sm cursor-pointer">Recently reviewed ({recent.length})</summary><div className="mt-2 space-y-2">{recent.map(p=><div key={p.id} className="cms-panel p-3 text-sm"><Badge variant={p.review?.approved?"secondary":"outline"}>{p.review?.approved?"Confirmed":"Rejected"}</Badge><span className="ml-2">{context.employees.find(e=>e.id===p.employee_id)?.label||"Staff member"}</span><p className="text-xs text-muted-foreground mt-2">{p.review?.note}</p></div>)}</div></details>}
  <Dialog open={!!selected} onOpenChange={v=>{if(!v&&!cmd.busy)setSelected(null);}}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{approve?"Approve attendance correction":"Reject correction"}</DialogTitle><DialogDescription>{approve?"Check the actual source before confirming. Original card and manual records are kept.":"Explain why the reported action cannot be accepted."}</DialogDescription></DialogHeader>{cmd.error&&<p role="alert" className="text-sm text-destructive">{cmd.error}</p>}<form className="space-y-3" onSubmit={async e=>{e.preventDefault();if(!selected)return;const r=await cmd.command("cms_staff_correction_review",{p_proposal:selected.id,p_approve:approve,p_confirmed_actual_record:approve&&confirmed,p_note:note.trim()});if(r){setSelected(null);await onSaved();}}}><label className="grid gap-1 text-sm">Review notes<textarea className="border rounded-md bg-background p-3" required value={note} onChange={e=>setNote(e.target.value)}/></label>{approve&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-1" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I independently checked the actual supporting record.</label>}<Button disabled={cmd.busy||!note.trim()||(approve&&!confirmed)} className="w-full">{cmd.busy?"Saving…":approve?"Confirm attendance record":"Reject report"}</Button></form></DialogContent></Dialog>
 </div>;
}
