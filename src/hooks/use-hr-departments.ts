import {useQuery} from "@tanstack/react-query";
import {supabase} from "@/integrations/supabase/client";
import {useAuth} from "@/lib/auth-context";
export type HrDepartment={id:string;casino_id:string;name:string;rota_group:string;is_default:boolean};
export const ROTA_GROUPS=["Pit","Floor","Security","Office","Unassigned"] as const;
export function departmentName(person:{department:string;hr_department_id?:string|null},rows:HrDepartment[]){
 return rows.find(d=>d.id===person.hr_department_id&&d.rota_group===person.department)?.name||rows.find(d=>d.is_default&&d.rota_group===person.department)?.name||person.department;
}
export function useHrDepartments(site:string){
 const {user,roles,casinoId}=useAuth();
 return useQuery({queryKey:["hr-departments",site,user?.id,[...roles].sort().join(",")],enabled:!!site&&!!user?.id&&site===casinoId,retry:false,
 queryFn:async()=>{const {data,error}=await supabase.from("hr_departments" as never).select("id,casino_id,name,rota_group,is_default").eq("casino_id",site).order("name");if(error)throw Error("Departments unavailable");return data as unknown as HrDepartment[]}});
}
