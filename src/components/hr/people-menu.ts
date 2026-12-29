import {defaultIncidentLane, incidentPaths} from "../people/incident-lanes";
import {hrPages} from "./workspace";
import {isHrOperator} from "@/lib/hr-access";
import { Mail, Users, UserPlus, UserMinus, LogIn, AlertTriangle, Clock3,
  Video, ClipboardList, FileText, Briefcase, BarChart3, Wallet, HandCoins, Settings, Landmark, BookOpen } from "lucide-react";
import { useMyModulePermissions } from "@/hooks/use-module-permissions";
import { moduleKeyForRoute } from "@/lib/route-module-map";
import { useLicense, hasModule } from "@/hooks/use-license";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { staffUiAtSite } from "./aruDirectory";

export const blocks = ["Staff", "Attendance", "Payroll", "Incidents"] as const;
type Block = typeof blocks[number];
type Tab = { to: string; label: string; icon: typeof Users };
const master = "/staff/master", notes = "/staff/playlist", desk = "/people/staff";
const cases = "/people/cases", issues = "/hr/warnings", month = "/attendance/monthly";

export function sectionOf(path: string): Block | undefined {
  path = path.replace(/\/+$/, "");
  if (path === month) return "Attendance";
  if (path === "/incidents" || path === cases || path === issues) return "Incidents";
  if (path === "/hr/advances" || path === "/payroll" || path.startsWith("/payroll/")) return "Payroll";
  if ([master, notes, desk, desk + "/corrections", "/staff/employees"].includes(path) ||
    /^\/(rota|attendance)\/(live|floor|office|security|management)$/.test(path)) return "Staff";
}

export function peopleMenu(roles: readonly string[], can: (path:string)=>boolean, siteCode?:string|null) {
  const admin = roles.includes("super_admin");
  const has = (...r:string[]) => admin || r.some(role => roles.includes(role));
  const office = isHrOperator(roles);
  const tabs: Record<Block, Tab[]> = {Staff:[], "Attendance":[], Payroll:[], Incidents:[]};
  const add = (to:string, label:string, icon: typeof Users, eligible=true) => {
    const path = to.split("?")[0];
    if (eligible && can(path)) tabs[sectionOf(path)!].push({to,label,icon});
  };
  const showMaster = (office || has("shift_manager")) && can(master);
  const hr = office && showMaster;
  add(master, hr ? "Employee List" : "Staff Master", Users, showMaster);
  add(notes, "Employee List", Users, !admin && !showMaster && (office || has("shift_manager","surveillance")));
  const hasDesk=(office||has("reception"))&&can(desk);
  add(desk, "Check-in", LogIn, hasDesk);
  add(desk+"/corrections", "Corrections", ClipboardList, (office&&hasDesk)||(roles.includes("finance_manager")&&!hasDesk));
  add(master+"?view=candidates", "Candidates", UserPlus, hr && import.meta.env.VITE_CANDIDATES === "true");
  add(master+"?view=inbox", "HR inbox", Mail, roles.includes("manager") && !hr && import.meta.env.VITE_CANDIDATES === "true");
  add(master+"?view=former", "Former employees", UserMinus, hr && import.meta.env.VITE_STAFF_MOBILITY === "true");
  add(month, "Attendance", Clock3, office);
  add("/payroll", "Periods", Wallet, office);
  add("/hr/advances", "Advances", HandCoins, office);
  add("/payroll/dashboard", "Dashboard", BarChart3, office);
  add("/payroll/loans", "Loans", BookOpen, office);
  add("/payroll/bank-export", "Bank export", Landmark, office);
  add("/payroll/settings", "Settings", Settings, office);
  const arusha = siteCode==="ARU";
  const localManager = !arusha && !!siteCode && !admin && roles.includes("manager");
  const incidentReader = has("surveillance","manager","hr");
  add(arusha && incidentReader ? incidentPaths.cctv : "/incidents", arusha ? "CCTV" : localManager ? "Manager Inbox" : "CCTV Reports", Video, (arusha && incidentReader) || office || has("shift_manager","surveillance"));
  if (arusha && incidentReader) {
    add(incidentPaths.manager, "Manager", ClipboardList);
    add(incidentPaths.hr, "HR", Mail);
  } else {
    if (arusha) add("/incidents?cctv=Manager%20Inbox", "Manager", ClipboardList, office);
    add(cases+"?view=hr", arusha ? "HR" : "HR Inbox", Mail, office && (!localManager || roles.includes("hr")));
    if (!arusha) add(cases+"?view=inbox", "CCTV archive", ClipboardList, office);
  }
  add(issues, "Attendance", AlertTriangle, office);
  if (arusha && has("surveillance") && !office) add("/incidents?cctv=Attendance", "Attendance", AlertTriangle);
  add(cases, "Cases", Briefcase, office);
  add(cases+"?view=policy", "HR policy", FileText, office);
  const departments: {name:string; rows:string[]}[] = [];
  for (const name of ["Live","Floor","Security","Office","Management"]) {
    const unit = name.toLowerCase();
    if (!can("__dept:"+unit+"__") || (unit==="management" && !office && !has("boss","general_manager","manager","shift_manager","surveillance"))) continue;
    const rows = ["/rota/","/attendance/"].map(prefix => prefix+unit).filter(can);
    if (rows.length) departments.push({name,rows});
  }
  const camera=roles.includes("surveillance")&&!office;
  const workspace=arusha && has("hr","manager","surveillance") && Object.values(tabs).some(group=>group.length);
  const incidentHome = tabs.Incidents.find(tab => tab.to === incidentPaths[defaultIncidentLane(roles)])?.to;
  return {tabs, departments, office, admin, camera, workspace, policy:has("hr"), incidentHome, roles};
}

export function usePeopleMenu() {
  const {roles, user, casinoId, hrSiteOnly} = useAuth();
  const {activeCasino, isSummaryMode} = useCasino();
  const license = useLicense();
  const {data: perms} = useMyModulePermissions();
  const menu = peopleMenu(roles, path => {
    const key = moduleKeyForRoute(path);
    const arushaHrIncidents = path === "/incidents" && activeCasino?.code === "ARU" && activeCasino.id === casinoId &&
      roles.includes("hr") && hasModule(license, "disciplinary_cases") && !!perms?.has("disciplinary_cases");
    return !!key && hasModule(license, key) && (roles.includes("super_admin") || !!perms?.has(key) || arushaHrIncidents ||
       (path===desk+"/corrections" && roles.includes("finance_manager") && !!perms?.has("staff_master")));
  }, activeCasino?.code);
  if (hrSiteOnly) menu.tabs.Incidents=menu.tabs.Incidents.filter(t=>t.label!=="Manager" && t.label!=="Attendance");
  return {...menu, site:activeCasino?.name, siteId:activeCasino?.id, scope:JSON.stringify([user?.id, activeCasino?.id, casinoId, roles, [...(perms??[])].sort()]), enabled:!!user && !isSummaryMode && staffUiAtSite(activeCasino, casinoId)};
}

// Only collapse destinations which can still be reached from the section.
export function groupPeople<T extends {to:string;label:string;section:string}>(
  items:T[], menu:ReturnType<typeof peopleMenu>, current:string, section:T["section"]
) {
  if (!menu.office || !menu.tabs.Staff.some(t=>t.to===master)) return items;
  const onDepartment = menu.departments.some(d => d.rows.includes(current));
  const covered = new Set<string>();
  const grouped:T[] = [];
  for (const block of blocks) {
    const tabs = menu.tabs[block];
    const entry = items.find(i=>i.to===tabs[0]?.to.split("?")[0]);
    if (!entry) continue;
    tabs.forEach(t=>{covered.add(t.to); covered.add(t.to.split("?")[0]);});
    grouped.push({...entry,to:block==="Incidents" ? menu.incidentHome ?? tabs[0].to : tabs[0].to,section,label:block,blockActive:!onDepartment && sectionOf(current)===block});
  }
  covered.add(notes);
  // Department groups stay in the sidebar with their own Rota and Attendance links.
  const rest = items.filter(i=>!covered.has(i.to));
  const index = rest.findIndex(i=>i.section===section);
  rest.splice(index<0 ? rest.length : index,0,...grouped);
  return rest;
}

export function desktopPeople<T extends {to:string;label:string;section:string}>(items:T[],menu:ReturnType<typeof peopleMenu>,current:string,section:T["section"]){
  if(!menu.workspace)return groupPeople(items,menu,current,section);
  const links=new Set(Object.values(menu.tabs).flat().map(t=>t.to.split("?")[0]));
  const entry=items.find(i=>links.has(i.to));
  if(!entry||hrPages(menu).pages.length<2)return items;
  const remaining=items.filter(i=>!links.has(i.to)&&i.to!==notes&&!(menu.camera&&sectionOf(i.to)&&!/^\/(rota|attendance)\/(live|floor|office|security|management)$/.test(i.to)));
  const active=current==="/hr"||links.has(current)||current.startsWith("/payroll/")||current==="/staff/employees";
  remaining.splice(items.slice(0,items.indexOf(entry)).filter(i=>remaining.includes(i)).length,0,
    {...entry,to:"/hr",section,label:"HR",blockActive:active});
  return remaining;
}
