import {createPortal} from "react-dom";
import {useStaffHeaderSlot} from "./staff-view";
import {useQuery} from "@tanstack/react-query";
import {Link,useSearchParams} from "react-router-dom";
import {useAuth} from "@/lib/auth-context";
import {useModuleWrite} from "@/hooks/use-module-permissions";
import {peopleRpc} from "../people/people-api";
import {business,localNow,addDays} from "../people/cctv-model";
import type {Observation} from "../people/ReportQueue";
import {NewCase} from "../people/NewCase";
import type {LinkOptions,MatterSummary} from "../people/people-types";
import {usePeopleMenu} from "./people-menu";
import {hrPages,coverage,register} from "./workspace";
import {useListValue} from "./list-memory";
import {RegisterTable,type Lane} from "./RegisterTable";

type Visit={name:string;department:string;planned:string|null;entered:string|null;shift:string;status:string};
type Today={day:string;observed:string;rows:Visit[];contracts?:number;corrections?:number;issues?:number};
function useRead<T>(scope:string,site:string,name:string,active:boolean,args:Record<string,unknown>={}){
 return useQuery({queryKey:["hr-work",scope,site,name,args],enabled:active,retry:false,gcTime:0,refetchInterval:60000,
   meta:{persist:false},queryFn:()=>peopleRpc<T>(name,{p_casino:site,...args})});
}
export default function HrWorkspace(){
 const menu=usePeopleMenu();
 const {user,casinoId,roles}=useAuth();
 if(!menu.enabled||!menu.workspace||!user||!menu.siteId||menu.siteId!==casinoId)
   return <p role="alert">HR is unavailable for this account or site.</p>;
 return <Workspace key={menu.scope} menu={menu} site={menu.siteId} roles={roles}/>;
}
function Workspace({menu,site,roles}:{menu:ReturnType<typeof usePeopleMenu>;site:string;roles:readonly string[]}){
 const [params]=useSearchParams();
 const view=params.get("view"), overview=!view,book=view==="register";
 const {has,issues,journal,cases,shift}=hrPages(menu);
 const {user}=useAuth();
 const direct=useModuleWrite("disciplinary_cases") && cases && roles.some(role=>["manager","hr","super_admin"].includes(role));
 const options=useRead<LinkOptions>(menu.scope,site,"cms_case_link_options",book&&direct);
 const writer=useModuleWrite("incidents");
 const manager=roles.includes("manager")||menu.admin,hr=roles.includes("hr")||menu.admin;
 const reports=journal&&menu.tabs.Incidents.some(tab=>tab.label==="CCTV");
 const [days,setDays]=useListValue("register.days",30);
 const end=business(localNow());
 const period={p_from:addDays(end,1-days),p_until:addDays(end,1)};
 const today=useRead<Today>(menu.scope,site,"cms_hr_today",shift&&(overview||view==="coverage"));
 const recent=useRead<Lane>(menu.scope,site,"cms_incident_lane",journal&&book,{...period,p_lane:"cctv",p_pending_only:false});
 const pending=useRead<Lane>(menu.scope,site,"cms_incident_lane",journal&&overview,{...period,p_lane:manager?"manager":hr?"hr":"cctv",p_pending_only:!menu.camera});
 const inbox=useRead<Observation[]>(menu.scope,site,"cms_observations",reports&&(overview||book),{...period,p_pending:overview&&manager});
 const matters=useRead<MatterSummary[]>(menu.scope,site,"cms_case_inbox_v2",cases&&(overview||book));
 const numbers=useRead<Record<string,string>>(menu.scope,site,"cms_case_numbers",cases&&book);
 const d=today.data;
 const status=(failed:boolean)=>failed?"Unavailable":"…";
 const problem=[today,recent,pending,inbox,matters,numbers,options].some(q=>q.isError&&q.isEnabled);
 const retry=()=>[today,recent,pending,inbox,matters,numbers,options].forEach(q=>{if(q.isEnabled)void q.refetch()});
 const queue=(label:string,count:number|string|undefined,to:string)=> <Link to={to}><span>{label}</span><b>{count??"…"} <span aria-hidden="true">›</span></b></Link>;
 const slot=useStaffHeaderSlot("hr-context",overview||book);
 const tools=<div className="hr-tools">
  {writer&&reports&&(menu.camera||menu.admin)&&<Link className="hr-primary" to="/incidents?create=report">+ New report</Link>}
  {writer&&journal&&manager&&<Link to="/incidents?cctv=Manager%20Inbox&create=incident">+ New incident</Link>}
  {book&&direct&&user&&options.data&&<NewCase site={site} actor={user.id} options={options.data} created={retry}/>}
  <button className="ml-auto" onClick={retry}>Refresh</button>
 </div>;
 const issuePath=issues&&d?issues.to+(issues.to.includes("?")?"&":"?")+"y="+d.day.slice(0,4)+"&m="+d.day.slice(5,7)+"&day="+d.day:issues?.to;
 const actions=slot?createPortal(tools,slot):tools;
 return <div className="hr-work">
  {problem&&<p role="alert">Some records could not be loaded. Check access and refresh.</p>}
  {overview?<>{actions}
   {shift&&<section className="hr-overview-shifts"><h2>Shift coverage <span>{d?.day??status(today.isError)}</span></h2>
    {d&&<ShiftSummary rows={d.rows}/>}</section>}
   <div className="hr-queues"><section><h2>{menu.camera?"Follow-up":"Inbox"}</h2>
    {reports&&queue(manager?"Reports awaiting decision":"CCTV reports · "+days+" days",inbox.data?.length??status(inbox.isError),manager?"/incidents?cctv=Manager%20Inbox&pending=1":register+"&type=Report")}
    {journal&&queue(menu.camera?"Incidents · "+days+" days":"Incidents requiring review",(menu.camera?pending.data?.rows.length:pending.data?.pending)??status(pending.isError),
     menu.camera?register+"&type=Incident":"/incidents?pending=1&cctv="+(manager?"Manager%20Inbox":"HR"))}
    {cases&&queue("Open cases",matters.data?.filter(m=>!m.referred&&!["closed","cancelled"].includes(m.state)).length??status(matters.isError),"/people/cases?filter=open")}
    {menu.camera&&journal&&queue("Linked cases",pending.data?new Set(pending.data.rows.flatMap(r=>r.tasks.map(t=>t.number).filter(Boolean))).size:status(pending.isError),register+"&type=Case")}
   </section><section><h2>Attendance & staff</h2>
    {shift&&queue("No check-in",d?.rows.filter(r=>r.status==="No check-in").length??status(today.isError),coverage+"&status=No%20check-in")}
    {issues&&queue("Attendance issues",d?.issues??"View",issuePath!)}
    {has("/people/staff/corrections")&&d?.corrections!=null&&queue("Pending corrections",d.corrections,"/people/staff/corrections?status=Pending")}
    {has("/staff/master")&&d?.contracts!=null&&queue("Contracts · expired or due within 30 days",d.contracts,"/staff/master?filter=contracts")}
   </section></div>
  </>:book&&journal?<>{actions}
   <RegisterTable incidents={recent.data?.rows??[]} observations={inbox.data??[]} cases={matters.data??[]} numbers={numbers.data??{}}
    busy={recent.isFetching||inbox.isFetching||matters.isFetching} days={days} changeDays={setDays} initial={params.get("type")} />
  </>:view==="coverage"&&shift?d?<Visits rows={d.rows} day={d.day}/>:<p>{status(today.isError)}</p>:<p role="alert">View unavailable for this role.</p>}
 </div>;
}

function ShiftSummary({rows}:{rows:Visit[]}){
 return <div className="hr-scroll"><table aria-label="Shift coverage"><thead><tr>
  {["Shift","On rota","Checked in","On site","Checked out","No check-in","Upcoming"].map(h=><th key={h}>{h}</th>)}
 </tr></thead><tbody>{["Day","Night","Unknown","Unplanned"].map(shift=>{
  const group=rows.filter(r=>r.shift===shift);
  if(!group.length&&!["Day","Night"].includes(shift))return null;
  const link=(label:string|number,status="")=><Link to={coverage+"&shift="+shift+"&status="+encodeURIComponent(status)}>{label}</Link>;
  return <tr key={shift}><td>{link(shift)}</td><td>{shift==="Unplanned"?"—":link(group.length)}</td>
   <td>{link(group.filter(r=>r.entered).length,"Checked in")}</td>
   {["In","Out","No check-in","Upcoming"].map(s=><td key={s}>{link(group.filter(r=>r.status===s).length,s)}</td>)}
  </tr>
 })}</tbody></table></div>
}
const time=(s:string|null)=>s?new Date(Date.parse(s)+10800000).toISOString().slice(11,16):"—";
function Visits({rows,day}:{rows:Visit[];day:string}){
 const [params,set]=useSearchParams();
 const [search,find]=useListValue(params.has("status")||params.has("shift")?null:"coverage.search","");
 const [order,sort]=useListValue<keyof Visit>("coverage.order","planned");
 const [desc,flip]=useListValue("coverage.desc",false);
 function filter(key:string,options:string[]){
  return <select aria-label={key} value={params.get(key)??""} onChange={e=>{params.set(key,e.target.value);set(params,{replace:true})}}>
   <option value="">All {key==="status"?"statuses":"shifts"}</option>{options.map(o=><option key={o}>{o}</option>)}</select>;
 }
 const list=rows.filter(r=>(!params.get("shift")||params.get("shift")===r.shift)&&
  (!params.get("status")||(params.get("status")==="Checked in"?!!r.entered:params.get("status")===r.status))&&
  (r.name+" "+r.department).toLowerCase().includes(search.toLowerCase().trim()))
  .sort((a,b)=>(desc?-1:1)*(a[order]??"").localeCompare(b[order]??""));
 return <><div className="hr-tools"><input type="search" placeholder="Search staff" aria-label="Search staff" value={search} onChange={e=>find(e.target.value)}/>
 {filter("shift",["Day","Night","Unknown","Unplanned"])}{filter("status",["Checked in","In","Out","Upcoming","No check-in","Temporary exit","Review","Incomplete"])}
 <button onClick={()=>{find("");set({view:"coverage"})}}>Reset</button><span className="ml-auto">{day} · EAT</span></div>
 <div className="hr-scroll"><table aria-label="Shift attendance"><thead><tr>{(["name","department","shift","planned","entered","status"] as const).map(k=>
  <th key={k} aria-sort={k===order?desc?"descending":"ascending":"none"}><button onClick={()=>{flip(k===order&&!desc);sort(k)}}>{k[0].toUpperCase()+k.slice(1)} {k===order?desc?"↓":"↑":"↕"}</button></th>)}</tr></thead>
 <tbody>{list.map((r,i)=><tr key={i}><td>{r.name}</td><td>{r.department}</td><td>{r.shift}</td><td>{time(r.planned)}</td><td>{time(r.entered)}</td><td>{r.status}</td></tr>)}</tbody></table></div>
 {!list.length&&<p>No employees match these filters.</p>}</>
}
