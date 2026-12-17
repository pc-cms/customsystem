import type {Day} from "./month";

/** Read-only comparison for HR's proposed Rota policy; never determines statutory pay. */
export function payrollPlan(days:Day[]){
 const scheduled=days.filter(d=>d.slots.length>0);
 const onLeave=(d:Day)=>!!d.leave;
 const absent=(d:Day)=>d.source.raw_value?.trim().toUpperCase()==="A";
 const planHours=(d:Day)=>d.slots.reduce((n,p)=>n+(Date.parse(p.ends_at||"")-Date.parse(p.starts_at||""))/3600000,0);
 const invalid=scheduled.filter(d=>!Number.isFinite(planHours(d))||d.slots.some(p=>!p.starts_at||!p.ends_at||Date.parse(p.ends_at)<=Date.parse(p.starts_at)));
 const proposal=scheduled.filter(d=>!onLeave(d)&&!absent(d));
 return {
  scheduled:scheduled.length,
  proposedDays:proposal.length,
  proposedHours:invalid.length?null:proposal.reduce((n,d)=>n+(d.source.manual_hours!=null?Number(d.source.manual_hours):d.source.raw_value?.trim()?Number(d.source.effective_hours):planHours(d)),0),
  leave:days.filter(onLeave).length,
  absent:days.filter(absent).length,
  blankScheduled:scheduled.filter(d=>!d.source.raw_value?.trim()&&d.source.manual_hours==null&&!onLeave(d)).length,
  noPlan:days.filter(d=>!d.slots.length&&!onLeave(d)).length,
  night:scheduled.filter(d=>d.slots.some(p=>["N","EN"].includes(p.shift_code.toUpperCase()))).length,
  holidayPlanned:proposal.filter(d=>d.source.is_holiday).length,
  holidayRecorded:days.filter(d=>d.source.is_holiday&&Number(d.source.effective_hours)>0).length,
  conflicts:days.filter(d=>onLeave(d)&&(Number(d.source.effective_hours)>0||absent(d))||absent(d)&&Number(d.source.manual_hours)>0).length,
  invalidPlans:invalid.length,
 };
}
