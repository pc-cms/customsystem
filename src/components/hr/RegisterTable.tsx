import { Link,useSearchParams } from "react-router-dom";
import { useListValue } from "./list-memory";
import { localNow,addDays } from "../people/cctv-model";
import { HUMAN_STATES,type MatterSummary } from "../people/people-types";
import type { Observation } from "../people/ReportQueue";
type Task={name:string;stage:string;state:string|null;number:string|null;closedAt:string|null};
export type Lane={pending:number;rows:{id:string;at:string;staff:string|null;type:string|null;tasks:Task[]}[]};
type Row={id:string;type:"Report"|"Incident"|"Case";at:string;staff:string;subject:string;status:string;to:string;closed:boolean};
type Props={incidents:Lane["rows"];observations:Observation[];cases:MatterSummary[];numbers:Record<string,string>;days:number;changeDays:(n:number)=>void;initial:string|null;busy:boolean};
export function registerRows({incidents,observations,cases,numbers,days}:Pick<Props,"incidents"|"observations"|"cases"|"numbers"|"days">){
 const rows:Row[]=[];
 const url=(kind:string,id:string,channel:string)=>"/incidents?cctv="+encodeURIComponent(channel)+"&"+kind+"="+encodeURIComponent(id)+"&days="+days;
 for(const r of observations)rows.push({id:r.id,type:"Report",at:r.at,staff:r.staff,subject:r.type,
  status:r.incident?"Converted":r.decision?"Report only":"Awaiting Manager",closed:!!(r.incident||r.decision),to:url("report",r.id,r.canDecide?"Manager Inbox":"CCTV")});
 const known=new Set(Object.values(numbers));
 for(const r of incidents){
  const tasks=r.tasks;
  const closed=(t:Task)=>!!t.closedAt||t.stage==="Closed"||["closed","cancelled"].includes(t.state??"");
  const stages=[...new Set(tasks.map(t=>closed(t)?"Closed":t.stage))];
  const channel=stages.some(s=>["Manager","Next Action"].includes(s))?"Manager Inbox":stages.some(s=>["HR","Suspension"].includes(s))?"HR":"CCTV";
  const to=url("incident",r.id,channel);
  rows.push({id:r.id,type:"Incident",at:r.at,staff:r.staff||tasks.map(t=>t.name).join(", "),subject:r.type||"Incident",
    status:stages.join(" · ")||"Recorded",closed:tasks.length>0&&tasks.every(closed),to});
  for(const t of tasks)if(t.number&&!known.has(t.number)){
   known.add(t.number);
   rows.push({id:t.number,type:"Case",at:r.at,staff:t.name,subject:t.number+" · linked incident",status:HUMAN_STATES[t.state??""]||t.stage,closed:closed(t),to});
  }
 }
 for(const c of cases){
  const at=new Date(Date.parse(c.created_at)+10800000).toISOString().slice(0,19);
  if(at.slice(0,10)<addDays(localNow().slice(0,10),1-days))continue;
  rows.push({id:c.id,type:"Case",at,staff:c.full_name,subject:numbers[c.id]||c.department,status:c.referred?"On hold":HUMAN_STATES[c.state]||c.state,
    closed:["closed","cancelled"].includes(c.state),to:"/people/cases?employee="+c.employee_id+"&matter="+c.id});
 }
 return rows;
}
export function RegisterTable(props:Props){
 const [params,setParams]=useSearchParams();
 const [search,find]=useListValue("register.search","");
 const [saved,save]=useListValue("register.type","");
 const [status,filter]=useListValue("register.status","");
 const [order,sort]=useListValue<keyof Omit<Row,"closed">>("register.sort","at");
 const [desc,reverse]=useListValue("register.desc",true);
 const kind=props.initial??saved;
 const rows=registerRows(props).filter(r=>(!kind||r.type===kind)&&(!status||(status==="Closed"?r.closed:!r.closed))&&
   [r.subject,r.staff,r.status].join(" ").toLowerCase().includes(search.trim().toLowerCase()))
   .sort((a,b)=>(desc?-1:1)*(a[order]||"").localeCompare(b[order]||""));
 const choose=(value:string)=>{save(value);params.delete("type");setParams(params,{replace:true})};
 return <><div className="hr-tools">
  <input type="search" aria-label="Search register" placeholder="Search employee, issue or case" value={search} onChange={e=>find(e.target.value)}/>
  <select aria-label="Record type" value={kind} onChange={e=>choose(e.target.value)}><option value="">All types</option><option>Report</option><option>Incident</option><option>Case</option></select>
  <select aria-label="Record status" value={status} onChange={e=>filter(e.target.value)}><option value="">All statuses</option><option>Open</option><option>Closed</option></select>
  <select aria-label="Register period" value={props.days} onChange={e=>props.changeDays(Number(e.target.value))}>{[7,30,90].map(n=><option key={n} value={n}>{n} days</option>)}</select>
  <button onClick={()=>{choose("");find("");filter("");props.changeDays(30)}}>Reset</button>
  <span className="ml-auto" role="status">{props.busy?"Loading…":rows.length+" records"}</span>
 </div>
 <div className="hr-scroll"><table aria-label="Incident register"><thead><tr>
 {(["at","type","staff","subject","status"] as const).map((key,i)=><th key={key} aria-sort={order===key?desc?"descending":"ascending":"none"}><button onClick={()=>{reverse(order===key&&!desc);sort(key)}}>
 {["Time · EAT","Type","Employee","Subject","Status"][i]} {order===key?desc?"↓":"↑":"↕"}</button></th>)}<th>Action</th></tr></thead>
 <tbody>{rows.map(r=><tr key={r.type+r.id}><td className="whitespace-nowrap">{r.at.slice(0,16).replace("T"," ")}</td><td>{r.type}</td><td>{r.staff||"—"}</td><td>{r.subject}</td><td>{r.status}</td>
 <td><Link to={r.to} aria-label={"Open "+r.type+" "+r.subject}>Open</Link></td></tr>)}</tbody></table></div>
 {!props.busy&&!rows.length&&<p>No records match these filters.</p>}</>
}
