import {useEffect,useRef,useState} from "react";
import {RefreshCw} from "lucide-react";
import {Button} from "@/components/ui/button";
import {StaffToolbar} from "./StaffToolbar";
import {CheckInList,RotaList} from "./StaffLists";
import {Badge} from "@/components/ui/badge";
import {Tabs,TabsContent,TabsList,TabsTrigger} from "@/components/ui/tabs";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {displayDay} from "./staff-list-model";
import {useAuth} from "@/lib/auth-context";
import {peopleRpc,eat} from "./people-api";
import {usePeopleCommand} from "./use-people-command";
import {StaffCardPanel} from "./StaffCardPanel";
import {StaffCorrectionPanel} from "./StaffCorrectionPanel";
import {StaffCardScan,StaffCheckInProfile} from "./StaffActionDialogs";
import {STAFF_ACTIONS,staffDeskDevice,staffDepartment,staffRows,staffClock,primaryStaffAction,type StaffBoard,type StaffContext,type StaffAction,type StaffRow,type StaffProposal} from "./staff-desk";

export function StaffPresencePanel({casinoId,standalone=false}:{casinoId:string;standalone?:boolean}){
 const {roles}=useAuth(),canManage=roles.some(r=>["manager","hr","super_admin"].includes(r));
 const [board,setBoard]=useState<StaffBoard|null>(null),[context,setContext]=useState<StaffContext|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[station,setStation]=useState(""),[tab,setTab]=useState("desk"),[scan,setScan]=useState(false),[profileBusy,setProfileBusy]=useState(false),[registrationUid,setRegistrationUid]=useState(""),[selected,setSelected]=useState<{id:string;action:StaffAction;cardEntry?:string}|null>(null);
 const serial=useRef(0),live=useRef(true);
 useEffect(()=>{setStation(staffDeskDevice(casinoId));},[casinoId]);
 async function refresh(wasSaved=false){
  const ticket=++serial.current;
  try{const[b,c]=await Promise.all([peopleRpc<StaffBoard>("cms_staff_checkin_desk",{p_casino:casinoId}),peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casinoId,p_session:null})]);
   if(b.desk_version!==2||!b.people||!b.attendance)throw Error("The staff check-in update is being installed. Reload when the update is available.");
   // The v2 desk has timestamps but the rota key is held in the correction context.
   // Join by both identifiers. Never match a shift by date or name.
   const keyed=new Map(c.sessions.map(s=>[s.id,s]));
   b.attendance=b.attendance.map(s=>{
    const match=keyed.get(s.session_id);
    return match&&match.employee_id===s.employee_id
     ?{...s,plan_key:match.plan_snapshot?.plan_key??null}
     :s;
   });
   if(live.current&&ticket===serial.current){setBoard(b);setContext(c);setError("");return b;}
  }catch(e){if(live.current&&ticket===serial.current){setBoard(null);setContext(null);setError(wasSaved?"Action recorded; staff list could not be refreshed. Reload before recording another action.":(e as Error).message);}}
  return null;
 }
 useEffect(()=>{live.current=true;void refresh();const timer=setInterval(()=>void refresh(),15000);return()=>{live.current=false;clearInterval(timer);};
 // Location keys remount the panel; response tickets reject stale refreshes.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[casinoId]);
 async function saved(action?:StaffAction,recordedAt?:string){setSelected(null);setNotice(action&&recordedAt?STAFF_ACTIONS[action]+" recorded · "+eat(recordedAt):"Staff attendance updated.");await refresh(true);}
 const rows=board&&context?staffRows(board,context.employees):[],selectedRow=selected?rows.find(r=>r.person.id===selected.id):undefined;
 const pending=context?.proposals.filter(p=>!p.review)||[];
 function open(row:StaffRow,action?:StaffAction,cardEntry?:string){setSelected({id:row.person.id,action:action||primaryStaffAction(row.presence?.state),cardEntry});setNotice("");}
 const Heading=standalone?"h1":"h2";
 return <section aria-label="Staff roster and presence" className="space-y-2">
  {error&&<div role="alert" className="cms-panel p-4 text-sm text-destructive">{error}<Button variant="outline" className="ml-3" onClick={()=>void refresh()}>Retry</Button></div>}
  {notice&&!error&&<p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}
  <Tabs value={tab} onValueChange={v=>{setTab(v);setSelected(null);setNotice("");}}>
   <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border pb-2">
    <Heading className="text-lg font-semibold tracking-tight shrink-0">Staff check-in</Heading>
    <TabsList className="flex order-2 w-full sm:order-none sm:w-auto h-auto flex-wrap justify-start gap-0.5 bg-transparent p-0 [&>button]:h-8 [&>button]:px-3 [&>button]:text-xs"><TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="desk">Today</TabsTrigger><TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="rota">Today's rota</TabsTrigger>{canManage&&<TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="cards">Staff cards</TabsTrigger>}<TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="confirmations">{canManage?"Corrections":"My corrections"}{pending.length>0&&<Badge className="ml-1 text-[10px] px-1.5 py-0" variant="secondary">{pending.length}</Badge>}</TabsTrigger></TabsList>
    <div className="order-1 sm:order-none ml-auto flex items-center gap-2">{board&&<time className="text-[11px] font-semibold text-foreground dark:text-white tabular-nums" title={"Updated "+eat(board.observed_at)}>{displayDay(board.date)} · {staffClock(board.observed_at)} EAT</time>}<Button variant="ghost" size="icon" className="h-8 w-8 text-foreground dark:text-white" aria-label="Refresh staff desk" onClick={()=>void refresh()}><RefreshCw stroke="currentColor" className="w-3.5 h-3.5"/></Button></div>
   </div>
   {!board&&!error&&<div className="cms-panel p-8 text-center text-sm text-muted-foreground">Loading staff check-in…</div>}
   {board&&context&&<>
    <CheckInList key={"desk-"+board.date} board={board} rows={rows} open={open} scan={()=>setScan(true)}/>
    <RotaList key={"rota-"+board.date} board={board} rows={rows} open={row=>{open(row);setTab("desk");}}/>
    <TabsContent value="cards">{canManage?<StaffCardPanel tableView employees={context.employees.map(p=>rows.find(r=>r.person.id===p.id)?.person||p)} initialUid={registrationUid} onSaved={async()=>{setRegistrationUid("");await refresh(true);}}/>:<div className="cms-panel p-5"><h3 className="font-semibold">Staff card registration</h3><p className="text-sm text-muted-foreground mt-2">A manager or HR registers or revokes personal staff cards. Check-in is available with manual confirmation.</p><Button variant="outline" className="mt-3" onClick={()=>setScan(true)}>Check a staff card</Button></div>}</TabsContent>
    <TabsContent value="confirmations"><StaffManualRequests context={context} casinoId={casinoId} onSaved={saved}/>{canManage&&<details className="mt-5"><summary className="cursor-pointer text-sm font-medium">Attendance history and corrections</summary><div className="mt-3"><StaffCorrectionPanel casinoId={casinoId}/></div></details>}</TabsContent>
   </>}
  </Tabs>
  <Dialog open={!!selected&&!!selectedRow} onOpenChange={v=>{if(!v&&!profileBusy)setSelected(null);}}><DialogContent className="inset-y-0 right-0 left-auto top-0 translate-x-0 translate-y-0 h-full w-full max-w-xl overflow-y-auto rounded-none p-0 [&>button]:hidden"><DialogHeader className="sr-only"><DialogTitle>Confirm staff attendance</DialogTitle><DialogDescription>Review the selected employee and confirm the explicit action. The staff list remains behind this panel.</DialogDescription></DialogHeader>{selectedRow&&selected&&<StaffCheckInProfile key={selected.id+":"+(selected.cardEntry||"manual")} casinoId={casinoId} station={station} row={selectedRow} now={board!.observed_at} initialAction={selected.action} cardEntry={selected.cardEntry} onClose={()=>setSelected(null)} onSaved={saved} onBusyChange={setProfileBusy}/>}</DialogContent></Dialog>
  {scan&&<StaffCardScan casinoId={casinoId} onClose={()=>setScan(false)} onMatched={async(match,uid)=>{setScan(false);const fresh=await refresh();if(fresh&&match.employee){setSelected({id:match.employee.id,action:primaryStaffAction(fresh.presence.find(p=>p.employee_id===match.employee!.id)?.state),cardEntry:uid});setTab("desk");setNotice("");}}} onRegister={canManage?(uid=>{setRegistrationUid(uid);setScan(false);setTab("cards");}):undefined}/>}
 </section>;
}

function StaffManualRequests({context,onSaved}:{context:StaffContext;casinoId:string;onSaved:()=>Promise<void>}){
 const [selected,setSelected]=useState<StaffProposal|null>(null),[approve,setApprove]=useState(true),[note,setNote]=useState(""),[confirmed,setConfirmed]=useState(false),cmd=usePeopleCommand();
 const [query,setQuery]=useState(""),[department,setDepartment]=useState("");
 const employees=new Map(context.employees.map(e=>[e.id,e]));
 const term=query.trim().toLowerCase();
 const proposals=context.proposals.filter(p=>{
  const person=employees.get(p.employee_id);
  if(!person)return !department&&!term;
  const dept=staffDepartment(person);
  return (!department||dept===department)&&[person.label,dept,person.position||""].some(v=>v.toLowerCase().includes(term));
 });
 const pending=proposals.filter(p=>!p.review),recent=proposals.filter(p=>p.review).slice(0,10);
 function open(p:StaffProposal,value:boolean){setSelected(p);setApprove(value);setNote("");setConfirmed(false);}
 return <div className="space-y-2">
  <StaffToolbar query={query} setQuery={setQuery} department={department} setDepartment={setDepartment}
   departments={context.employees.map(staffDepartment)}/>
  {pending.length===0&&<div className="cms-panel p-6 text-center text-sm text-muted-foreground">{term||department?"No pending corrections match these filters.":"No corrections awaiting confirmation."}</div>}
  {pending.map(p=><div key={p.id} className="cms-panel p-4 space-y-2"><div className="flex justify-between gap-3"><h4 className="font-medium">{employees.get(p.employee_id)?.label||"Staff member"}</h4><Badge variant="outline">Awaiting confirmation</Badge></div><p className="text-sm">{p.changes.map(c=>(c.event_kind?STAFF_ACTIONS[c.event_kind]:"Attendance correction")+" · "+(c.occurred_at?eat(c.occurred_at):"Actual time unknown")).join("; ")}</p><p className="text-xs text-muted-foreground">{p.reason} · reported {eat(p.recorded_at)}</p>
   {context.can_review&&(p.actor_id!==context.actor_id?<div className="flex gap-2"><Button size="sm" onClick={()=>open(p,true)}>Confirm actual record</Button><Button size="sm" variant="outline" onClick={()=>open(p,false)}>Reject report</Button></div>:<p className="text-xs text-muted-foreground">Another manager or HR must confirm your report.</p>)}
  </div>)}
  {recent.length>0&&<details><summary className="text-sm cursor-pointer">Recently reviewed ({recent.length})</summary><div className="mt-2 space-y-2">{recent.map(p=><div key={p.id} className="cms-panel p-3 text-sm"><Badge variant={p.review?.approved?"secondary":"outline"}>{p.review?.approved?"Confirmed":"Rejected"}</Badge><span className="ml-2">{employees.get(p.employee_id)?.label||"Staff member"}</span><p className="text-xs text-muted-foreground mt-2">{p.review?.note}</p></div>)}</div></details>}
  <Dialog open={!!selected} onOpenChange={v=>{if(!v&&!cmd.busy)setSelected(null);}}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{approve?"Approve attendance correction":"Reject correction"}</DialogTitle><DialogDescription>{approve?"A different manager or HR must check the source before confirming. Original records are kept.":"Explain why the reported action cannot be accepted."}</DialogDescription></DialogHeader>{cmd.error&&<p role="alert" className="text-sm text-destructive">{cmd.error}</p>}<form className="space-y-3" onSubmit={async e=>{e.preventDefault();if(!selected)return;const r=await cmd.command("cms_staff_correction_review",{p_proposal:selected.id,p_approve:approve,p_confirmed_actual_record:approve&&confirmed,p_note:note.trim()});if(r){setSelected(null);await onSaved();}}}><label className="grid gap-1 text-sm">Review notes<textarea className="border rounded-md bg-background p-3" required value={note} onChange={e=>setNote(e.target.value)}/></label>{approve&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-1" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I independently checked the actual supporting record.</label>}<Button disabled={cmd.busy||!note.trim()||(approve&&!confirmed)} className="w-full">{cmd.busy?"Saving…":approve?"Confirm attendance record":"Reject report"}</Button></form></DialogContent></Dialog>
 </div>;
}
