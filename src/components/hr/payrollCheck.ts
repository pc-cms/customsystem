import type {BankExportRow,Employee,PayrollEntry,PayrollSettings,PayrollChecklistRow} from "@/hooks/use-payroll";
import type {MonthlyAttendanceRow} from "@/hooks/use-attendance-monthly";
import {parseAttValue,tipsDayHours} from "@/lib/attendance-code";
import type {Session} from "./month";

type Input={entry:PayrollEntry;person?:Employee;month:string;bank:BankExportRow[];sheet:MonthlyAttendanceRow[];
 settings?:Partial<PayrollSettings>|null;payment:number;actual?:Session[];draft?:boolean};
export function payrollCheck({entry:e,person,month,bank,sheet,settings,payment,actual,draft}:Input){
 const rows:PayrollChecklistRow[]=[];
 const flag=(issue:string,severity:"warning"|"error"="warning")=>rows.push({entry_id:e.id,employee_id:e.employee_id,full_name:e.snapshot_full_name,issue,severity});
 function compare(label:string,expected:number,recorded:number){
  if(!Number.isFinite(expected)||recorded==null||!Number.isFinite(+recorded)||Math.abs(expected-recorded)>.011)flag(label+" · source "+Number(expected.toFixed(2))+" / payroll "+(recorded??"—"));
 }
 if(!person||person.casino_id!==e.casino_id||!e.employee_id)flag("Verify link to Staff Master","error");
 const [year,m]=month.split("-").map(Number);
 const count=new Date(Date.UTC(year,m,0)).getUTCDate(),end=month.slice(0,8)+count;
 if(person){
  const start=person.employment_date&&person.employment_date>month?person.employment_date:month;
  const last=person.termination_date&&person.termination_date<end?person.termination_date:end;
  const n=Math.max(0,1+(Date.parse(last)-Date.parse(start))/86400000);
  if(!n)flag("Outside employment dates","error");
  compare("Employment days",n,e.prorata_days);
  compare("Prorata factor",settings?.prorata_enabled===false?1:n/count,e.prorata_factor);
 }
 if(draft&&person?.bank&&["snapshot_account_number","snapshot_bank_code","snapshot_branch_code"].some(k=>String(e[k as keyof PayrollEntry]||"")!==String(person.bank?.[k.replace("snapshot_","") as keyof NonNullable<Employee["bank"]>]||"")))flag("Payment details differ from employee card; reconcile the draft before approval", "error");
 const transfers=bank.filter(b=>b.period_id===e.period_id&&b.employee_id===e.employee_id);
 if(transfers.length!==1&&Number(e.net_salary)>0)flag("Missing or duplicate bank export row","error");
 for(const b of transfers){
  if(b.warning||!b.account_number?.trim()||!b.bank_code?.trim())flag("Bank export · "+(b.warning||"missing banking fields"),"error");
  compare("Bank export amount",Number(e.net_salary),b.amount);
 }
 if(settings?.nssf_employee_pct!=null){
  const expected=Math.round(Number(e.gross_salary)*Number(settings.nssf_employee_pct)/100);
  if(Math.abs(expected-Number(e.nssf_employee))>1)flag("NSSF employee share differs from configured rate; check legacy doubling", "error");
  if(Number(settings.nssf_employee_pct)>10)flag("NSSF employee rate exceeds 10%", "error");
 }
 const expectedNet=Number(e.gross_salary)-[e.nssf_employee,e.gepf_employee,e.paye,e.cash_shortage,e.salary_advances,e.deductions_missing_days,e.gepf_loan,e.loan_installment].reduce((a,b)=>a+Number(b||0),0);
 if(Math.abs(expectedNet-Number(e.net_salary))>2)flag("Net salary does not reconcile to employee deductions", "error");
 compare("Loan payments",payment,e.loan_installment);
 const days=sheet.filter(r=>r.employee_id===e.employee_id&&r.d>=month&&r.d<=end).sort((a,b)=>a.d.localeCompare(b.d));
 if(new Set(days.map(d=>d.d)).size!==count||days.length!==count){flag("Incomplete timesheet · check history scope");return rows}
 const worked=days.filter(d=>Number(d.effective_hours)>0);
 const sum=(a:MonthlyAttendanceRow[])=>a.reduce((t,d)=>t+Number(d.effective_hours),0);
 const off=worked.slice(settings?.working_days??26);
 compare("Worked days",worked.length,e.worked_days);
 compare("Timesheet hours",sum(days),e.worked_hours);
 compare("Holidays",worked.filter(d=>d.is_holiday).length,e.public_holiday_worked);
 compare("Off days",off.length,e.off_days);
 compare("Off-day hours",sum(off),e.off_days_hours);
 compare("Absent",days.filter(d=>d.raw_value?.trim().toUpperCase()==="A").length,e.missing_days);
 const factor=settings?.prorata_enabled===false?1:Number(e.prorata_factor);
 compare("Overtime",settings?.overtime_enabled?Math.max(0,sum(days)-sum(off)-(settings.hours_per_month??195)*factor):0,e.overtime_hours);
 const raw=days.reduce((n,d)=>n+tipsDayHours(parseAttValue(d.raw_value),null),0);
 if(Math.abs(sum(days)-raw)>.01)flag("Tips / bonus input · recorded codes "+raw+"h, sheet "+sum(days)+"h. Verify manual hours, bonus dates and locked rules.");
 if(actual){
  const own=actual.filter(s=>s.employee_id===e.employee_id);
  const closed=own.filter(s=>s.status==="closed");
  if(own.length!==closed.length)flag("Unresolved check-in · review shift records");
  compare("Closed check-in intervals including breaks",closed.reduce((n,s)=>n+Number(s.seconds),0)/3600,e.worked_hours);
  const night=new Set(closed.filter(s=>s.shift&&["N","EN"].includes(s.shift.toUpperCase())).map(s=>s.day));
  compare("Recorded N / EN shifts vs allowance hours",Math.round(night.size*(settings?.night_hours_per_day??10)),e.night_allowance_hours);
 }
 return rows;
}
