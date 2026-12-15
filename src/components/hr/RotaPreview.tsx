import {useState} from "react";
import {Button} from "@/components/ui/button";
import {useManagementPeople,useManagementSlots,useManagementRota,MGMT_SHIFT_LABELS,CCTV_HOURS} from "@/hooks/use-management-rota";
import {useAllShiftCodes,SHIFT_CODES_FROM,MGMT_OFFICE_UNIT} from "@/hooks/use-shift-codes";
import {unitKeyOf} from "@/lib/staff-units";
import {duration,monthly} from "./month";
import {inspectRota,readSlots,slot,type Slot} from "./rota";

type Row={id:string;name:string;dept:string;unit:string;plan:Record<string,Slot[]>;leave:Set<string>};
export type Clipboard={range:string;values:Record<string,string>}|null;
type Props={clipboard:Clipboard;copy:(v:Clipboard)=>void;site:string;month:string;people:ReturnType<typeof monthly>;days:string[]};
const field="h-9 border rounded px-2 bg-background max-w-full";
const clock=(time:string)=>new Date(Date.parse(time)+10800000).toISOString().slice(11,16);
const key=(row:Row,d:string)=>row.id+":"+d;
export function RotaPreview({clipboard,copy,site,month,people,days}:Props){
 const [dept,setDept]=useState(""),[search,find]=useState("");
 const [draft,change]=useState<Record<string,string>>({});
 const [week,move]=useState(0),[min,setMin]=useState(0),[cover,setCover]=useState("");
 const staff=useManagementPeople(),slots=useManagementSlots(month.slice(0,7)),rota=useManagementRota(month.slice(0,7)),codes=useAllShiftCodes();
 const rows:Row[]=people.map(p=>{
  const d=p.days[0].source;
  return {id:p.id,name:p.name,dept:p.department,unit:unitKeyOf(p.department,d.job_position,d.is_pit_boss),
   leave:new Set(p.days.filter(x=>x.leave).map(x=>x.source.d)),
   plan:Object.fromEntries(p.days.map(x=>[x.source.d,x.slots.map(s=>s.starts_at&&s.ends_at?slot(s.shift_code,clock(s.starts_at),clock(s.ends_at),(Date.parse(s.ends_at)-Date.parse(s.starts_at))/60000):{code:s.shift_code,minutes:NaN})]))};
 });
 function settings(row:Row){
  const pool=new Map<string,Slot>();
  if(row.dept==="Management")for(const [code,h] of Object.entries(MGMT_SHIFT_LABELS)){
   if(code!=="L")pool.set(code,slot(code,h.slice(0,5),h.slice(-5)));
  }
  for(const s of Object.values(row.plan).flat())pool.set(s.code,s);
  const valid=(codes.data||[]).filter(c=>c.department===row.dept.toLowerCase()&&(row.unit===MGMT_OFFICE_UNIT&&row.dept==="Management"?c.unit===row.unit:c.casino_id===site)&&(!c.unit||c.unit===row.unit));
  if(month>=SHIFT_CODES_FROM)for(const c of valid.sort((a,b)=>Number(!!a.unit)-Number(!!b.unit))){
   pool.set(c.code,c.is_working&&c.start_time&&c.end_time?slot(c.code,c.start_time,c.end_time,Number(c.hours)*60):{code:c.code,minutes:c.is_working?Number(c.hours)*60:0});
  }
  if(!pool.has("L"))pool.set("L",{code:"L",minutes:0});
  return pool;
 }
 for(const m of slots.data||[]){
  const who=staff.data?.find(p=>p.id===m.person_id);
  if(!who||m.casino_id&&m.casino_id!==site)continue;
  const entries=rota.data?.filter(r=>r.slot_id===m.id&&days.includes(r.date)&&(!r.city_casino_id||r.city_casino_id===site))||[];
  if(m.block==="cctv"&&!entries.some(e=>e.city_casino_id===site))continue;
  if(m.block==="casino"&&m.casino_id!==site)continue;
  const id="management:"+who.id;
  const r:Row=rows.find(p=>p.id===id)??{id,name:who.name,dept:"Management",unit:m.block,plan:{},leave:new Set<string>()};
  const pool=settings(r);
  for(const e of entries){
   if(!e.shift&&!e.city_casino_id)continue;
   const list=(r.plan[e.date]??=[]);
   list.push(e.city_casino_id?{code:"CCTV",minutes:CCTV_HOURS*60}:pool.get(e.shift!)??{code:e.shift!,minutes:NaN});
   if(e.shift==="L")r.leave.add(e.date);
  }
  if(!rows.includes(r))rows.push(r);
 }
 const dates=days.slice(week,week+7);
 const shown=rows.filter(p=>(!dept||p.dept===dept)&&p.name.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>a.dept.localeCompare(b.dept)||a.name.localeCompare(b.name));
 const value=(r:Row,d:string)=>draft[key(r,d)]??r.plan[d]?.map(s=>s.code).join(" / ")??"";
 const computed=rows.map(r=>{
  const pool=settings(r);
  const list=days.map(date=>({date,leave:r.leave.has(date),list:draft[key(r,date)]==null?r.plan[date]||[]:readSlots(value(r,date),pool)}));
  return {r,list,...inspectRota(list)};
 });
 function capture(range:string){
  const values:Record<string,string>={};
  for(const r of shown)(range==="week"?dates:days).forEach((d,i)=>{values[r.id+":"+(range==="week"?i:d.slice(-2))]=value(r,d)});
  copy({range,values});
 }
 function paste(){
  if(!clipboard)return;
  const next={...draft};
  for(const r of shown)(clipboard.range==="week"?dates:days).forEach((d,i)=>{
   const v=clipboard.values[r.id+":"+(clipboard.range==="week"?i:d.slice(-2))];
   if(v!=null)next[key(r,d)]=v;
  });
  change(next);
 }
 return <section className="space-y-2">
  <div className="flex gap-2 flex-wrap items-center">
   <input className={field} placeholder="Search staff" aria-label="Search staff" value={search} onChange={e=>find(e.target.value)}/>
   <select aria-label="Preview department" className={field} value={dept} onChange={e=>setDept(e.target.value)}><option value="">All departments</option>{[...new Set(rows.map(p=>p.dept))].sort().map(d=><option key={d} value={d}>{d==="Pit"?"Live Game":d}</option>)}</select>
   <Button size="sm" disabled={!week} onClick={()=>move(week-7)}>Previous</Button><Button size="sm" disabled={week+7>=days.length} onClick={()=>move(week+7)}>Next</Button>
   <Button size="sm" variant="outline" onClick={()=>capture("week")}>Copy week</Button>
   <Button size="sm" variant="outline" onClick={()=>capture("month")}>Copy month</Button>
   {clipboard&&<Button size="sm" onClick={paste}>Paste {clipboard.range} into draft</Button>}
   <Button size="sm" variant="outline" onClick={()=>{change({});copy(null)}}>Reset draft</Button>
  </div>
  <div className="flex flex-wrap gap-2 items-center text-xs">
   <label>Minimum staff per day <input className={field+" w-16"} type="number" min="0" value={min} onChange={e=>setMin(Math.max(0,Math.floor(Number(e.target.value))))}/></label>
   <input className={field+" w-32"} placeholder="Any shift" aria-label="Coverage shift code" value={cover} onChange={e=>setCover(e.target.value.toUpperCase())}/>
   <span>Super Admin draft only · copy, change week or month, then paste · use D / N or 08:00-12:00 / 14:00-18:00. Coverage ignores name search.</span>
  </div>
  {[staff,slots,rota,codes].some(q=>q.isError)&&<p role="alert">Some management or shift data is unavailable. Check coverage before relying on totals.</p>}
  <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr><th>Employee</th><th>Department</th>{dates.map(d=>{
   const n=computed.filter(x=>(!dept||x.r.dept===dept)&&!x.issues[d]&&x.list.some(l=>l.date===d&&!l.leave&&l.list.some(s=>s.minutes>0&&(!cover||s.code===cover)))).length;
   return <th key={d}>{d.slice(5)} <span className={n<min?"text-amber-500":"text-muted-foreground"}>{n<min?"Short "+(min-n):n}</span></th>;
  })}<th>Draft hours</th></tr></thead>
  <tbody>{shown.map(r=>{
   const x=computed.find(c=>c.r===r)!;
   return <tr key={r.id} className="border-t"><td className="whitespace-nowrap pr-3">{r.name}</td><td>{r.dept}</td>
    {dates.map(date=><td key={date} className="p-1">
     <input aria-label={r.name+" "+date} className={"border rounded px-1 w-24 text-center h-9 "+(x.issues[date]?"bg-orange-500/30":draft[key(r,date)]!=null?"bg-primary/20":"bg-muted/40")} title={value(r,date)} value={value(r,date)} onChange={e=>change({...draft,[key(r,date)]:e.target.value.toUpperCase()})}/>
     <small className="block text-amber-500">{x.issues[date]||(r.leave.has(date)?"Leave":"")}</small>
    </td>)}<td>{duration(x.total)}</td></tr>
  })}</tbody></table></div>
 </section>;
}
