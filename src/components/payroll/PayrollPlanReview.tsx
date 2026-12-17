import {useQuery} from "@tanstack/react-query";
import {peopleRpc} from "@/components/people/people-api";
import {monthly,type Month} from "@/components/hr/month";
import {payrollPlan} from "@/components/hr/payroll-plan";
import type {MonthlyAttendanceRow} from "@/hooks/use-attendance-monthly";
import {useAuth} from "@/lib/auth-context";
export function PayrollPlanReview({site,month,sheet}:{site:string;month:string;sheet:MonthlyAttendanceRow[]}){
 const {user}=useAuth();
 const source=useQuery({queryKey:["payroll-plan-review",site,month,user?.id],queryFn:()=>peopleRpc<Month>("cms_hr_month",{p_casino:site,p_month:month}),retry:false});
 if(source.isLoading)return <p>Loading Rota comparison…</p>;
 if(source.isError||!source.data||source.data.from_day>month)return <p role="status">Full-month Rota / approved leave comparison unavailable. HR must verify the published Rota and leave before approving a change of payroll source.</p>;
 const rows=monthly(sheet,source.data);
 return <section className="space-y-2"><h3 className="font-semibold">Rota plan / Attendance facts</h3>
  <p className="text-sm text-muted-foreground">Rota is the plan; Attendance records actual work and HR edits corrections. HR maintains holiday dates. Plan totals below are for comparison only. Blank attendance never means absent. Partial, overnight and break cases require HR review; a planned shift does not prove work.</p>
  <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr>{["Employee","Scheduled days","Planned days after exceptions","Plan comparison hours","Leave","A","Blank on Rota","No plan / review","N / EN planned","PH planned / recorded","Conflicts"].map(k=><th className="p-2 text-left" key={k}>{k}</th>)}</tr></thead><tbody>{rows.map(row=>{
   const p=payrollPlan(row.days);return <tr key={row.id}>{[row.name,p.scheduled,p.proposedDays,p.proposedHours==null?"Check plan":p.proposedHours.toFixed(2),p.leave,p.absent,p.blankScheduled,p.noPlan,p.night,p.holidayPlanned+" / "+p.holidayRecorded,p.conflicts+p.invalidPlans].map((v,i)=><td className="p-2" key={i}>{v}</td>)}</tr>
  })}</tbody></table></div>
 </section>;
}
