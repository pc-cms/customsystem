import {shiftPeriod, staffDepartment, type StaffBoard, type StaffContext, type StaffRow, type StaffPlan} from "./staff-desk";

const dayMs=86_400_000;
export function staffDay(observed:string) {
  // The server clock is authoritative. 07:00 EAT is 04:00 UTC year-round.
  const now=Date.parse(observed);
  const date=new Date(now-4*3600_000).toISOString().slice(0,10);
  const from=Date.parse(date+"T07:00:00+03:00");
  const includes=(value?:string|null)=>!!value&&Date.parse(value)>=from&&Date.parse(value)<=now;
  return {date,from,until:from+dayMs,includes};
}

export function businessStaff(board:StaffBoard,rows:StaffRow[],context:StaffContext,siteCode?:string|null){
  const day=staffDay(board.observed_at);
  const byId=new Map(rows.map(r=>[r.person.id,r]));
  const visits=new Map<string,{row:StaffRow;entry:string|null;exit:string|null;state:"inside"|"away"|"out";last:string}>();
  const finished=new Set<string>();
  const known=new Set(board.attendance?.map(s=>s.session_id));
  const closed=(row:StaffRow,entry:string|null,exit:string|null,key?:string|null)=>{
    if(key)finished.add(JSON.stringify([row.person.id,key]));
    if(!exit||!day.includes(exit))return;
    const current=visits.get(row.person.id);
    if(!current||Date.parse(current.last)<Date.parse(exit)){
      visits.set(row.person.id,{row,entry:day.includes(entry)?entry:null,exit,state:"out",last:exit});
    }
  };
  // Calendar-day desk data omits yesterday's departures after midnight.
  // Only use effective, non-voided projections from the same authorised site.
  if(board.date!==day.date){
    for(const s of context.sessions){
      const row=byId.get(s.employee_id), p=s.projection;
      if(row&&!known.has(s.id)&&s.state==="ended"&&p?.state==="ended"&&p.voided===false){
        closed(row,p.effective_opened_at??null,p.effective_last_event_at??null,s.plan_snapshot?.plan_key);
      }
    }
  }
  const prior:StaffRow[]=[];
  for(const row of rows){
    for(const s of row.sessions){
      if(s.state==="ended")closed(row,s.check_in_at,s.check_out_at,s.plan_key);
    }
    const active=row.presence;
    if(!active)continue;
    const first=active.effective_opened_at??row.latest?.check_in_at;
    const last=active.effective_last_event_at;
    if(!day.includes(first)&&!day.includes(last)){prior.push(row);continue}
    const returned=row.latest?.events.slice().reverse().find(e=>e.kind==="return"&&day.includes(e.occurred_at))?.occurred_at;
    visits.set(row.person.id,{row,state:active.state,entry:day.includes(first)?first!:returned||null,
      exit:active.state==="away"&&day.includes(last)?last:null,last:day.includes(last)?last!:first!});
  }
  const matches=(p:StaffPlan)=> {
    if(!p.starts_at)return p.plan_date===day.date;
    const start=Date.parse(p.starts_at);
    return (start>=day.from&&start<day.until)||
      (start<day.from&&shiftPeriod(p,board.observed_at)==="now");
  };
  const plans=board.plans.filter(matches).map(plan=>{
    const row=byId.get(plan.employee_id);
    const active=row?.presence&&visits.get(plan.employee_id)?.state===row.presence.state&&row.latest?.plan_key===plan.plan_key;
    const period=shiftPeriod(plan,board.observed_at);
    const status=active?(row.presence!.state==="inside"?"In":"Temp out"):
      finished.has(JSON.stringify([plan.employee_id,plan.plan_key]))?"Out":
      period==="upcoming"?"Upcoming":period==="unknown"?"Hours missing":"No linked check-in";
    const hours=plan.starts_at&&plan.ends_at?(Date.parse(plan.ends_at)-Date.parse(plan.starts_at))/60000:null;
    return {plan,row,status,period,hours};
  });
  const missing=[] as {plan:StaffPlan;row:StaffRow}[];
  const late=new Map<string,{plan:StaffPlan;at:string;minutes:number}>();
  for(const {plan,row,status,period} of board.attendance?plans:[]){
    if(!row||row.person.active===false||!plan.starts_at||period==="upcoming"||period==="unknown")continue;
    const linked=row.sessions.find(session=>session.plan_key===plan.plan_key);
    const start=Date.parse(plan.starts_at);
    if(linked?.check_in_at&&!linked.has_unknown_times&&Date.parse(linked.check_in_at)>start){
      const entry={plan,at:linked.check_in_at,minutes:Math.max(1,Math.round((Date.parse(linked.check_in_at)-start)/60_000))};
      const current=late.get(row.person.id);
      if(!current||entry.at>current.at)late.set(row.person.id,entry);
    }
    const unlinked=row.sessions.some(session=>!session.plan_key&&day.includes(session.check_in_at));
    if(status==="No linked check-in"&&!linked&&!unlinked&&(!row.presence||row.latest?.plan_key!==plan.plan_key))missing.push({plan,row});
  }
  const entries=Array.from(visits.values()).map(v=>({...v,department:staffDepartment(v.row.person)}));
  // Offer an explicit new arrival only. Keep the original presence for review and departure.
  const restart=new Set<string>();
  if(siteCode==="ARU"){
    const snapshots=new Map(context.sessions.map(s=>[s.id,s]));
    for(const row of rows){
      const p=row.presence;
      if(!p||p.has_unknown_times||!p.effective_opened_at||!p.effective_last_event_at)continue;
      const s=snapshots.get(p.session_id);
      const end=s?.employee_id===row.person.id?s.plan_snapshot?.ends_at:null;
      if(Date.parse(p.effective_opened_at)<day.from&&Date.parse(p.effective_last_event_at)<Date.parse(board.observed_at)
        &&(!end||Date.parse(end)<=Date.parse(board.observed_at))&&!s?.projection?.voided)restart.add(p.session_id);
    }
  }
  return {restart,day,entries,plans,prior,missing,late,partial:board.date!==day.date&&context.sessions.length>=200};
}
