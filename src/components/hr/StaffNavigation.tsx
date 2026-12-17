import { useLayoutEffect, useRef } from "react";
import { Link, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { ArrowLeft, MapPin, Users, CalendarDays, Wallet, ShieldAlert } from "lucide-react";
import { sectionOf, usePeopleMenu } from "./people-menu";
import "./staff-navigation.css";

const symbols = {Staff: Users, "Monthly Attendance": CalendarDays, Payroll: Wallet, Incidents: ShieldAlert};

export function StaffNavigation() {
  const block = sectionOf(useLocation().pathname);
  return block ? <Header block={block} /> : null;
}

function Header({block}: {block: NonNullable<ReturnType<typeof sectionOf>>}) {
  const {pathname,search,key} = useLocation();
  const action = useNavigationType();
  const navigate = useNavigate();
  const {tabs,departments,enabled,site,office,scope} = usePeopleMenu();
  const links = tabs[block];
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
  const home=links[0];
  const target=prior?.title || (home && (active!==home.to || pathname!==home.to || detail || view) ? home.label : "");
  const Symbol = symbols[block];
  const strip = useRef<HTMLElement>(null);
  const deptActive = departments.some(d=>d.rows.includes(pathname));
  const showDepts = block==="Staff" && office && departments.length>0;
  useLayoutEffect(() => {
    const bar = strip.current;
    if (!bar) return;
    const el = bar.querySelector<HTMLElement>("[aria-current]");
    if (!el) bar.scrollLeft=0;
    else if (el.offsetLeft < bar.scrollLeft) bar.scrollLeft = el.offsetLeft;
    else if (el.offsetLeft + el.offsetWidth > bar.scrollLeft + bar.clientWidth)
      bar.scrollLeft = el.offsetLeft + el.offsetWidth - bar.clientWidth;
  }, [active, links.length, showDepts]);
  if (!enabled || (!links.length && !showDepts)) return null;
  return (
    <div className="staff-shell no-print" data-section={block}>
      <button className="staff-return" type="button" disabled={!target}
        title={target?"Back to "+target:"Start of section"} aria-label={target?"Back to "+target:"Start of section"}
        onClick={()=>prior?navigate(-1):home&&navigate(home.to,{replace:true})}>
        {target?<ArrowLeft size={17}/>:<Symbol size={17}/>}
      </button>
      <strong>{block}</strong>
      {block==="Monthly Attendance" ? <nav aria-label="Monthly Attendance navigation" id="monthly-navigation"/> : (
        <nav key={block} ref={strip} aria-label={block+" navigation"}>
          {primary.map(({to,label,icon:Icon})=>(
            <Link key={to} to={to} aria-current={active===to?"page":undefined}>
              <Icon size={16}/>{label}
            </Link>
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
                  {rows.map(to=><option key={to} value={to}>{name} · {to.startsWith("/rota/")?"Rota":"Attendance"}</option>)}
                </optgroup>
              ))}
            </select>
          )}
        </nav>
      )}
      <span><MapPin size={14}/>{site}</span>
    </div>
  );
}
