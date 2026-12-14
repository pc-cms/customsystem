import {useState} from "react";
import {Button} from "@/components/ui/button";
import {useAuth} from "@/lib/auth-context";
import {peopleRpc,eat} from "../people/people-api";
import {duration,monthly,type Month,type Leave} from "./month";

type People=ReturnType<typeof monthly>;
const field="h-9 border rounded px-2 bg-background max-w-full";
export function LeaveDesk({casino,people,data,month,reload,canEdit}:{casino:string;people:People;data:Month;month:string;reload:()=>void;canEdit:boolean}){
 const {roles,user}=useAuth();
 const [busy,setBusy]=useState(false),[msg,notice]=useState("");
 const [op,choose]=useState<{id:string;action:string}|null>(null);
 const hr=roles.some(r=>r==="hr"||r==="super_admin"),manager=roles.some(r=>r==="manager"||r==="super_admin");
 const person=(id:string)=>people.find(e=>e.id===id)?.name||"Former employee";
 function buttons(l:Leave){
  const last=l.log.at(-1);
  const actions:string[]=[];
  if(last?.action==="Request"&&manager&&l.requester!==user?.id)actions.push("Manager approved","Rejected");
  if(last?.action==="Manager approved"&&hr&&last.actor!==user?.id)actions.push("Approved","Rejected");
  if(last&&!["Cancelled","Rejected"].includes(last.action)&&(hr||(last.action==="Request"&&l.requester===user?.id)))actions.push("Cancelled");
  return canEdit&&actions.map(action=><Button key={action} size="sm" variant="outline" onClick={()=>{notice("");choose({id:l.id,action})}}>{action==="Rejected"?"Reject":action==="Cancelled"?"Cancel leave":action==="Approved"?"HR approval":"Manager approval"}</Button>);
 }
 return <section className="space-y-3">
  {canEdit&&!op&&<Button size="sm" onClick={()=>{notice("");choose({id:crypto.randomUUID(),action:"Request"})}}>New leave request</Button>}
  {msg&&<p role="status">{msg}</p>}
  {op&&<form className="bg-muted/30 border p-3 rounded-md flex flex-wrap gap-3 items-end" onSubmit={async e=>{
   e.preventDefault();if(busy)return;setBusy(true);
   const values=Object.fromEntries(new FormData(e.currentTarget));
   try{await peopleRpc("cms_hr_leave",{p_casino:casino,p_id:op.id,p_action:op.action,p_data:values});notice("Saved");choose(null);reload()}
   catch(e){notice((e as Error).message)}finally{setBusy(false)}
  }}>
   {op.action==="Request"?<>
   <label>Employee<br/><select className={field} name="employee" required defaultValue=""><option value="">Choose employee</option>{people.map(e=><option key={e.id} value={e.id}>{e.name} · {e.department}</option>)}</select></label>
   <label>Leave type<br/><select className={field} name="kind">{["Annual","Sick","Unpaid"].map(k=><option key={k}>{k}</option>)}</select></label>
   <label>From<br/><input className={field} required name="first" type="date" defaultValue={month}/></label>
   <label>Until<br/><input className={field} required name="last" type="date"/></label>
   <label>Chargeable days<br/><input className={field+" w-24"} type="number" name="days" min="0.5" step="0.5" required/></label>
   </>:<b>{op.action} · {person(data.leave.find(l=>l.id===op.id)?.employee_id||"")}</b>}
   <label>Reason / reference<br/><input className={field} name="reason" required maxLength={500}/></label>
   <Button disabled={busy}>Confirm</Button><Button type="button" disabled={busy} variant="outline" onClick={()=>choose(null)}>Back</Button>
  </form>}
  {!data.leave.length&&<p>No leave requests for this month.</p>}
  {data.leave.map(l=><div key={l.id} className="border-b py-2 flex flex-wrap gap-3 text-sm items-center">
   <b>{person(l.employee_id)}</b><span>{l.kind} · {l.first_day} – {l.last_day} · {l.days} days</span><span className="text-primary">{l.log.at(-1)?.action}</span>
   <details><summary>History</summary>{l.log.map((entry,i)=><p key={i}>{eat(entry.at_time)} · {entry.action} · {entry.reason}</p>)}</details>{buttons(l)}
  </div>)}
  <p className="text-xs text-muted-foreground">Approved dates appear on the attendance review and rota preview. Published shifts and pay are unchanged.</p>
 </section>
}

export function RotaPreview({people,days}:{people:People;days:string[]}){
 const [dept,setDept]=useState("");
 const [draft,change]=useState<Record<string,string>>({});
 const [week,move]=useState(0);
 const [search,find]=useState("");
 const visible=people.filter(p=>(!dept||p.department===dept)&&p.name.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>a.department.localeCompare(b.department)||a.name.localeCompare(b.name));
 const dates=days.slice(week,week+7);
 return <section className="space-y-3">
  <div className="flex gap-2 flex-wrap"><input className={field} placeholder="Search staff" value={search} onChange={e=>find(e.target.value)}/>
   <select aria-label="Preview department" className={field} value={dept} onChange={e=>setDept(e.target.value)}><option value="">All departments</option>{[...new Set(people.map(p=>p.department))].map(d=><option key={d}>{d}</option>)}</select>
   <Button size="sm" disabled={!week} onClick={()=>move(week-7)}>Previous</Button><Button size="sm" disabled={week+7>=days.length} onClick={()=>move(week+7)}>Next</Button>
   <Button size="sm" variant="outline" onClick={()=>change({})}>Reset draft</Button></div>
  <p className="text-xs text-muted-foreground">Super Admin preview · test edits stay on this screen. Hours show published plans only. Orange marks leave conflicts.</p>
  <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr><th>Employee</th><th>Department</th>{dates.map(d=><th key={d}>{d.slice(5)}</th>)}<th>Month</th></tr></thead>
   <tbody>{visible.map(p=><tr key={p.id} className="border-t"><td className="whitespace-nowrap pr-3">{p.name}</td><td>{p.department}</td>
    {dates.map(date=>{const day=p.days.find(d=>d.source.d===date);const key=p.id+date;
     return <td key={date} className="p-1"><input aria-label={p.name+" "+date} className={"border rounded w-20 text-center h-8 "+(day?.leave&&day.slots.length?"bg-orange-500/30":draft[key]!=null?"bg-primary/20":"bg-muted/40")} value={draft[key]??day?.slots.map(s=>s.shift_code).join(" / ")??""} onChange={e=>change({...draft,[key]:e.target.value})}/>{day?.leave?.kind}</td>})}
    <td>{duration(p.plan)}</td></tr>)}</tbody></table></div>
 </section>
}
