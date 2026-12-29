import {incidentLane, incidentPaths} from "../people/incident-lanes";
import {DesktopHeader} from "./DesktopHeader";
import { useLayoutEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { MapPin, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel } from "@/components/ui/dropdown-menu";
import { sectionOf, usePeopleMenu } from "./people-menu";
import "./staff-navigation.css";
import "./desktop.css";
import { HrListMemory } from "./list-memory";
import type { ReactNode } from "react";

export function StaffNavigation({mobile=false,children}: {mobile?:boolean;children?:ReactNode}) {
  const { pathname } = useLocation();
  const block = pathname==="/hr"?"Staff":sectionOf(pathname);
  if (!block || (/^\/(attendance|rota)\//.test(pathname) && (mobile || block!=="Attendance"))) return <>{children}</>;
  return <Header block={block} mobile={mobile}>{children}</Header>;
}

function Header({block,mobile,children}: {children?:ReactNode; mobile:boolean; block: NonNullable<ReturnType<typeof sectionOf>>}) {
  const {pathname: path,search} = useLocation();
  const pathname = path.replace(/\/+$/, "");
  const menu=usePeopleMenu();
  const {tabs,enabled,site,scope}=menu;
  const unified = block === "Incidents" && !!menu.incidentHome;
  const links = unified ? tabs.Incidents.filter(tab =>
    Object.values(incidentPaths).some(path => path === tab.to) ||
    (menu.policy || pathname === "/people/cases") && tab.to === "/people/cases"
  ) : tabs[block];
  const params = new URLSearchParams(search);
  const view = params.get("view");
  const cctv = params.get("cctv");
  const active = (unified && pathname === "/incidents" ? incidentPaths[incidentLane(params,menu.roles)] : undefined) ??
    (pathname==="/people/cases"&&view==="inbox"&&!links.some(t=>t.to===pathname+"?view=inbox")?"/incidents":undefined) ??
    (cctv?links.find(t=>t.to===pathname+"?cctv="+encodeURIComponent(cctv))?.to:undefined) ??
    links.find(t=>t.to===pathname+"?view="+view)?.to ??
    links.find(t=>t.to===pathname)?.to ??
    (pathname==="/people/staff/corrections" ? "/people/staff" : undefined) ??
    (block==="Payroll" ? "/payroll" : pathname==="/staff/employees" ? links[0]?.to : pathname);
  const strip = useRef<HTMLElement>(null);
  const showPages = mobile && block!=="Attendance" && !unified && links.length>1;
  useLayoutEffect(() => {
    const bar = strip.current;
    if (!bar) return;
    const el = bar.querySelector<HTMLElement>(".staff-tab:has([aria-current]), :scope > [aria-current]");
    if (!el) bar.scrollLeft=0;
    else if (el.offsetLeft < bar.scrollLeft) bar.scrollLeft = el.offsetLeft;
    else if (el.offsetLeft + el.offsetWidth > bar.scrollLeft + bar.clientWidth)
      bar.scrollLeft = el.offsetLeft + el.offsetWidth - bar.clientWidth;
  }, [active, links.length, mobile]);
  if(enabled && menu.workspace && (!mobile || unified)) return <HrListMemory scope={scope}><DesktopHeader menu={menu}/>{children}</HrListMemory>;
  if (!enabled || !links.length) return <>{children}</>;
  return (
    <HrListMemory scope={mobile ? null : scope}>
    <div className="staff-shell no-print" data-section={block}>
      {(!mobile || block==="Staff")&&Object.values(tabs).filter(group=>group.length).length>1&&<nav className="hr-section-navigation" aria-label="HR sections"><strong>HR</strong>
        {(["Staff","Attendance","Payroll","Incidents"] as const).filter(name=>tabs[name].length>0).map(name=>
          <Link key={name} to={tabs[name][0].to} aria-current={name===block?"page":undefined}>{name}</Link>)}
      </nav>}
      {showPages ? <DropdownMenu>
        <DropdownMenuTrigger className="staff-section" aria-label={block+" pages"}>
          <strong>{block}</strong><ChevronDown size={15}/>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-52 max-h-[75dvh] overflow-y-auto">
          {site && <DropdownMenuLabel className="text-xs text-muted-foreground">{site}</DropdownMenuLabel>}
          {links.map(({to,label,icon:Icon})=>(
            <DropdownMenuItem key={to} asChild>
              <Link to={to} className={"min-h-10 "+(active===to?"font-semibold text-primary":"")}>
                <Icon className="mr-2 h-4 w-4"/>{label}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu> : <strong>{block}</strong>}
      {block==="Attendance" ? <div id="monthly-navigation"/> : (
        <nav key={block} ref={strip} data-incident-lanes={unified||undefined} id={block==="Incidents"?"incident-navigation":block==="Staff"?"hr-staff-tabs":undefined} aria-label={block+" navigation"}>
          {links.map(({to,label,icon:Icon})=>(
            <div className="staff-tab" key={to} data-page={to}>
              <Link to={to} aria-current={active===to?"page":undefined}>
                <Icon size={16}/>{!mobile && block==="Incidents" && label==="Attendance" ? "Attendance issues" : label}
              </Link>
            </div>
          ))}
        </nav>
      )}
      {pathname==="/people/staff" && <div id="staff-clock"/>}
      <span><MapPin size={14}/>{site}</span>
    </div>
    {children}
    </HrListMemory>
  );
}
