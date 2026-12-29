import {getBusinessDate} from "./business-day";
export function shiftWindow(roles: readonly string[], today=getBusinessDate()) {
  if(!roles.includes("shift_manager")||roles.some(r=>["super_admin","finance_manager","boss"].includes(r)))return null;
  const first=new Date(today+"T00:00:00Z");
  first.setUTCDate(first.getUTCDate()-29);
  return {min:first.toISOString().slice(0,10),max:today};
}
export function limitDate(day:string, limit:ReturnType<typeof shiftWindow>){
  if(!limit)return day;
  return day<limit.min?limit.min:day>limit.max?limit.max:day;
}
