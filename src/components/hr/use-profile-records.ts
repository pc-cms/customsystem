import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { peopleRpc } from "../people/people-api";
import type { Employee } from "@/hooks/use-payroll";
import type { Month } from "./month";
import { nextMonth, type Access } from "./profile-model";

type MetricReport={rows:{employee_id:string;counts:Record<string,number>}[]};
async function rows<T>(request:PromiseLike<{data:T[]|null;error:unknown}>) {
 const {data,error}=await request;
 if(error || !data) throw new Error("Records unavailable");
 return data;
}

// All data is keyed to the operator, their permissions, the site and this employee.
// Never retain financial details after leaving the profile.
export function useProfileRecords(person:Employee, actor:string, rights:Access, month:string, tab:string,today:string) {
 const site=person.casino_id, id=person.id, start=month+"-01", end=nextMonth(month);
 const key=["hr-profile",site,actor,id,rights];
 const opts={retry:false as const,gcTime:0,staleTime:30000};
 const work=rights.history && ["Overview","Shifts & time","History"].includes(tab);
 const finance=rights.payroll && tab==="Pay";
 const capabilities=useQuery({...opts,queryKey:[...key,"features"],enabled:rights.history && rights.live,
   queryFn:()=>peopleRpc<{staff_actual?:boolean}>("cms_people_capabilities",{p_casino:site})});
 const pilot=rights.history && rights.live && capabilities.data?.staff_actual===true;
 const details=useQuery({...opts,queryKey:[...key,"month",start],enabled:pilot && (work||tab==="Leave"),
   queryFn:async()=>{
     const report=await peopleRpc<Month>("cms_hr_month",{p_casino:site,p_month:start});
     if(report.from_day!==start)throw new Error("Month mismatch");
     return {actual:report.actual.filter(s=>s.employee_id===id),plans:report.plans.filter(p=>p.employee_id===id),
       leave:report.leave.filter(l=>l.employee_id===id),balance:report.balances?.[id]};
   }});
 const sheet=useQuery({...opts,queryKey:[...key,"sheet",start],enabled:work,
   queryFn:async()=> (await rows(supabase.rpc("get_monthly_attendance",{p_casino_id:site,p_month:start}).eq("employee_id",id)))
      .filter(r=>r.employee_id===id && r.d>=start && r.d<end).sort((a,b)=>a.d.localeCompare(b.d))});
 const issues=useQuery({...opts,queryKey:[...key,"issues",start],enabled:work && rights.issues,
   queryFn:()=>rows(supabase.from("staff_warnings").select("business_date,kind").eq("casino_id",site).eq("employee_id",id)
     .gte("business_date",start).lt("business_date",end).order("business_date",{ascending:false}))});
 const nextWeek=new Date(Date.parse(today)+7*86400000).toISOString().slice(0,10);
 const until=tab==="Overview"&&nextWeek>end?nextWeek:end;
 const rota=useQuery({...opts,queryKey:[...key,"rota",start,until],enabled:work&&(rights.pit||rights.staff),
   queryFn:async()=>{
     const read=(table:"staff_rota"|"pit_rota")=>rows(supabase.from(table).select("date,shift").eq("casino_id",site)
        .eq("employee_id",id).gte("date",start).lt("date",until));
     const [floor,pit]=await Promise.all([rights.staff?read("staff_rota"):[],rights.pit?read("pit_rota"):[]]);
     return [...floor,...pit].sort((a,b)=>a.date.localeCompare(b.date));
   }});
 const report=useQuery({...opts,queryKey:[...key,"decisions",start],enabled:rights.cases&&["Cases","Overview"].includes(tab),
   queryFn:async()=>{
     const summary=await peopleRpc<MetricReport>("cms_people_month_dashboard",{p_casino:site,p_month:start,p_as_of:null,p_employee:id,p_department:null});
     const matches=summary.rows.filter(x=>x.employee_id===id);
     return matches.length===1?matches[0].counts:null;
   }});
 const roles=useQuery({...opts,queryKey:[...key,"jobs"],enabled:rights.history&&(tab==="Job & access"||tab==="History"),
   queryFn:()=>rows(supabase.from("employee_role_history").select("position,department,effective_from").eq("employee_id",id).order("effective_from",{ascending:false}))});
 const notes=useQuery({...opts,queryKey:[...key,"notes"],enabled:rights.notes&&tab==="Job & access",
   queryFn:()=>rows(supabase.from("employee_playlist_notes").select("note,updated_at").eq("casino_id",site).eq("employee_id",id))});
 const payroll=useQuery({...opts,queryKey:[...key,"pay",start],enabled:finance,
   queryFn:async()=>{
     const periods=await rows(supabase.from("payroll_periods").select("id,status,paid_at").eq("casino_id",site)
       .eq("year",Number(month.slice(0,4))).eq("month",Number(month.slice(5))));
     if(!periods.length)return null;
     if(periods.length!==1)throw new Error("Ambiguous period");
     const entries=await rows(supabase.from("payroll_entries")
       .select("snapshot_basic_salary,gross_salary,net_salary,worked_hours,salary_advances,loan_installment,overtime_amount,night_allowance,nssf_employee,gepf_employee,paye,deductions_missing_days,cash_shortage")
       .eq("casino_id",site).eq("period_id",periods[0].id).eq("employee_id",id));
     if(entries.length>1)throw new Error("Ambiguous entry");
     return entries[0]?{...entries[0],period:periods[0]}:null;
   }});
 const advances=useQuery({...opts,queryKey:[...key,"advances",start],enabled:finance,
   queryFn:()=>rows(supabase.from("staff_advances").select("advance_date,amount,paid_out").eq("casino_id",site)
    .eq("employee_id",id).eq("year",+month.slice(0,4)).eq("month",+month.slice(5)).order("advance_date",{ascending:false}))});
 const loans=useQuery({...opts,queryKey:[...key,"loans"],enabled:finance,
   queryFn:()=>rows(supabase.from("staff_loans").select("kind,status,principal,monthly_installment,start_month,start_year")
     .eq("casino_id",site).eq("employee_id",id).order("created_at",{ascending:false}))});
 const points=useQuery({...opts,queryKey:[...key,"points",start],enabled:finance&&rights.tips,
   queryFn:async()=>({tips:await rows(supabase.from("monthly_tips_entries").select("bonus_points,period_start").eq("casino_id",site).eq("employee_id",id).gte("period_start",start).lt("period_start",end)),
     bonus:await rows(supabase.from("weekly_bonus_entries").select("bonus_points,week_start").eq("casino_id",site).eq("employee_id",id).gte("week_start",start).lt("week_start",end))})});
 const duties=useQuery({...opts,queryKey:[...key,"tables",start],enabled:rights.tables && tab==="Shifts & time",
   queryFn:()=>rows(supabase.from("breaklist").select("date,time_slot,role").eq("casino_id",site).eq("employee_id",id)
      .gte("date",start).lt("date",end).order("date",{ascending:false}).order("time_slot",{ascending:false}).limit(30))});
 return {pilot,details,sheet,issues,rota,roles,notes,report,payroll,advances,loans,points,duties};
}
