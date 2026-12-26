import {useListValue} from "@/components/hr/list-memory";
import {isHrOperator} from "@/lib/hr-access";
import {useEffect,useMemo,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router-dom";
import {ArrowLeft,ChevronDown,RefreshCw} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Badge} from "@/components/ui/badge";
import {Tabs,TabsList,TabsTrigger} from "@/components/ui/tabs";
import {StaffTable} from "../hr/StaffTable";
import {useAuth} from "@/lib/auth-context";
import {useCasino} from "@/lib/casino-context";
import {PEOPLE_BUILD_ENABLED,peopleRpc,eat} from "./people-api";
import {StaffToolbar} from "./StaffToolbar";
import {StaffCorrectionEditor,ChangeList} from "./StaffCorrectionEditor";
import {correctionHint,correctionTime,duplicateCorrection,openShiftHint,type CorrectionHint} from "./staff-correction-hint";
import {businessStaff} from "./business-staff";
import {STAFF_STATUS,staffDepartment,staffRows,type StaffBoard,type StaffContext} from "./staff-desk";
import {CORRECTION_SORTS,CORRECTION_TYPES,OPEN_SORTS,correctionRows,filterCorrections,openShiftRows,sortCorrections,sortOpenShifts,
 type CorrectionRow,type CorrectionSort,type OpenShiftRow,type OpenSort} from "./staff-corrections-model";

const DESK="/people/staff";
const STATUSES=[
 ["Pending","Pending"],["Approved","Approved"],["Rejected","Denied (rejected)"],
] as const;
const when=(time:string|null|undefined)=>time?correctionTime(time):"Unknown";

export function StaffCorrectionsFeature({unavailable}:{unavailable?:React.ReactNode}){
 const {casinoId,user,roles}=useAuth(),{activeCasino}=useCasino();
 const allowed=PEOPLE_BUILD_ENABLED&&!!casinoId&&!!user&&(isHrOperator(roles)||roles.includes("reception"));
 const [caps,setCaps]=useState<{presence:boolean;actual:boolean;decisions:boolean}|null>(null);
 useEffect(()=>{
  let live=true;setCaps(null);
  if(allowed)peopleRpc<Record<string,boolean>>("cms_people_capabilities",{p_casino:casinoId})
   .then(r=>{if(live)setCaps({presence:r.presence===true,actual:!!r.staff_actual,decisions:r.staff_corrections===true});})
   .catch(()=>{if(live)setCaps({presence:false,actual:false,decisions:false});});
  return ()=>{live=false;};
 },[allowed,casinoId,user?.id]);
 if(!allowed)return <>{unavailable??null}</>;
 if(!activeCasino||!caps)return null;
 if(activeCasino.id!==casinoId||(!caps.presence&&!caps.decisions))return <>{unavailable??null}</>;
 return <StaffCorrections key={casinoId+user!.id} casinoId={casinoId!} actual={caps.actual} desk={caps.presence}
  canManage={isHrOperator(roles)}/>;
}

type Panel =
 | {kind:"new"|"check-in"}
 | {kind:"details"|"correct"|"approve"|"reject";id:string};
const detailClass="sticky left-0 max-w-[min(100%,calc(100vw_-_3rem),56rem)] py-1";
function StaffCorrections({casinoId,actual,desk,canManage}:{casinoId:string;actual:boolean;desk:boolean;canManage:boolean}){
 const [url,setParams]=useSearchParams();
 const [rememberedFilters,saveFilters]=useListValue("corrections.filters","");
 const params=url.toString() ? url : new URLSearchParams(rememberedFilters);
 const [board,setBoard]=useState<StaffBoard|null>(null),[context,setContext]=useState<StaffContext|null>(null);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[query,setQuery]=useListValue(params.has("employee") ? null : "corrections.query", "");
 const [panel,setPanel]=useState<Panel|null>(()=>canManage&&params.get("employee")&&params.get("action")==="check-in"?{kind:"check-in"}:null);
 const serial=useRef(0),live=useRef(true);
 async function refresh(wasSaved=false){
  const ticket=++serial.current;
  try{
   const [b,c]=await Promise.all([desk?peopleRpc<StaffBoard>(actual?"cms_staff_actual_desk":"cms_staff_checkin_desk",{p_casino:casinoId}):null,
    peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casinoId,p_session:null})]);
   if(live.current&&ticket===serial.current){setBoard(b);setContext(c);setError("");}
  }catch(e){
   if(live.current&&ticket===serial.current)setError(wasSaved?"Correction saved; the list could not be refreshed. Reload before recording another action.":(e as Error).message);
  }
 }
 useEffect(()=>{live.current=true;void refresh();return()=>{live.current=false;};
 // The key remounts this list for another site or operator.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[casinoId,actual,desk]);

 const tab=desk&&params.get("tab")==="open"?"open":"corrections";
 const employeeId=params.get("employee")||"";
 const department=params.get("dept")||"",status=STATUSES.find(([value])=>value===params.get("status"))?.[0]||"";
 const requestedType=params.get("type")||"";
 const type=Object.prototype.hasOwnProperty.call(CORRECTION_TYPES,requestedType)?requestedType:"";
 const sorts:readonly string[]=tab==="open"?OPEN_SORTS:CORRECTION_SORTS;
  const requestedSort=params.get("sort")==="type"?"issue":params.get("sort");
 const sort=sorts.includes(requestedSort||"")?requestedSort!:tab==="open"?"opened":"status";
 const desc=params.has("dir")?params.get("dir")==="desc":sort==="submitted";
 // Staff names stay out of the address; only list settings are kept there.
 const patch=(values:Record<string,string>)=>{
  const next=new URLSearchParams(params);
  for(const [k,v] of Object.entries(values))if(v)next.set(k,v);else next.delete(k);
  if(!next.has("employee")&&!next.has("action")){
   const settings=new URLSearchParams();
   for(const key of ["dept","status","type","sort","dir","tab"])if(next.has(key))settings.set(key,next.get(key)!);
   saveFilters(settings.toString());
  }
  setParams(next,{replace:true});
 };
 const order=(key:string,descending:boolean)=>patch({sort:key,dir:descending?"desc":"asc"});

 const all=useMemo(()=>context?correctionRows(context):[],[context]);
 const prior=useMemo(()=>{
  if(!board||!context)return [];
  const rows=staffRows(board,context.employees);
  return openShiftRows(businessStaff(board,rows,context).prior,context,canManage,rows);
 },[board,context,canManage]);
 const open=useMemo(()=>{
  const term=query.trim().toLowerCase();
  return sortOpenShifts(prior.filter(r=>(!employeeId||r.row.person.id===employeeId)&&(!department||r.department===department)&&(!term||(r.employee+" "+r.department).toLowerCase().includes(term))),
   sort as OpenSort,desc);
 },[prior,query,department,sort,desc,employeeId]);
 const pending=all.filter(r=>r.status==="Pending").length;
 const pendingCheckout=useMemo(()=>new Map(all.flatMap(r=>
  r.status==="Pending"&&r.proposal.session_id&&r.changes.some(c=>c.key==="end")?[[r.proposal.session_id,r] as const]:[],
 )),[all]);
 const guidance=useMemo(()=>{
  const attendance=new Map(board?.attendance?.map(session=>[session.session_id,session]));
  const sessions=new Map(context?.sessions.map(session=>[session.id,session]));
  const plans=new Map(board?.plans.map(plan=>[plan.plan_key,plan]));
  return new Map(all.map(({id,proposal})=>{
   const attendanceSession=proposal.session_id?attendance.get(proposal.session_id):undefined;
   const session=proposal.session_id?sessions.get(proposal.session_id):undefined;
   const snapshot=session?.plan_snapshot;
   const key=snapshot?.plan_key||attendanceSession?.plan_key;
   const plan=key?plans.get(key):undefined;
   return [id,correctionHint(proposal,{
    events:attendanceSession?.events,state:session?.projection?.state||attendanceSession?.state||session?.state,
    openedAt:session?.projection?.effective_opened_at||attendanceSession?.check_in_at,
    scheduledStart:snapshot?.starts_at||plan?.starts_at,scheduledEnd:snapshot?.ends_at||plan?.ends_at,
    extra:snapshot?.work_kind==="extra",unlinked:snapshot===null&&!key,duplicate:duplicateCorrection(proposal,context?.proposals||[]),
   })];
  }));
 },[all,board,context]);
 const corrections=useMemo(()=>sortCorrections(filterCorrections(all.filter(r=>!employeeId||r.proposal.employee_id===employeeId),{term:query,department,status,type}),
  sort as CorrectionSort,desc,guidance),[all,query,department,status,type,sort,desc,employeeId,guidance]);
 const activeRow=panel&&"id" in panel?panel.id:null;
 const toggle=(id:string,kind:"details"|"correct"|"approve"|"reject")=>{
  setPanel(current=>current&&"id" in current&&current.id===id&&current.kind===kind?null:{kind,id});
 };
 const close=()=>{setPanel(null);if(params.has("action"))patch({action:""});};
 const saved=async(approved?:boolean)=>{
  setPanel(current=>current===panel?null:current);
  if(params.has("action"))patch({action:""});
  setNotice(approved===true?"Correction approved.":approved===false?"Correction rejected.":panel?.kind==="correct"?"Check-out correction submitted.":"Correction submitted.");
  await refresh(true);
 };
 const editorProps=context?{inline:true,searchHistory:actual,context,casinoId,close,saved}:null;

 const summary=(items:string[])=><span title={items.join(" · ")} className="correction-times">
  {items[0]||"—"}{items.length>1&&<span className="ml-1 text-muted-foreground">+{items.length-1}</span>}
 </span>;

 const decisionButtons=(r:CorrectionRow)=>r.reviewable&&<>
  {!guidance.get(r.id)?.blockApproval&&<Button type="button" size="xs" variant="outline" disabled={!!error}
   aria-expanded={activeRow===r.id&&panel?.kind==="approve"} onClick={()=>toggle(r.id,"approve")}>Approve</Button>}
  <Button type="button" size="xs" variant="outline" disabled={!!error}
   aria-expanded={activeRow===r.id&&panel?.kind==="reject"} onClick={()=>toggle(r.id,"reject")}>Reject</Button>
 </>;
 const correctionColumns={employee:"Employee",department:"Department",status:"Status",issue:"Issue",actual:"Proposed (EAT)",submitted:"Submitted (EAT)"};
 const openColumns={employee:"Employee",department:"Department",status:"Status",opened:"Issue",last:"Last event (EAT)"};
 const correctionDetail=(r:CorrectionRow)=>{
  if(activeRow!==r.id)return null;
  if(panel?.kind==="details")return <section aria-label="Reason and source" className={detailClass}>
   <div className="space-y-2 rounded-md border bg-muted/20 p-3 text-sm break-words">
    <div className="flex items-center justify-between gap-2">
     <h2 className="font-semibold">Reason and source · {r.employee}</h2>
     <Button type="button" variant="ghost" size="compact" onClick={close}>Close</Button>
    </div>
    <IssueHint hint={guidance.get(r.id)!} expanded/>
    <ChangeList changes={r.proposal.changes}/>
    <p className="whitespace-pre-wrap">Reason · {r.proposal.reason}</p>
    {(canManage||context?.can_review)&&r.proposal.source_reference!==r.proposal.reason&&<p className="whitespace-pre-wrap">Source · {r.proposal.source_reference}</p>}
    {r.proposal.review&&<p className="whitespace-pre-wrap">Decision note · {r.proposal.review.note}</p>}
   </div>
  </section>;
  if(!editorProps||!r.reviewable||error||(panel?.kind!=="approve"&&panel?.kind!=="reject"))return null;
  return <div className={detailClass}><StaffCorrectionEditor key={r.id+panel.kind} {...editorProps}
   proposal={r.proposal} simpleReview initialDecision={panel.kind} hint={guidance.get(r.id)}/></div>;
 };
 const openAction=(r:OpenShiftRow)=>{
  const request=pendingCheckout.get(r.id);
  if(request)return request.reviewable?<div className="flex flex-wrap gap-1">{decisionButtons(request)}</div>:<span className="text-xs text-muted-foreground">Pending</span>;
  return r.correctable
   ?<Button type="button" size="compact" variant="outline" disabled={!!error}
      className="h-7" aria-expanded={activeRow===r.id&&panel?.kind==="correct"} onClick={()=>toggle(r.id,"correct")}>Correct</Button>
   :null;
 };
 const openDetail=(r:OpenShiftRow)=>{
  const request=pendingCheckout.get(r.id);
  if(request)return correctionDetail(request);
  return activeRow===r.id&&panel?.kind==="correct"&&editorProps&&r.correctable&&!r.checkoutRequested&&!error
  ?<div className={detailClass}><StaffCorrectionEditor key={r.id} {...editorProps} missingCheckout
    initialEmployee={r.row.person.id} initialSession={r.id}/></div>:null;
 };
 const filtered=!!(query||department||status||type||employeeId);
 return <section aria-labelledby="staff-corrections-title" className="hr-dir staff-list hr-corrections w-full min-w-0 max-w-[72rem]">
  <div className="hr-correction-heading flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border pb-2">
   {desk&&<Button asChild variant="ghost" size="compact" className="px-2"><Link to={DESK}><ArrowLeft aria-hidden/>Back to Check-in</Link></Button>}
   <h1 id="staff-corrections-title" className="text-lg font-semibold tracking-tight">Attendance corrections</h1>
   {!context&&<Button variant="ghost" size="icon" className="ml-auto h-8 w-8" aria-label="Refresh corrections" onClick={()=>{setNotice("");void refresh();}}><RefreshCw className="w-3.5 h-3.5"/></Button>}
  </div>
  {error&&<div role="alert" className="cms-panel p-4 text-sm text-destructive">{error}<Button variant="outline" className="ml-3" onClick={()=>void refresh()}>Retry</Button></div>}
  {notice&&!error&&<p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}
  {!context&&!error&&<div className="cms-panel p-8 text-center text-sm text-muted-foreground">Loading corrections…</div>}
  {context&&<>
   <div className="hr-correction-tools flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
   <Tabs value={tab} onValueChange={v=>{close();patch({tab:v==="open"?"open":"",sort:"",dir:""});}}>
    <TabsList className="h-auto flex-wrap justify-start gap-0.5 bg-transparent p-0 [&>button]:h-8 [&>button]:px-3 [&>button]:text-xs">
     <TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="corrections">Corrections{pending>0&&<Badge className="ml-1 text-[10px] px-1.5 py-0" variant="secondary">{pending}</Badge>}</TabsTrigger>
     {desk&&<TabsTrigger className="data-[state=active]:bg-muted data-[state=active]:text-primary" value="open">Incomplete shifts<Badge className="ml-1 text-[10px] px-1.5 py-0" variant="secondary">{prior.length}</Badge></TabsTrigger>}
    </TabsList>
   </Tabs>
   <StaffToolbar compact query={query} setQuery={setQuery} department={department} setDepartment={v=>patch({dept:v})}
    departments={[...context.employees.map(staffDepartment),...prior.map(r=>r.department)]}
    extraFilters={!!employeeId||tab==="corrections"&&!!(status||type)} resetExtra={()=>patch({dept:"",status:"",type:"",employee:""})}>
    {tab==="corrections"&&<>
     <select aria-label="Status" className="sm:w-32" value={status} onChange={e=>patch({status:e.target.value})}>
      <option value="">All statuses</option>{STATUSES.map(([value,label])=><option key={value} value={value}>{label}</option>)}
     </select>
     <select aria-label="Requested change" className="sm:w-32" value={type} onChange={e=>patch({type:e.target.value})}>
      <option value="">All changes</option>{Object.entries(CORRECTION_TYPES).map(([k,label])=><option key={k} value={k}>{label}</option>)}
     </select>
    </>}
    {canManage&&<Button size="sm" className="col-span-2 h-9 justify-self-start" disabled={!!error} onClick={()=>setPanel({kind:"new"})}>New correction</Button>}
   <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Refresh corrections" onClick={()=>{setNotice("");void refresh();}}><RefreshCw className="w-3.5 h-3.5"/></Button>
   </StaffToolbar>
   </div>
   {employeeId&&<p className="text-sm text-muted-foreground">{context.employees.find(e=>e.id===employeeId)?.full_name||"Selected employee"}</p>}
   {panel?.kind==="check-in"&&canManage&&editorProps&&!error&&<StaffCorrectionEditor {...editorProps}
    initialEmployee={employeeId} initialSession="new" missingCheckIn/>}
   {panel?.kind==="new"&&canManage&&editorProps&&!error&&<StaffCorrectionEditor {...editorProps} initialEmployee={employeeId||undefined}/>}
   {tab==="corrections"?<StaffTable label="Attendance corrections" columns={correctionColumns} sort={sort as CorrectionSort} desc={desc} order={order} action
     empty={corrections.length?undefined:filtered?"No corrections match these filters.":"No corrections recorded."}>
    {corrections.map(r=><CorrectionTableRow key={r.id} detail={correctionDetail(r)} columns={7}>
     <td className="font-medium">{r.employee}</td>
     <td data-field="Department">{r.department||"—"}</td>
     <td className="hr-status"><span className="hr-tag" data-tone={r.status==="Pending"?"warn":r.status==="Approved"?"good":"bad"}>{r.status}</span></td>
     <td data-field="Issue"><IssueHint hint={guidance.get(r.id)!}
      evidenceControl={<button type="button" className="correction-evidence" aria-label={"Reason for "+r.employee}
       aria-expanded={activeRow===r.id&&panel?.kind==="details"} onClick={()=>toggle(r.id,"details")}>
       {guidance.get(r.id)!.label}<ChevronDown aria-hidden/>
      </button>}/>
      <span className="sr-only">{summary(r.changes.map(c=>c.label))}</span>
     </td>
     <td data-field="Proposed time">{summary(r.changes.map(c=>c.time===undefined?"—":when(c.time)))}</td>
     <td data-field="Submitted"><time dateTime={r.proposal.recorded_at} title={eat(r.proposal.recorded_at)}>{when(r.proposal.recorded_at)}</time></td>
     <td className="staff-actions"><div className="correction-actions">{decisionButtons(r)}</div></td>
    </CorrectionTableRow>)}
   </StaffTable>:<StaffTable label="Open shifts from earlier days" columns={openColumns} sort={sort as OpenSort} desc={desc} order={order} action
     empty={open.length?undefined:filtered?"No open shifts match these filters.":"No open shifts from earlier days."}>
    {open.map(r=><CorrectionTableRow key={r.id} detail={openDetail(r)} columns={6}>
     <td className="font-medium">{r.employee}</td>
     <td data-field="Department">{r.department||"—"}</td>
     <td className="hr-status"><span className="hr-tag" data-tone={r.state==="inside"?"good":"warn"}>{r.state==="incomplete"?"Incomplete":STAFF_STATUS[r.state].label}</span></td>
     <td data-field="Issue">{r.state==="incomplete"?<div>No recorded check-out
      {r.row.latest?.rollover&&<details><summary>History</summary><p>{r.row.latest.rollover.reason}</p>
       <small>{r.row.latest.rollover.actor_name} · {when(r.row.latest.rollover.recorded_at)}</small></details>}
     </div>:<IssueHint hint={guidance.get(pendingCheckout.get(r.id)?.id||"")||
      openShiftHint(r.openedAt,r.row.latest?.events.find(event=>event.kind==="start"))}/>}</td>
     <td data-field="Last event">{when(r.row.presence?.effective_last_event_at??r.row.latest?.last_event_at)}</td>
     <td className="staff-actions">{openAction(r)}</td>
    </CorrectionTableRow>)}
   </StaffTable>}
  </>}
 </section>;
}

function IssueHint({hint,expanded=false,evidenceControl}:{hint:CorrectionHint;expanded?:boolean;evidenceControl?:React.ReactNode}){
 return <div className="correction-hint">
  {evidenceControl||<strong>{hint.label}</strong>}
  {hint.evidence&&<small className={expanded?"correction-hint-expanded":undefined} title={hint.evidence}>{hint.evidence}</small>}
  {hint.next&&<small className={expanded?"correction-hint-expanded":"correction-hint-next"} title={hint.next}>{hint.next}</small>}
 </div>;
}

function CorrectionTableRow({children,detail,columns}:{children:React.ReactNode;detail:React.ReactNode;columns:number}){
 return <><tr>{children}</tr>{detail&&<tr className="hr-table-detail"><td colSpan={columns}>{detail}</td></tr>}</>;
}
