import { Link, useLocation } from "react-router-dom";
import { createPortal } from "react-dom";
import {
  Archive,
  ChevronDown,
  Dices,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { prefetchRoute } from "@/lib/route-prefetch";

const warm = (to: string) => {
  const prefetch = () => prefetchRoute(to.split("?")[0]);
  return { onMouseEnter: prefetch, onFocus: prefetch, onTouchStart: prefetch };
};

type Entry = {
  to: string;
  label: string;
  icon: LucideIcon;
  section: string;
  blockActive?: boolean;
};
type Group = {
  label: string;
  section: string;
  entries: Entry[];
  active: boolean;
};
const clusters = [
  ["Player Tracking", "OPERATIONS", "/player-statistics", "/groups"],
  ["Tables", "OPERATIONS", "/table-tracker", "/tables"],
  ["Office", "FINANCE", "/office"],
  ["Guests", "RECEPTION", "/reception", "/guests", "/blacklist"],
  ["Cage", "CASHIER", "/cage", "/cage-slots", "/reports/blanks"],
  [
    "Admin",
    "SYSTEM",
    "/admin",
    "/analytics/ace-control",
    "/import-reports",
    "/settings/tables-float",
  ],
];
const labels: Record<string, string> = {
  "/": "Desktop",
  "/boss-dashboard": "TV",
  "/boss-phone": "Phone",
  "/cage": "Live",
  "/cage-slots": "Slots",
  "/tables": "Tracking",
  "/guests": "In Casino",
  "/reception": "Entry",
};
const order = [
  "DASHBOARD",
  "ANALYTICS",
  "OPERATIONS",
  "RECEPTION",
  "STAFF",
  "HR",
  "MANAGEMENT",
  "FINANCE",
  "CASHIER",
  "SYSTEM",
  "Legacy",
];
export function buildNavigation(
  items: Entry[],
  admin: boolean,
  path: string,
  search: string,
) {
  const groups: Group[] = [];
  const tab = new URLSearchParams(search).get("tab");
  const promo = tab === "lottery" || tab === "slot-lottery";
  const source = admin
    ? [
        ...items,
        { label: "Admin", icon: Settings, to: "/admin", section: "SYSTEM" },
      ]
    : items;
  for (const item of source) {
    if (item.to.startsWith("__divider")) continue;
    const cluster = clusters.find((c) => c.slice(2).includes(item.to.split("?")[0]));
    const rota =
      /^\/(rota|attendance)\/(live|floor|office|security|management)$/.test(
        item.to,
      );
    const section =
      item.label === "HR"
        ? "STAFF"
        : (cluster?.[1] ??
          (["CRM", "MARKETING", "BAR", "PROMO"].includes(item.section)
            ? "Legacy"
            : ["/analytics/ace", "/jackpot-studio"].includes(item.to)
              ? "SYSTEM"
              : item.section === "PIT"
                ? "OPERATIONS"
                : item.section === "OVERVIEW"
                  ? "DASHBOARD"
                  : item.section));
    const entry = { ...item, label: labels[item.to] ?? item.label };
    const active = item.blockActive ?? path === item.to.split("?")[0];
    if (item.to === "/tips-and-bonuses") {
      groups.push(
        {
          label: "Bonuses",
          section,
          entries: [entry],
          active: active && !promo,
        },
        {
          label: "Promo",
          section,
          entries: [{ ...entry, icon: Dices, to: item.to + "?tab=lottery" }],
          active: active && promo,
        },
      );
      continue;
    }
    const label = rota ? "Rota" : (cluster?.[0] ?? entry.label);
    const prev =
      (cluster || rota) &&
      groups.find((g) => g.label === label && g.section === section);
    if (prev) {
      prev.entries.push(entry);
      prev.active ||= active;
    } else groups.push({ label, section, entries: [entry], active });
  }
  for (const g of groups) {
    const c = clusters.find((a) => a[0] === g.label);
    if (c) g.entries.sort((a, b) => c.indexOf(a.to) - c.indexOf(b.to));
  }
  return groups.sort(
    (a, b) => order.indexOf(a.section) - order.indexOf(b.section),
  );
}

export function DesktopMenu({
  items,
  admin,
  rail,
  host,
  unread,
  onNavigate,
}: {
  items: Entry[];
  admin: boolean;
  rail: boolean;
  host?: HTMLElement | null;
  unread: number;
  onNavigate?: () => void;
}) {
  const { pathname, search } = useLocation();
  const groups = buildNavigation(items, admin, pathname, search);
  const current = groups.find((g) => g.active);
  const [open, setOpen] = useState(() => !!onNavigate && current?.section === "Legacy");
  // Phones have no desktop tab host. Keep every permitted destination reachable.
  const [expanded, setExpanded] = useState<string | undefined>(current?.label);
  const link = (g: Group) => {
    const first = g.entries[0],
      Icon = first.icon;
    const singleDepartment = !!onNavigate && g.label === "Rota";
    const label =
      g.entries.length === 1 &&
      (singleDepartment || [
        "/groups",
        "/blacklist",
        "/reports/blanks",
        "/import-reports",
        "/settings/tables-float",
        "/analytics/ace-control",
      ].includes(first.to))
        ? first.label
        : g.label;
    if (onNavigate && g.entries.length > 1) {
      const shown = expanded === g.label;
      return (
        <div key={first.to}>
          <button type="button" aria-expanded={shown}
            onClick={() => setExpanded(shown ? undefined : g.label)}
            className={"flex items-center gap-2 min-h-11 w-full px-2 text-sm " +
              (g.active ? "text-sidebar-primary font-semibold" : "text-sidebar-foreground")}>
            <Icon className="size-4" />{g.label}
            <ChevronDown className={"ml-auto size-4 " + (shown ? "rotate-180" : "")} />
          </button>
          {shown && <div className="ml-4 border-l border-sidebar-border pl-2">
            {g.entries.map(e => {
              const selected = e.to === pathname + search ||
                (pathname === e.to && !g.entries.some(t => t.to === pathname + search));
              return <Link key={e.to} to={e.to} onClick={onNavigate} {...warm(e.to)}
                aria-current={selected ? "page" : undefined}
                className="flex min-h-11 items-center rounded-md px-2 text-sm text-sidebar-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-primary">
                {e.label}
              </Link>;
            })}
          </div>}
        </div>
      );
    }
    return (
      <Link
        key={first.to}
        to={first.to}
        onClick={onNavigate}
        {...warm(first.to)}
        title={label}
        aria-label={label}
        aria-current={g.active ? "page" : undefined}
        className={
          "flex h-9 shrink-0 items-center gap-2 rounded-md px-2 text-sm " +
          (onNavigate ? "min-h-11 " : "") +
          (rail ? "justify-center " : "") +
          (g.active
            ? "bg-sidebar-accent text-sidebar-primary font-semibold"
            : "text-sidebar-foreground hover:bg-sidebar-accent")
        }
      >
        <Icon className="size-4 shrink-0" />
        {!rail && label}
        {first.to === "/pitbook" && unread > 0 && (
          <span className="text-xs text-primary">{unread}</span>
        )}
      </Link>
    );
  };
  const tab = (e: Entry, label = e.label, active = e.to === pathname) => (
    <Link
      key={e.to}
      to={e.to}
      {...warm(e.to)}
      aria-current={active ? "page" : undefined}
      className={
        "inline-flex items-center h-10 px-3 border-b-2 whitespace-nowrap text-sm " +
        (active
          ? "border-primary text-primary font-semibold"
          : "border-transparent hover:bg-muted")
      }
    >
      {label}
    </Link>
  );
  const dept = pathname.split("/")[2];
  return (
    <>
      <nav
        aria-label="Modules"
        className="flex-1 min-h-0 overflow-y-auto px-2 py-1"
      >
        {order.map((section) => {
          const list = groups.filter((g) => g.section === section);
          if (!list.length) return null;
          if (section === "Legacy")
            return (
              <div key={section}>
                <button
                  type="button"
                  onClick={() => setOpen(!open)}
                  aria-expanded={open}
                  title="Legacy"
                  aria-label="Legacy"
                  className={"flex items-center gap-2 px-2 h-9 text-sm w-full hover:bg-sidebar-accent" + (onNavigate ? " min-h-11" : "")}
                >
                  <Archive className="size-4" />
                  {!rail && (
                    <>
                      Legacy <ChevronDown className="size-4 ml-auto" />
                    </>
                  )}
                </button>
                {open && list.map(link)}
              </div>
            );
          return (
            <div
              key={section}
              className="border-t border-sidebar-border first:border-0 py-1"
            >
              {!rail && (
                <div className="text-[11px] font-semibold text-muted-foreground px-2 py-1">
                  {section}
                </div>
              )}
              {list.map(link)}
            </div>
          );
        })}
      </nav>
      {host &&
        current &&
        current.entries.length > 1 &&
        createPortal(
          <nav
            aria-label={current.label}
            className="flex items-center flex-wrap px-4 border-b bg-card no-print"
          >
            {current.label === "Rota" ? (
              <>
                {current.entries
                  .filter(
                    (e, i, a) =>
                      a.findIndex(
                        (t) => t.to.split("/")[2] === e.to.split("/")[2],
                      ) === i,
                  )
                  .map((e) =>
                    tab(
                      e,
                      e.label.split(" · ")[0],
                      e.to.split("/")[2] === dept,
                    ),
                  )}
                <span className="mx-2 h-5 w-px bg-border" />
                {current.entries
                  .filter((e) => e.to.split("/")[2] === dept)
                  .map((e) => tab(e, e.label.split(" · ")[1]))}
              </>
            ) : (
              current.entries.map((e) => tab(e))
            )}
          </nav>,
          host,
        )}
    </>
  );
}
