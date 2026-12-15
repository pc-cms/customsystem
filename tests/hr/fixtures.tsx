import {todayEAT} from "../../src/components/hr/month";
export {eat} from "../../src/components/people/people-time-format";
export const useAuth=()=>({user:{id:"demo"},casinoId:"a",roles:[new URLSearchParams(location.search).get("role")||"super_admin"]});
export const useCasino=()=>({activeCasino:{id:"a",code:"ARU",name:"Demo"},activeCasinoId:"a"});
export const useModuleWrite=()=>true;
export const PageShell=({children})=><main className="p-3">{children}</main>;
export const PageSection=PageShell;
export const PageHeader=({children,title})=><header>{title}{children}</header>;
export default function Import(){return null}
export const useHolidays=()=>({data:[]});
export const useSetAttendanceCode=()=>({}),useSetAttendanceHours=()=>({}),useUpsertHoliday=()=>({}),useDeleteHoliday=()=>({});
export const downloadXlsx=()=>{};
export const people=Array.from({length:18},(_,i)=>({id:"person"+i,casino_id:"a",full_name:"Demo employee "+String(i+1).padStart(2,"0"),department:i%2?"Security":"Floor",position:i%2?"Supervisor":"Receptionist",payroll_status:"active",contract_end:"2027-07-01",annual_leave_used:2,annual_leave_earned:12,annual_leave_sold:0,first_name:"Demo",last_name:"Employee "+String(i+1).padStart(2,"0"),corporate_mail:"employee"+i+"@example.invalid",employment_date:"2025-06-01",contract_type:"Fixed term",contract_start:"2026-01-01",staff_rules_acknowledged:true,uniform_issued:true}));
export const useMonthlyAttendance=(day:string)=>({data:people.flatMap((p,i)=>Array.from({length:28},(_,j)=>({...p,employee_id:p.id,d:day.slice(0,8)+String(j+1).padStart(2,"0"),effective_hours:j?0:8,raw_value:j?"":i%3?"8L":"8"})))});
export async function peopleRpc(name:string,args:any){
 const day=args.p_month||todayEAT(),time=(h:string)=>day+"T"+h+":00+03:00";
 if(name==="cms_people_capabilities")return {staff_actual:!location.search.includes("legacy")};
 if(name==="cms_hr_number")return {};
 if(name==="cms_case_inbox_v2")return [];
 if(name==="cms_staff_actual_desk"||name==="cms_staff_checkin_desk")return {presence:[],plans:[],attendance:[]};
 if(name==="cms_staff_correction_context")return {can_review:true,proposals:[],employees:people.map(p=>({id:p.id,label:p.full_name,has_card:true})),sessions:[],events:[]};
 if(name==="cms_hr_month")return {from_day:day,balances:Object.fromEntries(people.map(p=>[p.id,{earned:12,used:2,sold:0,approved:1}])),leave:[],plans:people.map(p=>({...p,plan_date:day,employee_id:p.id,shift_code:"D",starts_at:time("09:00"),ends_at:time("17:00")})),actual:people.map((p,i)=>({id:p.id,employee_id:p.id,day,status:i%4?"closed":"open",seconds:i%4?29400:null,start_at:time("08:55"),end_at:i%4?time("17:05"):null,events:[{kind:"start",time:time("08:55"),method:"manual_observation"},...i%4?[{kind:"end",time:time("17:05"),method:"rfid_unverified"}]:[]]}))};
 throw Error("Fixture does not allow writes");
}
export const useManagementPeople=()=>({data:[{id:"office",name:"Demo manager"}]});
export const useManagementSlots=()=>({data:[{id:"m",block:"casino",person_id:"office",casino_id:"a"}]});
export const useManagementRota=(m:string)=>({data:[{slot_id:"m",date:m+"-01",shift:"D"}]});
export const useAllShiftCodes=()=>({data:[]});
export const MGMT_SHIFT_LABELS={D:"10:00–18:00",M:"18:00–06:00",N:"22:00–06:00",L:"Leave"},CCTV_HOURS=12,MGMT_OFFICE_UNIT="office",SHIFT_CODES_FROM="2026-09-01";
export const useStaffAdvances=()=>({data:[]}),useStaffLoans=useStaffAdvances,usePayrollPeriods=useStaffAdvances;
export const supabase={from:()=>({select:()=>({eq:()=>({order:async()=>({data:[],error:null})})})})};
export const usePeriodForMonth=()=>({data:null}),usePayrollChecklist=useStaffAdvances;
