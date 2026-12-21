import {useState} from "react";
import {ClipboardCheck,LogIn} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {getShiftColor} from "@/lib/shift-colors";
import {StaffSearch,StaffTable} from "../hr/StaffTable";
import {PersonLabel} from "../hr/PeopleList";
import {byText,choices,displayDay} from "./staff-list-model";
import type {businessStaff} from "./business-staff";
import {fullTime,personName,staffDepartment,staffClock,type StaffBoard,type StaffRow,type StaffPlan} from "./staff-desk";

type Props={board:StaffBoard;daily:ReturnType<typeof businessStaff>;rows:StaffRow[];rota:boolean;corrections:()=>void;
  open:(row:StaffRow,plan?:StaffPlan)=>void;pending:number};
const visits={name:"Employee",department:"Department",status:"Status",start:"In",end:"Out"};
const shifts={name:"Employee",department:"Department",shift:"Shift",start:"Start",end:"End",duration:"Hours",status:"Status"};
const tones:Record<string,string>={"In":"good","Out":"","Temp out":"warn","Upcoming":"info","No linked check-in":"warn","Hours missing":"warn"};
const clockDate=(iso:string)=>new Date(Date.parse(iso)+10800000).toISOString().slice(0,10);
const mark=(at:string|null,day:string)=>at?<time dateTime={at} title={fullTime(at)} className="staff-time">
  {staffClock(at)}{clockDate(at)!==day&&<small className="ml-1 text-muted-foreground">{displayDay(clockDate(at)).slice(0,-5)}</small>}
</time>:"—";
const nameOf=(row:StaffRow)=>row.person.full_name||personName(row.person.label);
const duration=(mins:number|null)=>mins==null||mins<=0?"—":Math.floor(mins/60)+"h"+(mins%60?" "+mins%60+"m":"");
const text=(row:StaffRow)=>[nameOf(row),staffDepartment(row.person),row.person.position,row.person.employee_no].join(" ").toLowerCase();
type Key=keyof typeof shifts;
export function BusinessDesk({board,daily,rows,rota,corrections,open,pending}:Props){
  const [search,find]=useState(""),[department,pick]=useState(""),[filter,select]=useState("");
  const [sort,order]=useState<Key>(rota?"start":"status"),[desc,reverse]=useState(false);
  const [picker,toggle]=useState(false),[query,lookup]=useState("");
  const {day,entries,plans,partial,prior}=daily;
  const term=search.trim().toLowerCase();
  const scoped=(rota?plans.map(({plan,row,status,period,hours})=>({
    row,plan,status,period,duration:hours,shift:plan.shift_code,name:plan.full_name,department:plan.department,
    start:plan.starts_at,end:plan.ends_at
  })):entries.map(({row,department,state,entry,exit})=>({
    row,department,status:state==="inside"?"In":state==="away"?"Temp out":"Out",name:nameOf(row),
    start:entry,end:exit,plan:undefined,period:"",duration:null,shift:""
  }))).filter(v=>(!department||v.department===department)&&
    [v.name,v.department,v.shift,v.row?.person.position,v.row?.person.employee_no].join(" ").toLowerCase().includes(term));
  const filtered=scoped.filter(v=>!filter||(rota?v.period:v.status)===filter);
  const rank=["In","Temp out","Out","No linked check-in","Upcoming","Hours missing"];
  const score=(v:typeof scoped[number])=>sort==="status"?rank.indexOf(v.status):
    sort==="start"||sort==="end"?v[sort]?Date.parse(v[sort]!):null:v[sort];
  filtered.sort((a,b)=>{
    const x=score(a),y=score(b);
    const delta=x==null||y==null?Number(x==null)-Number(y==null):
      (typeof x==="number"&&typeof y==="number"?x-y:byText(x,y))*(desc?-1:1);
    return delta||(sort==="status"?byText(b.end||b.start||"",a.end||a.start||""):0)||byText(a.name,b.name);
  });
  const departments=choices(rota?plans.map(p=>p.plan.department):entries.map(v=>v.department));
  const available=rows.filter(r=>r.person.active!==false&&!r.presence&&text(r).includes(query.toLowerCase().trim()))
    .sort((a,b)=>byText(nameOf(a),nameOf(b)));
  return <section className="hr-dir staff-list" data-desk={rota?"rota":"visits"}>
    <div className="hr-toolbar hr-tools">
      <StaffSearch value={search} change={find}/>
      <select value={department} onChange={e=>pick(e.target.value)} aria-label="Department">
        <option value="">All departments</option>
        {choices([...departments,department]).map(d=><option key={d}>{d}</option>)}
      </select>
      {rota?<select aria-label="Shift period" value={filter} onChange={e=>select(e.target.value)}>
        <option value="">All shifts</option><option value="now">Scheduled now</option><option value="upcoming">Upcoming</option>
        <option value="earlier">Finished</option><option value="unknown">Hours missing</option>
      </select>:<div className="hr-filters" role="group" aria-label="Attendance status">
        {["","In","Temp out","Out"].map(k=><button key={k} aria-pressed={filter===k} onClick={()=>select(k)}>
          {k||"All"} <b data-tone={tones[k]}>{k?scoped.filter(e=>e.status===k).length:scoped.length}</b>
        </button>)}
      </div>}
      {(filter||department||search)&&<Button variant="ghost" size="compact" onClick={()=>{select("");pick("");find("")}}>Reset</Button>}
      {rota&&<small className="business-date ml-auto text-muted-foreground">Business day · {displayDay(day.date)}{rota?" · "+filtered.length+" shifts":""}</small>}
      {!rota&&<div className="visit-buttons flex gap-2 items-center">
        <Button variant="outline" size="compact" onClick={corrections}><ClipboardCheck/>Corrections{pending>0?" ("+pending+")":""}</Button>
        <Button className="hr-primary" size="compact" onClick={()=>{lookup("");toggle(true)}}><LogIn/>Check in</Button>
      </div>}
      {!rota&&<small className="business-date text-muted-foreground">Business day · {displayDay(day.date)}</small>}
    </div>
    {rota&&day.date!==board.date&&<p className="text-sm text-muted-foreground">After midnight, only overnight and early morning shifts are available.</p>}
    {!rota&&partial&&<p role="status">Earlier departures may be incomplete. Only the latest 200 sessions are available across midnight.</p>}
    <StaffTable label={rota?"Staff rota":"Staff check-in list"} columns={rota?shifts:visits} sort={sort} desc={desc}
      order={(k,d)=>{order(k);reverse(d)}} action={!rota}
      empty={filtered.length?undefined:search||filter||department?"No matches.":rota?"No scheduled shifts for this business day.":"No check-ins or departures this business day."}>
      {filtered.map(({row,plan,name,department:d,status,start,end,shift,duration:mins})=>{
        const previous=!!row?.presence&&prior.includes(row);
        const canOpen=row&&row.person.active!==false;
        const label=<PersonLabel id={row?.person.id||plan!.employee_id} name={name} photo={row?.person.photo_url}/>;
        return <tr key={plan?.plan_key||row!.person.id}>
          <td><div className="hr-name">{canOpen?<button onClick={()=>open(row,plan)}>{label}</button>:label}</div></td>
          <td data-field="Department">{d||"—"}{row?.person.position&&<small className="ml-2 sm:ml-0 sm:block text-muted-foreground">{row.person.position}</small>}</td>
          {rota&&<td data-field="Shift"><span className={"hr-tag "+getShiftColor(shift)}>{shift}</span></td>}
          {!rota&&<td className="hr-status"><span className="hr-tag" data-tone={tones[status]}>{status}</span></td>}
          <td data-field={rota?"Start":"In"}>{mark(start,day.date)}</td>
          <td data-field={rota?"End":"Out"}>{mark(end,day.date)}</td>
          {rota?<><td data-field="Hours">{duration(mins)}</td><td className="hr-status"><span className="hr-tag" data-tone={tones[status]}>{status}</span></td></>:
            <td className="staff-actions"><Button variant="outline" size="sm" disabled={!canOpen} onClick={()=>row&&open(row)}>
              {previous?"Review":status==="Out"?"Check in again":status==="Temp out"?"Return":"Check-out"}
            </Button></td>}
        </tr>;
      })}
    </StaffTable>
    {picker&&<Dialog open onOpenChange={toggle}><DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>Check in an employee</DialogTitle>
        <DialogDescription>Select a staff member and confirm their arrival.</DialogDescription></DialogHeader>
      <StaffSearch value={query} change={lookup} label="Find an employee"/>
      <div className="max-h-[55dvh] overflow-auto divide-y">{available.map(row=>
        <button className="flex items-center justify-between gap-2 w-full text-left p-2 hover:bg-muted" key={row.person.id}
          onClick={()=>{toggle(false);open(row)}}>
          <PersonLabel id={row.person.id} name={nameOf(row)} photo={row.person.photo_url}/>
          <small>{staffDepartment(row.person)} · {row.person.position||"—"}</small>
        </button>)}
        {!available.length&&<p className="p-3">No matching employees available to check in.</p>}
      </div>
      {!!prior.length&&<Button variant="outline" onClick={()=>{toggle(false);corrections()}}>Review previous open shifts ({prior.length})</Button>}
    </DialogContent></Dialog>}
  </section>;
}
