import {useListValue} from "@/components/hr/list-memory";
import {useState} from "react";
import {useSearchParams} from "react-router-dom";
import {useQuery} from "@tanstack/react-query";
import {PersonLabel,usePeopleList} from "@/components/hr/PeopleList";
import {useStaffWarnings,useUpdateWarningComment,type StaffWarningRow as Issue} from "@/hooks/use-staff-warnings";
import {useAuth} from "@/lib/auth-context";
import {useCasino} from "@/lib/casino-context";
import {PageShell} from "@/components/layout/PageShell";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {fmtDate} from "@/lib/format-date";
import {peopleRpc} from "@/components/people/people-api";
import {ReviewMonth,nowMonth,actions,type Action} from "@/components/people/ReviewTools";

const kinds={absent:"Absent",suspend:"Suspended",sick:"Sick",late:"Late"};
type Review={issue:string;employee:string;kind:string;date:string;action:Action;note:string;at:string;reviewed:string|null};
type Row=Issue & {review?:Review};

export default function HrWarnings({cctvView=false}:{cctvView?:boolean}={}){
 const [params,setParams]=useSearchParams();
 const current=nowMonth(), year=params.get("y"), month=params.get("m")?.padStart(2,"0");
 const value=year&&month&&/^\d{4}$/.test(year)&&/^(0[1-9]|1[0-2])$/.test(month)?year+"-"+month:current;
 const {activeCasinoId:site,activeCasino}=useCasino();
 const {roles,user}=useAuth();
 const edit=!cctvView&&roles.some(r=>["super_admin","manager","hr"].includes(r));
 const enabled=!!site&&site===activeCasino?.id&&activeCasino.code==="ARU"&&edit;
 const end=new Date(Number(value.slice(0,4)),Number(value.slice(5)),0).getDate();
 const regular=useStaffWarnings(value+"-01",value+"-"+end,!cctvView);
 const cctv=useQuery({
   queryKey:["cctv-attendance-issues",site,user?.id,value],enabled:cctvView&&!!site&&!!user,retry:false,gcTime:0,meta:{persist:false},
   queryFn:()=>peopleRpc<Issue[]>("cms_cctv_attendance_issues",{p_casino:site,p_month:value+"-01"})
 });
 const issues=cctvView?cctv:regular;
 const decisions=useQuery({
   queryKey:["attendance-review",site,user?.id,value],enabled,retry:false,refetchInterval:60000,gcTime:0,meta:{persist:false},
   queryFn:()=>peopleRpc<Review[]>("cms_attendance_review",{p_casino:site,p_mode:"month",p_data:{month:value+"-01"}})
 });
 const rows=(issues.data||[]).filter(w=>w.casino_id===site).map(w=>({...w,review:enabled?decisions.data?.find(r=>
   r.issue===w.id&&r.kind===w.kind&&r.employee===w.employee_id&&r.date===w.business_date):undefined}));
 const selectedDay=params.get("day");
 const [status,setStatus]=useListValue(selectedDay?null:"issues.status",selectedDay&&enabled?"open":"");
 const list=usePeopleList<Row>(rows,[
   ["Date",r=>r.business_date],["Employee",r=>r.employees?.full_name],["Department",r=>r.employees?.department],
   ["Issue",r=>kinds[r.kind]],["Comment",r=>r.comment]
 ],[["All departments",r=>r.employees?.department||""],["All issues",r=>kinds[r.kind]]],true,undefined,selectedDay?undefined:"attendance-issues");
 const shown=list.rows.filter(w=>(!selectedDay||selectedDay===w.business_date)&&(!status||(status==="done")===!!w.review))
   .sort((a,b)=>Number(!!a.review)-Number(!!b.review));
 const ready=enabled&&Array.isArray(decisions.data)&&!decisions.isError;
 const busy=issues.isLoading||enabled&&decisions.isLoading;
 const refresh=async()=>{await Promise.all([issues.refetch(),enabled&&decisions.refetch()])};
 return <PageShell className="space-y-0">
   <h1 className="issue-title">Attendance issues</h1>
   <section className="review-panel">
    <div className="review-tools">
     <ReviewMonth value={value} change={v=>{const next=new URLSearchParams(params);next.delete("day");next.set("y",v.slice(0,4));next.set("m",v.slice(5));setParams(next,{replace:true})}}/>
     {selectedDay&&<Button size="sm" variant="outline" onClick={()=>{const next=new URLSearchParams(params);next.delete("day");setParams(next)}}>{selectedDay} ×</Button>}
     {list.controls("Search name, department or comment",false)}
     {ready&&<select aria-label="Resolution" value={status} onChange={e=>setStatus(e.target.value)}>
      <option value="">All statuses</option><option value="open">Needs action</option><option value="done">Resolved</option>
     </select>}
     <div className="review-counts">{Object.entries(kinds).map(([kind,label])=>{
       const n=shown.filter(w=>w.kind===kind).length;
       return n?<span key={kind} data-kind={kind}>{label} <b>{n}</b></span>:null;
     })}</div>
    </div>
    {enabled&&decisions.isError&&<p role="alert">Actions unavailable. <button onClick={()=>void refresh()}>Retry</button></p>}
    {issues.isError?<p role="alert">Could not load attendance issues.</p>:busy?<p role="status">Loading…</p>:
    !shown.length?<p role="status">{rows.length?"No matches":"No attendance issues this month"}</p>:
     <table className="review-table incident-issues">
      <colgroup><col/><col/><col/><col/><col/>{enabled&&<col/>}</colgroup><thead><tr>{list.headers}{enabled&&<th>Action</th>}</tr></thead>
      <tbody>{shown.map(w=><IssueRow key={w.id+value} row={w} edit={edit} enabled={enabled} ready={ready} refresh={refresh}/>)}</tbody>
     </table>}
   </section>
 </PageShell>;
}
function IssueRow({row:w,edit,enabled,ready,refresh}:{row:Row;edit:boolean;enabled:boolean;ready:boolean;refresh:()=>Promise<void>}){
 const [draft,type]=useState<{text:string;version:string}>();
 const [open,toggle]=useState(false),[action,pick]=useState<Action|"">(""),[busy,wait]=useState(false),[error,fail]=useState("");
 const update=useUpdateWarningComment();
 const name=w.employees?.full_name||"—", reason=draft?.text??w.comment??"";
 const stale=!!draft&&draft.version!==w.updated_at;
 const change=(text:string)=>type({text,version:draft?.version??w.updated_at});
 async function save(resolve:boolean){
   if(stale||busy||resolve&&(!action||!reason.trim()||!ready))return;
   wait(true);fail("");
   try{
    if(resolve){
     const result=await peopleRpc<{id:string}>("cms_attendance_review",{p_casino:w.casino_id,p_mode:"resolve",p_data:{
       id:w.id,employee:w.employee_id,kind:w.kind,date:w.business_date,updated:w.updated_at,note:reason.trim(),action
     }});
     if(!result?.id)throw new Error();
    }else await update.mutateAsync({id:w.id,comment:reason,updated:w.updated_at,site:w.casino_id});
    type(undefined);toggle(false);pick("");await refresh();
   }catch{fail("Could not confirm. Check the latest record before retrying.");await refresh()}
   finally{wait(false)}
 }
 return <tr data-resolved={!!w.review}>
   <td data-label="Date">{fmtDate(w.business_date)}</td>
   <td data-label="Employee"><PersonLabel id={w.employee_id} name={name}/></td>
   <td data-label="Department">{w.employees?.department||"—"}</td>
   <td data-label="Issue"><span className="review-chip" data-kind={w.kind}>{kinds[w.kind]}</span></td>
   <td data-label="Comment">{edit&&!w.review?<div className="review-note">
     <input readOnly={open} maxLength={2000} aria-label={"Comment for "+name} value={reason} disabled={busy} placeholder="Add comment…" onChange={e=>change(e.target.value)}/>
     {stale?<button onClick={()=>type(undefined)}>Changed · reload</button>:draft&&draft.text!==w.comment&&<button disabled={busy} onClick={()=>void save(false)}>Save</button>}
   </div>:w.review?.note||w.comment||"—"}{error&&!open&&<p role="alert">{error}</p>}</td>
   {enabled&&<td data-label="Action">{w.review?<div className="review-result">
     <b>{actions[w.review.action]}</b><small>{w.review.action==="excused"?"Resolved":w.review.reviewed?"Resolved · HR reviewed":"Resolved · Sent to HR"}</small>
   </div>:<Button size="sm" variant="outline" disabled={busy||!ready||stale} onClick={()=>{toggle(true);pick("");fail("")}}>Review</Button>}
   {open&&!w.review&&<Dialog open onOpenChange={v=>{if(!busy)toggle(v)}}><DialogContent className="max-w-md">
    <DialogHeader><DialogTitle>Review attendance issue</DialogTitle><DialogDescription>{name} · {fmtDate(w.business_date)} · {kinds[w.kind]}</DialogDescription></DialogHeader>
    <label className="grid gap-1">Comment<textarea className="border bg-background rounded p-2" maxLength={2000} value={reason} onChange={e=>change(e.target.value)} disabled={busy}/></label>
    <label className="grid gap-1">Action<select className="h-10 rounded border bg-background px-2" value={action} disabled={busy} onChange={e=>pick(e.target.value as Action)}>
      <option value="">Select an action</option>
      <optgroup label="Request HR review">{Object.entries(actions).filter(([k])=>k!=="excused").map(([k,v])=><option key={k} value={k}>{v}</option>)}</optgroup>
      <option value="excused">Valid reason · excused</option>
    </select></label>
    <p className="text-sm text-muted-foreground">{action==="excused"?"Resolve this issue without a case. The attendance mark stays unchanged.":"HR will review the proposed action. No warning or suspension is issued here."}</p>
    {(stale||error)&&<p role="alert">{stale?"Issue changed. Close and reload.":error}</p>}
    <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>toggle(false)}>Cancel</Button>
    <Button disabled={!ready||busy||!action||!reason.trim()||stale||!!error} onClick={()=>void save(true)}>{action==="excused"?"Mark resolved":"Send to HR"}</Button></div>
   </DialogContent></Dialog>}
   </td>}
 </tr>
}
