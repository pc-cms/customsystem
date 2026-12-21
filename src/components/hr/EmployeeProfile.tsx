import {EmployeeDepartment} from "./DepartmentEditor";
import {EmployeeBankDetails} from "./EmployeeBankDetails";
import {AssignmentHistory} from "./StaffMobility";
import {CctvHistory} from "../people/CctvHistory";
import {useEffect,useState, type ReactNode} from "react";
import {Link} from "react-router-dom";
import {CalendarDays, ClipboardList, FileText, Clock3, ChevronRight, Wallet, UserRound, Pencil, UserMinus} from "lucide-react";
import {useEndEmployeeEmployment,type Employee} from "@/hooks/use-payroll";
import {SignedImage} from "@/components/SignedImage";
import {Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle} from "@/components/ui/dialog";
import {Button} from "@/components/ui/button";
import {parseAttValue} from "@/lib/attendance-code";
import {HUMAN_STATES} from "../people/people-types";
import {staffClock,staffTime,shiftHours,attendanceSource,STAFF_ACTIONS,type StaffSession} from "../people/staff-desk";
import {available,duration,todayEAT} from "./month";
import {contractStatus,staffSnapshot,clockFacts,showDate,type LiveProfile,type Access} from "./profile-model";
import {useProfileRecords} from "./use-profile-records";
import {peopleRpc} from "../people/people-api";
import "./employee-profile.css";

const groups:Record<string,(keyof Employee)[]>={
 "Contact":["first_name","last_name","phone","corporate_mail","birthday","gender","nationality"],
 "Employment":["department","position","employment_date","onboarding_date","contract_type","contract_start","contract_end","termination_date","dealer_category","is_pit_boss","job_description","general_details"],
 "Documents & equipment":["license_type","license_available","license_pass_date","uniform_issued","intro_to_work","staff_rules_acknowledged","disciplinary_acknowledged","confidentiality_agreement"],
 "Annual leave":["annual_leave_earned","annual_leave_used","annual_leave_sold"],
 "Payroll":["payroll_status","basic_salary","nssf_number","tax_id","gepf_number"]
};

const label=(v:string)=>v.replace(/_/g," ").replace(/^./,c=>c.toUpperCase());
const value=(v:unknown)=>v===true?"Yes":v===false?"No":v==null||v===""?"—":String(v);
const cash=(n:number|null|undefined)=>n==null?"—":n.toLocaleString("en-GB");
function Panel({title,children,action}:{title:string;children:ReactNode;action?:ReactNode}) {
 return <section className="ep-panel"><header><h2>{title}</h2>{action}</header>{children}</section>;
}
function Line({name,children}:{name:string;children:ReactNode}){
 return <div className="ep-line"><span>{name}</span><strong>{children}</strong></div>;
}
function empty(q:{isLoading:boolean;isError:boolean},text="No records returned"){
 return <p className="ep-note">{q.isLoading?"Loading…":q.isError?"Records unavailable":text}</p>;
}
const tabs=["Overview","Shifts & time","Leave","Pay","Documents","Cases","Job & access","History"] as const;
type Tab=typeof tabs[number];
const icons={Overview:UserRound,"Shifts & time":Clock3,Leave:CalendarDays,Pay:Wallet,Documents:FileText,Cases:ClipboardList,"Job & access":UserRound,History:Clock3};
function NumberForm({person,refresh}:{person:Employee;refresh:()=>Promise<void>}) {
 const [busy,save]=useState(false);
 const [message,report]=useState("");
 const [draft,change]=useState("");
 const [saved,done]=useState("");
 if(saved)return <Line name="Employee No.">{saved}</Line>;
 return <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={async event=>{
  event.preventDefault();
  const value=draft.trim().toUpperCase();
  if(busy||!/^[A-Z0-9][A-Z0-9_-]{0,23}$/.test(value))return;
  if(!window.confirm("Assign permanent number "+value+" to "+person.full_name+"? It cannot be reassigned here."))return;
  save(true);report("");
  try{
    const result=await peopleRpc<Record<string,string>>("cms_hr_number",{p_casino:person.casino_id,p_employee:person.id,p_number:value});
    if(result[person.id]!==value)throw Error("Number mismatch");
    done(value);
  }catch{report("Number unavailable. Check the current assignment before retrying.")}
  finally{try{await refresh()}finally{save(false)}}
 }}>
  <label className="flex flex-wrap items-center gap-2">Employee No.
   <input required maxLength={24} pattern={"[A-Za-z0-9][A-Za-z0-9_\\-]{0,23}"} className="w-40 h-9 border bg-background rounded px-2"
     value={draft} disabled={busy} onChange={e=>change(e.target.value)} title="Letters and digits, then optional hyphens or underscores"/>
  </label>
  <Button size="sm" type="submit" disabled={busy||!draft.trim()}>Assign number</Button>
  {message&&<p role="alert">{message}</p>}
 </form>;
}
function EndEmployment({person,today,onEnded}:{person:Employee;today:string;onEnded:()=>void}){
 const [open,setOpen]=useState(false),[day,setDay]=useState(today),[error,setError]=useState("");
 const ending=useEndEmployeeEmployment();
 const start=person.employment_date||person.onboarding_date;
 const valid=!!day&&day<=today&&(!start||day>=start);
 return <>
  <Button type="button" variant="outline" size="compact" className="ep-end-employment"
   onClick={()=>{setDay(today);setError("");setOpen(true)}}><UserMinus/>End employment</Button>
  <Dialog open={open} onOpenChange={v=>{if(!ending.isPending)setOpen(v)}}>
   <DialogContent>
    <DialogHeader>
     <DialogTitle>End employment</DialogTitle>
     <DialogDescription>Set the final employment date for {person.full_name}. The employee becomes inactive and their history is retained.</DialogDescription>
    </DialogHeader>
    <form className="space-y-4" onSubmit={async event=>{
     event.preventDefault();
     if(!valid||ending.isPending)return;
     setError("");
     try{
      await ending.mutateAsync({id:person.id,site:person.casino_id,day});
      setOpen(false);
      onEnded();
     }catch(e){setError(e instanceof Error?e.message:"Employment could not be updated.")}
    }}>
     <label className="grid gap-1 text-sm">Final employment date · EAT
      <input type="date" required min={start||undefined} max={today} value={day} disabled={ending.isPending}
       className="w-full rounded-md border bg-background px-2 py-1.5" onChange={event=>setDay(event.target.value)}/>
     </label>
     {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
     <DialogFooter>
      <Button type="button" variant="outline" disabled={ending.isPending} onClick={()=>setOpen(false)}>Cancel</Button>
      <Button type="submit" variant="destructive" disabled={!valid||ending.isPending}>{ending.isPending?"Saving…":"Confirm end of employment"}</Button>
     </DialogFooter>
    </form>
   </DialogContent>
  </Dialog>
 </>;
}

type Props={numberValue?:string;canAssign?:boolean;reloadNumbers?:()=>Promise<void>;person:Employee;actor:string;rights:Access;live?:LiveProfile;photo:ReactNode;initialTab?:Tab;canEdit:boolean;canEndEmployment?:boolean;back:()=>void};

function ApplicationLink({site,employee}:{site:string;employee:string}){
 const [id,set]=useState<string|null>(null);
 useEffect(()=>{
 let live=true;
 peopleRpc<{id?:string}>("cms_candidates",{p_casino:site,p_action:"Staff",p_data:{employee}})
 .then(x=>{if(live)set(x?.id||null)}).catch(()=>{if(live)set(null)});
 return ()=>{live=false};
 },[site,employee]);
 return id?<Button asChild size="compact" variant="outline"><Link to={"/staff/master?view=candidates&candidate="+id}>Candidate profile</Link></Button>:null
}
export function EmployeeProfile({numberValue,canAssign,reloadNumbers,person:p,actor,rights:r,live,photo,initialTab,canEdit,canEndEmployment,back}:Props){
 const today=todayEAT();
 const [actionsHost,setActionsHost]=useState<HTMLDivElement|null>(null);
 const [portraitOpen,setPortraitOpen]=useState(false);
 const [selected,show]=useState<Tab>(initialTab??"Overview");
 const choices=tabs.filter(t=>t==="Pay"?r.payroll:t==="Cases"?r.cases:true);
 const tab=choices.includes(selected)?selected:"Overview";
 const [period,choose]=useState(today.slice(0,7));
 const month=tab==="Overview"?today.slice(0,7):period;
 const data=useProfileRecords(p,actor,r,month,tab,today);
 const {presence,plans,records,latest,plan,matters,active,corrections,employee}=staffSnapshot(live,p.id);
 const stats=data.report.data;
 const end=contractStatus(p,today);
 const serviceEnd=p.termination_date && p.termination_date<today?p.termination_date:today;
 const joined=p.employment_date||p.onboarding_date;
 const service=joined?Math.floor((Date.parse(serviceEnd)-Date.parse(joined))/86400000):null;
 const reviewLicence=!!p.license_type&&!p.license_available || !!p.license_pass_date&&Date.parse(p.license_pass_date)<=Date.parse(today)+30*86400000;
 const masterBalance=[p.annual_leave_earned,p.annual_leave_used,p.annual_leave_sold].every(n=>n!=null)?p.annual_leave_earned-p.annual_leave_used-p.annual_leave_sold:null;
 const balance=data.pilot?(data.details.data?.balance?available(data.details.data.balance):null):masterBalance;
 const pending=data.details.data?.leave.filter(l=>["Request","Manager approved"].includes(l.log.at(-1)?.action??""));
 const id=encodeURIComponent(p.id);
 const card=employee?.has_card;
 const sheet=data.sheet.data;
 const worked=sheet?.filter(d=>d.manual_hours!=null||d.raw_value?.trim()||d.effective_hours>0);
 const late=sheet?.filter(d=>parseAttValue(d.raw_value).kind.includes("late"));
 const total=worked?.length&&worked.every(d=>d.effective_hours!=null)?worked.reduce((sum,d)=>sum+Number(d.effective_hours),0):null;
 const rota=data.rota.data;
 const liveText=!live?.board?"Presence unavailable":presence?.review_required?"Check open shift":presence?.state==="away"?"Temp out · "+staffTime(presence.effective_last_event_at,today):presence?"On site · In "+staffTime(presence.effective_opened_at,today):latest?.state==="ended"?"Out · "+staffTime(latest.check_out_at,today):"No open check-in";
 const navigate=(t:Tab)=>{if(tab==="Overview")choose(today.slice(0,7));show(t)};
 const go=(to:Tab,title:string)=><button type="button" className="ep-go" onClick={()=>navigate(to)}>{title} →</button>;
 function item(to:Tab,title:string,sub:string,tone="blue"){
  const Icon=icons[to];
  return <button className="ep-item" type="button" onClick={()=>navigate(to)}>
    <span data-ink={tone}><Icon size={18}/></span><span><b>{title}</b><small>{sub}</small></span><ChevronRight size={16}/>
  </button>;
 }
 function fields(group:string){
  return groups[group].filter(k=>k!=="department").map(k=><Line key={k} name={label(k)}>{typeof p[k]==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(String(p[k]))?showDate(String(p[k])):value(p[k])}</Line>);
 }
 function log(s:StaffSession){
  const facts=clockFacts(s,plans);
  return <div key={s.session_id}>
   <div className="ep-events">{s.events.map((e,i)=><div key={i}>
     <b>{staffTime(e.occurred_at,today)}</b><small>{STAFF_ACTIONS[e.kind]}</small><small>{attendanceSource(e.method)}{e.corrected?" · Corrected":""}</small>
   </div>)}</div>
   <p className="ep-note">{facts.seconds!=null?"Interval "+duration(facts.seconds):s.state==="ended"||s.has_unknown_times?"Review times":"Shift open · Total after check-out"}
    {facts.breakTime!=null?" · Breaks "+duration(facts.breakTime):" · Check breaks"}
    {facts.late!=null&&facts.late>0?" · "+facts.late+" min after scheduled start":""}</p>
  </div>;
 }
 const todayBlock=r.live&&<Panel title={"Today · "+showDate(today)} action={tab==="Overview"?go("Shifts & time","Time log"):null}>
   <div className="ep-band"><div><small>{latest?"Linked shift":"Scheduled"}</small>
   <b>{!live?.board?"—":plan?plan.shift_code+" · "+shiftHours(plan,true):latest?"No matched slot":plans.filter(a=>a.plan_date===today).map(a=>a.shift_code+" · "+shiftHours(a,true)).join(" / ")||"No plan returned"}</b></div>
   <div><small>Check-in · EAT</small><b data-ink="good">{latest||presence?staffTime(latest?.check_in_at??presence?.effective_opened_at,today):"—"}</b></div></div>
   {latest?.events.length===1&&latest.events[0].kind==="start"&&!latest.has_unknown_times&&latest.state!=="ended"?<p className="ep-note">{attendanceSource(latest.events[0].method)}{latest.events[0].corrected?" · Corrected":""} · Shift open{(clockFacts(latest,plans).late??0)>0?" · "+clockFacts(latest,plans).late+" min after scheduled start":""}</p>:latest?log(latest):<p className="ep-note">{liveText}</p>}
   {live?.board&&<small>Updated {staffClock(live.board.observed_at)} EAT{records.some(s=>s.events.some(e=>e.method==="rfid_unverified"))?" · Card events are unverified.":""}</small>}
 </Panel>;
 const week=Array.from({length:7},(_,i)=>new Date(Date.parse(today)+i*86400000).toISOString().slice(0,10));
 const monthly=<Panel title={new Date(month+"-01T12:00:00Z").toLocaleDateString("en-GB",{month:"long",year:"numeric"})+" · Attendance"} action={tab==="Overview"?go("Shifts & time","View shifts"):null}>
    {!r.history?<p>Monthly records restricted</p>:<>
    <div className="ep-totals"><div><small>Days with hours</small><b>{value(sheet?.length?sheet.filter(d=>d.effective_hours>0).length:null)}</b></div>
    <div><small>Timesheet hours</small><b>{total==null?"—":+total.toFixed(2)}</b></div><div><small>Late codes</small><b data-ink={late?.length?"warn":""}>{value(sheet?.length?late?.length:null)}</b></div></div>
    {!sheet?.length&&empty(data.sheet)}
    {tab==="Overview"&&<div className="ep-week">{week.map(d=>{
      const shifts=plans.filter(a=>a.plan_date===d).map(a=>a.shift_code).join(" / ")||rota?.filter(s=>s.date===d).map(s=>s.shift).join(" / ");
      return <button key={d} onClick={()=>{choose(d.slice(0,7));show("Shifts & time")}}><small>{d.slice(-2)}</small><b>{shifts||"—"}</b></button>;
    })}</div>}
    <p className="ep-note">{tab==="Overview"?"Rota · Next 7 days. — = no schedule shown. ":""}Timesheet values are separate from clock events.</p></>}
 </Panel>;
 const hasTasks=end||reviewLicence||active?.length||pending?.length||presence?.review_required||corrections?.some(c=>!c.review);
 const tasks=<Panel title="Needs attention">
   {presence?.review_required&&item("Shifts & time","Check open shift","Verify the last recorded event","warn")}
   {corrections?.some(c=>!c.review)&&item("Shifts & time","Pending correction","Review the source record","warn")}
   {!!pending?.length&&item("Leave","Leave requests · "+pending.length,"Check approval status")}
   {end&&item("Documents","Contract · "+end,showDate(p.contract_end),end==="Expired"?"bad":"warn")}
   {reviewLicence&&item("Documents","Review licence","Verify availability and renewal date","warn")}
   {!!active?.length&&item("Cases","Open cases · "+active.length,HUMAN_STATES[active[0].state]||label(active[0].state),"warn")}
   {!hasTasks&&<small>No items shown from available records.</small>}
 </Panel>;
 const summary=<Panel title="Employee summary">
   {item("Leave",balance==null?"Annual leave":balance+" days · "+(data.pilot?"Available":"Master balance"),"Annual leave","good")}
   {r.payroll&&item("Pay","Payroll & advances","View pay by period · TZS")}
   {r.cases&&item("Cases","Open cases · "+value(active?.length)+"   /   Active warnings · "+value(stats?.warnings_active),"Decisions and warning status")}
   {item("Job & access",card==null?"Job & access":card?"Staff card registered":"No registered card",[p.department_name||p.department,p.position].filter(Boolean).join(" · "),"good")}
 </Panel>;
 const history=[
   ...records.flatMap(s=>s.events.map(e=>({at:e.occurred_at,title:STAFF_ACTIONS[e.kind]+" · "+attendanceSource(e.method)+(e.corrected?" · Corrected":"")}))),
   ...(corrections??[]).map(c=>({at:c.recorded_at,title:"Correction requested · "+(c.review?(c.review.approved?"Approved":"Rejected"):"Pending")})),
   ...(matters??[]).map(m=>({at:m.created_at,title:"Case opened · "+(HUMAN_STATES[m.state]||label(m.state))})),
   ...(data.roles.data??[]).map(j=>({at:j.effective_from,title:[j.department,j.position].filter(Boolean).join(" · ")})),
   ...(data.issues.data??[]).map(i=>({at:i.business_date,title:"Attendance · "+label(i.kind)})),
   ...(data.details.data?.leave??[]).flatMap(l=>l.log.map(step=>({at:step.at_time,title:l.kind+" leave · "+step.action}))),
   {at:joined,title:"Employment started"},{at:p.contract_start,title:"Contract started"},{at:p.termination_date,title:"End of employment"}
 ].filter(i=>i.at).sort((a,b)=>Date.parse(b.at!)-Date.parse(a.at!));
 const caseHistory=r.cases ? <>
   <Panel title="Disciplinary cases" action={<Link to={"/people/cases?employee="+id}>Employee cases →</Link>}>
    {matters?.length?matters.map(m=>{
      const url="/people/cases?employee="+id+"&matter="+encodeURIComponent(m.id);
      return <div key={m.id} className="border-b border-border pb-2">
       <Link className="ep-item" to={url}><span><b>{m.referred?"CMA / court hold":HUMAN_STATES[m.state]||label(m.state)}</b>
        <small>{showDate(m.created_at)} · {m.incident_ids.length} linked incident{m.incident_ids.length===1?"":"s"}</small></span><ChevronRight size={16}/></Link>
       <div className="flex flex-wrap gap-x-4 text-sm text-primary">
        <Link className="py-2 underline" to={url+"&section=history"}>Facts & history</Link>
        <Link className="py-2 underline" to={url+"&section=documents"}>Documents</Link>
        <Link className="py-2 underline" to={url+"&section=files"}>Attachments</Link>
       </div>
      </div>
    }):<small>{matters?"No visible cases":"Case list unavailable"}</small>}
    <p className="ep-note">Reports are allegations until reviewed. Private documents stay in each case.</p>
   </Panel>
   {r.history&&<Panel title="Reports & incidents"><CctvHistory actor={actor} site={p.casino_id} id={p.id} month={month}/></Panel>}
 </> : null;
 const timeline=<Panel title={tab==="Overview"?"Recent activity":"Employment & activity"} action={tab==="Overview"?go("History","History"):null}>
   {history.slice(0,tab==="Overview"?3:history.length).map((h,i)=><Line key={i} name={showDate(h.at)+(h.at!.includes("T")?" · "+staffClock(h.at):"")}>{h.title}</Line>)}
   {!history.length&&<small>No history available</small>}
   {tab==="History"&&<p className="ep-note">Employment dates, accessible cases, recent desk events and attendance records for {month}.</p>}
 </Panel>;
 const pay=data.payroll.data;
 const rowDates=[...new Set([...(worked??[]).map(d=>d.d),...(rota??[]).map(d=>d.date),...(data.details.data?.actual??[]).map(s=>s.day)])].sort();
 const issues=data.issues.data;
 const area=tab==="Overview"?<>
   <div>{todayBlock}{monthly}{timeline}</div><div>{tasks}{summary}</div>
 </>:tab==="Shifts & time"?<>
   <div>{month===today.slice(0,7)&&todayBlock}
    {records.length>1&&month===today.slice(0,7)&&<Panel title="Other desk sessions">{records.filter(s=>s!==latest).map(log)}</Panel>}
    {r.history&&<Panel title="Rota & timesheet" action={<Link to={"/attendance/monthly?employee="+id+"&month="+month}>Attendance →</Link>}>
      {!rowDates.length&&empty(data.sheet,"No shifts or hours returned")}
      {rowDates.map(day=>{
        const d=sheet?.find(e=>e.d===day);
        const planCodes=rota?.filter(x=>x.date===day).map(x=>x.shift).join(" / ");
        const sessions=data.details.data?.actual.filter(s=>s.day===day)??[];
        return <div key={day}><Line name={showDate(day)}>
          {planCodes||"—"} · {d?.effective_hours!=null?d.effective_hours+" h":"—"}{d?.manual_hours!=null?" · Manual":""}
          {d?.raw_value&&parseAttValue(d.raw_value).kind!=="hours"?" · "+d.raw_value:""}
        </Line>
        {sessions.map(s=><details key={s.id}><summary>{staffTime(s.start_at,day)} – {s.end_at?staffTime(s.end_at,day):"—"} · {s.status==="closed"?duration(s.seconds):label(s.status)}</summary>
         {s.events.map((e,i)=><Line key={i} name={STAFF_ACTIONS[e.kind]}>{staffTime(e.time,day)} · {attendanceSource(e.method)}{e.corrected?" · Corrected":""}</Line>)}</details>)}
        </div>;
      })}
      {data.rota.isError&&empty(data.rota)}
      {!data.pilot&&<p className="ep-note">Historical clock events are unavailable. Only timesheet values and accessible rota codes are shown here.</p>}
      {data.pilot&&data.details.isError&&empty(data.details)}
    </Panel>}
   </div>
   <div>{monthly}
    {r.issues&&<Panel title="Attendance issues">{issues?.length?issues.map((i,k)=><Line key={k} name={showDate(i.business_date)}>{label(i.kind)}</Line>):empty(data.issues)}
     <p className="ep-note">Attendance codes are separate from disciplinary findings.</p></Panel>}
    {r.live&&<Panel title="Recent corrections" action={<Link to="/people/staff/corrections">Review →</Link>}>
      {corrections?.length?corrections.map(c=><Line key={c.id} name={showDate(c.recorded_at)}>{c.review?c.review.approved?"Approved":"Rejected":"Pending"}</Line>):<small>{corrections?"No recent requests returned":"Unavailable"}</small>}
    </Panel>}
    {r.tables&&!!data.duties.data?.length&&<Panel title="Break list · Latest 30">{data.duties.data.map((d,i)=><Line key={i} name={showDate(d.date)}>{d.time_slot} · {d.role}</Line>)}</Panel>}
   </div>
 </>:tab==="Leave"?<>
   <Panel title="Annual leave">{fields("Annual leave")}
     {data.pilot&&<Line name="Approved requests">{value(data.details.data?.balance?.approved)}</Line>}
     <Line name={data.pilot?"Available days":"Master balance"}>{value(balance)}</Line>
   </Panel>
   <Panel title="Leave requests" action={data.pilot?<Link to={"/attendance/monthly?view=leave&employee="+id+"&month="+month}>Review leave →</Link>:null}>
     {!data.pilot?<p>Leave approvals are unavailable at this location. The balance is from Staff Master.</p>:
      data.details.data?.leave.length?data.details.data.leave.map(l=><details key={l.id} open><summary>{l.kind} · {l.days} days · {l.log.at(-1)?.action}</summary>
      <p>{showDate(l.first_day)} – {showDate(l.last_day)}</p>{l.log.map((step,i)=><Line name={showDate(step.at_time)} key={i}>{step.action}</Line>)}</details>):empty(data.details)}
   </Panel>
 </>:tab==="Pay"&&r.payroll?<>
   <div><Panel title={"Payroll · "+month+" · TZS"} action={pay&&<span className="ep-tag" data-ink={pay.period.status==="paid"?"good":"warn"}>{label(pay.period.status)}</span>}>
    {pay?<><Line name="Net salary">{cash(pay.net_salary)}</Line>
      <Line name="Base salary · Period">{cash(pay.snapshot_basic_salary)}</Line>
      <Line name="Recorded hours">{value(pay.worked_hours)}</Line>
      <Line name="Overtime">{cash(pay.overtime_amount)}</Line>
      <Line name="Night allowance">{cash(pay.night_allowance)}</Line>
      <Line name="Gross salary">{cash(pay.gross_salary)}</Line>
      <Line name="PAYE">{cash(pay.paye)}</Line>
      <Line name="NSSF / GEPF">{cash(pay.nssf_employee)} / {cash(pay.gepf_employee)}</Line>
      <Line name="Missed days">{cash(pay.deductions_missing_days)}</Line>
      <Line name="Advances deducted">{cash(pay.salary_advances)}</Line>
      <Line name="Loan instalment">{cash(pay.loan_installment)}</Line>
      <Line name="Cash shortage">{cash(pay.cash_shortage)}</Line>
      {pay.period.paid_at&&<Line name="Period paid">{showDate(pay.period.paid_at)}</Line>}
      <p className="ep-note">Recorded payroll values. Period status does not confirm individual receipt.</p>
    </>:empty(data.payroll,"No visible payroll entry for this month")}</Panel>
    <Panel title="Current payroll details">{fields("Payroll")}<EmployeeBankDetails person={p}/></Panel>
   </div>
   <div><Panel title="Advances · TZS">{data.advances.data?.length?data.advances.data.map((a,i)=><Line key={i} name={showDate(a.advance_date)}>{cash(a.amount)} · {a.paid_out?"Issued":"Not issued"}</Line>):empty(data.advances)}</Panel>
   <Panel title="Loans · All periods">{data.loans.data?.length?data.loans.data.map((l,i)=><Line key={i} name={l.kind+" · "+l.status}>{cash(l.principal)} · {cash(l.monthly_installment)} / month</Line>):empty(data.loans)}</Panel>
   {r.tips&&<Panel title="Tips & bonus points">
    {data.points.data?.tips.map((x,i)=><Line key={i} name={"Tips · "+showDate(x.period_start)}>{value(x.bonus_points)} pts</Line>)}
    {data.points.data?.bonus.map((x,i)=><Line key={i} name={"Bonus · "+showDate(x.week_start)}>{value(x.bonus_points)} pts</Line>)}
    {!data.points.data?.tips.length&&!data.points.data?.bonus.length&&empty(data.points)}
   </Panel>}</div>
 </>:tab==="Documents"?<>
   <Panel title="Employment contract" action={end&&<span data-ink={end==="Expired"?"bad":"warn"} className="ep-tag">{end}</span>}>
     <Line name="Type">{value(p.contract_type)}</Line><Line name="Start">{showDate(p.contract_start)}</Line><Line name="End">{showDate(p.contract_end)}</Line>
     <p className="ep-note">Staff Master dates and acknowledgements. Signed copies are not available here.</p>
   </Panel>
   <Panel title="Documents & equipment" action={reviewLicence&&<span data-ink="warn">Check licence</span>}>{fields("Documents & equipment")}</Panel>
 </>:tab==="Cases"&&r.cases?<>
   {caseHistory}
   <Panel title="Findings & warnings">{stats?<><Line name="Reported this month">{value(stats.registered_episodes)}</Line><Line name="Confirmed findings">{value(stats.confirmed_findings)}</Line>
   <Line name="Hearings held">{value(stats.hearings_held)}</Line><Line name="Accepted decisions">{value(stats.decisions_accepted)}</Line>
   <Line name="Active warnings">{value(stats.warnings_active)}</Line><Line name="Expired warnings">{value(stats.warnings_expired)}</Line>
   <Line name="Pending service">{value(stats.warnings_issued_unserved)}</Line></>:empty(data.report,"No employee summary returned")}</Panel>
 </>:tab==="Job & access"?<>
  <div><Panel title="Employment"><EmployeeDepartment person={p}/>{service!=null&&service>=0&&<Line name="Service">{service} days</Line>}{fields("Employment")}</Panel>
   <Panel title="Position history">{data.roles.data?.length?data.roles.data.map((x,i)=><Line key={i} name={showDate(x.effective_from)}>{x.department} · {x.position}</Line>):<small>No history available</small>}</Panel>
  </div><div><Panel title="Contact">{fields("Contact")}</Panel>
  {r.live&&<Panel title="Staff access" action={<Link to="/people/staff?view=cards">Staff cards →</Link>}>
    <Line name="Staff card">{card==null?"Unknown":card?"Registered":"Not registered"}</Line>
    {numberValue||employee?.employee_no?<Line name="Employee No.">{numberValue||employee?.employee_no}</Line>:canAssign&&reloadNumbers?<NumberForm person={p} refresh={reloadNumbers}/>:null}
    <Line name="Uniform issued">{value(p.uniform_issued)}</Line>
  </Panel>}
  {r.notes&&!!data.notes.data?.length&&<Panel title="Staff notes">{data.notes.data.map((n,i)=><p key={i}>{n.note}</p>)}</Panel>}</div>
 </>:<>{timeline}{caseHistory}</>;

 return <div className={"ep "+(tab==="Overview"?"ep-overview":"")}>
  <div className="ep-top"><Button variant="outline" size="compact" onClick={back}>← Employees</Button>
    {import.meta.env.VITE_CANDIDATES==="true"&&<ApplicationLink key={actor+id} site={p.casino_id} employee={id}/>}
    <span>Staff Master · {showDate(today)} · EAT</span>

    <div className="ep-head-actions">
     {canEdit&&<Button asChild className="hr-primary" size="compact"><Link to={"/staff/master?view=sheet&focus="+id}><Pencil/>Edit employee</Link></Button>}
     <div ref={setActionsHost} className="ep-transfer-action"/>
     {canEndEmployment&&p.payroll_status==="active"&&!p.termination_date&&<EndEmployment person={p} today={today} onEnded={back}/>}
    </div>
  </div>
  <div className="ep-person"><div className="ep-face">{p.photo_url?<>
    <button type="button" className="ep-face-trigger" aria-label={"Enlarge photo of "+p.full_name} onClick={()=>setPortraitOpen(true)}>{photo}</button>
    <span aria-hidden="true" className="ep-photo-preview"><SignedImage src={p.photo_url} bucket="employee-photos" alt=""/></span>
    {portraitOpen&&<Dialog open onOpenChange={setPortraitOpen}>
     <DialogContent className="max-w-xl">
      <DialogHeader><DialogTitle>{p.full_name}</DialogTitle><DialogDescription>Employee photo</DialogDescription></DialogHeader>
      <SignedImage src={p.photo_url} bucket="employee-photos" alt={p.full_name} className="max-h-[70dvh] w-full object-contain"/>
     </DialogContent>
    </Dialog>}
   </>:photo}</div><div><h1>{p.full_name}</h1>
    <p>{[p.position,p.department_name||p.department,p.employment_date&&"Joined "+showDate(p.employment_date)].filter(Boolean).join(" · ")}</p></div>
    <div className="ep-state"><b className="ep-tag" data-ink={p.payroll_status==="active"?"good":"warn"}>{label(p.payroll_status||"unknown")}</b>
    {r.live&&<b data-ink={presence?.state==="inside"&&!presence.review_required?"good":presence?"warn":""}>{liveText}</b>}</div>
  </div>
  {import.meta.env.VITE_STAFF_MOBILITY==="true"&&<AssignmentHistory key={actor+p.id+p.casino_id} site={p.casino_id} employee={p.id} actionsHost={actionsHost} showMoves={tab==="History"}/>}
  <div className="ep-actions">
   <nav aria-label="Employee sections">{choices.map(t=><button type="button" key={t} aria-current={tab===t?"page":undefined} onClick={()=>navigate(t)}>{t}</button>)}</nav>
   <select aria-label="Profile section" value={tab} onChange={e=>navigate(e.target.value as Tab)}>{choices.map(t=><option key={t}>{t}</option>)}</select>
   {!(["Overview","Documents","Job & access"] as Tab[]).includes(tab)&&<input aria-label="Reporting month" type="month" value={period} onChange={e=>{if(/^\d{4}-\d\d$/.test(e.target.value))choose(e.target.value)}}/>}
  </div>
  <div className={"ep-cols "+(tab==="History"?"ep-single":"")}>{area}</div>
 </div>;
}
