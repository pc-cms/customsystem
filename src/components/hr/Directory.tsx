import {DepartmentEditor} from "./DepartmentEditor";
import {DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem} from "@/components/ui/dropdown-menu";
import {useListPosition,useStaffMemory} from "./staff-view";
import { Users, ChevronDown, ChevronRight, Search, UserPlus, ListChecks, Briefcase, Table2, Check, X, ArrowUpDown, ArrowUp, ArrowDown, AlertCircle, FileText, BadgeCheck, SlidersHorizontal } from "lucide-react";
import "./directory.css";
import {EmployeeProfile} from "./EmployeeProfile";
import {profileAccess} from "./profile-model";
import {useMyEffectivePerms} from "@/hooks/use-module-permissions";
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
const columns={full_name:"Employee",department:"Department",position:"Position",payroll_status:"Status",contract_end:"Contract end"};
type Key=keyof typeof columns;
const field="h-9 rounded-md border px-2 bg-background";
const value=(v:unknown)=>typeof v==="boolean"?v?"Yes":"No":String(v??"—")||"—";
const label=(s:string)=>s.replace(/_/g," ").replace(/^./,l=>l.toUpperCase());
export function Directory({employees,site,photo,canEdit}:{employees:Employee[];site:string;photo:(e:Employee)=>ReactNode;canEdit:boolean}){
 const {roles,user}=useAuth();
 const permissions=useMyEffectivePerms();
 const rights=profileAccess(roles.includes("super_admin"),permissions.isError?undefined:permissions.data);
 const [params,go]=useSearchParams();
 const scope=site+":"+user?.id;
 useListPosition(scope,params.has("profile"));
 const [query,find]=useStaffMemory(scope,"query",""),[dept,pick]=useStaffMemory(scope,"dept",""),[due,showDue]=useStaffMemory(scope,"due",false);
 const [subset,pickSet]=useStaffMemory(scope,"subset","");
 const [sort,order]=useStaffMemory<Key>(scope,"sort","full_name"),[reverse,flip]=useStaffMemory(scope,"reverse",false);
 const hr=roles.includes("hr")||roles.includes("super_admin"),operator=hr||roles.includes("manager"),cardAccess=hr||roles.includes("finance_manager");
 const today=todayEAT(),until=new Date(Date.parse(today)+30*86400000).toISOString().slice(0,10);
 const siteEmployees=employees.filter(e=>e.casino_id===site);
 const hasFormer=import.meta.env.VITE_STAFF_MOBILITY==="true";
 const roster=hasFormer?siteEmployees.filter(e=>!(e.payroll_status==="inactive"&&e.termination_date&&e.termination_date<=today)):siteEmployees;
 const selected=siteEmployees.find(p=>p.id===params.get("profile"));
 const capability=useQuery({queryKey:["hr-enabled",site,roles,user?.id],gcTime:0,retry:false,enabled:hr&&!!user?.id&&rights.live,
  queryFn:()=>peopleRpc<{staff_actual?:boolean}>("cms_people_capabilities",{p_casino:site})});
 const actual=hr&&rights.live&&!capability.isError&&capability.data?.staff_actual===true;
 const numbers=useQuery({queryKey:["hr-numbers",site,user?.id,roles],gcTime:0,retry:false,enabled:actual,
  queryFn:()=>peopleRpc<Record<string,string>>("cms_hr_number",{p_casino:site})});
 const numberMap=actual&&!numbers.isError?numbers.data:undefined;
 const overview=useQuery({queryKey:["hr-overview",site,user?.id,roles,today,rights,actual],enabled:operator && (rights.live||rights.cases),retry:false,gcTime:0,refetchInterval:60000,queryFn:async()=>{
  const [desk,requests,cases]=await Promise.allSettled([
   rights.live?peopleRpc<StaffBoard>(actual?"cms_staff_actual_desk":"cms_staff_checkin_desk",{p_casino:site}):null,
   rights.live?peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:site,p_session:null}):null,
   rights.cases?peopleRpc<MatterSummary[]>("cms_case_inbox_v2",{p_casino:site}):null
  ]);
  const board=desk.status==="fulfilled"?desk.value:null;
  const recent=new Map(requests.status==="fulfilled"&&requests.value?requests.value.sessions.map(s=>[s.id,s]):[]);
  const attended=board?.attendance?.map(s=>{
   const linked=recent.get(s.session_id);
   return {...s,plan_key:s.plan_key??(linked?.employee_id===s.employee_id?linked.plan_snapshot?.plan_key:null)};
  });
  const keyOf=(r:{employee_id:string;plan_key?:string|null})=>JSON.stringify([r.employee_id,r.plan_key]);
  const matched=new Map(attended?.filter(s=>s.plan_key).map(s=>[keyOf(s),s]));
  const due=board?.attendance?board.plans.filter(p=>p.plan_date===board.date&&p.starts_at&&Date.parse(p.starts_at)<=Date.parse(board.observed_at)):undefined;
  const uncertain=new Set(attended?.filter(s=>!s.plan_key).map(s=>s.employee_id));
  const live={board:board?{...board,attendance:attended}:null,context:requests.status==="fulfilled"?requests.value:null,matters:cases.status==="fulfilled"?cases.value:null};
  return {live,inside:new Set(board?.presence.filter(s=>s.state==="inside").map(s=>s.employee_id)),
   expected:new Set(due?.filter(p=>!matched.has(keyOf(p))&&!uncertain.has(p.employee_id)).map(p=>p.employee_id)),
   late:new Set(due?.filter(p=>!matched.get(keyOf(p))?.has_unknown_times&&Date.parse(matched.get(keyOf(p))?.check_in_at||"")>Date.parse(p.starts_at!)).map(p=>p.employee_id)),
   open:new Set(board?.presence.filter(s=>s.review_required).map(s=>s.employee_id)),loaded:!!board,matchedAvailable:!!board?.attendance,
   review:requests.status==="fulfilled"&&requests.value?requests.value.proposals.filter(p=>!p.review).length:null,
   cases:cases.status==="fulfilled"&&cases.value?cases.value.filter(c=>!["closed","cancelled"].includes(c.state)&&!c.referred).length:null};
 }});
 const expiring=(e:Employee)=>e.payroll_status==="active"&&!!e.contract_end&&e.contract_end<=until;
 const get=(e:Employee,k:Key)=>(k==="department"?e.department_name||e.department:e[k])||"";
 const missingLicense=(e:Employee)=>e.payroll_status==="active"&&((!!e.license_type&&!e.license_available)||!!e.license_pass_date&&e.license_pass_date<=until);
 const stats=overview.isError?undefined:overview.data;
 const selectedSet=subset==="inside"?stats?.inside:subset==="open"?stats?.open:subset==="expected"?stats?.expected:subset==="late"?stats?.late:null;
 const visible=roster.filter(e=>(subset==="active"?e.payroll_status==="active":subset==="license"?missingLicense(e):!subset||!!selectedSet?.has(e.id))&&(!dept||dept===(e.department_name||e.department))&&(!due||expiring(e))&&
 [e.full_name,e.position,e.department,numberMap?.[e.id]].join(" ").toLowerCase().includes(query.trim().toLowerCase())).sort((a,b)=>{
  const x=get(a,sort),y=get(b,sort);
  return !x||!y?Number(!x)-Number(!y):(reverse?-1:1)*x.localeCompare(y,undefined,{numeric:true})||a.full_name.localeCompare(b.full_name);
 });

 const [filtersOpen, toggleFilters] = useState(false);
 const filtered = Boolean(dept || query || due || subset);
 const reset = () => { pick(""); find(""); showDue(false); pickSet(""); };
 if(params.has("profile"))return <PageShell className="hr-dir">
   {selected && cardAccess && user?.id ? <EmployeeProfile key={selected.id} person={selected} photo={photo(selected)}
     numberValue={numberMap?.[selected.id]} canAssign={canEdit&&!!numberMap} reloadNumbers={async()=>{await numbers.refetch()}}
     actor={user.id} rights={rights} live={stats?.live} canEdit={canEdit} canEndEmployment={canEdit&&hr} back={()=>go({})}/>
    : <p>Employee unavailable at this location. <Link to="/staff/master" className="underline">Back to employees</Link></p>}
 </PageShell>;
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
 return <PageShell className="hr-dir employee-directory">
   <h1 className="sr-only">Employee List</h1><DepartmentEditor site={site}/>
   <div className="hr-tools hr-toolbar">
     <label className="relative">
       <Search className="absolute top-2.5 left-3 text-muted-foreground" size={16}/>
       <input className={field+" pl-9 w-full"} placeholder={numberMap?"Search staff or employee no.":"Search staff"} aria-label="Search staff" value={query} onChange={e=>find(e.target.value)}/>
     </label>
     <select aria-label="Department" className={field} value={dept} onChange={e=>pick(e.target.value)}>
       <option value="">All departments</option>
       {[...new Set(roster.map(e=>e.department_name||e.department).filter(Boolean))].sort().map(d=><option key={d}>{d}</option>)}
     </select>
     <Button variant="outline" size="compact" aria-controls="employee-filters" aria-expanded={filtersOpen} onClick={()=>toggleFilters(!filtersOpen)}>
       <SlidersHorizontal/>Filters{(due||subset) ? " ("+(Number(due)+Number(!!subset))+")" : ""}
     </Button>
     {filtered && <Button variant="ghost" size="compact" onClick={reset}><X/>Reset</Button>}
     <span role="status" className="ml-auto text-sm text-muted-foreground">{visible.length} of {roster.length} employees</span>
     <DropdownMenu>
       <DropdownMenuTrigger asChild><Button variant="outline" size="compact">More<ChevronDown/></Button></DropdownMenuTrigger>
       <DropdownMenuContent align="end" className="min-w-44">
         <DropdownMenuItem asChild><Link to="/staff/master?view=sheet"><Table2/>All fields</Link></DropdownMenuItem>
         {roles.includes("super_admin")&&<DropdownMenuItem asChild><Link to="/staff/playlist"><Users/>Team notes</Link></DropdownMenuItem>}
         {operator&&rights.live&&<DropdownMenuItem asChild><Link to="/people/staff/corrections"><ListChecks/>Corrections <b>{value(stats?.review)}</b></Link></DropdownMenuItem>}
         {operator&&rights.cases&&<DropdownMenuItem asChild><Link to="/people/cases"><Briefcase/>Open cases <b>{value(stats?.cases)}</b></Link></DropdownMenuItem>}
       </DropdownMenuContent>
     </DropdownMenu>
     {canEdit && <Button size="compact" asChild className="hr-primary">
       <Link to="/staff/master?view=sheet&focus=new"><UserPlus/>Add employee</Link>
     </Button>}
   </div>
   <div id="employee-filters" className="hr-filters" data-open={filtersOpen} role="group" aria-label="Filter employees">
     {quick("active","Active",roster.filter(e=>e.payroll_status==="active").length,"good","Active employees")}
     {operator && rights.live && <>
       {quick("inside","Checked in",stats?.loaded?stats.inside.size:undefined,"good","Currently on site")}
       {quick("expected","No check-in",stats?.matchedAvailable?stats.expected.size:undefined,"warn","Started shifts today without a matching check-in. Verify before acting.")}
       {quick("late","Late",stats?.matchedAvailable?stats.late.size:undefined,"warn","Check-in after the scheduled start")}
       {quick("open","Review shifts",stats?.loaded?stats.open.size:undefined,"warn","Open shifts that need checking")}
     </>}
     {quick("license","Licence review",roster.filter(missingLicense).length,"warn","Missing licence or renewal date within 30 days. Verify the licence.",<BadgeCheck/>)}
     {quick("contracts","Contract review",roster.filter(expiring).length,"warn","Active staff with expired contracts or contracts ending within 30 days",<FileText/>)}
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
             <Link to={"/staff/master?profile="+e.id}><span>{e.full_name}{numberMap?.[e.id]&&<small className="ml-2 text-muted-foreground break-all">{numberMap[e.id]}</small>}</span><ChevronRight aria-hidden/></Link>
           </div></td>
           
           <td data-field="Department">{value(e.department_name||e.department)}</td>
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
