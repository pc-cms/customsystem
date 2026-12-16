import {RefreshCw} from "lucide-react";
import {createPortal} from "react-dom";
import {PersonLabel} from "./PeopleList";
import {useLayoutEffect, useState} from "react";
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
import {duration,monthly,breaks,timing,type Month,type Session} from "./month";
import {LeaveDesk} from "./LeaveDesk";
import {RotaPreview,type Clipboard} from "./RotaPreview";

const columns={name:"Employee",department:"Department",plan:"Plan",actual:"Actual",diff:"Difference",pause:"Break",sheet:"Timesheet",late:"Late",early:"Early out",sick:"Sick",absent:"Absent",suspended:"SP",leave:"Leave",check:"Review"};
type Key=keyof typeof columns;
const keys=Object.keys(columns) as Key[];
const times=new Set(["actual","plan","diff","pause","sheet"]);
const format=(key:Key,v:string|number|null)=>times.has(key)?duration(v as number|null):v;
const cell="text-left whitespace-nowrap px-2 py-1";
const modes=["Summary","Plan","Actual","Difference","Leave","Rota preview"];
type Props={preview?:boolean;clipboard?:Clipboard;copy?:(v:Clipboard)=>void;stay?:(s:string)=>void;casino:string;month:string;rows:MonthlyAttendanceRow[];setMonth:(s:string)=>void;timesheet:()=>void;canEdit:boolean};
export function HrMonth({preview,clipboard,copy,stay,casino,month,rows,setMonth,timesheet,canEdit}:Props){
 const {roles,user}=useAuth();
 const [host,setHost]=useState<HTMLElement|null>(null);
 useLayoutEffect(()=>{setHost(document.getElementById("monthly-navigation"));});
 const [day,focusDay]=useState("");
 const view=new URLSearchParams(location.search).get("view");
 const [sortDay,daySort]=useState("");
 const [mode,setMode]=useState((preview||view==="preview")&&roles.includes("super_admin")?"Rota preview":view==="leave"?"Leave":"Summary");
 const [search,find]=useState("");
 const [dept,department]=useState("");
 const [issues,filterIssues]=useState(false);
 const [selected,select]=useState(()=>view==="leave"?"":new URLSearchParams(location.search).get("employee")||"");
 const [order,sort]=useState<Key>("name"),[desc,reverse]=useState(false);
 const [editing,edit]=useState<{context:StaffContext;session?:string;employee:string}|null>(null);
 const [notice,message]=useState("");
 const {data,error,isFetching,refetch}=useQuery({queryKey:["hr-month",casino,month,user?.id,roles],queryFn:()=>peopleRpc<Month>("cms_hr_month",{p_casino:casino,p_month:month}),retry:false,staleTime:0});
 // A day sort belongs to one month. Do not leave a hidden sort on a new grid.
 useLayoutEffect(()=>{daySort("");focusDay("");},[month]);
 const all=data?monthly(rows,data):[];
 const person=all.find(r=>r.id===selected);
 const visible=all.filter(r=>(!dept||r.department===dept)&&(!issues||r.check>0)&&
  (search===r.id||[r.name,r.department].join(" ").toLowerCase().includes(search.toLowerCase().trim()))).sort((a,b)=>{
  const metric=(row:typeof a)=>{
   if(!sortDay)return row[order];
   const day=row.days.find(d=>d.source.d===sortDay);
   return mode==="Plan"?day?.plan:mode==="Actual"?day?.actual:day?.diff;
  };
  const x=metric(a),y=metric(b);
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
 const navigation=<>{modes.filter(m=>m!=="Rota preview"||admin).map(m=><Button key={m} size="sm" aria-current={mode===m?"page":undefined} aria-pressed={mode===m} variant={mode===m?"secondary":"ghost"} onClick={()=>{select("");focusDay("");if(m!=="Rota preview"){stay?.("");copy?.(null)}daySort("");setMode(m)}}>{m}</Button>)}</>;
 return <PageShell>
  {host ? createPortal(navigation,host) : <nav className="flex flex-wrap gap-1">{navigation}</nav>}
  <div className="people-controls">
   <h1 className="sr-only">Monthly attendance</h1>
   <input type="month" aria-label="Attendance month" className="h-9 w-44 border rounded px-1 bg-background" value={month.slice(0,7)} onChange={e=>{if(e.target.value){stay?.(mode==="Rota preview"?e.target.value+"-01":"");setMonth(e.target.value+"-01")}}}/>
   <Button size="sm" variant="outline" aria-label="Refresh" title="Refresh" onClick={()=>void refetch()} disabled={isFetching}><RefreshCw size={16} aria-hidden/></Button>
   <Button size="sm" variant="outline" onClick={timesheet}>Timesheet & holidays</Button>
   {!person&&mode!=="Leave"&&mode!=="Rota preview"&&<Button size="sm" disabled={!visible.length} onClick={exportMonth}>Export Excel</Button>}
  </div>
  {selected&&!person&&data&&<p role="status">Employee unavailable for this month. <button onClick={()=>select("")}>Clear selection</button></p>}
  {notice&&<p role="status">{notice}</p>}
  {error?<p role="alert">Attendance could not be loaded. Retry or open the existing timesheet.</p>:!data?<p role="status">Loading attendance…</p>:person?
  <section className="space-y-2">
   <div className="flex gap-3 flex-wrap items-center"><Button size="sm" variant="outline" onClick={()=>{select("");focusDay("")}}>← All employees</Button><h2 className="font-semibold">{person.name} · {person.department}</h2>
   {canEdit&&<Button size="sm" onClick={()=>void correct(person.id)}>Missing check-in</Button>}</div>
   {day&&<Button size="sm" variant="outline" onClick={()=>focusDay("")}>All days</Button>}
   {person.days.filter(d=>day?d.source.d===day:d.slots.length||d.shifts.length||d.leave||d.code||d.source.manual_hours!=null||d.source.effective_hours>0).map(d=>
    <div key={d.source.d} className="border-b py-2 text-sm">
     <div className="flex gap-x-4 gap-y-1 items-center flex-wrap"><b>{d.source.d}</b>
      <span>Plan {d.slots.map(s=>s.shift_code+" "+shiftHours(s,true)).join(", ")||"—"}</span>
      <span>Actual {duration(d.actual)}</span><span>Sheet {duration(d.source.effective_hours*3600)} {d.code} {d.source.manual_hours!=null?"· manual":""}</span>
      <b className="text-primary">{d.label}</b></div>
     {d.shifts.map(s=><div className="flex flex-wrap gap-x-4 gap-y-1 items-center mt-1" key={s.id}>
      {s.events.map((e,i)=><span key={i}>{STAFF_ACTIONS[e.kind]} <b>{e.time?eat(e.time):"Unknown"}</b> <small>{attendanceSource(e.method)}{e.corrected?" · corrected":""}</small></span>)}
      {Number(timing(s,d.slots).late)>0&&<span className="text-amber-500">Late {duration(timing(s,d.slots).late)}</span>}
      {Number(timing(s,d.slots).early)>0&&<span className="text-amber-500">Early out {duration(timing(s,d.slots).early)}</span>}
      <span>{s.status} · {duration(s.seconds)} · Break {duration(breaks(s))}</span>
      {canEdit&&<Button size="sm" variant="outline" onClick={()=>void correct(person.id,s)}>Request correction</Button>}
     </div>)}
    </div>)}
  </section>:<>

   {mode==="Leave"?<LeaveDesk casino={casino} people={all} data={data} month={month} reload={()=>void refetch()} canEdit={canEdit}/>:mode==="Rota preview"&&admin?<RotaPreview clipboard={clipboard||null} copy={copy!} site={casino} month={month} people={all} days={days}/>:<>
    <div className="people-controls">
     <Input type="search" className="h-9 w-44 sm:w-60" placeholder="Search staff" aria-label="Search staff" value={search} onChange={e=>find(e.target.value)}/>
     <select aria-label="Department" className="h-9 border rounded px-2 bg-background" value={dept} onChange={e=>department(e.target.value)}><option value="">All departments</option>{[...new Set(all.map(r=>r.department))].sort().map(d=><option key={d}>{d}</option>)}</select>
     <Button variant={issues?"secondary":"outline"} size="sm" aria-pressed={issues} onClick={()=>filterIssues(!issues)}>Needs review · {all.filter(r=>r.check).length}</Button>
     {(dept||issues||search)&&<Button variant="ghost" size="sm" onClick={()=>{find("");department("");filterIssues(false)}}>Reset</Button>}
     <span role="status" className="text-muted-foreground text-xs ml-auto tabular-nums">{visible.length} of {all.length} employees · <b className="text-foreground">EAT</b></span>
    </div>
    <div className="hr-month-grid overflow-x-auto border rounded-md" tabIndex={0} role="region" aria-label="Attendance by employee">
     <table className="w-full text-sm tabular-nums" aria-label="Monthly attendance">
      <thead className="bg-muted text-xs"><tr>{(grid?keys.slice(0,2):keys).map(k=><th key={k} className={cell} aria-sort={!sortDay&&order===k?(desc?"descending":"ascending"):"none"}>
       <button onClick={()=>{daySort("");sort(k);reverse(!sortDay&&order===k&&!desc)}}>{columns[k]} {!sortDay&&order===k?desc?"↓":"↑":"↕"}</button>
      </th>)}{grid&&days.map(d=><th key={d} className={cell} aria-sort={sortDay===d?desc?"descending":"ascending":"none"}><button onClick={()=>{daySort(d);reverse(sortDay===d&&!desc)}}>{d.slice(-2)} {sortDay===d?desc?"↓":"↑":"↕"}</button></th>)}</tr></thead>
      <tbody>{visible.map(r=><tr key={r.id} className="border-t hover:bg-muted/50">
       <td className={cell+" sticky left-0 bg-background whitespace-normal min-w-40 max-w-52"}><button className="flex items-center gap-2 font-medium text-left break-words hover:underline" onClick={()=>select(r.id)}><PersonLabel id={r.id} name={r.name} photo={r.days[0]?.source.photo_url}/></button></td>
       <td className={cell}>{r.department}</td>{grid?days.map(date=>{const d=r.days.find(x=>x.source.d===date);return !d?<td key={date}>—</td>:<td key={d.source.d} className={cell}>
        <button onClick={()=>{focusDay(d.source.d);select(r.id)}} aria-label={r.name+" "+d.source.d} title={d.source.d+" · "+d.label}>{mode==="Plan"?d.slots.length?duration(d.plan):d.leave?.kind||"—":mode==="Actual"?d.actual!=null?duration(d.actual):d.label||"—":duration(d.diff)}</button>
       </td>}):keys.slice(2).map(k=><td className={cell} key={k}><button className={k==="check"&&r.check?"text-amber-500 font-semibold":k==="diff"&&r.diff?r.diff<0?"text-amber-500":"text-emerald-500":""} onClick={()=>select(r.id)}>{format(k,r[k])}</button></td>)}</tr>)}</tbody>
     </table>
    </div>
    {!visible.length&&<p className="p-3" role="status">{!all.length?"No employee records for this month.":issues&&!search&&!dept?"No attendance needs review.":"No matching employees."}</p>}
    <p className="text-xs text-muted-foreground mt-2">Actual includes breaks and closed shifts only. Difference compares completed days with their plans. Timesheet is the existing payroll input. Leave counts approved calendar dates.</p>
   </>}
  </>}
  {editing&&<StaffCorrectionEditor context={editing.context} casinoId={casino} initialEmployee={editing.employee} initialSession={editing.session||"new"} close={()=>edit(null)} saved={async()=>{edit(null);message("Sent for independent review. Recorded hours stay unchanged until approved.");await refetch()}}/>}
 </PageShell>
}
