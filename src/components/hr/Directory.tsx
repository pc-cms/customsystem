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
 const [sort,order]=useState<Key>("full_name"),[reverse,flip]=useState(false);
 const [error,warn]=useState(""),[busy,save]=useState(false);
 const hr=roles.includes("hr")||roles.includes("super_admin"),operator=hr||roles.includes("manager");
 const today=todayEAT(),until=new Date(Date.parse(today)+30*86400000).toISOString().slice(0,10);
 const roster=employees.filter(e=>e.casino_id===site);
 const selected=roster.find(p=>p.id===params.get("profile"));
 const numbers=useQuery({queryKey:["hr-numbers",site,user?.id],queryFn:()=>peopleRpc<Record<string,string>>("cms_hr_number",{p_casino:site}),retry:false,enabled:operator});
 const overview=useQuery({queryKey:["hr-overview",site,user?.id],enabled:operator&&!selected,retry:false,refetchInterval:60000,queryFn:async()=>{
  const [desk,requests,cases]=await Promise.allSettled([
   peopleRpc<StaffBoard>("cms_staff_checkin_desk",{p_casino:site}),
   peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:site,p_session:null}),
   peopleRpc<MatterSummary[]>("cms_case_inbox_v2",{p_casino:site})
  ]);
  const board=desk.status==="fulfilled"?desk.value:null;
  const arrived=new Set(board?.attendance?.map(s=>s.employee_id));
  return {inside:board?.presence.filter(s=>s.state==="inside").length,
   expected:board?new Set(board.plans.filter(p=>p.plan_date===board.date&&!arrived.has(p.employee_id)).map(p=>p.employee_id)).size:null,
   open:board?.presence.filter(s=>s.review_required).length,
   review:requests.status==="fulfilled"?requests.value.proposals.filter(p=>!p.review).length:null,
   cases:cases.status==="fulfilled"?cases.value.filter(c=>!["closed","cancelled"].includes(c.state)&&!c.referred).length:null};
 }});
 const n=(e:Employee)=>numbers.data?.[e.id]||"";
 const expiring=(e:Employee)=>e.payroll_status==="active"&&!!e.contract_end&&e.contract_end<=until;
 const get=(e:Employee,k:Key)=>k==="no"?n(e):e[k]||"";
 const visible=roster.filter(e=>(!dept||dept===e.department)&&(!due||expiring(e))&&
 [e.full_name,e.position,e.department,n(e)].join(" ").toLowerCase().includes(query.trim().toLowerCase())).sort((a,b)=>{
  const x=get(a,sort),y=get(b,sort);
  return !x||!y?Number(!x)-Number(!y):(reverse?-1:1)*x.localeCompare(y,undefined,{numeric:true})||a.full_name.localeCompare(b.full_name);
 });
 const nav=<nav className="flex gap-x-4 gap-y-2 flex-wrap text-sm font-medium py-2 border-b mb-3">
  <Link to="/staff/master">Overview & employees</Link>
  <Link to="/staff/master?view=sheet">All fields</Link>
  {operator&&<><Link to="/people/staff">Check-in</Link><Link to="/attendance/monthly">Attendance</Link><Link to="/attendance/monthly?view=leave">Leave</Link><Link to="/people/cases">Discipline</Link></>}
  {roles.includes("super_admin")&&<Link to="/attendance/monthly?view=preview">Rota preview</Link>}
  {(hr||roles.includes("finance_manager"))&&<Link to="/payroll">Payroll</Link>}
 </nav>;
 if(params.has("profile"))return <PageShell>{nav}{selected?<>
  <div className="flex items-center flex-wrap gap-3 border-b pb-4">
   <Button variant="outline" size="sm" onClick={()=>{go({});warn("")}}>← Employees</Button>
   {photo(selected)}<div className="mr-auto max-w-full break-words"><h1 className="text-xl font-semibold">{selected.full_name}</h1>
   <p>{selected.position} · {selected.department} · {selected.payroll_status}</p></div>
   {n(selected)?<b>{n(selected)}</b>:hr&&canEdit&&numbers.data&&<form className="flex gap-2 flex-wrap" onSubmit={async ev=>{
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
   <Link to={"/people/cases?employee="+selected.id}>Disciplinary history →</Link><Link to="/people/staff">Staff cards →</Link></div>}
  <div className="grid lg:grid-cols-2 gap-x-8 gap-y-4">
   {Object.entries(groups).filter(([title])=>title!=="Payroll"||hr||roles.includes("finance_manager")).map(([title,fields])=>
    <section key={title}><h2 className="font-semibold border-b py-2 text-primary">{title}</h2>
     <dl className="divide-y text-sm">{fields.map(k=><div key={k} className="grid grid-cols-2 py-2 gap-3"><dt className="text-muted-foreground">{label(k)}</dt><dd className="break-words">{value(selected[k])}</dd></div>)}
      {title==="Annual leave"&&<div className="flex justify-between py-2"><dt>Master balance</dt><dd>{selected.annual_leave_earned-selected.annual_leave_used-selected.annual_leave_sold}</dd></div>}
      {title==="Payroll"&&selected.bank&&<div className="py-2">{selected.bank.bank_name} · •••• {selected.bank.account_number?.slice(-4)}</div>}
     </dl>
    </section>)}
  </div></>:<p>Employee unavailable at this location.</p>}</PageShell>;
 const stats=overview.data;
 return <PageShell><h1 className="text-xl font-semibold">Staff Master</h1>{nav}
  <div className="flex gap-x-5 gap-y-2 flex-wrap text-sm mb-4">
   <b>Active {roster.filter(e=>e.payroll_status==="active").length}</b>
   {operator&&<><Link to="/people/staff">In {value(stats?.inside)}</Link><Link to="/people/staff">Expected {value(stats?.expected)}</Link>
    <Link to="/people/staff">Check open shifts {value(stats?.open)}</Link><Link to="/people/staff">Corrections {value(stats?.review)}</Link><Link to="/people/cases">Open cases {value(stats?.cases)}</Link></>}
   <button aria-pressed={due} onClick={()=>showDue(!due)} className="text-amber-500">Contracts due or expired · 30 days · {roster.filter(expiring).length}</button>
  </div>
  <div className="flex flex-wrap items-center gap-2 mb-2">
   <input className={field+" grow"} placeholder="Search staff" aria-label="Search staff" value={query} onChange={e=>find(e.target.value)}/>
   <select aria-label="Department" className={field} value={dept} onChange={e=>pick(e.target.value)}><option value="">All departments</option>{[...new Set(roster.map(e=>e.department))].sort().map(d=><option key={d}>{d}</option>)}</select>
   {(dept||query||due)&&<Button variant="ghost" onClick={()=>{pick("");find("");showDue(false)}}>Reset</Button>}
   {canEdit&&<Button size="sm" asChild><Link to="/staff/master?view=sheet&focus=new">Add employee</Link></Button>}
  </div>
  <div className="overflow-x-auto"><table className="text-sm w-full text-left"><thead className="text-xs bg-muted"><tr>
   {(Object.keys(columns) as Key[]).map(k=><th key={k} className="p-2" aria-sort={sort===k?reverse?"descending":"ascending":"none"}><button onClick={()=>{flip(k===sort&&!reverse);order(k)}}>{columns[k]} {sort===k?reverse?"↓":"↑":"↕"}</button></th>)}
  </tr></thead><tbody>{visible.map(e=><tr key={e.id} className="border-b hover:bg-muted/40">
   <td className="p-1 sticky left-0 bg-background"><div className="flex gap-2 items-center">{photo(e)}<Link className="font-medium hover:underline" to={"/staff/master?profile="+e.id}>{e.full_name}</Link></div></td>
   <td>{n(e)||"—"}</td><td>{e.department}</td><td>{e.position}</td><td>{e.payroll_status}</td><td className={expiring(e)?"text-amber-500":""}>{value(e.contract_end)}</td>
  </tr>)}</tbody></table></div>
 </PageShell>
}
