import {BusinessDesk} from "./BusinessDesk";
import {StaffBreaks} from "./StaffBreaks";
import {businessStaff} from "./business-staff";
import {createPortal} from "react-dom";
import {StaffView,useStaffHeaderSlot} from "../hr/staff-view";
import {useCasino} from "@/lib/casino-context";
import {staffUiAtSite} from "../hr/aruDirectory";
import {useContext} from "react";
import {useEffect,useRef,useState} from "react";
import {RefreshCw} from "lucide-react";
import {Button} from "@/components/ui/button";
import {reviewEligible} from "./staff-corrections-model";
import {StaffToolbar} from "./StaffToolbar";
import {CheckInList,RotaList} from "./StaffLists";
import {Badge} from "@/components/ui/badge";
import {Tabs,TabsContent,TabsList,TabsTrigger} from "@/components/ui/tabs";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {displayDay} from "./staff-list-model";
import {useAuth} from "@/lib/auth-context";
import {peopleRpc,eat} from "./people-api";
import {StaffCardPanel} from "./StaffCardPanel";
import {StaffCorrectionEditor,ChangeList} from "./StaffCorrectionEditor";
import {StaffCardScan,StaffCheckInProfile} from "./StaffActionDialogs";
import {STAFF_ACTIONS,staffDeskDevice,staffDepartment,staffRows,staffClock,primaryStaffAction,type StaffBoard,type StaffContext,type StaffAction,type StaffRow,type StaffPlan,type StaffProposal} from "./staff-desk";

type StaffDeskProps = {casinoId:string;standalone?:boolean;actual?:boolean};
export function StaffPresencePanel(props:StaffDeskProps){
 const view=useContext(StaffView),{activeCasino}=useCasino();
 if(!props.standalone||!view||!staffUiAtSite(activeCasino,props.casinoId))return <StaffDesk {...props}/>;
 const breaks=view.view==="breaks";
 const itemClass="h-8 px-3 text-xs aria-pressed:bg-muted aria-pressed:text-primary";
 return <>
  <nav aria-label="Check-in views" className="mb-2 flex gap-1 border-b pb-1">
   <Button type="button" variant="ghost" size="compact" className={itemClass} aria-pressed={!breaks} onClick={()=>view.change("desk")}>Check-in</Button>
   <Button type="button" variant="ghost" size="compact" className={itemClass} aria-pressed={breaks} onClick={()=>view.change("breaks")}>Breaks</Button>
  </nav>
  {breaks?<StaffBreaks key={props.casinoId} casinoId={props.casinoId}/>:<StaffDesk {...props}/>}
 </>;
}

function StaffDesk({casinoId,standalone=false,actual=false}:StaffDeskProps){
 const view=useContext(StaffView),{activeCasino}=useCasino();
 const route=staffUiAtSite(activeCasino,casinoId)?view:null;
 const {roles}=useAuth(),canManage=roles.some(r=>["manager","hr","super_admin"].includes(r));
 const [board,setBoard]=useState<StaffBoard|null>(null),[context,setContext]=useState<StaffContext|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[station,setStation]=useState(""),[localTab,setLocalTab]=useState<string>(()=>{const page=standalone?new URLSearchParams(location.search).get("view"):null;return page==="rota"||canManage&&(page==="confirmations"||page==="cards")?page:"desk"}),[scan,setScan]=useState(false),[profileBusy,setProfileBusy]=useState(false),[registrationUid,setRegistrationUid]=useState(""),[selected,setSelected]=useState<{id:string;action:StaffAction;requested?:StaffPlan;cardEntry?:string}|null>(null);
 const tab=route?(["rota","confirmations"].includes(route.view)||canManage&&route.view==="cards"?route.view:"desk"):localTab;
 const setTab=(v:string)=>route?route.change(v):setLocalTab(v);
 const [numbers,updateNumbers]=useState<Record<string,string>>({});
 useEffect(()=>{
  let live=true;
  if(actual&&canManage&&tab==="cards")peopleRpc<Record<string,string>>("cms_hr_number",{p_casino:casinoId})
   .then(data=>{if(live)updateNumbers(data||{})}).catch(()=>{if(live)updateNumbers({})});
  return ()=>{live=false};
 },[actual,canManage,tab,casinoId]);
 const serial=useRef(0),live=useRef(true);
 useEffect(()=>{setStation(staffDeskDevice(casinoId));},[casinoId]);
 async function refresh(wasSaved=false){
  const ticket=++serial.current;
  try{const[b,c]=await Promise.all([peopleRpc<StaffBoard>(actual?"cms_staff_actual_desk":"cms_staff_checkin_desk",{p_casino:casinoId}),peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casinoId,p_session:null})]);
   if(b.desk_version!==2||!b.people||!b.attendance)throw Error("The staff check-in update is being installed. Reload when the update is available.");
   // The v2 desk has timestamps but the rota key is held in the correction context.
   // Join by both identifiers. Never match a shift by date or name.
   const keyed=new Map(c.sessions.map(s=>[s.id,s]));
   b.attendance=b.attendance.map(s=>{
    const match=keyed.get(s.session_id);
    return match&&match.employee_id===s.employee_id
     ?{...s,plan_key:match.plan_snapshot?.plan_key??s.plan_key??null}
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
 const daily=route&&board&&context?businessStaff(board,rows,context):null;
 const pending=context?.proposals.filter(p=>!p.review)||[];
 function open(row:StaffRow,requested?:StaffPlan){setSelected({id:row.person.id,action:primaryStaffAction(row.presence?.state),requested});setNotice("");}
 const clockHost=useStaffHeaderSlot("staff-clock",!!route);
 const clock=<div className="order-1 sm:order-none ml-auto flex items-center gap-2">{board&&<time className="text-xs font-semibold text-foreground dark:text-white tabular-nums" title={"Updated "+eat(board.observed_at)}>{clockHost ? <span>{displayDay(board.date)} &middot; </span> : displayDay(board.date)+" \u00b7 "}{staffClock(board.observed_at)} EAT</time>}<Button variant="ghost" size="icon" className="h-8 w-8 text-foreground dark:text-white" aria-label="Refresh staff desk" onClick={()=>void refresh()}><RefreshCw stroke="currentColor" className="w-3.5 h-3.5"/></Button></div>;
 const Heading=standalone?"h1":"h2";
 return <section aria-label="Staff roster and presence" className="space-y-2">
  {error&&<div role="alert" className="cms-panel p-4 text-sm text-destructive">{error}<Button variant="outline" className="ml-3" onClick={()=>void refresh()}>Retry</Button></div>}
  {notice&&!error&&<p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}
  <Tabs value={route&&tab==="confirmations"?"desk":tab} onValueChange={v=>{setTab(v);setSelected(null);setNotice("");}}>
   <div className={clockHost?"contents":"flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border pb-2"}>
    <Heading className={route?"sr-only":"text-lg font-semibold tracking-tight shrink-0"}>{standalone&&tab==="rota"?"Today’s rota":"Staff check-in"}</Heading>
    {!route&&<TabsList className={"flex order-2 w-full sm:order-none sm:w-auto h-auto flex-wrap justify-start gap-0.5 bg-transparent p-0 [&>button]:h-8 [&>button]:px-3 [&>button]:text-xs"}><TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="desk">Today</TabsTrigger><TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="rota">Today's rota</TabsTrigger>{canManage&&<TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="cards">Staff cards</TabsTrigger>}<TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="confirmations">{canManage?"Corrections":"My corrections"}{pending.length>0&&<Badge className="ml-1 text-[10px] px-1.5 py-0" variant="secondary">{pending.length}</Badge>}</TabsTrigger></TabsList>}
    {clockHost ? createPortal(clock,clockHost) : clock}
   </div>
   {!board&&!error&&<div className="cms-panel p-8 text-center text-sm text-muted-foreground">Loading staff check-in…</div>}
   {board&&context&&<>
    {daily&&tab!=="cards"?<BusinessDesk key={(tab==="rota"?"rota":"desk")+daily.day.date} board={board} daily={daily} rows={rows}
      rota={tab==="rota"} corrections={()=>setTab("confirmations")} pending={pending.length} open={open}/>:<>
    <CheckInList key={"desk-"+board.date} board={board} rows={rows} open={open} scan={()=>setScan(true)}/>
    <RotaList key={"rota-"+board.date} board={board} rows={rows} open={open}/>
    </>}
    <TabsContent value="cards">{route&&<Button variant="outline" onClick={()=>setTab("desk")}>Return to Check-in</Button>}{canManage?<StaffCardPanel tableView employees={context.employees.map(p=>({...rows.find(r=>r.person.id===p.id)?.person||p,employee_no:numbers[p.id]||p.employee_no}))} initialUid={registrationUid} onSaved={async()=>{setRegistrationUid("");await refresh(true);}}/>:<div className="cms-panel p-5"><h3 className="font-semibold">Staff card registration</h3><p className="text-sm text-muted-foreground mt-2">A manager or HR registers or revokes personal staff cards. Check-in is available with manual confirmation.</p><Button variant="outline" className="mt-3" onClick={()=>setScan(true)}>Check a staff card</Button></div>}</TabsContent>
    <TabsContent value="confirmations"><StaffManualRequests actual={actual} context={context} casinoId={casinoId} canManage={canManage} onSaved={async()=>{setNotice("Correction saved.");await refresh(true);}}/></TabsContent>
   </>}
  </Tabs>
  <Dialog open={!!selected&&!!selectedRow} onOpenChange={v=>{if(!v&&!profileBusy)setSelected(null);}}><DialogContent className="inset-y-0 right-0 left-auto top-0 translate-x-0 translate-y-0 h-full w-full max-w-xl overflow-y-auto rounded-none p-0 [&>button]:hidden"><DialogHeader className="sr-only"><DialogTitle>Confirm staff attendance</DialogTitle><DialogDescription>Review the selected employee and confirm the explicit action. The staff list remains behind this panel.</DialogDescription></DialogHeader>{selectedRow&&selected&&<StaffCheckInProfile key={selected.id+":"+(selected.cardEntry||"manual")} casinoId={casinoId} station={station} row={selectedRow} now={board!.observed_at} initialAction={selected.action} requested={selected.requested} cardEntry={selected.cardEntry} onClose={()=>setSelected(null)} onSaved={saved} onBusyChange={setProfileBusy}/>}</DialogContent></Dialog>
  {scan&&<StaffCardScan casinoId={casinoId} onClose={()=>setScan(false)} onMatched={async(match,uid)=>{setScan(false);const fresh=await refresh();if(fresh&&match.employee){setSelected({id:match.employee.id,action:primaryStaffAction(fresh.presence.find(p=>p.employee_id===match.employee!.id)?.state),cardEntry:uid});setTab("desk");setNotice("");}}} onRegister={canManage?(uid=>{setRegistrationUid(uid);setScan(false);setTab("cards");}):undefined}/>}
 </section>;
}

function StaffManualRequests({context,casinoId,canManage,onSaved,actual,previous=[]}:{previous?:StaffRow[];actual:boolean;context:StaffContext;casinoId:string;canManage:boolean;onSaved:()=>Promise<void>}){
 const [prior,choosePrior]=useState<StaffRow>();
 const [editor,setEditor]=useState<StaffProposal|"new"|null>(null);
 const [query,setQuery]=useState(""),[department,setDepartment]=useState("");
 const employees=new Map(context.employees.map(e=>[e.id,e]));
 const term=query.trim().toLowerCase();
 const proposals=context.proposals.filter(p=>{
  const person=employees.get(p.employee_id);
  if(!person)return !department&&!term;
  const dept=staffDepartment(person);
  return (!department||dept===department)&&[person.label,dept,person.position||""].some(v=>v.toLowerCase().includes(term));
 });
 const pending=proposals.filter(p=>!p.review),recent=proposals.filter(p=>p.review);
 const label=(p:StaffProposal)=>employees.get(p.employee_id)?.label||context.sessions.find(s=>s.employee_id===p.employee_id)?.full_name||"Staff member";
 return <div className="space-y-2">
  <StaffToolbar query={query} setQuery={setQuery} department={department} setDepartment={setDepartment}
   departments={context.employees.map(staffDepartment)}>
   {canManage&&<Button size="sm" className="sm:ml-auto col-span-2 h-9" onClick={()=>setEditor("new")}>New correction</Button>}
  </StaffToolbar>
  {!!previous.length&&<details><summary className="cursor-pointer font-medium">Open shifts from earlier days ({previous.length})</summary>
    {previous.filter(r=>(!department||department===staffDepartment(r.person))&&r.person.label.toLowerCase().includes(term)).map(r=>
      <div key={r.person.id} className="flex items-center gap-2 py-2 border-b">
        <span className="flex-1">{r.person.full_name||r.person.label}</span>
        <span className="text-sm">{r.presence?.effective_opened_at?eat(r.presence.effective_opened_at)+" EAT":"Time unknown"}</span>
        {canManage&&r.presence&&context.sessions.some(s=>s.id===r.presence?.session_id&&s.employee_id===r.person.id)&&
          <Button size="sm" variant="outline" onClick={()=>choosePrior(r)}>Correct</Button>}
      </div>)}
  </details>}
  {prior&&canManage&&<StaffCorrectionEditor searchHistory={actual} context={context} casinoId={casinoId} initialEmployee={prior.person.id}
    initialSession={prior.presence?.session_id} close={()=>choosePrior(undefined)} saved={async()=>{choosePrior(undefined);await onSaved()}}/>}
  {!pending.length&&<div className="cms-panel p-6 text-center text-sm text-muted-foreground">{term||department?"No pending corrections match these filters.":"No corrections awaiting confirmation."}</div>}
  {!!pending.length&&<div className="cms-panel divide-y">{pending.map(p=>
   <div key={p.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
    <div className="flex-1 min-w-40 break-words"><h4 className="font-medium">{label(p)}</h4><p className="text-xs text-muted-foreground">{eat(p.recorded_at)} · {p.reason}</p></div>
    <ChangeList changes={p.changes}/>
    {reviewEligible(context,p)?<Button size="sm" onClick={()=>setEditor(p)}>Review</Button>:
     <Badge variant="outline">Pending</Badge>}
   </div>)}</div>}
  {!!recent.length&&<details><summary className="cursor-pointer py-2 text-sm">Reviewed ({recent.length})</summary>
   {recent.map(p=><div key={p.id} className="border-t py-2 space-y-1 text-sm break-words">
    <Badge variant={p.review?.approved?"secondary":"outline"}>{p.review?.approved?"Approved":"Rejected"}</Badge>
    <span className="ml-2">{label(p)} · {eat(p.recorded_at)}</span><ChangeList changes={p.changes}/>
    <p className="text-xs text-muted-foreground">Reason · {p.reason}{canManage&&" · Source · "+p.source_reference}</p><p>{p.review?.note}</p>
   </div>)}
  </details>}
  {editor&&canManage&&<StaffCorrectionEditor searchHistory={actual} context={context} casinoId={casinoId} proposal={editor==="new"?undefined:editor}
   close={()=>setEditor(null)} saved={async()=>{setEditor(null);await onSaved();}}/>}
 </div>;
}
