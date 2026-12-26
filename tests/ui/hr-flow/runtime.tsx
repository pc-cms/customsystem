export const useAuth=()=>({user:{id:"synthetic-manager"},roles:["manager"],casinoId:"synthetic"});
export const useCasino=()=>({activeCasino:{id:"synthetic",name:"Synthetic Arusha",code:"ARU"},isSummaryMode:false});
export const useLicense=()=>({});
export const hasModule=()=>true;
export const useMyModulePermissions=()=>({data:new Set(["staff_master","staff_presence","staff_rota","staff_attendance","pit_rota","pit_attendance","disciplinary_cases"])});
export const useMyEffectivePerms=()=>({data:[]});
export const useModuleWrite=()=>true;
export const supabase={};
export default function Codes(){return <button type="button">Shift codes</button>;}
let notify=()=>{};export function setNotify(fn:()=>void){notify=fn;}
export let writes=0;
const decisions:any[]=[];
export async function peopleRpc(name:string,args:any):Promise<any>{
 if(name==="cms_staff_shift_decisions")return {can_decide:true,rows:[...decisions]};
 if(name==="cms_staff_plan_options")return {can_change:true,shifts:[{code:"D",start:"09:00:00",end:"18:00:00"},{code:"N",start:"22:00:00",end:"06:00:00"}]};
 if(name==="cms_staff_shift_decide"){writes++;decisions.push({...args,id:"synthetic-decision",plan_key:args.p_plan_key,employee_id:args.p_employee,full_name:"Avery Example",department:"Floor",status:args.p_decision,decision:args.p_decision,reason:args.p_reason,recorded_at:"2026-12-26T12:00:00+03:00",starts_at:args.p_starts_at,ends_at:args.p_ends_at});notify();return {id:"synthetic-decision"};}
 if(name==="cms_staff_missing_action"){writes++;notify();return {session_id:"synthetic-session"};}
 if(name==="cms_hr_month")return {from_day:"2026-12-01",actual:[],leave:[],plans:[]};
 throw Error("Unimplemented isolated fixture command: "+name);
}
export const eat=(at:string)=>at;
