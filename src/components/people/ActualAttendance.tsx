import {useState,useEffect} from "react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {peopleRpc} from "./people-api";
import {attendanceSource,STAFF_ACTIONS,staffTime,type StaffAction} from "./staff-desk";

type Shift = {
 id:string;employee_id:string;name:string;department:string;day:string;shift:string|null;
 start_at:string|null;end_at:string|null;status:"closed"|"open"|"review";seconds:number|null;
 events:{kind:StaffAction;time:string|null;method:string;corrected:boolean}[];
};

function duration(seconds:number){
 const total=Math.floor(seconds/60);
 return Math.floor(total/60)+"h "+String(total%60).padStart(2,"0")+"m";
}

export function ActualAttendance({casinoId,month,allowed}:{casinoId:string;month:string;allowed:Set<string>|null}){
 const [rows,setRows]=useState<Shift[]|null>(null),[failed,setFailed]=useState(false);
 const [term,setTerm]=useState(""),[reload,setReload]=useState(0);
 useEffect(()=>{
  let live=true;
  setFailed(false);setRows(null);
  peopleRpc<Shift[]>("cms_staff_actual_month",{p_casino:casinoId,p_month:month})
   .then(result=>{if(live)setRows(result);}).catch(()=>{if(live)setFailed(true);});
  return ()=>{live=false;};
 },[casinoId,month,reload]);
 const shown=(rows||[]).filter(s=>(!allowed||allowed.has(s.employee_id))&&
  (s.name+" "+s.department+" "+s.day).toLowerCase().includes(term.trim().toLowerCase()));
 const closed=shown.filter(s=>s.status==="closed"&&s.seconds!=null);
 return <section aria-label="Actual staff attendance">
  <div className="flex items-center flex-wrap gap-2 mb-3">
   <Input className="max-w-xs h-9" aria-label="Search actual shifts" placeholder="Search staff, department or date" value={term} onChange={e=>setTerm(e.target.value)}/>
   <Button size="sm" variant="outline" onClick={()=>setReload(r=>r+1)}>Refresh</Button>
   {rows&&<span className="text-sm tabular-nums">{closed.length} closed · {duration(closed.reduce((n,s)=>n+s.seconds!,0))} · {shown.filter(s=>s.status==="open").length} open · {shown.filter(s=>s.status==="review").length} to review</span>}
  </div>
  {failed?<p role="alert">Actual shifts unavailable. Check your access or retry. Timesheet is separate.</p>:!rows?<p>Loading shifts…</p>:!shown.length?<p>No recorded shifts in this view.</p>:<>
   <p className="text-xs text-muted-foreground mb-2">Elapsed time includes breaks. Overnight shifts use the check-in date. Open or disputed shifts are excluded from totals.</p>
   <div className="overflow-auto cms-panel"><table className="w-full text-sm text-left" aria-label="Actual shifts">
    <thead className="bg-muted/40"><tr>{["Date","Staff","Shift","Check-in","Check-out","Elapsed","Source & events"].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead>
    <tbody className="divide-y">{shown.map(s=><tr key={s.id}>
     <td className="p-2 whitespace-nowrap">{s.start_at?s.day:"Unknown"}</td>
     <td className="p-2">{s.name}<span className="block text-xs text-muted-foreground">{s.department}</span></td>
     <td className="p-2">{s.shift||"—"}</td>
     <td className="p-2 tabular-nums">{staffTime(s.start_at,s.day)}</td>
     <td className="p-2 tabular-nums">{s.end_at?staffTime(s.end_at,s.day):"—"}</td>
     <td className="p-2 font-medium whitespace-nowrap">{s.status==="open"?"Open":s.status==="review"||s.seconds==null?"Review":duration(s.seconds)}</td>
     <td className="p-2"><details><summary className="cursor-pointer text-xs">{[...new Set(s.events.map(e=>attendanceSource(e.method)))].join(" / ")}</summary>
      <ol className="text-xs space-y-1">{s.events.map((e,i)=><li key={i}>{STAFF_ACTIONS[e.kind]} · {staffTime(e.time,s.day)} · {attendanceSource(e.method)}{e.corrected?" · Corrected":""}</li>)}</ol>
     </details></td></tr>)}</tbody>
   </table></div>
  </>}
 </section>;
}
