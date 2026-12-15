import { useLayoutEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Users,
  UserPlus,
  UserMinus,
  LogIn,
  CalendarDays,
  Clock3,
  Video,
  Briefcase,
  BarChart3,
  Wallet,
  MapPin,
  ArrowLeft,
} from "lucide-react";
import { useMyModulePermissions } from "@/hooks/use-module-permissions";
import { moduleKeyForRoute } from "@/lib/route-module-map";
import { useLicense, hasModule } from "@/hooks/use-license";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { staffUiAtSite } from "./aruDirectory";
import "./staff-navigation.css";

const paths = [
  "/staff/employees",
  "/hr/advances",
  "/staff/master",
  "/staff/playlist",
  "/people/staff",
  "/attendance/monthly",
  "/incidents",
  "/people/cases",
  "/payroll",
];
export function StaffNavigation() {
  const { pathname } = useLocation();
  return paths.includes(pathname) ||
    /^\/(rota|attendance)\/(live|floor|security|office|management)$/.test(pathname) ? (
    <Header />
  ) : null;
}
function Header() {
  const { pathname, search } = useLocation(),
    view = new URLSearchParams(search).get("view");
  const { roles, user, casinoId } = useAuth(),
    { activeCasino } = useCasino();
  const license = useLicense(),
    { data: perms } = useMyModulePermissions();
  const admin = roles.includes("super_admin");
  const allowed = (url: string, byRole: string[]) => {
    const key = moduleKeyForRoute(url.split("?")[0]);
    return (
      !!key &&
      hasModule(license, key) &&
      (admin || (byRole.some((r) => roles.some((x) => x === r)) && !!perms?.has(key)))
    );
  };
  const master = "/staff/master",
    notes = "/staff/playlist",
    desk = "/people/staff",
    cases = "/people/cases";
  const managers = ["hr", "manager"],
    office = [...managers, "finance_manager"],
    ops = ["manager", "shift_manager", "surveillance"];
  const hr = allowed(master, ["hr"]);
  const home = hr
    ? master
    : allowed(notes, ops)
      ? notes
      : allowed(master, [...office, "shift_manager"])
        ? master
        : desk;
  const links: [string, string, typeof Users, boolean][] = [
    [home, "Employee List", Users, home !== desk],
    [master+"?view=former","Former employees",UserMinus,hr&&import.meta.env.VITE_STAFF_MOBILITY==="true"],
    [master+"?view=candidates","Candidates",UserPlus,hr&&import.meta.env.VITE_CANDIDATES==="true"],
    [master, "Staff Master", Users, home !== master && allowed(master, [...office, "shift_manager"])],
    [desk, "Check-in", LogIn, allowed(desk, [...managers, "reception"])],
    [desk + "?view=rota", "Rota", CalendarDays, allowed(desk, [...managers, "reception"])],
    ["/attendance/monthly", "Attendance", Clock3, allowed("/attendance/monthly", office)],
    ["/incidents", "CCTV Reports", Video, allowed("/incidents", [...ops, "finance_manager"])],
    [cases, "Cases", Briefcase, allowed(cases, managers)],
    [cases + "?view=reports", "Reports", BarChart3, allowed(cases, managers)],
    ["/payroll", "Payroll", Wallet, allowed("/payroll", ["hr", "finance_manager"])],
  ];
  const active = pathname===master&&view==="former"?master+"?view=former":pathname===master&&view==='candidates'?master+'?view=candidates':
    pathname === "/hr/advances"
      ? "/payroll"
      : pathname === "/staff/employees"
        ? home
        : (pathname === desk && view === "rota") || pathname.startsWith("/rota/")
          ? desk + "?view=rota"
          : pathname.startsWith("/attendance/")
            ? "/attendance/monthly"
            : pathname === cases && view === "reports"
              ? cases + "?view=reports"
              : pathname === notes
                ? home
                : pathname;
  const strip = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>("[aria-current]");
    if (el && strip.current) strip.current.scrollLeft = Math.max(0, el.offsetLeft);
  }, [active, perms]);
  if (!links.some((link) => link[3]) || !user || !staffUiAtSite(activeCasino, casinoId)) return null;
  const back = home !== desk && (pathname !== home || !!search);
  return (
    <div className="staff-shell no-print">
      <strong>Staff</strong>
      {back && (
        <Link to={home} className="staff-back" aria-label="Back to Employee List">
          <ArrowLeft size={15} />
          Employee List
        </Link>
      )}
      <nav ref={strip} aria-label="Staff navigation">
        {links.map(
          ([to, title, Icon, show]) =>
            show &&
            !(back && to === home) && (
              <Link key={to} to={to} aria-current={active === to ? "page" : undefined}>
                <Icon size={16} />
                {title}
              </Link>
            ),
        )}
      </nav>
      <span>
        <MapPin size={14} />
        {activeCasino?.name}
      </span>
    </div>
  );
}
