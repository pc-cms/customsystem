import {TerminalStatus,PayReadiness,ProfileFinance,ProfileHistory} from "./Profile";
import {TerminalLink} from "../staff-master/TerminalLink";
import {useState,type ReactNode} from "react";
import {Link,useSearchParams} from "react-router-dom";
import {useQuery} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {PageShell} from "@/components/layout/PageShell";
import {useAuth} from "@/lib/auth-context";
import type {Employee} from "@/hooks/use-payroll";
import {peopleRpc} from "../people/people-api";
import type {StaffBoard,StaffContext} from "../people/staff-desk";
import type {MatterSummary} from "../people/people-types";
import {todayEAT} from "./month";
const groups:Record<string,(keyof Employee)[]>={
 "Contact":["first_name","last_name","phone","corporate_mail","birthday","gender","nationality"],
 "Employment":["department","position","employment_date","onboarding_date","contract_type","contract_start","contract_end","termination_date","dealer_category","is_pit_boss","job_description","general_details"],
 "Documents & equipment":["license_type","license_available","license_pass_date","uniform_issued","intro_to_work","staff_rules_acknowledged","disciplinary_acknowledged","confidentiality_agreement"],
 "Annual leave":["annual_leave_earned","annual_leave_used","annual_leave_sold"],
 "Payroll":["payroll_status","basic_salary","nssf_number","tax_id","gepf_number"]
};
const columns={full_name:"Employee",no:"Employee No.",department:"Department",position:"Position",payroll_status:"Status",contract_end:"Contract end"};
type Key=keyof typeof columns;
const field="h-9 rounded-md border px-2 bg-background";
const value=(v:unknown)=>typeof v==="boolean"?v?"Yes":"No":String(v??"—")||"—";
const label=(s:string)=>s.replace(/_/g," ").replace(/^./,l=>l.toUpperCase());
export function Directory({employees,site,photo,canEdit}:{employees:Employee[];site:string;photo:(e:Employee)=>ReactNode;canEdit:boolean}){
 const {roles,user}=useAuth();
 const [params,go]=useSearchParams();
 const [query,find]=useState(""),[dept,pick]=useState(""),[due,showDue]=useState(false);
 const [subset,pickSet]=useState("");
 const [sort,order]=useState<Key>("full_name"),[reverse,flip]=useState(false);
 const [error,warn]=useState(""),[busy,save]=useState(false);
 const hr=roles.includes("hr")||roles.includes("super_admin"),operator=hr||roles.includes("manager");
 const today=todayEAT(),until=new Date(Date.parse(today)+30*86400000).toISOString().slice(0,10);
 const roster=employees.filter(e=>e.casino_id===site);
 const selected=roster.find(p=>p.id===params.get("profile"));
 const ready=useQuery({queryKey:["hr-enabled",site,roles,user?.id],enabled:operator,queryFn:()=>peopleRpc<{staff_actual?:boolean}>("cms_people_capabilities",{p_casino:site}),retry:false});
 const pilot=ready.data?.staff_actual===true;
 const numbers=useQuery({queryKey:["hr-numbers",site,user?.id],queryFn:()=>peopleRpc<Record<string,string>>("cms_hr_number",{p_casino:site}),retry:false,enabled:operator&&pilot});
 const overview=useQuery({queryKey:["hr-overview",site,user?.id,roles,pilot,today],enabled:operator&&!selected&&!ready.isLoading,retry:false,refetchInterval:60000,queryFn:async()=>{
  const [desk,requests,cases,month]=await Promise.allSettled([
   peopleRpc<StaffBoard>(pilot?"cms_staff_actual_desk":"cms_staff_checkin_desk",{p_casino:site}),
   peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:site,p_session:null}),
   peopleRpc<MatterSummary[]>("cms_case_inbox_v2",{p_casino:site}),pilot?peopleRpc<import("./month").Month>("cms_hr_month",{p_casino:site,p_month:today.slice(0,7)+"-01"}):Promise.resolve(null)
  ]);
  const board=desk.status==="fulfilled"?desk.value:null;
  const recent=new Map(requests.status==="fulfilled"?requests.value.sessions.map(s=>[s.id,s]):[]);
  const attended=board?.attendance?.map(s=>{
   const linked=recent.get(s.session_id);
   return {...s,plan_key:s.plan_key??(linked?.employee_id===s.employee_id?linked.plan_snapshot?.plan_key:null)};
  });
  const matched=new Map(attended?.filter(s=>s.plan_key).map(s=>[s.plan_key,s]));
  const due=board?.attendance?board.plans.filter(p=>p.plan_date===board.date&&p.starts_at&&Date.parse(p.starts_at)<=Date.parse(board.observed_at)):undefined;
  const uncertain=new Set(attended?.filter(s=>!s.plan_key).map(s=>s.employee_id));
  return {inside:new Set(board?.presence.filter(s=>s.state==="inside").map(s=>s.employee_id)),
   expected:new Set(due?.filter(p=>!matched.has(p.plan_key)&&!uncertain.has(p.employee_id)).map(p=>p.employee_id)),
   late:new Set(due?.filter(p=>Date.parse(matched.get(p.plan_key)?.check_in_at||"")>Date.parse(p.starts_at!)).map(p=>p.employee_id)),
   open:new Set(board?.presence.filter(s=>s.review_required).map(s=>s.employee_id)),loaded:!!board,matchedAvailable:!!board?.attendance,
   leave:month.status==="fulfilled"&&month.value?month.value.leave.filter(l=>["Request","Manager approved"].includes(l.log.at(-1)?.action||"")).length:null,
   review:requests.status==="fulfilled"?requests.value.proposals.filter(p=>!p.review).length:null,
   cases:cases.status==="fulfilled"?cases.value.filter(c=>!["closed","cancelled"].includes(c.state)&&!c.referred).length:null};
 }});
 const n=(e:Employee)=>numbers.data?.[e.id]||"";
 const expiring=(e:Employee)=>e.payroll_status==="active"&&!!e.contract_end&&e.contract_end<=until;
 const get=(e:Employee,k:Key)=>k==="no"?n(e):e[k]||"";
 const missingLicense=(e:Employee)=>e.payroll_status==="active"&&((!!e.license_type&&!e.license_available)||!!e.license_pass_date&&e.license_pass_date<=until);
 const stats=overview.data;
 const selectedSet=subset==="inside"?stats?.inside:subset==="open"?stats?.open:subset==="expected"?stats?.expected:subset==="late"?stats?.late:null;
 const visible=roster.filter(e=>(subset==="license"?missingLicense(e):!subset||!!selectedSet?.has(e.id))&&(!dept||dept===e.department)&&(!due||expiring(e))&&
 [e.full_name,e.position,e.department,n(e)].join(" ").toLowerCase().includes(query.trim().toLowerCase())).sort((a,b)=>{
  const x=get(a,sort),y=get(b,sort);
  return !x||!y?Number(!x)-Number(!y):(reverse?-1:1)*x.localeCompare(y,undefined,{numeric:true})||a.full_name.localeCompare(b.full_name);
 });
 const nav=<nav className="flex gap-x-4 gap-y-2 flex-wrap text-sm font-medium py-2 border-b mb-3">
  <Link to="/staff/master">Overview & employees</Link>
  <Link to="/staff/master?view=sheet">All fields</Link>
  {operator&&<><Link to="/people/staff">Check-in</Link><Link to="/people/staff?view=rota">Rota</Link><Link to="/attendance/monthly">Attendance</Link>{pilot&&<Link to="/attendance/monthly?view=leave">Leave</Link>}<Link to="/people/cases">Discipline</Link><Link to="/people/cases?view=reports">Reports</Link></>}
  {pilot&&roles.includes("super_admin")&&<Link to="/attendance/monthly?view=preview">Rota preview</Link>}
  {(hr||roles.includes("finance_manager"))&&<Link to="/payroll">Payroll</Link>}
 </nav>;
 if(params.has("profile"))return <PageShell>{nav}{selected?<>
  <div className="flex items-center flex-wrap gap-3 border-b pb-4">
   <Button variant="outline" size="sm" onClick={()=>{go({});warn("")}}>← Employees</Button>
   {photo(selected)}<div className="mr-auto max-w-full break-words"><h1 className="text-xl font-semibold">{selected.full_name}</h1>
   <p>{selected.position} · {selected.department} · {selected.payroll_status}</p></div>
   {n(selected)?<b>{n(selected)}</b>:pilot&&hr&&canEdit&&numbers.data&&<form className="flex gap-2 flex-wrap" onSubmit={async ev=>{
    ev.preventDefault();const number=new FormData(ev.currentTarget).get("number");save(true);
    try{await peopleRpc("cms_hr_number",{p_casino:site,p_employee:selected.id,p_number:number});await numbers.refetch();warn("")}
    catch{warn("Number unavailable. Check the employee and number.")}finally{save(false)}
   }}><input name="number" aria-label="Permanent employee number" required placeholder="Employee No." pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,23}" className={field}/>
   <Button size="sm" disabled={busy}>Assign permanent No.</Button></form>}
   {import.meta.env.VITE_HIKVISION_STAGING==="true"&&roles.includes("super_admin")&&<TerminalLink casinoId={site} employees={[selected]}/>}
   {canEdit&&<Button asChild variant="outline"><Link to={"/staff/master?view=sheet&focus="+selected.id}>Edit employee</Link></Button>}
  </div>
  {error&&<p role="alert">{error}</p>}
  {operator&&<div className="flex gap-5 flex-wrap py-3 text-sm text-primary"><Link to={"/attendance/monthly?employee="+selected.id}>Shifts & attendance →</Link>
   <Link to={"/people/cases?employee="+selected.id}>Disciplinary history →</Link><Link to="/people/staff?view=cards">Staff cards →</Link></div>}
  {operator&&<ProfileHistory person={selected} pilot={pilot}/>}
  <div className="grid lg:grid-cols-2 gap-x-8 gap-y-4">
   {Object.entries(groups).filter(([title])=>title!=="Payroll"||hr||roles.includes("finance_manager")).map(([title,fields])=>
    <section key={title}><h2 className="font-semibold border-b py-2 text-primary">{title}</h2>
     <dl className="divide-y text-sm">{fields.map(k=><div key={k} className="grid grid-cols-2 py-2 gap-3"><dt className="text-muted-foreground">{label(k)}</dt><dd className="break-words">{value(selected[k])}</dd></div>)}
      {title==="Annual leave"&&<div className="flex justify-between py-2"><dt>Master balance</dt><dd>{selected.annual_leave_earned-selected.annual_leave_used-selected.annual_leave_sold}</dd></div>}
      {title==="Payroll"&&<ProfileFinance person={selected}/>}
      {title==="Payroll"&&selected.bank&&<div className="py-2">{selected.bank.bank_name} · •••• {selected.bank.account_number?.slice(-4)}</div>}
     </dl>
    </section>)}
  </div></>:<p>Employee unavailable at this location.</p>}</PageShell>;
 return <PageShell><h1 className="text-xl font-semibold">Staff Master</h1>{nav}
  {import.meta.env.VITE_HIKVISION_STAGING==="true"&&roles.includes("super_admin")&&<TerminalStatus site={site}/>} 
  <div className="flex gap-x-5 gap-y-2 flex-wrap text-sm mb-4">
   <b>Active {roster.filter(e=>e.payroll_status==="active").length}</b>
   {operator&&<>{([["inside","In"],["expected","Due without matched check-in"],["late","Late"],["open","Check open shifts"]] as const).map(([k,title])=><button key={k} className={subset===k?"text-primary underline":""} disabled={!stats?.loaded||((k==="expected"||k==="late")&&!stats.matchedAvailable)} aria-pressed={subset===k} onClick={()=>pickSet(subset===k?"":k)}>{title} {stats?.loaded&&((k!=="expected"&&k!=="late")||stats.matchedAvailable)?stats[k].size:"—"}</button>)}
    <Link to="/people/staff?view=confirmations">Corrections {value(stats?.review)}</Link>{pilot&&<Link to="/attendance/monthly?view=leave">Leave pending {value(stats?.leave)}</Link>}<Link to="/people/cases">Open cases {value(stats?.cases)}</Link></>}
   {(hr||roles.includes("finance_manager"))&&<PayReadiness site={site}/>}
   <button title="Based on Staff Master Renew / Pass Date. Verify the expiry date on the licence." aria-pressed={subset==="license"} onClick={()=>pickSet(subset==="license"?"":"license")}>Licence review · missing or Renew ≤ 30 days · {roster.filter(missingLicense).length}</button>
   <button aria-pressed={due} onClick={()=>showDue(!due)} className="text-amber-500">Contracts due or expired · 30 days · {roster.filter(expiring).length}</button>
  </div>
  <div className="flex flex-wrap items-center gap-2 mb-2">
   <input className={field+" grow"} placeholder="Search staff" aria-label="Search staff" value={query} onChange={e=>find(e.target.value)}/>
   <select aria-label="Department" className={field} value={dept} onChange={e=>pick(e.target.value)}><option value="">All departments</option>{[...new Set(roster.map(e=>e.department))].sort().map(d=><option key={d}>{d}</option>)}</select>
   {(dept||query||due||subset)&&<Button variant="ghost" onClick={()=>{pick("");find("");showDue(false);pickSet("")}}>Reset</Button>}
   {canEdit&&<Button size="sm" asChild><Link to="/staff/master?view=sheet&focus=new">Add employee</Link></Button>}
  </div>
  <div className="overflow-x-auto"><table className="text-sm w-full text-left"><thead className="text-xs bg-muted"><tr>
   {(Object.keys(columns) as Key[]).filter(k=>k!=="no"||pilot).map(k=><th key={k} className="p-2" aria-sort={sort===k?reverse?"descending":"ascending":"none"}><button onClick={()=>{flip(k===sort&&!reverse);order(k)}}>{columns[k]} {sort===k?reverse?"↓":"↑":"↕"}</button></th>)}
  </tr></thead><tbody>{visible.map(e=><tr key={e.id} className="border-b hover:bg-muted/40">
   <td className="p-1 sticky left-0 bg-background"><div className="flex gap-2 items-center">{photo(e)}<Link className="font-medium hover:underline" to={"/staff/master?profile="+e.id}>{e.full_name}</Link></div></td>
   {pilot&&<td>{n(e)||"—"}</td>}<td>{e.department}</td><td>{e.position}</td><td>{e.payroll_status}</td><td className={expiring(e)?"text-amber-500":""}>{value(e.contract_end)}</td>
  </tr>)}</tbody></table></div>
 </PageShell>
}
