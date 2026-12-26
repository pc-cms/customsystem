import {useState} from "react";
import {Button} from "@/components/ui/button";
import {usePeopleCommand} from "./use-people-command";
import type {StaffPlan} from "./staff-desk";
import type {ShiftDecision,ShiftDecisionRow} from "./staff-shift-decisions";

const actions:Record<ShiftDecision,{label:string;explanation:string}>={
 absent:{label:"Mark absent",explanation:"Records an absence decision for this planned shift."},
 cancelled:{label:"Cancel shift",explanation:"Records the cancellation and keeps the planned shift in the audit history."},
 withdrawn:{label:"Withdraw decision",explanation:"Clears the decision in Check-in and records why in the audit history."},
};
export const shiftDecisionActionLabel=(decision:ShiftDecision)=>actions[decision].label;

export function StaffShiftDecisionEditor({casinoId,shift,action,previous,close,saved}:{
 casinoId:string;shift:StaffPlan;action:ShiftDecision;previous?:ShiftDecisionRow;
 close:()=>void;saved:()=>Promise<void>;
}){
 const [reason,setReason]=useState("");
 const {busy,error,command}=usePeopleCommand();
 const {label,explanation}=actions[action];
 return <form aria-label={label+" for "+shift.full_name} className="shift-decision-editor staff-row-editor"
  onSubmit={ev=>{
   ev.preventDefault();
   if(!reason.trim()||busy)return;
   void command("cms_staff_shift_decide",{
    p_casino:casinoId,p_employee:shift.employee_id,p_plan_key:shift.plan_key,p_plan_date:shift.plan_date,
    p_starts_at:shift.starts_at,p_ends_at:shift.ends_at,p_decision:action,p_reason:reason.trim(),
    p_previous:previous?.id??null,
   },saved);
  }}>
  <p><strong>{label}</strong> · {shift.full_name} <small>{explanation}</small></p>
  <label>Reason<input required maxLength={500} autoFocus value={reason} disabled={busy}
   onChange={e=>setReason(e.target.value)} /></label>
  <div className="flex flex-wrap gap-1.5">
   <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
   <Button type="submit" size="xs" disabled={busy||!reason.trim()}>{busy?"Saving…":"Save"}</Button>
  </div>
  {error&&<p role="alert" className="text-destructive">{error}</p>}
 </form>;
}
