import {Link} from "react-router-dom";
import {useQuery} from "@tanstack/react-query";
import {useAuth} from "@/lib/auth-context";
import {supabase} from "@/integrations/supabase/client";
import {useStaffAdvances} from "@/hooks/use-staff-advances";
import {useStaffLoans,usePeriodForMonth,usePayrollChecklist,type Employee} from "@/hooks/use-payroll";
import {eat,peopleRpc} from "../people/people-api";
import type {StaffContext} from "../people/staff-desk";
import {available,duration,todayEAT,type Month} from "./month";

const today=()=>todayEAT().split("-").map(Number);
export function PayReadiness({site}:{site:string}){
 const [y,m]=today(),period=usePeriodForMonth(y,m);
 const current=period.data?.casino_id===site?period.data:null;
 const checks=usePayrollChecklist(current?.id);
 return <Link to={current?"/payroll/"+current.id:"/payroll"}>Payroll · {period.isError?"Unavailable":period.isLoading?"…":current?
  current.status+" · "+(checks.data?checks.data.length+" checklist issues":"verify checklist"):"No period"}</Link>;
}
export function ProfileFinance({person}:{person:Employee}){
 const [y,m]=today(),advances=useStaffAdvances(y,m),loans=useStaffLoans();
 const paid=advances.data?.filter(a=>a.casino_id===person.casino_id&&a.employee_id===person.id&&a.paid_out).reduce((v,a)=>v+Number(a.amount),0);
 const debt=loans.data?.filter(l=>l.casino_id===person.casino_id&&l.employee_id===person.id&&l.status==="active").reduce((v,l)=>v+Math.max(0,Number(l.principal)-Number(l.repaid||0)),0);
 return <div className="flex gap-4 flex-wrap py-2"><span>Issued advances this month · {paid?.toLocaleString()??"—"}</span><Link to="/payroll/loans">Active loan balance · {debt?.toLocaleString()??"—"}</Link></div>;
}
export function ProfileHistory({person,pilot}:{person:Employee;pilot:boolean}){
 const {user,roles}=useAuth(),site=person.casino_id,month=todayEAT().slice(0,7)+"-01";
 const changes=useQuery({queryKey:["hr-role-timeline",site,user?.id,person.id],retry:false,queryFn:async()=>{
  const {data,error}=await supabase.from("employee_role_history").select("position,department,effective_from").eq("employee_id",person.id).order("effective_from",{ascending:false});
  if(error)throw error;
  return data;
 }});
 const ledger=useQuery({enabled:pilot,queryKey:["hr-month",site,month,user?.id,roles],retry:false,queryFn:()=>peopleRpc<Month>("cms_hr_month",{p_casino:site,p_month:month})});
 const access=useQuery({queryKey:["hr-card-state",site,user?.id],retry:false,queryFn:()=>peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:site,p_session:null})});
 const card=access.data?.employees?.find(e=>e.id===person.id)?.has_card;
 const balance=ledger.data?.balances?.[person.id],sessions=ledger.data?.actual.filter(s=>s.employee_id===person.id);
 const elapsed=sessions?.filter(s=>s.status==="closed"&&s.seconds!=null);
 const events=ledger.data?.leave.filter(l=>l.employee_id===person.id).flatMap(l=>l.log.map(a=>({at:a.at_time,text:l.kind+" · "+l.days+" days · "+a.action})))||[];
 const start=person.employment_date||person.onboarding_date;
 const end=person.termination_date&&person.termination_date<todayEAT()?person.termination_date:todayEAT();
 return <section className="border-b pb-3 text-sm space-y-2">
  <div className="flex gap-4 flex-wrap">
   {start&&start<=end&&<span>Service · {Math.floor((Date.parse(end)-Date.parse(start))/86400000)} days</span>}
   <span>Closed shifts this month · {elapsed?.length?duration(elapsed.reduce((n,s)=>n+Number(s.seconds),0)):"—"}</span>
   {pilot&&<Link className="text-primary" to={"/attendance/monthly?view=leave&employee="+person.id}>Leave · {balance?available(balance)+" days available":"View requests"}</Link>}
   <span>Staff card · {card==null?"Unknown":card?"Registered":"Not registered"}</span>
  </div>
  <details><summary className="cursor-pointer text-primary">History · employment, positions and leave</summary>
   {changes.isError&&<p>Position history unavailable</p>}
   {changes.data?.map((r,i)=><p key={i}>{r.effective_from} · {r.department} · {r.position}</p>)}
   {start&&<p>{start} · Employment started</p>}
   {person.contract_start&&<p>{person.contract_start} · Contract started</p>}
   {person.termination_date&&<p>{person.termination_date} · End of employment</p>}
   {events.sort((a,b)=>b.at.localeCompare(a.at)).map((r,i)=><p key={i}>{new Date(Date.parse(r.at)+10800000).toISOString().slice(0,10)} · {r.text}</p>)}
  </details>
 </section>;
}

type Terminal={provider:string;label:string;enabled:boolean;last_attempt:string|null;last_success:string|null;latest:string|null;duplicates:number;unknown:number;errors:number};
export function TerminalStatus({site}:{site:string}){
 const {user,roles}=useAuth();
 const sources=useQuery({queryKey:["hr-terminal-state",site,user?.id],enabled:roles.includes("super_admin"),retry:false,refetchInterval:60000,queryFn:()=>peopleRpc<Terminal[]>("cms_terminal_health",{p_casino:site})});
 return <details className="text-sm mb-2"><summary>Terminal diagnostics · staging only</summary>
  {sources.isError?<p>Diagnostics unavailable</p>:!sources.data?.length?<p>No verified sources</p>:sources.data.map(t=><div className="p-2 border-b flex gap-4 flex-wrap" key={t.label}>
   <b>{t.provider} · {t.label}</b><span>{t.enabled?"Test feed enabled":"Disabled"}</span>
   <span>Last attempt {t.last_attempt?eat(t.last_attempt):"—"} · {t.latest||"No sync"}</span>
   <span>Last success {t.last_success?eat(t.last_success):"—"}</span><span>Unknown IDs {t.unknown} · duplicates {t.duplicates} · errors / review {t.errors}</span>
  </div>)}
 </details>;
}
