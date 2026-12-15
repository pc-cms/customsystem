import type {Employee} from "@/hooks/use-payroll";
import {peopleRpc} from "../people/people-api";
const todayEAT=()=>new Date(Date.now()+10800000).toISOString().slice(0,10);
import {useQuery} from "@tanstack/react-query";
import {useAuth} from "@/lib/auth-context";
import {supabase} from "@/integrations/supabase/client";
import type {StaffContext} from "../people/staff-desk";
export function ProfileHistory({person}:{person:Employee}){
 const {user}=useAuth(),site=person.casino_id;
 const changes=useQuery({queryKey:["hr-role-timeline",site,user?.id,person.id],retry:false,queryFn:async()=>{
  const {data,error}=await supabase.from("employee_role_history").select("position,department,effective_from").eq("employee_id",person.id).order("effective_from",{ascending:false});
  if(error)throw error;
  return data;
 }});
 const access=useQuery({queryKey:["hr-card-state",site,user?.id],retry:false,queryFn:()=>peopleRpc<StaffContext>("cms_staff_correction_context",{p_casino:site,p_session:null})});
 const card=access.data?.employees?.find(e=>e.id===person.id)?.has_card;
 const start=person.employment_date||person.onboarding_date;
 const end=person.termination_date&&person.termination_date<todayEAT()?person.termination_date:todayEAT();
 return <section className="border-b pb-3 text-sm space-y-2">
  <div className="flex gap-4 flex-wrap">
   {start&&start<=end&&<span>Service · {Math.floor((Date.parse(end)-Date.parse(start))/86400000)} days</span>}
   <span>Staff card · {card==null?"Unknown":card?"Registered":"Not registered"}</span>
  </div>
  <details><summary className="cursor-pointer text-primary">History · employment, positions and contracts</summary>
   {changes.isError&&<p>Position history unavailable</p>}
   {changes.data?.map((r,i)=><p key={i}>{r.effective_from} · {r.department} · {r.position}</p>)}
   {start&&<p>{start} · Employment started</p>}
   {person.contract_start&&<p>{person.contract_start} · Contract started</p>}
   {person.termination_date&&<p>{person.termination_date} · End of employment</p>}
  </details>
 </section>;
}
