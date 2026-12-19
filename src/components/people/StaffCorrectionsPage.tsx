import {useEffect,useMemo,useRef,useState} from "react";
import {Link,Navigate,useSearchParams} from "react-router-dom";
import {ArrowDown,ArrowLeft,ArrowUp,ArrowUpDown,RefreshCw} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Badge} from "@/components/ui/badge";
import {Tabs,TabsList,TabsTrigger} from "@/components/ui/tabs";
import {SmartTable,type ColumnDef} from "@/components/ui/smart-table";
import {useAuth} from "@/lib/auth-context";
import {useCasino} from "@/lib/casino-context";
import {staffUiAtSite} from "../hr/aruDirectory";
import {PEOPLE_BUILD_ENABLED,peopleRpc,eat} from "./people-api";
import {StaffToolbar} from "./StaffToolbar";
import {StaffCorrectionEditor,ChangeList} from "./StaffCorrectionEditor";
import {businessStaff} from "./business-staff";
import {STAFF_STATUS,staffDepartment,staffRows,type StaffBoard,type StaffContext} from "./staff-desk";
import {CORRECTION_SORTS,CORRECTION_TYPES,OPEN_SORTS,correctionRows,filterCorrections,openShiftRows,sortCorrections,sortOpenShifts,
 type CorrectionRow,type CorrectionSort,type OpenShiftRow,type OpenSort} from "./staff-corrections-model";

const DESK="/people/staff";
const STATUSES=["Pending","Approved","Rejected"];
const when=(time:string|null|undefined)=>time?eat(time):"Unknown";

export function StaffCorrectionsFeature({unavailable}:{unavailable?:React.ReactNode}){
 const {casinoId,user,roles}=useAuth(),{activeCasino}=useCasino();
 const allowed=PEOPLE_BUILD_ENABLED&&!!casinoId&&!!user&&roles.some(r=>["reception","manager","hr","super_admin"].includes(r));
 const [caps,setCaps]=useState<{presence:boolean;actual:boolean}|null>(null);
 useEffect(()=>{
  let live=true;setCaps(null);
  if(allowed)peopleRpc<Record<string,boolean>>("cms_people_capabilities",{p_casino:casinoId})
   .then(r=>{if(live)setCaps({presence:r.presence===true,actual:!!r.staff_actual});})
   .catch(()=>{if(live)setCaps({presence:false,actual:false});});
  return ()=>{live=false;};
 },[allowed,casinoId,user?.id]);
 if(!allowed)return <>{unavailable??null}</>;
 if(!activeCasino||!caps)return null;
 // Sites without the staff workspace keep their corrections on the Staff Check-in tab.
 if(!staffUiAtSite(activeCasino,casinoId))return <Navigate to={DESK} replace/>;
 if(!caps.presence)return <>{unavailable??null}</>;
 return <StaffCorrections key={casinoId+user!.id} casinoId={casinoId!} actual={caps.actual}
  canManage={roles.some(r=>["manager","hr","super_admin"].includes(r))}/>;
}

type Panel =
 | {kind:"new"}
 | {kind:"details"|"correct";id:string}
 | {kind:"approve"|"reject";id:string};
const actionClass="h-7 w-full min-w-24 rounded-md border border-input bg-background px-2 text-xs disabled:opacity-60";
const detailClass="sticky left-0 max-w-[min(100%,calc(100vw_-_3rem),56rem)] py-1";
function StaffCorrections({casinoId,actual,canManage}:{casinoId:string;actual:boolean;canManage:boolean}){
 const [params,setParams]=useSearchParams();
 const [board,setBoard]=useState<StaffBoard|null>(null),[context,setContext]=useState<StaffContext|null>(null);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[query,setQuery]=useState("");
 const [panel,setPanel]=useState<Panel|null>(null);
 const serial=useRef(0),live=useRef(true);
 async function refresh(wasSaved=false){
  const ticket=++serial.current;
  try{
   const [b,c]=await Promise.all([peopleRpc<StaffBoard>(actual?"cms_staff_actual_desk":"cms_staff_checkin_desk",{p_casino:casinoId}),
    peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casinoId,p_session:null})]);
   if(live.current&&ticket===serial.current){setBoard(b);setContext(c);setError("");}
  }catch(e){
   if(live.current&&ticket===serial.current)setError(wasSaved?"Correction saved; the list could not be refreshed. Reload before recording another action.":(e as Error).message);
  }
 }
 useEffect(()=>{live.current=true;void refresh();return()=>{live.current=false;};
 // The key remounts this list for another site or operator.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[casinoId,actual]);

 const tab=params.get("tab")==="open"?"open":"corrections";
 const department=params.get("dept")||"",status=STATUSES.includes(params.get("status")||"")?params.get("status")!:"";
 const requestedType=params.get("type")||"";
 const type=Object.prototype.hasOwnProperty.call(CORRECTION_TYPES,requestedType)?requestedType:"";
 const sorts:readonly string[]=tab==="open"?OPEN_SORTS:CORRECTION_SORTS;
 const sort=sorts.includes(params.get("sort")||"")?params.get("sort")!:tab==="open"?"opened":"submitted";
 const desc=params.has("dir")?params.get("dir")==="desc":sort==="submitted";
 // Staff names stay out of the address; only list settings are kept there.
 const patch=(values:Record<string,string>)=>setParams(prev=>{
  const next=new URLSearchParams(prev);
  for(const [k,v] of Object.entries(values))if(v)next.set(k,v);else next.delete(k);
  return next;
 },{replace:true});
 const order=(key:string)=>patch({sort:key,dir:key===sort&&!desc?"desc":"asc"});

 const all=useMemo(()=>context?correctionRows(context):[],[context]);
 const corrections=useMemo(()=>sortCorrections(filterCorrections(all,{term:query,department,status,type}),sort as CorrectionSort,desc),
  [all,query,department,status,type,sort,desc]);
 const prior=useMemo(()=>{
  if(!board||!context)return [];
  return openShiftRows(businessStaff(board,staffRows(board,context.employees),context).prior,context,canManage);
 },[board,context,canManage]);
 const open=useMemo(()=>{
  const term=query.trim().toLowerCase();
  return sortOpenShifts(prior.filter(r=>(!department||r.department===department)&&(!term||(r.employee+" "+r.department).toLowerCase().includes(term))),
   sort as OpenSort,desc);
 },[prior,query,department,sort,desc]);
 const pending=all.filter(r=>r.status==="Pending").length;
 const activeRow=panel&&"id" in panel?panel.id:null;
 const selectAction=(id:string,value:string)=>{
  if(value==="details"||value==="correct"||value==="approve"||value==="reject")setPanel({kind:value,id});
  else setPanel(null);
 };
 const close=()=>setPanel(null);
 const saved=async()=>{
  setPanel(current=>current===panel?null:current);
  setNotice("Correction saved.");
  await refresh(true);
 };
 const editorProps=context?{inline:true,searchHistory:actual,context,casinoId,close,saved}:null;

 const head=(label:string,key:string)=>{
  const active=key===sort,Icon=!active?ArrowUpDown:desc?ArrowDown:ArrowUp;
  return <button type="button" className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground"
   onClick={()=>order(key)}>{label}<Icon aria-hidden className={"h-3 w-3"+(active?" text-primary":"")}/></button>;
 };
 const sortable=(label:string,key:string)=>({header:head(label,key),
  ariaSort:key!==sort?"none" as const:desc?"descending" as const:"ascending" as const});
 const summary=(items:string[])=><span title={items.join(" · ")} className="whitespace-nowrap">
  {items[0]||"—"}{items.length>1&&<span className="ml-1 text-muted-foreground">+{items.length-1}</span>}
 </span>;

 const correctionColumns:ColumnDef<CorrectionRow>[]=[
  {key:"employee",...sortable("Employee","employee"),type:"name",accessor:r=><span className="font-medium">{r.employee}</span>},
  {key:"department",...sortable("Department","department"),accessor:r=>r.department||"—"},
  {key:"submitted",...sortable("Submitted (EAT)","submitted"),cellClassName:"whitespace-nowrap tabular-nums",
   accessor:r=><time dateTime={r.proposal.recorded_at}>{eat(r.proposal.recorded_at)}</time>},
  {key:"type",...sortable("Requested change","type"),accessor:r=>summary(r.changes.map(c=>c.label))},
  {key:"actual",...sortable("Actual time (EAT)","actual"),cellClassName:"whitespace-nowrap tabular-nums",
   accessor:r=>summary(r.changes.map(c=>c.time===undefined?"—":when(c.time)))},
  {key:"reason",header:"Reason / source",style:{minWidth:180,maxWidth:280},accessor:r=>
   <span className="block max-w-64 truncate" title={r.proposal.reason}>{r.proposal.reason}</span>},
  {key:"status",...sortable("Status","status"),type:"status",accessor:r=>
   <Badge variant={r.status==="Approved"?"secondary":r.status==="Rejected"?"destructive":"outline"} className="whitespace-nowrap">
    {r.waiting||r.status}
   </Badge>},
  {key:"actions",header:"Action",type:"actions",accessor:r=>
   <select aria-label={"Action for "+r.employee} className={actionClass} value={activeRow===r.id?panel?.kind:""}
    onChange={e=>selectAction(r.id,e.target.value)}>
    <option value="">Action</option>
    {r.reviewable&&!error&&<><option value="approve">Approve</option><option value="reject">Reject</option></>}
    <option value="details">View details</option>
   </select>},
 ];
 const correctionDetail=(r:CorrectionRow)=>{
  if(activeRow!==r.id)return null;
  if(panel?.kind==="details")return <section aria-label="Correction details" className={detailClass}>
   <div className="space-y-2 rounded-md border bg-muted/20 p-3 text-sm break-words">
    <div className="flex items-center justify-between gap-2">
     <h2 className="font-semibold">Correction details · {r.employee}</h2>
     <Button type="button" variant="ghost" size="compact" onClick={close}>Close details</Button>
    </div>
    <ChangeList changes={r.proposal.changes}/>
    <p className="whitespace-pre-wrap">Reason · {r.proposal.reason}</p>
    {canManage&&<p className="whitespace-pre-wrap">Source · {r.proposal.source_reference}</p>}
    {r.proposal.review&&<p className="whitespace-pre-wrap">Review note · {r.proposal.review.note}</p>}
   </div>
  </section>;
  if(!editorProps||!r.reviewable||error||(panel?.kind!=="approve"&&panel?.kind!=="reject"))return null;
  return <div className={detailClass}><StaffCorrectionEditor key={r.id+panel.kind} {...editorProps}
   proposal={r.proposal} initialDecision={panel.kind}/></div>;
 };
 const openColumns:ColumnDef<OpenShiftRow>[]=[
  {key:"employee",...sortable("Employee","employee"),type:"name",accessor:r=><span className="font-medium">{r.employee}</span>},
  {key:"department",...sortable("Department","department"),accessor:r=>r.department||"—"},
  {key:"opened",...sortable("Shift opened (EAT)","opened"),cellClassName:"whitespace-nowrap tabular-nums",accessor:r=>when(r.openedAt)},
  {key:"last",...sortable("Last event (EAT)","last"),cellClassName:"whitespace-nowrap tabular-nums",accessor:r=>when(r.row.presence?.effective_last_event_at)},
  {key:"status",...sortable("Status","status"),type:"status",accessor:r=>
   <Badge variant="outline" className={STAFF_STATUS[r.state].className}>{STAFF_STATUS[r.state].label}</Badge>},
  {key:"actions",header:"Action",type:"actions",accessor:r=>
   <select aria-label={"Action for "+r.employee} className={actionClass} disabled={!r.correctable||!!error}
    value={activeRow===r.id&&panel?.kind==="correct"?"correct":""} onChange={e=>selectAction(r.id,e.target.value)}>
    <option value="">{r.correctable?"Action":"Unavailable"}</option>
    {r.correctable&&<option value="correct">Correct</option>}
   </select>},
 ];
 const openDetail=(r:OpenShiftRow)=>activeRow===r.id&&panel?.kind==="correct"&&editorProps&&r.correctable&&!error
  ?<div className={detailClass}><StaffCorrectionEditor key={r.id} {...editorProps}
    initialEmployee={r.row.person.id} initialSession={r.id}/></div>:null;
 const filtered=!!(query||department||status||type);
 return <section aria-labelledby="staff-corrections-title" className="space-y-2">
  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border pb-2">
   <Button asChild variant="ghost" size="compact" className="px-2"><Link to={DESK}><ArrowLeft aria-hidden/>Back to Check-in</Link></Button>
   <h1 id="staff-corrections-title" className="text-lg font-semibold tracking-tight">Attendance corrections</h1>
   <p className="text-xs text-muted-foreground">Recorded hours stay unchanged until approval.</p>
   <Button variant="ghost" size="icon" className="ml-auto h-8 w-8" aria-label="Refresh corrections" onClick={()=>{setNotice("");void refresh();}}><RefreshCw className="w-3.5 h-3.5"/></Button>
  </div>
  {error&&<div role="alert" className="cms-panel p-4 text-sm text-destructive">{error}<Button variant="outline" className="ml-3" onClick={()=>void refresh()}>Retry</Button></div>}
  {notice&&!error&&<p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}
  {!context&&!error&&<div className="cms-panel p-8 text-center text-sm text-muted-foreground">Loading corrections…</div>}
  {context&&<>
   <Tabs value={tab} onValueChange={v=>{close();patch({tab:v==="open"?"open":"",sort:"",dir:""});}}>
    <TabsList className="h-auto flex-wrap justify-start gap-0.5 bg-transparent p-0 [&>button]:h-8 [&>button]:px-3 [&>button]:text-xs">
     <TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="corrections">Corrections{pending>0&&<Badge className="ml-1 text-[10px] px-1.5 py-0" variant="secondary">{pending}</Badge>}</TabsTrigger>
     <TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="open">Open shifts from earlier days<Badge className="ml-1 text-[10px] px-1.5 py-0" variant="secondary">{prior.length}</Badge></TabsTrigger>
    </TabsList>
   </Tabs>
   <StaffToolbar query={query} setQuery={setQuery} department={department} setDepartment={v=>patch({dept:v})}
    departments={[...context.employees.map(staffDepartment),...prior.map(r=>r.department)]}
    extraFilters={tab==="corrections"&&!!(status||type)} resetExtra={()=>patch({dept:"",status:"",type:""})}>
    {tab==="corrections"&&<>
     <select aria-label="Status" className="sm:w-32" value={status} onChange={e=>patch({status:e.target.value})}>
      <option value="">All statuses</option>{STATUSES.map(s=><option key={s}>{s}</option>)}
     </select>
     <select aria-label="Requested change" className="sm:w-36" value={type} onChange={e=>patch({type:e.target.value})}>
      <option value="">All changes</option>{Object.entries(CORRECTION_TYPES).map(([k,label])=><option key={k} value={k}>{label}</option>)}
     </select>
    </>}
    {canManage&&<Button size="sm" className="sm:ml-auto col-span-2 h-9" disabled={!!error} onClick={()=>setPanel({kind:"new"})}>New correction</Button>}
   </StaffToolbar>
   {panel?.kind==="new"&&canManage&&editorProps&&!error&&<StaffCorrectionEditor {...editorProps}/>}
   {tab==="corrections"?<SmartTable label="Attendance corrections" className="min-w-[1040px]" virtualize={false}
     data={corrections} columns={correctionColumns} rowKey={r=>r.id} sort={null} rowDetail={correctionDetail}
     empty={filtered?"No corrections match these filters.":"No corrections recorded."}/>
    :<SmartTable label="Open shifts from earlier days" className="min-w-[760px]" virtualize={false}
     data={open} columns={openColumns} rowKey={r=>r.id} sort={null} rowDetail={openDetail}
     empty={query||department?"No open shifts match these filters.":"No open shifts from earlier days."}/>}
  </>}
 </section>;
}
