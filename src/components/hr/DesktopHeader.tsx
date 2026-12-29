import {Link,useLocation,useNavigate} from "react-router-dom";
import {MapPin} from "lucide-react";
import {currentPage,hrPages,coverage,register} from "./workspace";
import {incidentLane, incidentPaths} from "../people/incident-lanes";
import type {usePeopleMenu} from "./people-menu";
export function DesktopHeader({menu}:{menu:ReturnType<typeof usePeopleMenu>}){
 const loc=useLocation(),go=useNavigate(),path=loc.pathname.replace(/\/+$/,""),params=new URLSearchParams(loc.search);
 const {pages,directory,attendance,issues,shift,journal,has}=hrPages(menu);
 const page=currentPage(path,params),view=params.get("view");
 const items=page==="Employees"?directory:page==="Payroll"?menu.tabs.Payroll:
   page==="Attendance"?attendance:page==="Incidents"?[
    ...(journal&&(!menu.incidentHome||path==="/hr"&&view==="register")?[{to:register,label:"Register"}]:[]),
    ...menu.tabs.Incidents.filter(t=>["CCTV","Manager","HR"].includes(t.label)&&t.to.startsWith("/incidents")),
    ...menu.tabs.Incidents.filter(t=>t.to.startsWith("/people/cases")&&t.to!=="/people/cases?view=inbox"&&
      (!menu.incidentHome||menu.policy||path==="/people/cases")&&(menu.policy||!t.to.endsWith("view=policy")))
   ]:[];
 const incidentTab=path==="/incidents"&&menu.incidentHome
   ? incidentPaths[incidentLane(params,menu.roles)] : undefined;
 const active=items.find(t=>t.to===(incidentTab??path+"?view="+view))?.to??
   (path==="/hr"?register:path==="/staff/employees"?directory[0]?.to:page==="Payroll"&&!items.some(t=>t.to===path)?"/payroll":path==="/people/cases"&&view==="inbox"?menu.incidentHome??register:path);
 const monthly=path==="/attendance/monthly";
 const mode=path==="/hr"?coverage:path==="/hr/warnings"||params.get("cctv")==="Attendance"?issues?.to:"/people/staff";
 return <div className="staff-shell no-print hr-desktop" data-section={page}>
  <nav aria-label="HR sections" className="hr-section-navigation">
   {pages.map(p=><Link key={p.label} to={p.to} aria-current={p.label===page?"page":undefined}>{p.label}</Link>)}
   <span className="ml-auto inline-flex items-center gap-1"><MapPin size={14}/>{menu.site}</span>
  </nav>
  <nav data-incident-lanes={page==="Incidents"&&!!menu.incidentHome||undefined} aria-label={page+" navigation"} id={page==="Attendance"?"hr-staff-tabs":page==="Incidents"?"incident-navigation":undefined}>
   {page==="Overview"&&<strong>Today · 07:00 EAT</strong>}
   {items.map(t=><div className="staff-tab" key={t.to}><Link to={t.to} title={t.label==="CCTV"?"CCTV Reports":t.label==="Manager"?"Manager Inbox":t.label==="HR"?"HR Inbox":undefined} aria-current={active===t.to?"page":undefined}>
     {t.label==="Employee List"||t.label==="Staff Master"?"Directory":t.label}
   </Link></div>)}
   {page==="Attendance"&&!monthly&&path!=="/people/staff/corrections"&&(issues||shift)&&
    <select aria-label="Attendance view" value={mode} onChange={e=>go(e.target.value)}>
     {has("/people/staff")&&<option value="/people/staff">All visits</option>}
     {shift&&<option value={coverage}>Shift coverage</option>}
     {issues&&<option value={issues.to}>Issues</option>}
    </select>}
   {path==="/people/staff"&&<div id="staff-clock" className="ml-auto"/>}
   {monthly&&<div id="monthly-navigation"/>}
   {path==="/hr"&&page!=="Attendance"&&<div id="hr-context" className="ml-auto"/>}
  </nav>
 </div>
}
