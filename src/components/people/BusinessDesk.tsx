import {useListValue} from "@/components/hr/list-memory";
import {Fragment,useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router-dom";
import {ClipboardCheck,LogIn,ChevronDown} from "lucide-react";
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem} from "@/components/ui/dropdown-menu";
import {StaffMissingActionEditor,type MissingAction} from "./StaffMissingActionEditor";
import "./staff-row-actions.css";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {getShiftColor} from "@/lib/shift-colors";
import {StaffSearch,StaffTable} from "../hr/StaffTable";
import {PersonLabel} from "../hr/PeopleList";
import {byText,choices,displayDay} from "./staff-list-model";
import {StaffShiftDecisionEditor,shiftDecisionActionLabel} from "./StaffShiftDecisionEditor";
import {shiftDecisionLabel,shiftIdentity,useShiftDecisions,type ShiftDecision,type ShiftDecisionRow} from "./staff-shift-decisions";
import type {businessStaff} from "./business-staff";
import {fullTime,personName,shiftHours,staffDepartment,staffClock,type StaffBoard,type StaffRow,type StaffPlan} from "./staff-desk";

type Props={board:StaffBoard;daily:ReturnType<typeof businessStaff>;rows:StaffRow[];rota:boolean;corrections:()=>void;
  open:(row:StaffRow,plan?:StaffPlan,restartId?:string)=>void;pending:number;canManage:boolean;casinoId?:string;correctionsInHeader?:boolean;updated?:()=>Promise<void>};
const visits={name:"Employee",department:"Department",status:"Status",start:"In",end:"Out"};
const decisionColumns={name:"Employee",department:"Department",status:"Status",start:"Shift start",end:"Shift end",reason:"Reason"};
const missingColumns={name:"Employee",department:"Department",shift:"Shift",start:"Start",end:"End"};
const shifts={name:"Employee",department:"Department",shift:"Shift",start:"Start",end:"End",duration:"Hours",status:"Status"};
const tones:Record<string,string>={"In":"good","Out":"","Temp out":"warn","Upcoming":"info","No linked check-in":"warn","Hours missing":"warn","No check-in":"warn"};
const clockDate=(iso:string)=>new Date(Date.parse(iso)+10800000).toISOString().slice(0,10);
const mark=(at:string|null,day:string)=>at?<time dateTime={at} title={fullTime(at)} className="staff-time">
  {staffClock(at)}{clockDate(at)!==day&&<small className="ml-1 text-muted-foreground">{displayDay(clockDate(at)).slice(0,-5)}</small>}
</time>:"—";
const nameOf=(row:StaffRow)=>row.person.full_name||personName(row.person.label);
const duration=(mins:number|null)=>mins==null||mins<=0?"—":Math.floor(mins/60)+"h"+(mins%60?" "+mins%60+"m":"");
const text=(row:StaffRow)=>[nameOf(row),staffDepartment(row.person),row.person.position,row.person.employee_no].join(" ").toLowerCase();
type Key=keyof typeof shifts|"reason";
export function BusinessDesk({board,daily,rows,rota,corrections,open,pending,canManage,casinoId,updated,correctionsInHeader=false}:Props){
  const [params,setParams]=useSearchParams();
  const requestedEmployee=params.get("employee"),requestedPlan=params.get("plan");
  const listKey = (name:string) => params.has("filter") || requestedEmployee ? null : (rota?"schedule.":"desk.")+name;
  const [search,find]=useListValue(listKey("search"), ""),[department,pick]=useListValue(listKey("department"), ""),[filter,select]=useListValue(listKey("filter"), ()=>!rota&&params.get("filter")==="missing"?"No check-in":"");
  const targetUsed=useRef("");
  useEffect(()=>{
    if(rota||!requestedEmployee||!requestedPlan)return;
    const key=requestedEmployee+":"+requestedPlan;
    if(targetUsed.current===key)return;
    targetUsed.current=key;
    const target=daily.missing.find(({row,plan})=>row.person.id===requestedEmployee&&plan.plan_key===requestedPlan&&row.plans.some(p=>p.plan_key===requestedPlan));
    setParams(prev=>{const next=new URLSearchParams(prev);next.delete("employee");next.delete("plan");return next;},{replace:true});
    if(target)open(target.row,target.plan);
  },[rota,requestedEmployee,requestedPlan,daily.missing,open,setParams]);
  const [sort,order]=useListValue<Key>(listKey("sort"), rota||filter==="No check-in"?"start":"status"),[desc,reverse]=useListValue(listKey("desc"), false);
  const [picker,toggle]=useState(false),[query,lookup]=useState("");
  const {day,entries,plans,partial,prior,missing}=daily;
  const decisions=useShiftDecisions(casinoId,board.observed_at);
  const [decisionEdit,editDecision]=useState<{key:string;shift:StaffPlan;action:ShiftDecision|MissingAction;previous?:ShiftDecisionRow}|null>(null);
  const [decisionNotice,setDecisionNotice]=useState("");
  const activeDecisions=new Map(decisions.rows.filter(item=>item.status!=="withdrawn").map(item=>[shiftIdentity(item),item]));
  const showDecisions=!rota&&filter==="Shift decisions";
  const changeFilter=(value:string)=>{
    select(value);order(value==="No check-in"?"start":"status");reverse(false);editDecision(null);
  };
  const draft=(shift:StaffPlan,action:ShiftDecision|MissingAction,previous?:ShiftDecisionRow)=>{
    setDecisionNotice("");editDecision({key:previous?.id||shiftIdentity(shift),shift,action,previous});
  };
  const renderDecisionEditor=(key:string,columns:number)=>{
    if(!casinoId||!decisions.can_decide||decisionEdit?.key!==key)return null;
    return <tr className="shift-decision-detail"><td colSpan={columns}>
      {decisionEdit.action==="manual"||decisionEdit.action==="change"?<StaffMissingActionEditor key={key+decisionEdit.action}
       casinoId={casinoId} shift={decisionEdit.shift} action={decisionEdit.action} people={rows.map(r=>r.person)}
       close={()=>editDecision(null)} saved={async()=>{await updated?.();await decisions.reload();editDecision(null);setDecisionNotice("Staff attendance updated.");}}/>:
      <StaffShiftDecisionEditor key={key+decisionEdit.action} casinoId={casinoId} shift={decisionEdit.shift}
       action={decisionEdit.action} previous={decisionEdit.previous} close={()=>editDecision(null)} saved={async()=>{
        const action=decisionEdit.action;
        setDecisionNotice(action==="absent"?"Marked absent.":action==="cancelled"?"Shift cancelled.":"Shift decision withdrawn.");
        await decisions.reload();editDecision(null);
        if(action!=="withdrawn")changeFilter("Shift decisions");
       }}/>}
    </td></tr>;
  };
  const showMissing=!rota&&filter==="No check-in";
  const incomplete=rows.flatMap(row=>row.sessions.filter(s=>s.state==="incomplete").map(session=>({row,session})));
  const showIncomplete=!rota&&filter==="Incomplete";
  const term=search.trim().toLowerCase();
  const scoped=(rota?plans.map(({plan,row,status,period,hours})=>({
    row,plan,status:shiftDecisionLabel[activeDecisions.get(shiftIdentity(plan))?.status]||status,period,duration:hours,shift:plan.shift_code,name:plan.full_name,department:plan.department,
    start:plan.starts_at,end:plan.ends_at
  })):showMissing?missing.filter(({plan})=>!activeDecisions.has(shiftIdentity(plan))).map(({plan,row})=>({
    row,plan,department:plan.department,status:"No check-in",name:nameOf(row),
    start:plan.starts_at,end:plan.ends_at,period:"",duration:null,shift:plan.shift_code,
  })):showIncomplete?incomplete.map(({row,session})=>({
    row,department:staffDepartment(row.person),status:"Incomplete",name:nameOf(row),start:session.check_in_at,end:null,plan:undefined,period:"",duration:null,shift:"",
  })):entries.map(({row,department,state,entry,exit})=>({
    row,department,status:state==="inside"?"In":state==="away"?"Temp out":"Out",name:nameOf(row),
    start:entry,end:exit,plan:undefined,period:"",duration:null,shift:""
  }))).filter(v=>(!department||v.department===department)&&
    [v.name,v.department,v.row?.person.position,v.row?.person.employee_no].join(" ").toLowerCase().includes(term));
  const filtered=scoped.filter(v=>!filter||(rota?v.period:v.status)===filter);
  const matchingMissing=missing.filter(({row,plan})=>!activeDecisions.has(shiftIdentity(plan))&&(!department||plan.department===department)&&text(row).includes(term)).length;
  const decisionMatches=decisions.rows.filter(item=>(!department||item.department===department)&&
    [item.full_name,item.department,item.reason].join(" ").toLowerCase().includes(term));
  const pendingReview=decisions.rows.filter(item=>item.status==="review").length;
  const decisionValue=(item:ShiftDecisionRow)=>sort==="name"?item.full_name:sort==="department"?item.department:
    sort==="reason"?item.reason||"":sort==="start"?item.starts_at||"":sort==="end"?item.ends_at||"":
    String(["review","absent","cancelled","withdrawn"].indexOf(item.status));
  decisionMatches.sort((a,b)=>byText(decisionValue(a),decisionValue(b))*(desc?-1:1)||byText(b.recorded_at,a.recorded_at));
  const visitCount=(status:string)=>entries.filter(v=>(!department||v.department===department)&&text(v.row).includes(term)&&(!status||status===(v.state==="inside"?"In":v.state==="away"?"Temp out":"Out"))).length;
  const rank=["In","Temp out","Out","Needs review","Absent","Cancelled","No linked check-in","Upcoming","Hours missing"];
  const score=(v:typeof scoped[number])=>sort==="reason"?null:sort==="status"?rank.indexOf(v.status):
    sort==="start"||sort==="end"?v[sort]?Date.parse(v[sort]!):null:v[sort];
  filtered.sort((a,b)=>{
    const x=score(a),y=score(b);
    const delta=x==null||y==null?Number(x==null)-Number(y==null):
      (typeof x==="number"&&typeof y==="number"?x-y:byText(x,y))*(desc?-1:1);
    return delta||(sort==="status"?byText(b.end||b.start||"",a.end||a.start||""):0)||byText(a.name,b.name);
  });
  const departments=choices(rota?plans.map(p=>p.plan.department):[...entries.map(v=>v.department),...missing.map(v=>v.plan.department),...decisions.rows.map(item=>item.department)]);
  const available=rows.filter(r=>r.person.active!==false&&(!r.presence||daily.restart.has(r.presence.session_id))&&text(r).includes(query.toLowerCase().trim()))
    .sort((a,b)=>byText(nameOf(a),nameOf(b)));
  return <section className="hr-dir staff-list" data-desk={rota?"rota":"visits"} data-filter-missing={showMissing||undefined}>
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
        {["","In","No check-in"].map(k=><button key={k} aria-pressed={filter===k} onClick={()=>changeFilter(k)}>
          {k||"All"} <b data-tone={tones[k]}>{k==="No check-in"?matchingMissing:visitCount(k)}</b>
        </button>)}
      </div>}
      {!rota&&<select aria-label="More attendance views" value={["Temp out","Out","Incomplete","Shift decisions"].includes(filter)?filter:""} onChange={e=>changeFilter(e.target.value)}>
        <option value="">More views</option><option value="Temp out">Temporary exits</option><option value="Out">Checked out</option>
        <option value="Incomplete">Incomplete ({incomplete.length})</option><option value="Shift decisions">Shift decisions ({decisions.rows.length})</option>
      </select>}
      {(filter||department||search)&&<Button variant="ghost" size="xs" onClick={()=>{changeFilter("");pick("");find("")}}>Reset</Button>}
      {rota&&<small className="business-date ml-auto text-muted-foreground">Business day · {displayDay(day.date)}{rota?" · "+filtered.length+" shifts":""}</small>}
      {!rota&&<div className="visit-buttons">
        {(!canManage||!correctionsInHeader)&&<Button variant="outline" size="xs" onClick={corrections}><ClipboardCheck/>Corrections{pending>0?" ("+pending+")":""}</Button>}
        <Button className="hr-primary" size="xs" onClick={()=>{lookup("");toggle(true)}}><LogIn/>Check in</Button>
      </div>}
      {!rota&&<div className="shift-decision-meta">
        <small className="business-date text-muted-foreground"><span className="sr-only">Business day </span>{displayDay(day.date)}</small>
      </div>}
    </div>
    {decisionNotice&&<p role="status" className="text-xs text-muted-foreground">{decisionNotice}</p>}
    {decisions.stale&&<p role="status" className="text-xs text-muted-foreground">Shift decisions could not be refreshed.</p>}
    {showDecisions&&<StaffTable label="Shift decisions" columns={decisionColumns} sort={sort} desc={desc}
      order={(key,descending)=>{order(key);reverse(descending)}} action
      empty={decisionMatches.length?undefined:"No shift decisions match these filters."}>
      {decisionMatches.map(row=><Fragment key={row.id}>
        <tr>
          <td className="font-medium">{row.full_name}</td>
          <td data-field="Department">{row.department}</td>
          <td className="hr-status"><span className="hr-tag" data-tone={row.status==="review"?"warn":row.status==="absent"?"bad":undefined}>
            {shiftDecisionLabel[row.status]}</span>
            {row.status==="review"&&<small className="block text-muted-foreground">Check-in found for this shift</small>}
          </td>
          <td data-field="Shift start">{mark(row.starts_at,day.date)}</td>
          <td data-field="Shift end">{mark(row.ends_at,day.date)}</td>
          <td data-field="Reason">{row.reason||"—"}</td>
          <td className="staff-actions">{decisions.can_decide&&row.status!=="withdrawn"&&
            <Button size="xs" variant="outline" onClick={()=>draft(row,"withdrawn",row)}
             aria-expanded={decisionEdit?.key===row.id}>Withdraw decision</Button>}</td>
        </tr>
        {renderDecisionEditor(row.id,7)}
      </Fragment>)}
    </StaffTable>}
    {rota&&day.date!==board.date&&<p className="text-sm text-muted-foreground">After midnight, only overnight and early morning shifts are available.</p>}
    {!rota&&partial&&<p role="status">Earlier departures may be incomplete. Only the latest 200 sessions are available across midnight.</p>}
    {!showDecisions&&<StaffTable label={rota?"Staff rota":"Staff check-in list"} columns={rota?shifts:showMissing?missingColumns:visits} sort={sort} desc={desc}
      order={(k,d)=>{order(k);reverse(d)}} action={!rota}
      empty={filtered.length?undefined:search||department?"No matches.":showMissing?"No started shifts without a recorded check-in.":filter?"No matches.":rota?"No scheduled shifts for this business day.":"No check-ins or departures this business day."}>
      {filtered.map(({row,plan,name,department:d,status,start,end,shift,duration:mins})=>{
        const previous=!!row?.presence&&prior.includes(row);
        const canOpen=row&&row.person.active!==false;
        const actionLabel=previous?"Review":status==="Out"?"Check in again":status==="Temp out"?"Return":"Check-out";
        const label=<PersonLabel id={row?.person.id||plan!.employee_id} name={name} photo={row?.person.photo_url}/>;
        return <Fragment key={plan?.plan_key||row!.person.id+":"+start}><tr>
          <td><div className="hr-name">{canOpen&&(rota||(showMissing&&!row.plans.some(p=>p.plan_key===plan?.plan_key)))?<button onClick={()=>open(row,plan)}>{label}</button>:label}</div></td>
          <td data-field="Department">{d||"—"}{row?.person.position&&<small className="ml-2 sm:ml-0 sm:block text-muted-foreground">{row.person.position}</small>}</td>
          {(rota||showMissing)&&<td data-field="Shift"><span className={"hr-tag "+getShiftColor(shift)} title={plan?shiftHours(plan):undefined}>{shift}</span></td>}
          {!rota&&!showMissing&&<td className="hr-status"><span className="hr-tag" data-tone={tones[status]}>{status}</span></td>}
          <td data-field={rota||showMissing?"Start":"In"}>{mark(start,day.date)}</td>
          <td data-field={rota||showMissing?"End":"Out"}>{mark(end,day.date)}</td>
          {rota?<><td data-field="Hours">{duration(mins)}</td><td className="hr-status"><span className="hr-tag" data-tone={tones[status]}>{status}</span></td></>:
            <td className="staff-actions">{showMissing&&row&&plan?<div className="missing-visit-actions">
              {canManage&&decisions.can_decide?<DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="outline" size="xs" aria-label={"Actions for "+name}>Actions<ChevronDown className="ml-1 h-3.5 w-3.5"/></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44">
                  {plan.starts_at&&plan.ends_at&&<DropdownMenuItem onSelect={()=>draft(plan,"manual")}>Manual check-in</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={()=>draft(plan,"change")}>Change shift</DropdownMenuItem>
                  {plan.ends_at&&Date.parse(plan.ends_at)>Date.parse(board.observed_at)&&<DropdownMenuItem onSelect={()=>draft(plan,"cancelled")}>Cancel shift</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={()=>draft(plan,"absent")}>Mark absent</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>:<span className="text-xs text-muted-foreground">HR action required</span>}
            </div>
              :showIncomplete?<Button variant="outline" size="sm" asChild><Link to={"/people/staff/corrections?"+new URLSearchParams({employee:row!.person.id,tab:"open"})}>Correct record</Link></Button>:<Button variant="outline" size="sm" aria-label={actionLabel+" "+name} disabled={!canOpen} onClick={()=>row&&open(row)}>
                {actionLabel}
              </Button>}</td>}
        </tr>{showMissing&&plan&&renderDecisionEditor(shiftIdentity(plan),6)}</Fragment>;
      })}
    </StaffTable>}
    {picker&&<Dialog open onOpenChange={toggle}><DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>Check in an employee</DialogTitle>
        <DialogDescription>Select a staff member and confirm their arrival.</DialogDescription></DialogHeader>
      <StaffSearch value={query} change={lookup} label="Find an employee"/>
      <div className="max-h-[55dvh] overflow-auto divide-y">{available.map(row=>
        <button className="flex items-center justify-between gap-2 w-full text-left p-2 hover:bg-muted" key={row.person.id}
          onClick={()=>{toggle(false);open(row,undefined,row.presence?.session_id)}}>
          <PersonLabel id={row.person.id} name={nameOf(row)} photo={row.person.photo_url}/>
          <small>{row.presence?'Previous shift open · ':''}{staffDepartment(row.person)} · {row.person.position||"—"}</small>
        </button>)}
        {!available.length&&<p className="p-3">No matching employees available to check in.</p>}
      </div>
      {!!prior.length&&<Button variant="outline" onClick={()=>{toggle(false);corrections()}}>Review previous open shifts ({prior.length})</Button>}
    </DialogContent></Dialog>}
  </section>;
}
