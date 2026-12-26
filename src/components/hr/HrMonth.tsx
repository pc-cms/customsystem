import {useListValue} from "@/components/hr/list-memory";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, RefreshCw, Download, ListChecks } from "lucide-react";
import "./attendance-table.css";
import {PersonLabel} from "./PeopleList";
import {useMemo, useState, type ReactNode} from "react";
import { AttendanceLegend, AttendanceSourceFilters, ScheduleToolbar, DeviceAttendanceCell } from "@/components/attendance/AttendanceToolbar";
import { attendanceDayKey, checkInAttendanceDays, decemberAttendanceBasis, decemberAttendanceRows, decemberExportBlock, deviceAttendanceDays, matchesAttendanceSource, type AttendanceSource } from "@/lib/attendance-sources";
import ShiftCodesDialog from "@/components/shifts/ShiftCodesDialog";
import {useQuery} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {PageShell} from "@/components/layout/PageShell";
import {useAuth} from "@/lib/auth-context";
import {useCasino} from "@/lib/casino-context";
import {downloadXlsx} from "@/lib/excel-export";
import type {MonthlyAttendanceRow} from "@/hooks/use-attendance-monthly";
import {peopleRpc,eat} from "../people/people-api";
import {attendanceSource,STAFF_ACTIONS,shiftHours,type StaffContext} from "../people/staff-desk";
import {StaffCorrectionEditor} from "../people/StaffCorrectionEditor";
import {duration,monthly,breaks,timing,type Month,type Session} from "./month";
import {DEPT_LABEL} from "@/lib/staff-units";
import {LeaveDesk} from "./LeaveDesk";

const columns={name:"Employee",department:"Department",plan:"Plan",actual:"Actual",diff:"Difference",pause:"Break",sheet:"Timesheet",late:"Late",early:"Early out",sick:"Sick",absent:"Absent",suspended:"SP",leave:"Leave",check:"Review"};
type Key=keyof typeof columns;
const departmentLabel=(name:string)=>DEPT_LABEL[name]??name;
const label=(key:Key)=>key==="suspended"?"Suspended":columns[key];
const keys=Object.keys(columns) as Key[];
const times=new Set(["actual","plan","diff","pause","sheet"]);
const format=(key:Key,v:string|number|null)=>times.has(key)?duration(v as number|null):v;
const hints:Partial<Record<Key,string>>={
 plan:"Scheduled hours from the rota",actual:"Hours on closed shifts, including breaks",
 diff:"Actual minus planned time for matched days",pause:"Recorded breaks on closed shifts",
 sheet:"Timesheet hours used for payroll",late:"Days with late arrival",early:"Days with early departure",
 sick:"Sick days",absent:"Days marked absent",suspended:"Days marked suspended (SP)",
 leave:"Approved leave days",check:"Days requiring review. Select a count to see the details."
};
function SortMark({active,desc}:{active:boolean;desc:boolean}){
 const Icon=active?(desc?ArrowDown:ArrowUp):ArrowUpDown;
 return <Icon size={12} aria-hidden="true"/>;
}
function displayValue(key:Key,value:string|number|null){
 if(value==null)return <span className="am-muted" title="No comparable record" aria-label="No comparable record">&mdash;</span>;
 const text=format(key,value);
 if(typeof value!=="number")return text;
 const tone = value===0?"muted":key==="diff"?(value<0?"short":"extra"):key;
 return <span className={"am-"+tone}>{key==="diff"&&value>0?"+":""}{text}</span>;
}
const modes=["Summary","Actual","Difference","Leave"];
type Props={casino:string;month:string;rows:MonthlyAttendanceRow[];decemberMaster?:boolean;rotaExportBlock?:string|null;setMonth:(s:string)=>void;timesheet:()=>void;canEdit:boolean;importAction?:ReactNode};
export function HrMonth({casino,month,rows,decemberMaster=false,rotaExportBlock,setMonth,timesheet,canEdit,importAction}:Props){
 const {roles,user}=useAuth();
 const {activeCasino}=useCasino();
 const deviceEnabled=activeCasino?.code==="ARU"&&activeCasino.id===casino;
 const view=new URLSearchParams(location.search).get("view");
 const linkedView=view==="leave" || new URLSearchParams(location.search).has("employee");
 const [source,setSource]=useListValue<AttendanceSource>(linkedView ? null : "attendance.source", "all");
 const [day,focusDay]=useState("");
 const [sortDay,daySort]=useState("");
 const [mode,setMode]=useListValue(linkedView ? null : "attendance.mode", view==="leave"?"Leave":"Summary");
 const [search,find]=useListValue(linkedView ? null : "attendance.search", "");
 const [dept,department]=useListValue(linkedView ? null : "attendance.dept", "");
 const [issues,filterIssues]=useListValue(linkedView ? null : "attendance.issues", false);
 const [selected,select]=useState(()=>view==="leave"?"":new URLSearchParams(location.search).get("employee")||"");
 const [order,sort]=useListValue<Key>(linkedView ? null : "attendance.order", "name"),[desc,reverse]=useListValue(linkedView ? null : "attendance.desc", false);
 const [editing,edit]=useState<{context:StaffContext;session?:string;employee:string}|null>(null);
 const [notice,message]=useState("");
 const monthQuery=useQuery({queryKey:["hr-month",casino,month,user?.id,roles],queryFn:()=>peopleRpc<Month>("cms_hr_month",{p_casino:casino,p_month:month}),retry:false,staleTime:0,refetchInterval:deviceEnabled?30000:false});
 const {data,error,isFetching,refetch}=monthQuery;
 const deviceDays=useMemo(()=>deviceAttendanceDays(data?.actual??[]),[data]);
 const checkInDays=useMemo(()=>checkInAttendanceDays(data?.actual??[]),[data]);
 const masterRows=useMemo(()=>decemberMaster?decemberAttendanceRows(rows,deviceEnabled,checkInDays):rows,[rows,decemberMaster,deviceEnabled,checkInDays]);
 const all=useMemo(()=>data?monthly(masterRows,data,decemberMaster):[],[masterRows,data,decemberMaster]);
 const exportBlock=rotaExportBlock||decemberExportBlock(decemberMaster&&deviceEnabled,monthQuery);
 const getDevice=(id:string,date:string)=>decemberAttendanceBasis(date,deviceEnabled)==="rota"&&decemberMaster?undefined:deviceDays.get(attendanceDayKey(id,date));
 const material=source==="all"||!data||mode==="Leave"?all:monthly(masterRows.filter(row=>
   matchesAttendanceSource(source,getDevice(row.employee_id,row.d),row)),data,decemberMaster);
 const person=material.find(r=>r.id===selected);
 const match=search.trim().toLowerCase();
 const departmentRows=material.filter(r=>(!dept||r.department===dept)&&
  (match===r.id||[r.name,r.department,departmentLabel(r.department)].join(" ").toLowerCase().includes(match)));
 const visible=departmentRows.filter(r=>!issues||r.check>0).sort((a,b)=>{
  const metric=(row:typeof a)=>{
   if(!sortDay)return row[order];
   const day=row.days.find(d=>d.source.d===sortDay);
   return mode==="Actual"?day?.actual:day?.diff;
  };
  const x=metric(a),y=metric(b);
  if(x==null||y==null)return x==null&&y==null?a.name.localeCompare(b.name):x==null?1:-1;
  return (desc?-1:1)*(typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y)))||a.name.localeCompare(b.name)||a.id.localeCompare(b.id);
 });
 const days=Array.from(new Set(all.flatMap(r=>r.days.map(d=>d.source.d)))).sort();
 const grid=mode==="Actual"||mode==="Difference";
 async function correct(id:string,s?:Session){
  try{
   const ctx=await peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:casino,p_session:s?.id||null});
   if(!ctx.can_review)throw Error("Corrections require manager or HR review access.");
   if(s&&!ctx.sessions.some(x=>x.id===s.id))ctx.sessions.push({id:s.id,employee_id:id,full_name:person?.name||"",state:s.status,projection:{effective_opened_at:s.start_at}});
   edit({context:ctx,employee:id,session:s?.id});message("");
  }catch{message("Could not load the correction history. Refresh and try again.")}
 }
 function exportMonth(){
  const currentBlock=rotaExportBlock||decemberExportBlock(decemberMaster&&deviceEnabled,monthQuery);
  if(currentBlock){message(currentBlock);void refetch();return;}
  message("");
  const summary=[keys.map(k=>columns[k]),...visible.map(r=>keys.map(k=>k==="department"?departmentLabel(r.department):format(k,r[k])))];
  const details=[["Employee","Department","EAT date","Plan","Actual","Difference","Status","Code","Sheet hours","Approved leave"],...visible.flatMap(r=>r.days.map(d=>[r.name,departmentLabel(r.department),d.source.d,duration(d.plan),duration(d.actual),duration(d.diff),d.label,d.code,d.source.effective_hours,d.leave?.kind||""]))];
  const log=[["Employee","Shift date","Action","Time EAT","Source","Corrected"],...visible.flatMap(r=>r.days.flatMap(d=>d.shifts.flatMap(s=>s.events.map(e=>[r.name,d.source.d,STAFF_ACTIONS[e.kind],e.time?eat(e.time):"Unknown",attendanceSource(e.method),e.corrected?"Yes":"No"]))))];
  void downloadXlsx("Attendance-"+month.slice(0,7)+".xlsx",[{name:"Summary",rows:summary},{name:"Days",rows:details},{name:"Events",rows:log}]);
 }
 const changeMode=(m:string)=>{
   select("");focusDay("");
   daySort("");setMode(m);
 };
 const monthDate=new Date(month+"T12:00:00");
 const monthLabel=new Intl.DateTimeFormat("en-GB",{month:"long",year:"numeric"}).format(monthDate);
 const moveMonth=(delta:number)=>{
   setMonth(new Date(Date.UTC(monthDate.getFullYear(),monthDate.getMonth()+delta,1)).toISOString().slice(0,10));
 };
 return <PageShell>
  <ScheduleToolbar title="Attendance" month={
    <div className="flex shrink-0 items-center gap-1">
      <Button variant="ghost" size="icon-xs" aria-label="Previous month" onClick={()=>moveMonth(-1)}><ChevronLeft /></Button>
      <span className="min-w-24 text-center text-sm font-semibold">{monthLabel}</span>
      <Button variant="ghost" size="icon-xs" aria-label="Next month" onClick={()=>moveMonth(1)}><ChevronRight /></Button>
    </div>
  } actions={<>{importAction}
    {!person&&mode!=="Leave"&&<Button size="xs" variant="outline" disabled={!visible.length||!!exportBlock} onClick={exportMonth}><Download size={14}/>Excel</Button>}
    <ShiftCodesDialog short /></>} />
  <div className="people-controls am-toolbar no-print">
   <select aria-label="Monthly attendance view" value={mode} onChange={e=>changeMode(e.target.value)}>
     {modes.map(m=><option key={m}>{m}</option>)}
   </select>
   <Button size="xs" variant="outline" aria-label="Refresh" title="Refresh" onClick={()=>void refetch()} disabled={isFetching}><RefreshCw size={15}/></Button>
   {!person&&data&&!error&&mode!=="Leave"&&<>
     <Input type="search" className="h-9 w-44 sm:w-60" placeholder="Search staff" aria-label="Search staff" value={search} onChange={e=>find(e.target.value)}/>
     <select aria-label="Department" value={dept} onChange={event=>department(event.target.value)}>
       <option value="">All departments</option>
       {Array.from(new Set(all.map(row=>row.department).filter(Boolean))).sort().map(name=>
         <option key={name} value={name}>{departmentLabel(name)}</option>)}
     </select>
     <AttendanceSourceFilters value={source} onChange={next=>{setSource(next);select("");focusDay("");}} deviceEnabled={deviceEnabled} />
     <Button className="am-review" variant="outline" size="xs" aria-pressed={issues} onClick={()=>filterIssues(!issues)}><ListChecks size={16}/>Needs review <b>{departmentRows.filter(r=>r.check).length}</b></Button>
     {(dept||issues||search||source!=="all")&&<Button variant="ghost" size="xs" onClick={()=>{find("");department("");filterIssues(false);setSource("all");}}>Reset</Button>}
   </>}
   <Button size="xs" variant="outline" onClick={timesheet}>Timesheet &amp; holidays</Button>
  </div>
  {selected&&!person&&data&&<p role="status">Employee unavailable for this month. <button onClick={()=>select("")}>Clear selection</button></p>}
  {(exportBlock||notice)&&<p role="status">{exportBlock||notice}</p>}
  {error?<p role="alert">Attendance could not be loaded. Retry or open the existing timesheet.</p>:!data?<p role="status">Loading attendance…</p>:person?
  <section className="space-y-2 print-target">
   <div className="flex gap-3 flex-wrap items-center"><Button size="sm" variant="outline" onClick={()=>{select("");focusDay("")}}>← All employees</Button><h2 className="font-semibold">{person.name} · {departmentLabel(person.department)}</h2>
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
      {s.departure_reason&&<span>Departure reason · {s.departure_reason}{s.departure_note?" · "+s.departure_note:""}</span>}
      <span>{s.status} · {duration(s.seconds)} · Break {duration(breaks(s))}</span>
      {canEdit&&<Button size="sm" variant="outline" onClick={()=>void correct(person.id,s)}>Request correction</Button>}
     </div>)}
    </div>)}
  </section>:<>

   {mode==="Leave"?<LeaveDesk casino={casino} people={all} data={data} month={month} reload={()=>void refetch()} canEdit={canEdit}/>:<>
    <div className="am-scroll print-target" tabIndex={0} role="region" aria-label="Monthly attendance table">
     <div className="print-title hidden">Attendance — {monthLabel}</div>
     <table className="am-table" data-layout={grid?"calendar":"summary"} aria-label="Monthly attendance">
      <thead><tr>
       {(grid?keys.slice(0,2):keys).map(k=>{
        const active=!sortDay&&order===k;
        return <th key={k} scope="col" data-col={k} aria-sort={active?(desc?"descending":"ascending"):"none"}>
         <button aria-label={"Sort by "+label(k)} title={hints[k]} onClick={()=>{daySort("");sort(k);reverse(!sortDay&&order===k&&!desc)}}>
          {label(k)}<SortMark active={active} desc={desc}/>
         </button>
        </th>;
       })}
       {grid&&days.map(d=><th key={d} scope="col" data-col="day" aria-sort={sortDay===d?desc?"descending":"ascending":"none"}>
        <button aria-label={"Sort by "+d} title={d} onClick={()=>{daySort(d);reverse(sortDay===d&&!desc)}}>{d.slice(-2)}<SortMark active={sortDay===d} desc={desc}/></button>
       </th>)}
      </tr></thead>
      <tbody>{visible.map(r=><tr key={r.id}>
       <td data-col="name"><button onClick={()=>select(r.id)}><PersonLabel id={r.id} name={r.name} photo={r.days[0]?.source.photo_url}/></button></td>
       <td data-col="department">{departmentLabel(r.department)}</td>
       {grid?days.map(date=>{
        const d=r.days.find(x=>x.source.d===date);
        if(!d)return <td key={date} data-col="day" className="am-muted">&mdash;</td>;
        const device=getDevice(r.id,date);
        const checkIn=decemberMaster&&source!=="device"&&decemberAttendanceBasis(date,deviceEnabled)==="checkin"?checkInDays.get(attendanceDayKey(r.id,date)):device;
        return <td key={date} data-col="day">
         <button onClick={()=>{focusDay(date);select(r.id)}} aria-label={r.name+" "+date} title={date+" - "+d.label}>
          {mode==="Actual"?(checkIn?<DeviceAttendanceCell day={checkIn}/>:d.actual!=null?displayValue("actual",d.actual):d.label||"-"):displayValue("diff",d.diff)}
         </button>
        </td>;
       }):keys.slice(2).map(k=><td key={k} data-col={k}>
        <button onClick={()=>select(r.id)} title={hints[k]} aria-label={r.name+", "+label(k)+": "+(r[k]==null?"no data":format(k,r[k]))}>
         {displayValue(k,r[k])}
        </button>
       </td>)}
      </tr>)}</tbody>
     </table>
    </div>
    {!visible.length&&<p className="p-3">No matching employees.</p>}
    <AttendanceLegend><p className="text-xs text-muted-foreground">{decemberMaster?(deviceEnabled?"1–20 Dec · Attendance Rota. From 21 Dec · Check-in and Check-out.":"December · Attendance Rota.")+" IN shows an open check-in.":"Actual includes breaks on closed shifts. Device hours are decimal. IN shows the recorded check-in. A dash means no recorded hours."}</p></AttendanceLegend>
   </>}
  </>}
  {editing&&<StaffCorrectionEditor context={editing.context} casinoId={casino} initialEmployee={editing.employee} initialSession={editing.session||"new"} close={()=>edit(null)} saved={async()=>{edit(null);message("Sent for independent review. Recorded hours stay unchanged until approved.");await refetch()}}/>}
 </PageShell>
}
