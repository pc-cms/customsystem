import { useLayoutEffect, useRef } from "react";
import { Link, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { ArrowLeft, MapPin, Users, CalendarDays, Wallet, ShieldAlert, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent } from "@/components/ui/dropdown-menu";
import { blocks, sectionOf, usePeopleMenu } from "./people-menu";
import "./staff-navigation.css";

const symbols = {Staff: Users, "Monthly Attendance": CalendarDays, Payroll: Wallet, Incidents: ShieldAlert};

export function StaffNavigation({mobile=false}: {mobile?:boolean}) {
  const block = sectionOf(useLocation().pathname);
  return block ? <Header block={block} mobile={mobile} /> : null;
}

function Header({block,mobile}: {mobile:boolean; block: NonNullable<ReturnType<typeof sectionOf>>}) {
  const {pathname: path,search,key} = useLocation();
  const pathname = path.replace(/\/+$/, "");
  const action = useNavigationType();
  const navigate = useNavigate();
  const {tabs,departments,enabled,site,office,scope} = usePeopleMenu();
  const links = tabs[block];
  const sections = blocks.filter(name => tabs[name].length);
  const more = block === "Incidents" ? links.filter(t =>
    t.to === "/hr/warnings" || t.to === "/people/cases?view=reports") : [];
  const primary = links.some(t=>!more.includes(t)) ? links.filter(t=>!more.includes(t)) : links;
  const view = new URLSearchParams(search).get("view");
  const active = links.find(t=>t.to===pathname+"?view="+view)?.to ??
    links.find(t=>t.to===pathname)?.to ??
    (block==="Payroll" ? "/payroll" : pathname==="/staff/employees" ? links[0]?.to : pathname);
  // Keep only the labels of in-app history entries, scoped to this user and site.
  // A reload or a foreign referrer always falls back to the first permitted tab.
  const params = new URLSearchParams(search);
  const detail = params.has("profile") || params.has("candidate") || params.has("employee") || params.has("matter") || view==="sheet";
  const title = params.has("profile") ? "employee profile" : links.find(l=>l.to===active)?.label || block;
  const history = useRef<{scope:string; entries:{key:string; title:string}[]}>({scope,entries:[]});
  const stack = history.current.scope===scope ? history.current.entries : [];
  const index = stack.findIndex(s=>s.key===key);
  const prior = index>=0 ? stack[index-1] : action==="PUSH" ? stack[stack.length-1] : action==="REPLACE" ? stack[stack.length-2] : undefined;
  useLayoutEffect(()=>{
    const entries = history.current.scope===scope ? history.current.entries : [];
    const i = entries.findIndex(s=>s.key===key);
    const keep = i>=0 ? entries.slice(0,i) : action==="PUSH" ? entries : action==="REPLACE" ? entries.slice(0,-1) : [];
    history.current={scope,entries:enabled?[...keep.slice(-30),{key,title}]:[]};
  },[scope,enabled,key,action,title]);
  const home=(params.has("candidate") ? links.find(t=>t.to===active) : undefined) ?? links[0];
  const target=prior?.title || (home && (active!==home.to || pathname!==home.to || detail || view) ? home.label : "");
  const Symbol = symbols[block];
  const strip = useRef<HTMLElement>(null);
  const deptActive = departments.some(d=>d.rows.includes(pathname));
  const showPages = mobile && block!=="Monthly Attendance" && links.length>1;
  const showDepts = block==="Staff" && office && departments.length>0;
  useLayoutEffect(() => {
    const bar = strip.current;
    if (!bar) return;
    const el = bar.querySelector<HTMLElement>(".staff-tab:has([aria-current]), :scope > [aria-current]");
    if (!el) bar.scrollLeft=0;
    else if (el.offsetLeft < bar.scrollLeft) bar.scrollLeft = el.offsetLeft;
    else if (el.offsetLeft + el.offsetWidth > bar.scrollLeft + bar.clientWidth)
      bar.scrollLeft = el.offsetLeft + el.offsetWidth - bar.clientWidth;
  }, [active, links.length, showDepts, mobile]);
  if (!enabled || (!sections.length && !showDepts)) return null;
  return (
    <div className="staff-shell no-print" data-section={block}>
      <button className="staff-return" type="button" disabled={!target}
        title={target?"Back to "+target:"Start of section"} aria-label={target?"Back to "+target:"Start of section"}
        onClick={()=>prior?navigate(-1):home&&navigate(home.to,{replace:true})}>
        {target?<ArrowLeft size={17}/>:<Symbol size={17}/>}
      </button>
      {showPages || (mobile && showDepts) || sections.some(name=>name!==block) ? <DropdownMenu>
        <DropdownMenuTrigger className="staff-section" aria-label={"HR sections, current: "+block}>
          <strong>{block}</strong><ChevronDown size={15}/>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-52 max-h-[75dvh] overflow-y-auto">
          {site && <DropdownMenuLabel className="text-xs text-muted-foreground">{site}</DropdownMenuLabel>}
          {showPages && links.map(({to,label,icon:Icon})=>(
            <DropdownMenuItem key={to} asChild>
              <Link to={to} className={"min-h-10 "+(active===to?"font-semibold text-primary":"")}>
                <Icon className="mr-2 h-4 w-4"/>{label}
              </Link>
            </DropdownMenuItem>
          ))}
          {mobile && showDepts && <DropdownMenuSub>
            <DropdownMenuSubTrigger className="min-h-10"><CalendarDays className="mr-2 h-4 w-4"/>Departments</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-[65dvh] overflow-y-auto">
              {departments.flatMap(({name,rows})=>rows.map(to=><DropdownMenuItem key={to} asChild>
                <Link to={to} className="min-h-10">{name} &middot; {to.startsWith("/rota/")?"Rota":"Attendance"}</Link>
              </DropdownMenuItem>))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>}
          {mobile && (showPages || showDepts) && sections.length>1 && <DropdownMenuSeparator/>}
          {sections.filter(name=>!showPages || name!==block).map(name=>{
            const Icon=symbols[name];
            return <DropdownMenuItem key={name} asChild>
              <Link to={tabs[name][0].to} className={"min-h-10 "+(name===block?"font-semibold text-primary":"")}>
                <Icon className="mr-2 h-4 w-4"/>{name}
              </Link>
            </DropdownMenuItem>;
          })}
        </DropdownMenuContent>
      </DropdownMenu> : <strong>{block}</strong>}
      {block==="Monthly Attendance" ? <nav aria-label="Monthly Attendance navigation" id="monthly-navigation"/> : (
        <nav key={block} ref={strip} aria-label={block+" navigation"}>
          {primary.map(({to,label,icon:Icon})=>(
            <div className="staff-tab" key={to} data-page={to}>
              <Link to={to} aria-current={active===to?"page":undefined}>
                <Icon size={16}/>{label}
              </Link>
              {active===to && (to==="/people/staff" || to==="/people/cases") && <div id="staff-subview"/>}
            </div>
          ))}
          {!!more.length && primary !== links && <select aria-label="More incident tools"
            value={more.some(t=>t.to===active) ? active : ""} aria-current={more.some(t=>t.to===active)?"page":undefined}
            onChange={e=>navigate(e.target.value)}>
            <option value="" disabled>More</option>
            {more.map(t=><option key={t.to} value={t.to}>{t.label}</option>)}
          </select>}
          {showDepts && (
            <select className="staff-depts" aria-label="Department rota and attendance"
              value={deptActive?pathname:""} aria-current={deptActive?"page":undefined}
              onChange={e=>{ if (e.target.value) navigate(e.target.value); }}>
              <option value="" disabled>Departments</option>
              {departments.map(({name,rows})=>(
                <optgroup key={name} label={name==="Live"?"Live Game":name}>
                  {rows.map(to=><option key={to} value={to}>{name} &middot; {to.startsWith("/rota/")?"Rota":"Attendance"}</option>)}
                </optgroup>
              ))}
            </select>
          )}
        </nav>
      )}
      {pathname==="/people/staff" && <div id="staff-clock"/>}
      <span><MapPin size={14}/>{site}</span>
    </div>
  );
}
