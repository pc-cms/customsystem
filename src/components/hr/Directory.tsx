import { Users, Menu, ChevronDown, ChevronRight, Search, UserPlus, LogIn, CalendarDays, Clock3, ListChecks, Briefcase, BarChart3, Wallet, Table2, Check, X, ArrowUpDown, ArrowUp, ArrowDown, AlertCircle, FileText, BadgeCheck, SlidersHorizontal } from "lucide-react";
import "./directory.css";
import {ProfileHistory} from "./Profile";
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
const todayEAT=()=>new Date(Date.now()+10800000).toISOString().slice(0,10);
const groups:Record<string,(keyof Employee)[]>={
 "Contact":["first_name","last_name","phone","corporate_mail","birthday","gender","nationality"],
 "Employment":["department","position","employment_date","onboarding_date","contract_type","contract_start","contract_end","termination_date","dealer_category","is_pit_boss","job_description","general_details"],
 "Documents & equipment":["license_type","license_available","license_pass_date","uniform_issued","intro_to_work","staff_rules_acknowledged","disciplinary_acknowledged","confidentiality_agreement"],
 "Annual leave":["annual_leave_earned","annual_leave_used","annual_leave_sold"],
 "Payroll":["payroll_status","basic_salary","nssf_number","tax_id","gepf_number"]
};
const columns={full_name:"Employee",department:"Department",position:"Position",payroll_status:"Status",contract_end:"Contract end"};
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
 const hr=roles.includes("hr")||roles.includes("super_admin"),operator=hr||roles.includes("manager");
 const today=todayEAT(),until=new Date(Date.parse(today)+30*86400000).toISOString().slice(0,10);
 const roster=employees.filter(e=>e.casino_id===site);
 const selected=roster.find(p=>p.id===params.get("profile"));
 const overview=useQuery({queryKey:["hr-overview",site,user?.id,roles,today],enabled:operator,retry:false,refetchInterval:60000,queryFn:async()=>{
  const [desk,requests,cases]=await Promise.allSettled([
   peopleRpc<StaffBoard>("cms_staff_checkin_desk",{p_casino:site}),
   peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:site,p_session:null}),
   peopleRpc<MatterSummary[]>("cms_case_inbox_v2",{p_casino:site})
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
   review:requests.status==="fulfilled"?requests.value.proposals.filter(p=>!p.review).length:null,
   cases:cases.status==="fulfilled"?cases.value.filter(c=>!["closed","cancelled"].includes(c.state)&&!c.referred).length:null};
 }});
 const expiring=(e:Employee)=>e.payroll_status==="active"&&!!e.contract_end&&e.contract_end<=until;
 const get=(e:Employee,k:Key)=>e[k]||"";
 const missingLicense=(e:Employee)=>e.payroll_status==="active"&&((!!e.license_type&&!e.license_available)||!!e.license_pass_date&&e.license_pass_date<=until);
 const stats=overview.data;
 const selectedSet=subset==="inside"?stats?.inside:subset==="open"?stats?.open:subset==="expected"?stats?.expected:subset==="late"?stats?.late:null;
 const visible=roster.filter(e=>(subset==="active"?e.payroll_status==="active":subset==="license"?missingLicense(e):!subset||!!selectedSet?.has(e.id))&&(!dept||dept===e.department)&&(!due||expiring(e))&&
 [e.full_name,e.position,e.department].join(" ").toLowerCase().includes(query.trim().toLowerCase())).sort((a,b)=>{
  const x=get(a,sort),y=get(b,sort);
  return !x||!y?Number(!x)-Number(!y):(reverse?-1:1)*x.localeCompare(y,undefined,{numeric:true})||a.full_name.localeCompare(b.full_name);
 });

 const [menu, setMenu] = useState(false);
 const [filtersOpen, toggleFilters] = useState(false);
 const filtered = Boolean(dept || query || due || subset);
 const reset = () => { pick(""); find(""); showDue(false); pickSet(""); };
 const nav = <nav aria-label="Staff navigation" className="hr-nav">
   <div className="hr-mobile-bar">
   <button type="button" className="hr-toggle" aria-expanded={menu} onClick={()=>setMenu(!menu)}>
     <Menu/> HR menu <ChevronDown/>
   </button>
   <button className="hr-toggle" type="button" aria-expanded={filtersOpen} onClick={()=>toggleFilters(!filtersOpen)}>
     <SlidersHorizontal/> Filters{(subset || due) && " (" + (Number(!!subset)+Number(due)) + ")"}
   </button>
   </div>
   <div className="hr-links" data-open={menu}>
     <Link to="/staff/master" aria-current="page"><Users/>Employees</Link>
     <Link to="/staff/master?view=sheet"><Table2/>All fields</Link>
     {operator && <>
       <Link to="/people/staff"><LogIn/>Check-in</Link>
       <Link to="/people/staff?view=rota"><CalendarDays/>Rota</Link>
       <Link to="/attendance/monthly"><Clock3/>Attendance</Link>
       <Link to="/people/staff?view=confirmations"><ListChecks/>Corrections <b>{value(stats?.review)}</b></Link>
       
       <Link to="/people/cases" title="Disciplinary cases · open count"><Briefcase/>Open cases <b>{value(stats?.cases)}</b></Link>
       <Link to="/people/cases?view=reports"><BarChart3/>Reports</Link>
     </>}
     
     {(hr||roles.includes("finance_manager")) && <Link to="/payroll"><Wallet/>Payroll</Link>}
   </div>
 </nav>;
 if(params.has("profile"))return <PageShell className="hr-dir">{selected?<>
  <div className="flex items-center flex-wrap gap-3 border-b pb-4">
   <Button variant="outline" size="sm" onClick={()=>{go({})}}>← Employees</Button>
   <span className="hr-photo">{photo(selected)}</span><div className="mr-auto max-w-full break-words"><h1 className="text-xl font-semibold">{selected.full_name}</h1>
   <p className="text-sm text-muted-foreground">{[selected.position, selected.department, label(selected.payroll_status || "")].filter(Boolean).join(" · ")}</p></div>
   {canEdit&&<Button asChild className="hr-primary"><Link to={"/staff/master?view=sheet&focus="+selected.id}>Edit employee</Link></Button>}
  </div>
  {operator&&<div className="hr-links hr-shortcuts"><Link to="/attendance/monthly">Monthly attendance →</Link>
   <Link to="/people/cases">Disciplinary cases →</Link><Link to="/people/staff?view=cards">Staff cards →</Link></div>}
  {operator&&<ProfileHistory person={selected}/>}
  <div className="grid lg:grid-cols-2 gap-x-8 gap-y-4">
   {Object.entries(groups).filter(([title])=>title!=="Payroll"||hr||roles.includes("finance_manager")).map(([title,fields])=>
    <section key={title} className="rounded-lg border border-border/40 bg-card px-4"><h2 className="font-semibold border-b border-border/40 py-3">{title}</h2>
     <dl className="divide-y text-sm">{fields.map(k=><div key={k} className="grid grid-cols-2 py-2 gap-3"><dt className="text-muted-foreground">{label(k)}</dt><dd className="break-words">{value(selected[k])}</dd></div>)}
      {title==="Annual leave"&&<div className="flex justify-between py-2"><dt>Master balance</dt><dd>{selected.annual_leave_earned-selected.annual_leave_used-selected.annual_leave_sold}</dd></div>}

      {title==="Payroll"&&selected.bank&&<div className="py-2">{selected.bank.bank_name} · •••• {selected.bank.account_number?.slice(-4)}</div>}
     </dl>
    </section>)}
  </div></>:<p>Employee unavailable at this location. <Link to="/staff/master" className="underline">Back to employees</Link></p>}</PageShell>;

 const keys = (Object.keys(columns) as Key[]);
 const quick = (key:string, title:string, count:number|undefined, tone:string, hint:string, icon?:ReactNode) => {
   const contract = key === "contracts";
   const pressed = contract ? due : subset === key;
   return <button key={key} title={hint} aria-pressed={pressed} disabled={count==null}
     onClick={()=>contract ? showDue(!due) : pickSet(pressed?"":key)}>
     {pressed ? <Check/> : icon}
     {title} <b data-tone={count ? tone : ""}>{count ?? "—"}</b>
   </button>;
 };
 return <PageShell className="hr-dir">
   <header className="flex items-center gap-3">
     <h1 className="text-xl font-semibold mr-auto">Staff Master</h1>
     {canEdit && <Button size="compact" asChild className="hr-primary">
       <Link to="/staff/master?view=sheet&focus=new"><UserPlus/>Add employee</Link>
     </Button>}
   </header>
   {nav}
   
   <div className="hr-filters" data-open={filtersOpen} role="group" aria-label="Filter employees">
     {quick("active","Active",roster.filter(e=>e.payroll_status==="active").length,"good","Active employees")}
     {operator && <>
       {quick("inside","Checked in",stats?.loaded?stats.inside.size:undefined,"good","Currently on site")}
       {quick("expected","No check-in",stats?.matchedAvailable?stats.expected.size:undefined,"warn","Started shifts today without a matching check-in. Verify before acting.")}
       {quick("late","Late",stats?.matchedAvailable?stats.late.size:undefined,"warn","Check-in after the scheduled start")}
       {quick("open","Review shifts",stats?.loaded?stats.open.size:undefined,"warn","Open shifts that need checking")}
     </>}
     {quick("license","Licence review",roster.filter(missingLicense).length,"warn","Missing licence or renewal date within 30 days. Verify the licence.",<BadgeCheck/>)}
     {quick("contracts","Contract review",roster.filter(expiring).length,"warn","Active staff with expired contracts or contracts ending within 30 days",<FileText/>)}
   </div>
   <div className="hr-tools">
     <label className="relative">
       <Search className="absolute top-2.5 left-3 text-muted-foreground" size={16}/>
       <input className={field+" pl-9 w-full"} placeholder="Search staff" aria-label="Search staff" value={query} onChange={e=>find(e.target.value)}/>
     </label>
     <select aria-label="Department" className={field} value={dept} onChange={e=>pick(e.target.value)}>
       <option value="">All departments</option>
       {[...new Set(roster.map(e=>e.department).filter(Boolean))].sort().map(d=><option key={d}>{d}</option>)}
     </select>
     {filtered && <Button variant="ghost" size="compact" onClick={reset}><X/>Reset</Button>}
     <span role="status" className="ml-auto text-sm text-muted-foreground">{visible.length} of {roster.length} employees</span>
   </div>
   {subset && !filtersOpen && <p className="hr-mobile-selected">Filtered by {({active:"Active",inside:"Checked in",expected:"No check-in",open:"Review shifts",late:"Late",license:"Licence review"} as Record<string,string>)[subset]}</p>}
   {due && <p className="text-sm text-muted-foreground">Active employees with expired contracts or contracts ending in the next 30 days.</p>}
   {subset==="expected" && <p className="text-sm text-muted-foreground">No matching check-in for a shift already started today. Verify the record before marking an absence.</p>}
   {subset==="license" && <p className="text-sm text-muted-foreground">Missing licence or renewal due within 30 days. Check the date on the licence.</p>}
   <div className="hr-mobile-sort">
     <label htmlFor="employee-sort">Sort by</label>
     <select className={field} id="employee-sort" value={sort}
       onChange={event=>{order(event.target.value as Key);flip(false)}}>
       {keys.map(key=><option key={key} value={key}>{columns[key]}</option>)}
     </select>
     <Button size="compact" variant="outline" onClick={()=>flip(!reverse)}
       aria-label={reverse?"Sort ascending":"Sort descending"}>
       {reverse ? <ArrowDown/> : <ArrowUp/>}{sort==="contract_end"?(reverse?"Latest":"Earliest"):(reverse?"Z–A":"A–Z")}
     </Button>
   </div>
   <div className="hr-table">
     <table aria-label="Employees">
       <thead><tr>{keys.map(k=>{
         const Arrow = sort!==k ? ArrowUpDown : reverse ? ArrowDown : ArrowUp;
         return <th key={k} aria-sort={sort===k?reverse?"descending":"ascending":"none"}>
           <button onClick={()=>{flip(k===sort&&!reverse);order(k)}}>{columns[k]}<Arrow/></button>
         </th>;
       })}</tr></thead>
       <tbody>{visible.map(e=>{
         const expired = expiring(e) && e.contract_end! < today;
         return <tr key={e.id}>
           <td><div className="hr-name">
             <span className="hr-photo" title={canEdit && !e.photo_url ? "Add photo" : undefined}>{photo(e)}</span>
             <Link to={"/staff/master?profile="+e.id}>{e.full_name}<ChevronRight aria-hidden/></Link>
           </div></td>
           
           <td data-field="Department">{value(e.department)}</td>
           <td data-field="Position">{value(e.position)}</td>
           <td className="hr-status"><span className="hr-tag" data-tone={e.payroll_status==="active"?"good":""}>
             {label(value(e.payroll_status))}
           </span></td>
           <td className="hr-contract" data-field="Contract end">
             <div>{e.contract_end ? <time dateTime={e.contract_end}>{contractDate(e.contract_end)}</time> : "—"}
               {expiring(e) && <span className="hr-tag" data-tone={expired?"bad":"warn"}>
                 <AlertCircle/>{expired?"Expired":e.contract_end===today?"Ends today":"Due soon"}
               </span>}
             </div>
           </td>
         </tr>;
       })}</tbody>
     </table>
     {!visible.length && <div className="text-center py-6 text-sm">
       {filtered ? <>No employees match these filters. <button className="underline" onClick={reset}>Clear filters</button></> : "No employees at this location."}
     </div>}
   </div>
 </PageShell>;
}

const dateFormat = new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
function contractDate(date:string) {
 const day = new Date(date);
 return Number.isNaN(day.valueOf()) ? date : dateFormat.format(day);
}
