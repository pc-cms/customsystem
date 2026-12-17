import {Fragment as ReactFragment,useEffect,useState} from "react";
import {useTableOrder} from "./useTableOrder";
import {RefreshCw} from "lucide-react";
import {Button} from "@/components/ui/button";
import {peopleRpc,eat} from "./people-api";
import {BUTTON,CONTROL,type Choice} from "./people-types";
import {usePeopleCommand} from "./use-people-command";
type Report={month:string;as_of:string;registered_distinct_source_episodes:number;unlinked_source_episodes:number;rows:{employee_id:string;full_name:string;department:string;counts:Record<string,number>}[];definitions:Record<string,string>};
const metrics:Record<string,string>={registered_episodes:"Registered episodes (allegations)",confirmed_findings:"Confirmed human findings",warnings_active:"Active warnings (as of)",warnings_expired:"Expired warnings (as of)",warnings_issued_unserved:"Warnings pending service",open_overdue:"Open overdue actions",open_without_deadline:"Open without deadline",hearings_scheduled:"Hearings scheduled in month",hearings_held:"Hearings held in month",decisions_accepted:"Accepted human decisions",decisions_superseded:"Superseded decisions",judicial_holds:"CMA / Court holds",retention_review_due:"Manual retention reviews due"};
const primary=["registered_episodes","confirmed_findings","warnings_active","warnings_expired","open_overdue","hearings_held","decisions_accepted"];
const short:Record<string,string>={registered_episodes:"Episodes",confirmed_findings:"Confirmed",warnings_active:"Active warnings",warnings_expired:"Expired warnings",open_overdue:"Overdue",hearings_held:"Hearings held",decisions_accepted:"Decisions"};
function Measures({rows}:{rows:Report["rows"]}) {
 const labels:Record<string,string>={name:"Employee",department:"Department",...short};
 const sort=useTableOrder<string>(labels,"name");
 const value=(row:Report["rows"][number])=>sort.key==="name"?row.full_name:
   sort.key==="department"?row.department:row.counts[sort.key]||0;
 const ordered=[...rows].sort((a,b)=>{
   const x=value(a),y=value(b);
   const delta=typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y),"en",{numeric:true});
   return (sort.reverse?-1:1)*delta || a.full_name.localeCompare(b.full_name) || a.employee_id.localeCompare(b.employee_id);
 });
 return <div className="case-measures">
  {sort.mobile("Sort warning measures")}
  <table aria-label="Monthly measures by employee">
   <thead><tr>{Object.keys(labels).map(k=><ReactFragment key={k}>{sort.heading(k,"text-left")}</ReactFragment>)}</tr></thead>
   <tbody>{ordered.map(r=><tr key={r.employee_id+"-"+r.department}>
    <td><details>
     <summary className="cursor-pointer font-medium" title="Other measures">{r.full_name}</summary>
     <dl className="space-y-1 py-2 text-xs">{Object.keys(metrics).filter(k=>!primary.includes(k)).map(k=>
      <div className="flex justify-between gap-2" key={k}><dt>{metrics[k]}</dt><dd>{r.counts[k]||0}</dd></div>)}</dl>
    </details></td>
    <td>{r.department}</td>
    {primary.map(k=><td key={k} data-label={short[k]}>{r.counts[k]||0}</td>)}
   </tr>)}</tbody>
  </table>
 </div>;
}

export function MonthlyDashboard({casinoId,employees=[]}:{casinoId:string;employees?:Choice[]}){
 const [month,setMonth]=useState(new Date(Date.now()+10800000).toISOString().slice(0,7)),[asOf,setAsOf]=useState(""),[employee,setEmployee]=useState(""),[department,setDepartment]=useState(""),[report,setReport]=useState<Report|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{let live=true;setBusy(true);setError("");setReport(null);
  peopleRpc<Report>("cms_people_month_dashboard",{p_casino:casinoId,p_month:month+"-01",p_as_of:asOf?asOf+":00+03:00":null,p_employee:employee||null,p_department:department||null}).then(r=>{if(live)setReport(r);}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setBusy(false);});
  return()=>{live=false;};
 },[casinoId,month,asOf,employee,department,revision]);
 const departments=[...new Set([department,...employees.map(e=>e.label.split(" · ")[1]||""),...(report?.rows.map(r=>r.department)||[])].filter(Boolean))].sort();
 return <section className="space-y-2" aria-label="Monthly disciplinary dashboard"><p className="text-sm text-muted-foreground">Current CMS location · EAT. Reported episodes and confirmed human findings are counted separately.</p>
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 [&_select]:min-w-0 [&_label]:min-w-0 [&_label:first-child]:col-span-2 sm:[&_label:first-child]:col-span-1"><label className="grid gap-1 text-sm">Month<input className={CONTROL} type="month" required value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value);}}/></label><label className="grid gap-1 text-sm">Employee<select className={CONTROL} value={employee} onChange={e=>setEmployee(e.target.value)}><option value="">All employees</option>{employees.map(e=><option key={e.id} value={e.id}>{e.label}</option>)}</select></label><label className="grid gap-1 text-sm">Department<select className={CONTROL} value={department} onChange={e=>setDepartment(e.target.value)}><option value="">All departments</option>{departments.map(d=><option key={d}>{d}</option>)}</select></label></div>
  <div className="flex flex-wrap items-center gap-3">{(department||employee||asOf)&&<Button size="sm" variant="ghost" onClick={()=>{setEmployee("");setDepartment("");setAsOf("")}}>Reset filters</Button>}<details className="flex-1 min-w-0"><summary className="text-sm cursor-pointer">Historical as-of time</summary><label className="grid gap-1 text-sm max-w-sm mt-2">As-of EAT (optional)<input className={CONTROL} type="datetime-local" value={asOf} onChange={e=>setAsOf(e.target.value)}/></label></details><Button variant="outline" size="sm" aria-label="Refresh monthly report" disabled={busy} onClick={()=>setRevision(v=>v+1)}><RefreshCw className="w-4 h-4 mr-2"/>Refresh report</Button></div>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{busy&&<p className="text-sm text-muted-foreground">Loading monthly measures…</p>}
  {report&&<><p className="text-xs text-muted-foreground">As of <strong className="text-foreground tabular-nums">{eat(report.as_of)}</strong> · {report.registered_distinct_source_episodes} distinct source episodes · {report.unlinked_source_episodes} not linked to a matter</p>
   <dl className="case-totals">{primary.map(k=><div key={k}>
    <dt>{k==="registered_episodes"?"Distinct registered episodes":metrics[k]}</dt>
    <dd>{k==="registered_episodes"?report.registered_distinct_source_episodes:report.rows.reduce((sum,r)=>sum+(r.counts[k]||0),0)}</dd>
   </div>)}</dl>
   {!!report.rows.length&&<Measures rows={report.rows}/>}
   {!report.rows.length&&<p className="border rounded-md p-6 text-center text-sm text-muted-foreground">No visible matters in this reporting scope.</p>}
   <details><summary className="text-sm cursor-pointer">How measures are counted</summary><dl className="text-sm space-y-3 mt-3">{Object.entries(report.definitions).map(([k,v])=><div key={k}><dt className="font-medium">{metrics[k]||k.replace(/_/g," ")}</dt><dd className="text-muted-foreground">{v}</dd></div>)}</dl></details>
  </>}
 </section>;
}

type Policy={version:number;written_months:number;final_months:number;preparation_hours:number;retention_days:number;source_reference:string;review_note:string};
export function PolicyPanel({casinoId,canReview,aru=false}:{casinoId:string;canReview:boolean;aru?:boolean}){
 const [loaded,markLoaded]=useState(false);
 const [policy,setPolicy]=useState<Policy|null>(null),[written,setWritten]=useState("6"),[final,setFinal]=useState("6"),[hours,setHours]=useState("48"),[days,setDays]=useState(aru?"365":""),[source,setSource]=useState(""),[note,setNote]=useState("");
 const cmd=usePeopleCommand(),refresh=async()=>setPolicy(await peopleRpc("cms_people_policy_get",{p_casino:casinoId}));
 const setError=cmd.setError;
 useEffect(()=>{let live=true;markLoaded(false);setPolicy(null);setDays(aru?"365":"");setWritten("6");setFinal("6");setHours("48");setSource("");setNote("");peopleRpc<Policy|null>("cms_people_policy_get",{p_casino:casinoId}).then(p=>{if(live){markLoaded(true);setPolicy(p);if(p){setWritten(String(p.written_months));setFinal(String(p.final_months));setHours(String(p.preparation_hours));setDays(String(p.retention_days));setSource(p.source_reference);setNote(p.review_note);}}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[casinoId,setError,aru]);
 if(!loaded)return <p role="status">{cmd.error||"Loading HR policy..."}</p>;
 return <details open={aru&&!policy}><summary>Warning duration, preparation and record retention</summary>
 {policy?<p>Version {policy.version}: written {policy.written_months} calendar months; final {policy.final_months} calendar months; normal preparation {policy.preparation_hours} hours; manual retention review after {policy.retention_days} days. Source: {policy.source_reference}. Review: {policy.review_note}</p>:<><p>No reviewed policy. HR review is required before issuing warnings.</p><p>A retention review never deletes records automatically.</p></>}
 <p>Guideline 9(2) is cited as six months individually from issue. This configurable policy must be checked by HR/legal. Changing it does not recalculate issued warnings. Expired warnings are inactive; history stays restricted. Retention requires human review and respects judicial holds.</p>
 {cmd.error&&<p role="alert">{cmd.error}</p>}{cmd.notice&&<p role="status">{cmd.notice}</p>}
 {canReview&&<form className="grid gap-2" onSubmit={async e=>{e.preventDefault();await cmd.command("cms_people_policy_review",{p_casino:casinoId,p_written_months:Number(written),p_final_months:Number(final),p_preparation_hours:Number(hours),p_retention_days:Number(days),p_source:source,p_note:note},refresh);}}>
 {([["Written warning: calendar months",written,setWritten,1],["Final warning: calendar months",final,setFinal,1],["Normal preparation hours",hours,setHours,48],["Days until manual retention review",days,setDays,180]] as const).map(([label,v,s,min])=><label key={label}>{label}<input className={CONTROL} type="number" min={min} required value={v} onChange={e=>s(e.target.value)}/></label>)}
 {aru&&!policy&&<button type="button" className="text-left text-primary underline" onClick={()=>{setWritten("6");setFinal("6");setHours("48");setDays("365");setSource("GN 42, Schedule Guideline 9(2) · ELRA s.37(6) · CMS HR policy 6/6/48/365");setNote("Individual calendar months from issue. Manual review after 365 days. Preserve legal holds and restricted history. No automatic deletion.")}}>Fill policy terms · verify before saving</button>}
 <label>Reviewed source and version<input className={CONTROL} required value={source} onChange={e=>setSource(e.target.value)}/></label><label>HR/legal review, rationale and retention safeguards<textarea className={CONTROL} required value={note} onChange={e=>setNote(e.target.value)}/></label><button className={BUTTON} disabled={cmd.busy}>Save approved policy</button></form>}
 </details>;
}
