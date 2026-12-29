import type { peopleMenu } from "./people-menu";
import {incidentPaths} from "../people/incident-lanes";
type Menu=ReturnType<typeof peopleMenu>;
export const hrHome="/hr";
export const register="/hr?view=register";
export const coverage="/hr?view=coverage";
export function hrPages(menu:Menu){
  const {Staff,Attendance,Incidents,Payroll}=menu.tabs;
  const has=(to:string)=>[...Staff,...Attendance,...Incidents,...Payroll].some(t=>t.to===to);
  const directory=Staff.filter(t=>t.to.startsWith("/staff/"));
  const attendance=[...Staff.filter(t=>t.to.startsWith("/people/staff")), ...Attendance.map(t=>({...t,label:"Monthly"}))];
  const issues=Incidents.find(t=>t.label==="Attendance");
  const journal=has("/incidents")||has(incidentPaths.cctv);
  const cases=has("/people/cases");
  const shift=has("/people/staff")||menu.camera&&journal&&has("/staff/playlist");
  const pages=[
    {label:"Overview",to:hrHome},
    {label:"Employees",to:directory[0]?.to},
    {label:"Attendance",to:attendance[0]?.to||(shift?coverage:issues?.to)},
    {label:"Incidents",to:menu.incidentHome??(journal?register:Incidents.find(t=>t!==issues)?.to)},
    {label:"Payroll",to:Payroll[0]?.to}
  ].filter((x):x is {label:string;to:string}=>!!x.to);
  return {pages,directory,attendance,issues,journal,cases,shift,has};
}
export function currentPage(path:string,p:URLSearchParams){
  if(path==="/hr")return p.get("view")==="coverage"?"Attendance":p.get("view")==="register"?"Incidents":"Overview";
  if(path.startsWith("/staff/"))return "Employees";
  if(path.startsWith("/payroll")||path==="/hr/advances")return "Payroll";
  if(path==="/people/cases"||path==="/incidents"&&p.get("cctv")!=="Attendance")return "Incidents";
  return "Attendance";
}
