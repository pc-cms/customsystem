import {useCallback,useEffect,useRef,useState} from "react";
import {peopleRpc} from "./people-api";
import type {StaffPlan} from "./staff-desk";

export type ShiftDecision = "absent"|"cancelled"|"withdrawn";
export type ShiftDecisionStatus = ShiftDecision|"review";
export type ShiftDecisionRow=Pick<StaffPlan,"plan_key"|"plan_date"|"starts_at"|"ends_at"|"employee_id"|"full_name"|"department"|"shift_code"> & {
 id:string; business_date:string; decision:ShiftDecision; status:ShiftDecisionStatus; reason:string|null; recorded_at:string;
};
type Feed={ can_decide:boolean; rows:ShiftDecisionRow[] };
const EMPTY:Feed={can_decide:false,rows:[]};

export const shiftDecisionLabel:Record<ShiftDecisionStatus,string>={
 absent:"Absent",cancelled:"Cancelled",withdrawn:"Withdrawn",review:"Needs review",
};
export const shiftIdentity=(shift:Pick<StaffPlan,"plan_key"|"employee_id"|"starts_at"|"ends_at">)=>
 [shift.employee_id,shift.plan_key,Date.parse(shift.starts_at||""),Date.parse(shift.ends_at||"")].join(":");

export function useShiftDecisions(casinoId:string|undefined, observedAt:string){
 const [feed,setFeed]=useState(EMPTY),[stale,setStale]=useState(false);
 const ticket=useRef(0);
 const reload=useCallback(async()=>{
  if(!casinoId)return;
  const attempt=++ticket.current;
  try {
   const data=await peopleRpc<Feed>("cms_staff_shift_decisions",{p_casino:casinoId});
   if(!Array.isArray(data?.rows))throw new Error("Shift decisions are unavailable.");
   if(attempt===ticket.current){setFeed(data);setStale(false);}
  }catch(error){
   if(attempt===ticket.current)setStale(true);
   throw error;
  }
 },[casinoId]);
 useEffect(()=>{
  void reload().catch(()=>{ /* Old deployments do not expose shift decisions. */ });
  return ()=>{ticket.current++;};
 },[observedAt,reload]);
 return {...feed,can_decide:feed.can_decide&&!stale,stale:stale&&feed!==EMPTY,reload};
}
