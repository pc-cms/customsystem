import {useEffect,useState} from "react";
import {Button} from "@/components/ui/button";
import {peopleRpc} from "./people-api";
import {eatInputIso} from "./people-time";
import {usePeopleCommand} from "./use-people-command";
import type {StaffPerson,StaffPlan} from "./staff-desk";

export type MissingAction="manual"|"change";
export const missingActionLabel={manual:"Manual check-in",change:"Change shift"};
type Options={can_change:boolean;shifts:{code:string;start:string;end:string}[]};
export function StaffMissingActionEditor({casinoId,shift,action,people,close,saved}:{
 casinoId:string;shift:StaffPlan;action:MissingAction;people:StaffPerson[];close:()=>void;saved:()=>Promise<void>;
}){
 const [reason,setReason]=useState(""),[time,setTime]=useState("");
 const [replacement,setReplacement]=useState(shift.employee_id),[code,setCode]=useState("");
 const [options,setOptions]=useState<Options|null>(null),[loading,setLoading]=useState(false),[loadError,setLoadError]=useState("");
 const {busy,error,command}=usePeopleCommand();
 useEffect(()=>{
  if(action!=="change")return;
  let live=true;setLoading(true);setOptions(null);setLoadError("");setCode("");
  peopleRpc<Options>("cms_staff_plan_options",{p_casino:casinoId,p_employee:replacement,p_plan_key:shift.plan_key,p_plan_date:shift.plan_date})
   .then(value=>{if(live){setOptions(value);if(value.shifts.some(s=>s.code===shift.shift_code))setCode(shift.shift_code);}})
   .catch(e=>{if(live)setLoadError((e as Error).message);})
   .finally(()=>{if(live)setLoading(false);});
  return()=>{live=false;};
 },[action,casinoId,replacement,shift.plan_key,shift.plan_date,shift.shift_code]);
 const ready=reason.trim()&&(action==="manual"?!!time:options?.can_change&&!!code&&!loading);
 return <form aria-label={missingActionLabel[action]+" for "+shift.full_name} className="staff-row-editor"
  onSubmit={e=>{e.preventDefault();if(!ready||busy)return;void command("cms_staff_missing_action",{
   p_casino:casinoId,p_employee:shift.employee_id,p_plan_key:shift.plan_key,p_plan_date:shift.plan_date,
   p_starts_at:shift.starts_at,p_ends_at:shift.ends_at,p_action:action,p_reason:reason.trim(),
   p_time:action==="manual"?eatInputIso(time):null,p_replacement:action==="change"?replacement:null,p_shift:action==="change"?code:null,
  },saved);}}>
  <p className="staff-row-editor-title"><strong>{missingActionLabel[action]}</strong> · {shift.full_name}</p>
  {action==="manual"?<label>Actual arrival (EAT)<input autoFocus required type="datetime-local" step="60" value={time} disabled={busy} onChange={e=>setTime(e.target.value)}/></label>:<>
   <label>Employee<select autoFocus value={replacement} disabled={busy} onChange={e=>setReplacement(e.target.value)}>
    {people.filter(p=>p.active!==false&&p.department===shift.department).map(p=><option value={p.id} key={p.id}>{p.full_name||p.label}</option>)}
   </select></label>
   <label>Shift<select value={code} disabled={busy||loading||!options?.can_change} required onChange={e=>setCode(e.target.value)}>
    <option value="">{loading?"Loading shifts…":"Choose shift"}</option>
    {options?.shifts.map(s=><option key={s.code} value={s.code}>{s.code} · {s.start.slice(0,5)}–{s.end.slice(0,5)} EAT</option>)}
   </select></label>
  </>}
  <label className="staff-row-reason">Reason<input required maxLength={500} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
  <div className="staff-row-editor-buttons"><Button type="button" variant="ghost" size="xs" disabled={busy} onClick={close}>Cancel</Button>
   <Button type="submit" size="xs" disabled={!ready||busy}>{busy?"Saving…":"Save"}</Button></div>
  {action==="change"&&options&&!options.can_change&&<p role="status">Rota write permission is required to change this shift.</p>}
  {(error||loadError)&&<p role="alert" className="text-destructive">{error||loadError}</p>}
 </form>;
}
