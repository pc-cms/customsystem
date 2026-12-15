import { useLayoutEffect, useRef } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { MapPin } from "lucide-react";
import { sectionOf, usePeopleMenu } from "./people-menu";
import "./staff-navigation.css";

export function StaffNavigation() {
  const block = sectionOf(useLocation().pathname);
  return block ? <Header block={block} /> : null;
}

function Header({block}: {block: NonNullable<ReturnType<typeof sectionOf>>}) {
  const {pathname,search} = useLocation();
  const navigate = useNavigate();
  const {tabs,departments,enabled,site,office} = usePeopleMenu();
  const links = tabs[block];
  const view = new URLSearchParams(search).get("view");
  const active = links.find(t=>t.to===pathname+"?view="+view)?.to ??
    links.find(t=>t.to===pathname)?.to ??
    (block==="Payroll" ? "/payroll" : pathname==="/staff/employees" ? links[0]?.to : pathname);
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
    <div className="staff-shell no-print">
      <strong>{block}</strong>
      {block!=="Monthly Attendance" && (
        <nav key={block} ref={strip} aria-label={block+" navigation"}>
          {links.map(({to,label,icon:Icon})=>(
            <Link key={to} to={to} aria-current={active===to?"page":undefined}>
              <Icon size={16}/>{label}
            </Link>
          ))}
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
