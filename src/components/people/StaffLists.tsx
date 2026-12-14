import {useTableOrder} from "./useTableOrder";
import {useState} from "react";
import {ArrowDown, ArrowUp, ArrowUpDown, CreditCard, Search, X} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Badge} from "@/components/ui/badge";
import {TabsContent} from "@/components/ui/tabs";
import {getShiftColor} from "@/lib/shift-colors";
import {StaffPhoto} from "./StaffPhoto";
import {STAFF_ACTIONS, STAFF_STATUS, deskTime, primaryStaffAction, shiftHours, shiftPeriod, staffTime, fullTime, dayLabel,
 type StaffBoard, type StaffPlan, type StaffRow, type StaffStatus} from "./staff-desk";
import {choices, deskCompare, deskEntries, displayDay, initialSort, rotaGroups, type Sort, type SortKey} from "./staff-list-model";

type Props = {board:StaffBoard; rows:StaffRow[]; open:(row:StaffRow)=>void};
const field="bg-background border border-input h-9 rounded-md text-xs px-2 min-w-0";
const statusKeys:StaffStatus[]=["inside","away","expected","out"];
const sortNames:Record<SortKey,string>={name:"Staff",shift:"Shift",status:"Status",in:"In",out:"Out"};
function Clear({reset}:{reset:()=>void}){
 return <Button size="sm" variant="ghost" className="px-2 gap-1 text-xs" onClick={reset}><X className="w-3.5 h-3.5"/>Reset filters</Button>;
}
function Options({values}:{values:string[]}){
 return <>{values.map(v=><option key={v} value={v}>{v}</option>)}</>;
}
function Shift({plan}:{plan:StaffPlan}){
 return <Badge className={"shrink-0 text-[11px] py-0 px-1.5 "+getShiftColor(plan.shift_code)}>{plan.shift_code}</Badge>;
}
function Status({status}:{status:StaffStatus}){
 const label=STAFF_STATUS[status];
 return <Badge className={label.className+" text-[10px] px-1.5 whitespace-nowrap justify-center"}>{label.label}</Badge>;
}

function Mark({at,date}:{at:string;date:string}){
 const title=fullTime(at);
 return <time dateTime={at} title={title} aria-label={title}>{staffTime(at,date)}</time>;
}
function Hours({plan}:{plan:StaffPlan}){
 const title=plan.starts_at&&plan.ends_at?fullTime(plan.starts_at)+" – "+fullTime(plan.ends_at):undefined;
 return <span title={title} aria-label={title}>{shiftHours(plan,true)}</span>;
}
export function CheckInList({board,rows,open,scan}:Props & {scan:()=>void}){
 const [query,setQuery]=useState(""), [department,setDepartment]=useState(""), [shift,setShift]=useState("");
 const [status,setStatus]=useState(""), [marks,setMarks]=useState("");
 const [sort,setSort]=useState<Sort>(initialSort);
 const term=query.trim().toLowerCase();
 const entries=deskEntries(board,rows);
 const scoped=entries.filter(({row,department:d,plans})=>
   (term || row.plans.length || row.sessions.length || row.presence) &&
   (!department || department===d) && (!shift || plans.some(p=>p.shift_code===shift)) &&
   (!marks || (marks==="none" ? !row.latest && !row.presence : marks==="in" ? !!row.latest || !!row.presence : row.latest?.state==="ended")) &&
   (row.person.label+" "+(row.person.position||"")).toLowerCase().includes(term)
 ).map(e=>shift && e.plan?.shift_code!==shift ? {...e,plan:e.plans.find(p=>p.shift_code===shift)} : e);
 const visible=scoped.filter(e=>!status||e.row.status===status).sort(deskCompare(sort));
 const filtered=!!(term||department||shift||status||marks);
 const reset=()=>{setQuery("");setDepartment("");setShift("");setStatus("");setMarks("");};
 const changeSort=(key:SortKey)=>setSort({key,reverse:key===sort.key&&!sort.reverse});
 const header=(key:SortKey,css:string)=>{
  const active=sort.key===key, Icon=active?(sort.reverse?ArrowDown:ArrowUp):ArrowUpDown;
  return <th className={css} aria-sort={!active?"none":sort.reverse?"descending":"ascending"}>
   <button className="flex items-center gap-1 py-2 hover:text-foreground" onClick={()=>changeSort(key)}>
    {sortNames[key]}<Icon aria-hidden className={"h-3 w-3 "+(active?"text-primary":"opacity-50")}/>
   </button>
  </th>;
 };
 return <TabsContent value="desk" className="space-y-2 mt-2">
  <div className="flex flex-wrap items-center gap-1.5" aria-label="Staff check-in controls">
   <div className="flex items-center gap-1.5 min-w-0 w-full sm:w-auto sm:flex-1 sm:min-w-[326px]">
    <div className="relative flex-1 min-w-0"><Search className="absolute left-2.5 top-2.5 w-4 h-4 text-muted-foreground"/>
     <Input aria-label="Search staff" placeholder="Manual check-in" className="pl-9 h-9 text-sm placeholder:text-xs" value={query} onChange={e=>setQuery(e.target.value)}/>
    </div>
    <Button className="h-9 px-3 text-xs shrink-0 gap-1.5" onClick={scan}><CreditCard className="w-3.5 h-3.5"/>Scan staff card</Button>
   </div>
   <div className="grid grid-cols-2 sm:flex gap-1.5 w-full sm:w-auto">
    <select aria-label="Department" className={field+" sm:max-w-40"} value={department} onChange={e=>setDepartment(e.target.value)}>
     <option value="">All departments</option><Options values={choices(entries.map(e=>e.department))}/>
    </select>
    <select aria-label="Shift filter" className={field} value={shift} onChange={e=>setShift(e.target.value)}>
     <option value="">All shifts</option><Options values={choices(board.plans.map(p=>p.shift_code))}/>
    </select>
    <select aria-label="In / Out" className={field} value={marks} onChange={e=>setMarks(e.target.value)}>
     <option value="">In / Out</option><option value="in">Has check-in</option><option value="out">Has check-out</option><option value="none">No check-in</option>
    </select>
    <select aria-label="Sort staff" className={field+" md:hidden"} value={sort.key+(sort.reverse?"-desc":"")}
     onChange={e=>setSort({key:e.target.value.split("-")[0] as SortKey,reverse:e.target.value.endsWith("-desc")})}>
     {Object.entries(sortNames).flatMap(([key,name])=>[<option key={key} value={key}>Sort by {name} ↑</option>,<option key={key+"-desc"} value={key+"-desc"}>Sort by {name} ↓</option>])}
    </select>
   </div>
   <div className="flex flex-wrap items-center gap-0.5 max-sm:[&>button]:px-1 max-sm:[&>button]:text-[11px]" aria-label="Attendance status filters">
    {["",...statusKeys].map(k=>{
     const label=k?STAFF_STATUS[k as StaffStatus]:null;
     return <Button key={k} size="sm" aria-pressed={status===k} variant={status===k?"secondary":"ghost"}
      className={"h-8 px-2 text-xs gap-1 "+(status===k&&label?label.className:"")} onClick={()=>setStatus(k)}>
      {label?.label??"All"} <span className="tabular-nums opacity-75">{k?scoped.filter(e=>e.row.status===k).length:scoped.length}</span>
     </Button>;
    })}
   </div>
   {filtered&&<Clear reset={reset}/>}
  </div>
  <div className="cms-panel overflow-hidden">
   <table className="w-full table-fixed text-sm" aria-label="Staff check-in list">
    <thead className="border-b bg-muted/30 text-xs text-muted-foreground text-left">
     <tr>{header("name","pl-2 sm:pl-3")}
      <th scope="col" className="hidden lg:table-cell w-[13%]">Position</th>
      <th scope="col" className="hidden lg:table-cell w-[10%]">Department</th>
      {header("shift","hidden md:table-cell w-[21%] lg:w-[15%]")}{header("status","w-[32%] md:w-[15%] lg:w-[12%]")}
      {header("in","hidden md:table-cell w-[11%]")}{header("out","hidden md:table-cell w-[11%]")}
      <th className="text-right pr-2 sm:pr-3 w-[85px] sm:w-24">Action</th>
     </tr>
    </thead>
    <tbody className="divide-y divide-border">{visible.map(({row,name,department:d,plan,entry,exit,next})=>{
     const action=primaryStaffAction(row.presence?.state);
     const another=row.status==="out" && next && row.latest?.plan_key && next.plan_key!==row.latest.plan_key;
     return <tr key={row.person.id} className="hover:bg-muted/30">
      <td className="px-2 sm:pl-3 py-1.5 lg:py-0.5 lg:h-9">
       <button aria-label={"Open profile for "+name} className="flex gap-2 items-center w-full text-left lg:min-h-8" onClick={()=>open(row)}>
        <span className="hidden sm:inline-flex shrink-0"><StaffPhoto compact person={row.person}/></span>
        <span className="min-w-0 break-words leading-tight font-medium">{name}
         <span className="block lg:hidden text-xs font-normal text-muted-foreground">{[row.person.position,d].filter(Boolean).join(" · ")}</span>
         {plan&&<span className="md:hidden text-xs text-muted-foreground">Shift {plan.shift_code} · {staffTime(plan.starts_at,board.date)}</span>}
        </span>
       </button>
      </td>
      <td className="hidden lg:table-cell text-xs pr-2 break-words">{row.person.position||"—"}</td>
      <td className="hidden lg:table-cell text-xs pr-2 break-words">{d||"—"}</td>
      <td className="hidden md:table-cell py-1">
       {plan?<div className="flex items-center gap-1.5"><Shift plan={plan}/><span className="tabular-nums text-xs"><Hours plan={plan}/></span></div>:<span className="text-xs text-muted-foreground">{row.latest?.planned?"Plan unavailable":"Unscheduled"}</span>}
       {another&&plan!==next&&<span className="block text-xs text-muted-foreground">Next planned {next.shift_code} · {staffTime(next.starts_at,board.date)}</span>}
      </td>
      <td className="py-1">
       <div className="md:flex md:items-center md:flex-wrap"><Status status={row.status}/>
       {row.status==="away"&&<span className="hidden md:inline ml-1 text-xs tabular-nums" title={fullTime(row.presence?.effective_last_event_at)} aria-hidden>{staffTime(row.presence?.effective_last_event_at,board.date)}</span>}
       {row.presence?.review_required&&<span className="block text-amber-600 dark:text-amber-400 text-xs md:inline-flex md:ml-1 md:align-middle" title="Check open shift" role="img" aria-label="Check open shift"><span className="md:sr-only">Check open shift</span><span aria-hidden className="hidden md:inline-grid place-items-center font-bold rounded-full w-4 h-4 border border-current">!</span></span>}
       </div>
       <span title={fullTime(row.status==="away"?row.presence?.effective_last_event_at:row.status==="out"?exit:entry??next?.starts_at)} className="block tabular-nums text-xs md:sr-only">{deskTime(row,board.date)}</span>
       {another&&<span className="block md:hidden text-xs text-muted-foreground">Next planned {staffTime(next.starts_at,board.date)}</span>}
      </td>
      <td className="hidden md:table-cell tabular-nums text-xs pr-1">{entry?<Mark at={entry} date={board.date}/>:row.latest||row.presence?"Unknown":"—"}</td>
      <td className="hidden md:table-cell tabular-nums text-xs pr-1">{exit?<Mark at={exit} date={board.date}/>:row.status==="out"?"Unknown":"—"}</td>
      <td className="text-right pr-2 sm:pr-3"><Button size="sm" variant={row.presence?"secondary":"default"} className="h-9 lg:h-8 px-2 text-xs"
       disabled={row.person.active===false} aria-label={STAFF_ACTIONS[action]+" "+name} onClick={()=>open(row)}>{STAFF_ACTIONS[action]}</Button></td>
     </tr>;
    })}</tbody>
   </table>
   {!visible.length&&<p className="p-4 text-center text-sm text-muted-foreground">No matches. Search by name for an unscheduled check-in.</p>}
  </div>
 </TabsContent>;
}

export function RotaList({board,rows,open}:Props){
 const [query,setQuery]=useState(""),[department,setDepartment]=useState(""),[period,setPeriod]=useState("");
 const [order,setOrder]=useState("az"),[startDate,setStartDate]=useState("");
 const sort=useTableOrder<"name"|"shift"|"start"|"status">({name:"Staff",shift:"Shift",start:"Planned hours",status:"Current staff status"},"start");
 const origins=choices(board.plans.map(p=>p.plan_date));
 const day=origins.length>1 && origins.includes(startDate)?startDate:"";
 const term=query.trim().toLowerCase();
 const filtered=term||department||period||day;
 const plans=board.plans.filter(p=>
  (!day||p.plan_date===day) && (!department||p.department===department) &&
  (!period||shiftPeriod(p,board.observed_at)===period) &&
  (p.full_name+" "+p.department+" "+p.shift_code).toLowerCase().includes(term));
 const staff=new Map(rows.map(row=>[row.person.id,row]));
 return <TabsContent value="rota" className="mt-2 space-y-2">
  <div aria-label="Rota controls" className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
   <select aria-label="Rota department" className={field+" sm:max-w-44"} value={department} onChange={e=>setDepartment(e.target.value)}>
    <option value="">All departments</option><Options values={choices(board.plans.map(p=>p.department))}/>
   </select>
   <select aria-label="Group or sort rota" className={field} value={order} onChange={e=>setOrder(e.target.value)}>
    <option value="az">Department A–Z</option><option value="za">Department Z–A</option>
    <option value="flat">All together</option>
   </select>
   <select aria-label="Shift period" className={field} value={period} onChange={e=>setPeriod(e.target.value)}>
    <option value="">All shifts</option><option value="now">Scheduled now</option><option value="upcoming">Next shifts</option>
    <option value="earlier">Earlier</option><option value="unknown">Hours missing</option>
   </select>
   {sort.mobile("Sort rota rows")}
   {origins.length>1&&<select aria-label="Shift start date" className={field} value={day} onChange={e=>setStartDate(e.target.value)}>
    <option value="">All start dates</option>{origins.map(d=><option key={d} value={d}>{displayDay(d)}{d===board.date?"":" · overnight"}</option>)}
   </select>}
   <Input aria-label="Search today's rota" placeholder="Search rota" value={query} onChange={e=>setQuery(e.target.value)} className={"h-9 text-sm sm:w-44 "+(origins.length<=1?"col-span-2":"")}/>
   {!!filtered&&<Clear reset={()=>{setQuery("");setDepartment("");setPeriod("");setStartDate("");}}/>}
   <span className="hidden sm:block ml-auto text-xs text-muted-foreground" role="status">{plans.length} {plans.length===1?"shift":"shifts"}</span>
  </div>
  <div className="cms-panel overflow-hidden">
   <table className="w-full text-sm text-left table-fixed" aria-label="Today's staff rota">
    <thead className="bg-muted/30 text-xs text-muted-foreground border-b">
     <tr><th className="hidden sm:table-cell w-[18%] lg:w-[14%] px-3 py-2">Department</th>
      {sort.heading("name","px-2")}
      <th scope="col" className="hidden lg:table-cell w-[15%]">Position</th>
      {sort.heading("shift","w-[14%] sm:w-[11%] lg:w-[8%]")}
      {sort.heading("start","w-[26%] sm:w-[24%] lg:w-[23%]")}
      {sort.heading("status","w-[25%] sm:w-[21%] lg:w-[16%]","Now")}
     </tr>
    </thead>
    {rotaGroups(plans,order,staff,sort.key,sort.reverse).map(group=><tbody key={group.department} className="border-b last:border-b-0">
     {group.items.map((p,i)=>{
      const row=staff.get(p.employee_id);
      const overnight=p.plan_date!==board.date;
      return <tr key={p.plan_key} className="hover:bg-muted/30 border-b border-border/50 last:border-0">
       {(!group.department||i===0)&&<th scope={group.department?"rowgroup":"row"} rowSpan={group.department?group.items.length:1}
        className="hidden sm:table-cell align-top py-2.5 px-3 bg-muted/20 font-medium break-words">
        {p.department}{group.department&&<span className="ml-2 text-xs text-muted-foreground">{group.items.length}</span>}
       </th>}
       <td className="p-2 lg:py-0.5 lg:h-9 break-words leading-tight">
        <button className="text-left font-medium hover:text-primary lg:min-h-8" disabled={!row} onClick={()=>row&&open(row)}>{p.full_name}</button>
        <span className="block lg:hidden text-xs text-muted-foreground">{row?.person.position}<span className="sm:hidden">{row?.person.position?" · ":""}{p.department}</span></span>
       </td>
       <td className="hidden lg:table-cell text-xs pr-2 break-words">{row?.person.position||"—"}</td>
       <td><Shift plan={p}/></td>
       <td className="text-xs lg:text-[13px] py-2 lg:py-1 pr-1 tabular-nums"><Hours plan={p}/>
        {overnight&&<time dateTime={p.plan_date} title={displayDay(p.plan_date)} aria-label={displayDay(p.plan_date)} className="block lg:inline lg:ml-2 text-xs text-muted-foreground">{dayLabel(p.plan_date,board.date)}</time>}
       </td>
       <td>{row?<Status status={row.status}/>:"—"}</td>
      </tr>;
     })}
    </tbody>)}
   </table>
   {!plans.length&&<p className="p-4 text-center text-sm text-muted-foreground">No scheduled shifts in this view.</p>}
  </div>
 </TabsContent>;
}
