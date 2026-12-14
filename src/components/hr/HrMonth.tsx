import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {PageShell} from "@/components/layout/PageShell";
import {useAuth} from "@/lib/auth-context";
import {downloadXlsx} from "@/lib/excel-export";
import type {MonthlyAttendanceRow} from "@/hooks/use-attendance-monthly";
import {peopleRpc,eat} from "../people/people-api";
import {attendanceSource,STAFF_ACTIONS,shiftHours,type StaffContext} from "../people/staff-desk";
import {StaffCorrectionEditor} from "../people/StaffCorrectionEditor";
import {duration,monthly,breaks,type Month,type Session} from "./month";
import {LeaveDesk,RotaPreview} from "./LeaveDesk";

const columns={name:"Employee",department:"Department",plan:"Plan",actual:"Actual",diff:"Difference",pause:"Break",sheet:"Timesheet",late:"Late",sick:"Sick",absent:"Absent",suspended:"SP",leave:"Leave",check:"Review"};
type Key=keyof typeof columns;
const keys=Object.keys(columns) as Key[];
const times=new Set(["actual","plan","diff","pause","sheet"]);
const format=(key:Key,v:string|number|null)=>times.has(key)?duration(v as number|null):v;
const cell="text-left whitespace-nowrap py-2 px-2";
const modes=["Summary","Plan","Actual","Difference","Leave","Rota preview"];
type Props={casino:string;month:string;rows:MonthlyAttendanceRow[];setMonth:(s:string)=>void;timesheet:()=>void;canEdit:boolean};
export function HrMonth({casino,month,rows,setMonth,timesheet,canEdit}:Props){
 const {roles}=useAuth();
 const view=new URLSearchParams(location.search).get("view");
 const [mode,setMode]=useState(view==="leave"?"Leave":view==="preview"&&roles.includes("super_admin")?"Rota preview":"Summary");
 const [search,find]=useState("");
 const [dept,department]=useState("");
 const [issues,filterIssues]=useState(false);
 const [selected,select]=useState(()=>new URLSearchParams(location.search).get("employee")||"");
 const [order,sort]=useState<Key>("name"),[desc,reverse]=useState(false);
 const [editing,edit]=useState<{context:StaffContext;session?:string;employee:string}|null>(null);
 const [notice,message]=useState("");
 const {data,error,isFetching,refetch}=useQuery({queryKey:["hr-month",casino,month],queryFn:()=>peopleRpc<Month>("cms_hr_month",{p_casino:casino,p_month:month}),retry:false,staleTime:0});
 const all=data?monthly(rows,data):[];
 const person=all.find(r=>r.id===selected);
 const visible=all.filter(r=>(!dept||r.department===dept)&&(!issues||r.check>0)&&
  (search===r.id||[r.name,r.department].join(" ").toLowerCase().includes(search.toLowerCase().trim()))).sort((a,b)=>{
  const x=a[order],y=b[order];
  if(x==null||y==null)return x==null&&y==null?a.name.localeCompare(b.name):x==null?1:-1;
  return (desc?-1:1)*(typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y)))||a.name.localeCompare(b.name)||a.id.localeCompare(b.id);
 });
 const days=Array.from(new Set(all.flatMap(r=>r.days.map(d=>d.source.d)))).sort();
 const grid=mode==="Plan"||mode==="Actual"||mode==="Difference";
 const admin=roles.includes("super_admin");
 async function correct(id:string,s?:Session){
  try{
   const ctx=await peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casino,p_session:s?.id||null});
   if(!ctx.can_review)throw Error("Corrections require manager or HR review access.");
   if(s&&!ctx.sessions.some(x=>x.id===s.id))ctx.sessions.push({id:s.id,employee_id:id,full_name:person?.name||"",state:s.status,projection:{effective_opened_at:s.start_at}});
   edit({context:ctx,employee:id,session:s?.id});message("");
  }catch{message("Could not load the correction history. Refresh and try again.")}
 }
 function exportMonth(){
  const summary=[keys.map(k=>columns[k]),...visible.map(r=>keys.map(k=>format(k,r[k])))];
  const details=[["Employee","Department","EAT date","Plan","Actual","Difference","Status","Code","Sheet hours","Approved leave"],...visible.flatMap(r=>r.days.map(d=>[r.name,r.department,d.source.d,duration(d.plan),duration(d.actual),duration(d.diff),d.label,d.code,d.source.effective_hours,d.leave?.kind||""]))];
  const log=[["Employee","Shift date","Action","Time EAT","Source","Corrected"],...visible.flatMap(r=>r.days.flatMap(d=>d.shifts.flatMap(s=>s.events.map(e=>[r.name,d.source.d,STAFF_ACTIONS[e.kind],e.time?eat(e.time):"Unknown",attendanceSource(e.method),e.corrected?"Yes":"No"]))))];
  void downloadXlsx("Attendance-"+month.slice(0,7)+".xlsx",[{name:"Summary",rows:summary},{name:"Days",rows:details},{name:"Events",rows:log}]);
 }
 return <PageShell>
  <div className="flex items-center gap-1.5 flex-wrap border-b pb-2">
   <h1 className="text-base font-semibold mr-auto">Monthly attendance</h1>
   <input type="month" aria-label="Attendance month" className="h-9 w-32 border rounded px-1 bg-background" value={month.slice(0,7)} onChange={e=>{if(e.target.value)setMonth(e.target.value+"-01")}}/>
   <Button size="sm" variant="outline" aria-label="Refresh" title="Refresh" onClick={()=>void refetch()} disabled={isFetching}>↻</Button>
   <Button size="sm" variant="outline" onClick={timesheet}>Timesheet & holidays</Button>
   {!person&&mode!=="Leave"&&mode!=="Rota preview"&&<Button size="sm" disabled={!visible.length} onClick={exportMonth}>Export Excel</Button>}
  </div>
  {notice&&<p role="status">{notice}</p>}
  {error?<p role="alert">Attendance could not be loaded. Retry or open the existing timesheet.</p>:!data?<p role="status">Loading attendance…</p>:person?
  <section className="space-y-2">
   <div className="flex gap-3 flex-wrap items-center"><Button size="sm" variant="outline" onClick={()=>select("")}>← Back</Button><h2 className="font-semibold">{person.name} · {person.department}</h2>
   {canEdit&&<Button size="sm" onClick={()=>void correct(person.id)}>Missing check-in</Button>}</div>
   {person.days.filter(d=>d.slots.length||d.shifts.length||d.leave||d.code||d.source.manual_hours!=null).map(d=>
    <div key={d.source.d} className="border-b py-2 text-sm">
     <div className="flex gap-x-4 gap-y-1 items-center flex-wrap"><b>{d.source.d}</b>
      <span>Plan {d.slots.map(s=>s.shift_code+" "+shiftHours(s,true)).join(", ")||"—"}</span>
      <span>Actual {duration(d.actual)}</span><span>Sheet {duration(d.source.effective_hours*3600)} {d.code} {d.source.manual_hours!=null?"· manual":""}</span>
      <b className="text-primary">{d.label}</b></div>
     {d.shifts.map(s=><div className="flex flex-wrap gap-x-4 gap-y-1 items-center mt-1" key={s.id}>
      {s.events.map((e,i)=><span key={i}>{STAFF_ACTIONS[e.kind]} <b>{e.time?eat(e.time):"Unknown"}</b> <small>{attendanceSource(e.method)}{e.corrected?" · corrected":""}</small></span>)}
      <span>{s.status} · {duration(s.seconds)} · Break {duration(breaks(s))}</span>
      {canEdit&&<Button size="sm" variant="outline" onClick={()=>void correct(person.id,s)}>Request correction</Button>}
     </div>)}
    </div>)}
  </section>:<>
   <nav className="flex gap-1 flex-wrap my-1 [&>button]:px-2 [&>button]:text-xs">{modes.filter(m=>m!=="Rota preview"||admin).map(m=><Button key={m} size="sm" aria-pressed={mode===m} variant={mode===m?"secondary":"ghost"} onClick={()=>setMode(m)}>{m}</Button>)}</nav>
   {mode==="Leave"?<LeaveDesk casino={casino} people={all} data={data} month={month} reload={()=>void refetch()} canEdit={canEdit}/>:mode==="Rota preview"&&admin?<RotaPreview people={all} days={days}/>:<>
    <div className="flex items-center gap-2 flex-wrap mb-2">
     <Input className="h-9 w-44 sm:w-60" placeholder="Search staff" aria-label="Search staff" value={search} onChange={e=>find(e.target.value)}/>
     <select aria-label="Department" className="h-9 border rounded px-2 bg-background" value={dept} onChange={e=>department(e.target.value)}><option value="">All departments</option>{[...new Set(all.map(r=>r.department))].sort().map(d=><option key={d}>{d}</option>)}</select>
     <Button variant={issues?"secondary":"outline"} size="sm" aria-pressed={issues} onClick={()=>filterIssues(!issues)}>Needs review · {all.filter(r=>r.check).length}</Button>
     {(dept||issues||search)&&<Button variant="ghost" size="sm" onClick={()=>{find("");department("");filterIssues(false)}}>Reset</Button>}
     <span className="text-muted-foreground text-xs ml-auto hidden sm:block">{visible.length} employees · EAT</span>
    </div>
    <div className="overflow-x-auto border rounded-md">
     <table className="w-full text-sm tabular-nums" aria-label="Monthly attendance">
      <thead className="bg-muted text-xs"><tr>{(grid?keys.slice(0,2):keys).map(k=><th key={k} className={cell+(k==="department"?" hidden sm:table-cell":"")} aria-sort={order===k?(desc?"descending":"ascending"):"none"}>
       <button onClick={()=>{sort(k);reverse(order===k&&!desc)}}>{columns[k]} {order===k?desc?"↓":"↑":"↕"}</button>
      </th>)}{grid&&days.map(d=><th key={d} className={cell}>{d.slice(-2)}</th>)}</tr></thead>
      <tbody>{visible.map(r=><tr key={r.id} className="border-t hover:bg-muted/50">
       <td className={cell+" sticky left-0 bg-background whitespace-normal min-w-28 max-w-48"}><button className="font-medium text-left break-words hover:underline" onClick={()=>select(r.id)}>{r.name}</button></td>
       <td className={cell+" hidden sm:table-cell"}>{r.department}</td>{grid?r.days.map(d=><td key={d.source.d} className={cell}>
        <button onClick={()=>select(r.id)} title={d.source.d+" · "+d.label}>{mode==="Plan"?d.slots.length?duration(d.plan):d.leave?.kind||"—":mode==="Actual"?d.actual!=null?duration(d.actual):d.label||"—":duration(d.diff)}</button>
       </td>):keys.slice(2).map(k=><td className={cell} key={k}><button className={k==="check"&&r.check?"text-amber-500 font-semibold":""} onClick={()=>select(r.id)}>{format(k,r[k])}</button></td>)}</tr>)}</tbody>
     </table>
    </div>
    {!visible.length&&<p className="p-3">No matching employees.</p>}
    <p className="text-xs text-muted-foreground mt-2">Actual includes breaks and closed shifts only. Difference compares completed days with their plans. Timesheet is the existing payroll input. Leave counts approved calendar dates.</p>
   </>}
  </>}
  {editing&&<StaffCorrectionEditor context={editing.context} casinoId={casino} initialEmployee={editing.employee} initialSession={editing.session||"new"} close={()=>edit(null)} saved={async()=>{edit(null);message("Sent for independent review. Recorded hours stay unchanged until approved.");await refetch()}}/>}
 </PageShell>
}
