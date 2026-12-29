import {Fragment,useEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,RefreshCw} from "lucide-react";
import {Button} from "@/components/ui/button";
import {StaffTable,StaffSearch} from "../hr/StaffTable";
import {PersonLabel} from "../hr/PeopleList";
import {peopleRpc,eat} from "./people-api";
import {usePeopleCommand} from "./use-people-command";
import {eatInputIso} from "./people-time";
import {journalStatus,localStaffTime,moveStaffDay,type JournalRow,type StaffJournal} from "./staff-day-journal";
import {STAFF_ACTIONS,attendanceSource} from "./staff-desk";

export function StaffDayJournal({casinoId,close}:{casinoId:string;close:()=>void}){
 const [data,setData]=useState<StaffJournal|null>(null),[day,setDay]=useState<string|null>(null);
 const [error,setError]=useState(""),[search,setSearch]=useState(""),[selected,setSelected]=useState<string|null>(null);
 const [sort,setSort]=useState("check_in_at"),[desc,setDesc]=useState(false);
 const serial=useRef(0),currentDay=useRef(day);
 currentDay.current=day;
 async function load(append=false){
  if(day!==currentDay.current)return;
  const ticket=++serial.current;
  try{
   const next=await peopleRpc<StaffJournal>("cms_staff_day_journal",{p_casino:casinoId,p_day:day,p_offset:append?data?.rows.length||0:0});
   if(!next||!/^\d{4}-\d{2}-\d{2}$/.test(next.day)||!Array.isArray(next.rows))throw Error("Staff journal update unavailable. Reload after installation.");
   if(ticket===serial.current&&day===currentDay.current){setData(previous=>append&&previous?.day===next.day?{...next,rows:[...previous.rows,...next.rows]}:next);setError("");}
  }catch(e){if(ticket===serial.current){setError((e as Error).message);throw e;}}
 }
 useEffect(()=>{setData(null);setSelected(null);void load().catch(()=>{});return()=>{serial.current++;};
 // The caller keys this panel by site; the server returns the authoritative business date.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[casinoId,day]);
 const navigate=(next:string|null)=>{setSelected(null);setDay(next);};
 const rows=(data?.rows||[]).filter(r=>[r.full_name,r.department,r.shift].join(" ").toLowerCase().includes(search.toLowerCase().trim()));
 const value=(r:JournalRow)=>sort==="name"?r.full_name:sort==="department"?r.department:sort==="shift"?r.shift||"":sort==="status"?journalStatus(r):sort==="check_out_at"?r.check_out_at||"~":r.check_in_at||"~";
 rows.sort((a,b)=>value(a).localeCompare(value(b))*(desc?-1:1)||a.session_id.localeCompare(b.session_id));
 return <section aria-label="Staff business-day journal" className="hr-dir staff-list space-y-2" data-desk="journal">
  <div className="hr-toolbar hr-tools flex flex-wrap gap-2">
   <Button size="sm" variant="outline" onClick={close}>Live desk</Button>
   <Button size="sm" variant="outline" aria-label="Previous business day" disabled={!data||!data.can_previous} onClick={()=>data&&navigate(moveStaffDay(data.day,-1))}><ArrowLeft size={16}/></Button>
   <strong className="self-center tabular-nums">{data?.day||day||"Loading…"}</strong>
   <Button size="sm" variant="outline" aria-label="Next business day" disabled={!data||data.day>=data.today} onClick={()=>data&&navigate(moveStaffDay(data.day,1))}><ArrowRight size={16}/></Button>
   <Button size="sm" variant="outline" onClick={()=>{if(day===null)void load().catch(()=>{});else navigate(null);}}>Today</Button>
   <Button size="sm" variant="ghost" aria-label="Refresh day journal" onClick={()=>void load().catch(()=>{})}><RefreshCw size={16}/></Button>
   <StaffSearch value={search} change={setSearch}/>
  </div>
  <p className="text-xs text-muted-foreground">Workday 07:00–07:00 EAT · each interval stays on its original shift day. Missing check-out is not an assumed departure.</p>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {!data&&!error&&<p role="status">Loading staff journal…</p>}
  {data&&<StaffTable label="Staff day journal" columns={{name:"Employee",department:"Department",shift:"Shift",check_in_at:"Check-in (EAT)",check_out_at:"Check-out (EAT)",status:"Status"}} sort={sort} desc={desc} order={(s,d)=>{setSort(s);setDesc(d);}} action empty={rows.length?undefined:"No recorded intervals for this business day."}>
   {rows.map(r=><Fragment key={r.session_id}><tr>
    <td><div className="hr-name"><PersonLabel id={r.employee_id} name={r.full_name} photo={r.photo_url}/></div></td><td data-field="Department">{r.department}</td><td data-field="Shift">{r.classification==="visit"?"Visit":r.shift||"Unplanned"}</td>
    <td data-field="Check-in">{r.check_in_at?eat(r.check_in_at):"Unknown"}</td><td data-field="Check-out">{r.check_out_at?eat(r.check_out_at):"Not recorded"}</td>
    <td data-field="Status"><span className={r.missing_out?"text-amber-600 dark:text-amber-400 font-medium":""}>{journalStatus(r)}</span></td>
    <td className="staff-actions">{r.can_correct?<Button size="xs" variant="outline" aria-expanded={selected===r.session_id} aria-label={"Correct checkout for "+r.full_name} onClick={()=>setSelected(selected===r.session_id?null:r.session_id)}>Correct checkout</Button>:<span className="text-xs text-muted-foreground">Read only</span>}</td>
   </tr>{selected===r.session_id&&<tr><td colSpan={7}><JournalCheckout key={r.session_id+":"+r.fingerprint} row={r} casinoId={casinoId} day={data.day} close={()=>setSelected(null)} saved={async()=>{await load();setSelected(current=>current===r.session_id?null:current);}}/></td></tr>}
   <tr><td colSpan={7}><details className="text-xs text-muted-foreground"><summary>Events and audit · {r.events.length} facts · {r.audit.length} journal edits</summary>
    <ul className="py-2 space-y-1">{r.events.map(e=><li key={e.event_id}>{STAFF_ACTIONS[e.kind]} · {e.occurred_at?eat(e.occurred_at):"Unknown"} · {attendanceSource(e.method)}{e.corrected?" · corrected (original retained)":""}</li>)}</ul>
    {r.audit.map((a,i)=><div key={a.at+":"+i} className="border-t py-2">{eat(a.at)} · Actor {a.actor_name||a.actor_id} · Workday {a.business_date} · {a.reason}<div>Before: {a.before.map(e=>e.kind+" "+(e.occurred_at?eat(e.occurred_at):"Unknown")).join("; ")}</div><div>After: {a.after.map(e=>e.kind+" "+(e.occurred_at?eat(e.occurred_at):"Unknown")).join("; ")}</div></div>)}
   </details></td></tr></Fragment>)}
  </StaffTable>}
  {data?.has_more&&<Button size="sm" variant="outline" onClick={()=>void load(true).catch(()=>{})}>Load more intervals</Button>}
 </section>;
}
function JournalCheckout({row,casinoId,day,close,saved}:{row:JournalRow;casinoId:string;day:string;close:()=>void;saved:()=>Promise<void>}){
 const [at,setAt]=useState(localStaffTime(row.check_out_at)),[reason,setReason]=useState("");
 const cmd=usePeopleCommand();
 return <form className="flex flex-wrap items-end gap-2 p-2" aria-label="Correct historical checkout" onSubmit={e=>{e.preventDefault();void cmd.command("cms_staff_day_checkout",{p_casino:casinoId,p_session:row.session_id,p_day:day,p_at:eatInputIso(at),p_reason:reason.trim(),p_fingerprint:row.fingerprint},saved);}}>
  <label className="grid gap-1 text-xs">Actual check-out (EAT)<input type="datetime-local" required value={at} onChange={e=>setAt(e.target.value)} className="bg-background border rounded h-9 px-2"/></label>
  <label className="grid gap-1 text-xs flex-1 min-w-40">Reason<input required maxLength={2000} value={reason} onChange={e=>setReason(e.target.value)} className="bg-background border rounded h-9 px-2"/></label>
  <Button size="sm" variant="outline" type="button" disabled={cmd.busy} onClick={close}>Cancel</Button><Button size="sm" type="submit" disabled={cmd.busy||!at||!reason.trim()}>Save</Button>
  {cmd.error&&<p role="alert" className="w-full text-sm text-destructive">{cmd.error}</p>}{cmd.notice&&<p role="status" className="w-full text-sm">{cmd.notice}</p>}
 </form>;
}
