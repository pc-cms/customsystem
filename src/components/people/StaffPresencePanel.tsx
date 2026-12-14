import {useEffect,useRef,useState} from "react";
import {Search,CreditCard,RefreshCw,LogIn,LogOut} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Badge} from "@/components/ui/badge";
import {Tabs,TabsContent,TabsList,TabsTrigger} from "@/components/ui/tabs";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {getShiftColor} from "@/lib/shift-colors";
import {useAuth} from "@/lib/auth-context";
import {peopleRpc,eat} from "./people-api";
import {usePeopleCommand} from "./use-people-command";
import {StaffCardPanel} from "./StaffCardPanel";
import {StaffCorrectionPanel} from "./StaffCorrectionPanel";
import {StaffCardScan,StaffCheckInProfile} from "./StaffActionDialogs";
import {StaffPhoto} from "./StaffPhoto";
import {STAFF_ACTIONS,STAFF_STATUS,shiftPeriod,shiftHours,personName,staffDepartment,staffDeskDevice,staffRows,deskTime,staffTime,primaryStaffAction,type StaffBoard,type StaffContext,type StaffAction,type StaffRow,type StaffProposal,type StaffStatus} from "./staff-desk";

export function StaffPresencePanel({casinoId,standalone=false}:{casinoId:string;standalone?:boolean}){
 const {roles}=useAuth(),canManage=roles.some(r=>["manager","hr","super_admin"].includes(r));
 const [board,setBoard]=useState<StaffBoard|null>(null),[context,setContext]=useState<StaffContext|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[station,setStation]=useState(""),[query,setQuery]=useState(""),[department,setDepartment]=useState("all"),[tab,setTab]=useState("desk"),[rota,setRota]=useState("all"),[status,setStatus]=useState("all"),[scan,setScan]=useState(false),[profileBusy,setProfileBusy]=useState(false),[registrationUid,setRegistrationUid]=useState(""),[selected,setSelected]=useState<{id:string;action:StaffAction;cardEntry?:string}|null>(null);
 const serial=useRef(0),live=useRef(true);
 useEffect(()=>{setStation(staffDeskDevice(casinoId));},[casinoId]);
 async function refresh(wasSaved=false){
  const ticket=++serial.current;
  try{const[b,c]=await Promise.all([peopleRpc<StaffBoard>("cms_staff_actual_desk",{p_casino:casinoId}),peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casinoId,p_session:null})]);
   if(b.desk_version!==2||!b.people||!b.attendance)throw Error("The staff check-in update is being installed. Reload when the update is available.");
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
 const term=query.trim().toLocaleLowerCase(),departments=[...new Set(rows.map(r=>staffDepartment(r.person)))].filter(Boolean).sort();
 const scoped=rows.filter(r=>(term||r.plans.length>0||r.sessions.length>0||r.presence)&&(department==="all"||staffDepartment(r.person)===department)&&(r.person.label+" "+(r.person.position||"")).toLocaleLowerCase().includes(term));
 const matches=(r:StaffRow,k:string)=>k==="all"||r.status===k||(k==="expected"&&r.status==="out"&&r.plans.length>0&&!!r.latest?.plan_key);
 const visible=scoped.filter(r=>matches(r,status));
 const plans=board?.plans.filter(p=>(p.full_name+" "+p.department+" "+p.shift_code).toLocaleLowerCase().includes(term)&&(department==="all"||p.department===department)&&(rota==="all"||shiftPeriod(p,board.observed_at)===rota)).sort((a,b)=>a.department.localeCompare(b.department)||(a.starts_at||"").localeCompare(b.starts_at||"")||a.full_name.localeCompare(b.full_name))||[];
 const pending=context?.proposals.filter(p=>!p.review)||[];
 function open(row:StaffRow,action?:StaffAction,cardEntry?:string){setSelected({id:row.person.id,action:action||primaryStaffAction(row.presence?.state),cardEntry});setNotice("");}
 const Heading=standalone?"h1":"h2";
 const deptSelect=<label className="sr-only" htmlFor="staff-department">Department</label>;
 return <section aria-label="Staff roster and presence" className="space-y-2">
  {error&&<div role="alert" className="cms-panel p-4 text-sm text-destructive">{error}<Button variant="outline" className="ml-3" onClick={()=>void refresh()}>Retry</Button></div>}
  {notice&&!error&&<p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}
  <Tabs value={tab} onValueChange={v=>{setTab(v);setSelected(null);}}>
   <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border pb-2">
    <Heading className="text-lg font-semibold tracking-tight shrink-0">Staff check-in</Heading>
    <TabsList className="flex order-2 w-full sm:order-none sm:w-auto h-auto flex-wrap justify-start gap-0.5 bg-transparent p-0 [&>button]:h-8 [&>button]:px-3 [&>button]:text-xs"><TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="desk">Today</TabsTrigger><TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="rota">Today's rota</TabsTrigger>{canManage&&<TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="cards">Staff cards</TabsTrigger>}<TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="confirmations">{canManage?"Corrections":"My corrections"}{pending.length>0&&<Badge className="ml-1 text-[10px] px-1.5 py-0" variant="secondary">{pending.length}</Badge>}</TabsTrigger></TabsList>
    <div className="order-1 sm:order-none ml-auto flex items-center gap-2">{board&&<time className="text-[11px] text-muted-foreground tabular-nums" title={"Updated "+eat(board.observed_at)}>EAT {staffTime(board.observed_at,board.date)}</time>}<Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Refresh staff desk" onClick={()=>void refresh()}><RefreshCw className="w-3.5 h-3.5"/></Button></div>
   </div>
   {!board&&!error&&<div className="cms-panel p-8 text-center text-sm text-muted-foreground">Loading staff check-in…</div>}
   {board&&context&&<>
    <TabsContent value="desk" className="space-y-2 mt-2">
     <>
      <div className="flex flex-wrap items-center gap-2" aria-label="Staff check-in controls">
       <div className="flex items-center gap-2 min-w-0 w-full basis-full flex-1 sm:flex-none sm:basis-auto sm:w-[420px]"><div className="relative flex-1 min-w-0"><Search className="absolute left-2.5 top-2.5 w-4 h-4 text-muted-foreground"/><Input aria-label="Search staff" placeholder="Manual check-in" className="pl-9 h-9 text-sm placeholder:text-xs" value={query} onChange={e=>{setQuery(e.target.value);setStatus("all");}}/></div><Button className="h-9 px-3 text-xs shrink-0" onClick={()=>setScan(true)}><CreditCard className="w-3.5 h-3.5 mr-1.5"/>Scan staff card</Button></div>
       {deptSelect}<select id="staff-department" className="border rounded-md bg-background h-9 px-2 text-xs max-w-[180px]" value={department} onChange={e=>setDepartment(e.target.value)}><option value="all">All departments</option>{departments.map(d=><option key={d}>{d}</option>)}</select>
       <div className="flex items-center gap-0.5 flex-wrap max-sm:[&>button]:px-1 max-sm:[&>button]:text-[11px] max-sm:[&>button]:gap-0" aria-label="Attendance status filters"><Button size="sm" className="h-8 px-2 text-xs" aria-pressed={status==="all"} variant={status==="all"?"secondary":"ghost"} onClick={()=>setStatus("all")}>All <span className="ml-1 tabular-nums text-muted-foreground">{scoped.length}</span></Button>{(["inside","away","expected","out"] as StaffStatus[]).map(k=><Button key={k} size="sm" aria-pressed={status===k} variant={status===k?"secondary":"ghost"} className={"h-8 px-2 text-xs "+(status===k?STAFF_STATUS[k].className:"")} onClick={()=>setStatus(k)}>{STAFF_STATUS[k].label} <span className="ml-1 tabular-nums text-muted-foreground">{scoped.filter(r=>matches(r,k)).length}</span></Button>)}</div>
      </div>
      <div className="cms-panel overflow-hidden">
       <table className="w-full table-fixed text-sm" aria-label="Staff check-in list">
        <thead className="border-b bg-muted/30 text-xs text-muted-foreground text-left">
         <tr><th className="p-2 sm:px-4">Staff</th><th className="hidden sm:table-cell w-[20%]">Department</th>
          <th className="w-[32%] sm:w-[34%]">Status · EAT</th><th className="text-right pr-2 sm:pr-4 w-[85px] sm:w-36">Action</th></tr>
        </thead>
        <tbody className="divide-y divide-border">{visible.map(row=>{
         const next=status==="expected"&&row.status==="out";
         const name=personName(row.person.label),label=STAFF_STATUS[next?"expected":row.status],action=primaryStaffAction(row.presence?.state);
         return <tr key={row.person.id} className="hover:bg-muted/30">
          <td className="px-2 sm:px-4 py-1.5">
           <button aria-label={"Open profile for "+name} className="flex gap-2 items-center w-full text-left" onClick={()=>open(row)}>
            <span className="hidden min-[380px]:inline-flex shrink-0"><StaffPhoto person={row.person}/></span>
            <span className="min-w-0 break-words leading-tight font-medium">{name}
             <span className="block sm:hidden text-xs font-normal text-muted-foreground">{staffDepartment(row.person)}</span>
            </span>
           </button>
          </td>
          <td className="hidden sm:table-cell text-muted-foreground">{staffDepartment(row.person)}</td>
          <td className="py-1">
           <div className="flex flex-col items-start sm:flex-row sm:items-center gap-0.5 sm:gap-3">
            <Badge className={label.className+" text-[10px] px-1.5 sm:min-w-20 justify-center"}>{label.label}</Badge>
            <span className="tabular-nums text-xs sm:text-sm">{next?"Planned "+staffTime(row.plans[0].starts_at,board.date):deskTime(row,board.date)}</span>
           </div>
           {row.presence?.review_required&&<span className="text-amber-600 text-xs">Check open shift</span>}
           {!next&&row.status==="out"&&row.latest?.plan_key&&row.plans.length>0&&<span className="text-xs text-muted-foreground">Next planned {staffTime(row.plans[0].starts_at,board.date)}</span>}
          </td>
          <td className="text-right pr-2 sm:pr-4"><Button size="sm" variant={row.presence?"secondary":"default"} className="h-9 px-2 sm:px-3 text-xs"
            disabled={row.person.active===false} aria-label={STAFF_ACTIONS[action]+" "+name} onClick={()=>open(row,action)}>
            {row.status==="inside"?<LogOut className="hidden sm:block w-3.5 h-3.5"/>:<LogIn className="hidden sm:block w-3.5 h-3.5"/>}
            {STAFF_ACTIONS[action]}</Button></td>
         </tr>;
        })}</tbody>
       </table>
       {!visible.length&&<p className="p-6 text-center text-sm text-muted-foreground">No matches. Search by name for an unscheduled check-in.</p>}
      </div>
     </>
    </TabsContent>
    <TabsContent value="rota" className="space-y-2 mt-2">
     <div className="flex flex-wrap items-center gap-2"><Input aria-label="Search today's rota" placeholder="Search rota..." value={query} onChange={e=>setQuery(e.target.value)} className="h-9 text-sm min-w-[160px] flex-1 sm:flex-none sm:w-60"/><select aria-label="Rota department" className="border rounded-md bg-background h-9 px-2 text-xs" value={department} onChange={e=>setDepartment(e.target.value)}><option value="all">All departments</option>{departments.map(d=><option key={d}>{d}</option>)}</select><div className="flex flex-wrap gap-0.5">{[["all","Full day"],["now","Scheduled now"],["upcoming","Next shifts"],["earlier","Earlier"],["unknown","Hours missing"]].map(([value,label])=><Button key={value} className="h-8 px-2 text-xs" size="sm" variant={rota===value?"secondary":"ghost"} onClick={()=>setRota(value)}>{label}</Button>)}</div></div>
     <div className="cms-panel overflow-x-auto"><table className="w-full text-sm min-w-[660px]" aria-label="Today's staff rota"><caption className="text-left px-3 py-2 text-xs text-muted-foreground">Today's rota · {board.date} · {plans.length} shifts · Planned times, EAT · Status is current for the employee</caption><thead className="border-y bg-muted/30 text-xs text-muted-foreground"><tr><th className="p-3 text-left">Department</th><th className="p-3 text-left">Staff</th><th className="p-3 text-left">Shift</th><th className="p-3 text-left">Roster date</th><th className="p-3 text-left">Planned hours</th><th className="p-3 text-left">Current staff status</th></tr></thead><tbody className="divide-y divide-border">{plans.map(p=>{const row=rows.find(r=>r.person.id===p.employee_id),label=row?STAFF_STATUS[row.status]:STAFF_STATUS.expected;return <tr key={p.plan_key} className="hover:bg-muted/30"><td className="p-3">{p.department}</td><td className="p-3"><button className="text-left font-medium hover:text-primary" onClick={()=>{if(row){open(row);setTab("desk");}}}>{p.full_name}</button></td><td className="p-3"><Badge className={getShiftColor(p.shift_code)}>{p.shift_code}</Badge></td><td className="p-3 font-mono text-xs">{p.plan_date}{p.plan_date!==board.date&&<span className="text-muted-foreground block">Overnight shift</span>}</td><td className="p-3 font-mono text-xs">{shiftHours(p)}</td><td className="p-3"><Badge className={label.className}>{label.label}</Badge></td></tr>;})}</tbody></table>{!plans.length&&<p className="p-6 text-center text-sm text-muted-foreground">No scheduled shifts in this view.</p>}</div>
    </TabsContent>
    <TabsContent value="cards">{canManage?<StaffCardPanel employees={context.employees.map(p=>rows.find(r=>r.person.id===p.id)?.person||p)} initialUid={registrationUid} onSaved={async()=>{setRegistrationUid("");setNotice("Staff card updated.");await refresh(true);}}/>:<div className="cms-panel p-5"><h3 className="font-semibold">Staff card registration</h3><p className="text-sm text-muted-foreground mt-2">A manager or HR registers or revokes personal staff cards. Check-in is available with manual confirmation.</p><Button variant="outline" className="mt-3" onClick={()=>setScan(true)}>Check a staff card</Button></div>}</TabsContent>
    <TabsContent value="confirmations"><StaffManualRequests context={context} casinoId={casinoId} onSaved={saved}/>{canManage&&<details className="mt-5"><summary className="cursor-pointer text-sm font-medium">Attendance history and corrections</summary><div className="mt-3"><StaffCorrectionPanel casinoId={casinoId}/></div></details>}</TabsContent>
   </>}
  </Tabs>
  <Dialog open={!!selected&&!!selectedRow} onOpenChange={v=>{if(!v&&!profileBusy)setSelected(null);}}><DialogContent className="inset-y-0 right-0 left-auto top-0 translate-x-0 translate-y-0 h-full w-full max-w-xl overflow-y-auto rounded-none p-0 [&>button]:hidden"><DialogHeader className="sr-only"><DialogTitle>Confirm staff attendance</DialogTitle><DialogDescription>Review the selected employee and confirm the explicit action. The staff list remains behind this panel.</DialogDescription></DialogHeader>{selectedRow&&selected&&<StaffCheckInProfile key={selected.id+":"+(selected.cardEntry||"manual")} casinoId={casinoId} station={station} row={selectedRow} now={board!.observed_at} initialAction={selected.action} cardEntry={selected.cardEntry} onClose={()=>setSelected(null)} onSaved={saved} onBusyChange={setProfileBusy}/>}</DialogContent></Dialog>
  {scan&&<StaffCardScan casinoId={casinoId} onClose={()=>setScan(false)} onMatched={async(match,uid)=>{setScan(false);const fresh=await refresh();if(fresh&&match.employee){setSelected({id:match.employee.id,action:primaryStaffAction(fresh.presence.find(p=>p.employee_id===match.employee!.id)?.state),cardEntry:uid});setTab("desk");setNotice("");}}} onRegister={canManage?(uid=>{setRegistrationUid(uid);setScan(false);setTab("cards");}):undefined}/>}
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
