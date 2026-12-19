import {useEffect, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {RefreshCw} from "lucide-react";
import {Button} from "@/components/ui/button";
import {PersonLabel} from "../hr/PeopleList";
import {StaffSearch, StaffTable} from "../hr/StaffTable";
import {useStaffHeaderSlot} from "../hr/staff-view";
import {createPortal} from "react-dom";
import {staffDay} from "./business-staff";
import {peopleRpc} from "./people-api";
import {byText, choices, displayDay} from "./staff-list-model";
import {fullTime, staffClock} from "./staff-desk";

type Window = {start_at: string; end_at: string};
type Break = {start_at: string | null; end_at: string | null; status: "complete" | "open" | "review"};
type BreakPerson = {
  id: string;
  name: string;
  department: string | null;
  position: string | null;
  presence: "inside" | "away" | "ended" | null;
  breaks: Break[];
  planned: Window[];
};
type BreakBoard = {observed_at: string; business_date: string; people: BreakPerson[]};
const columns = {
  name:"Employee", department:"Department", status:"Status", plan:"Planned break",
  started:"Last break start", current:"Current break", total:"Total this day",
};
type Column = keyof typeof columns;
const presenceLabels = {inside:"At work", away:"Temp out", ended:"Out"};
const filters = [
  {key:"all", label:"All"},
  {key:"active", label:"On break"},
  {key:"due", label:"Due now"},
  {key:"review", label:"Needs review"},
] as const;
type Filter = typeof filters[number]["key"];

export function breakStats(person: BreakPerson, now: number, startOfDay: number) {
  let total = 0;
  let activeStart: string | null = null;
  let lastStart: string | null = null;
  let needsReview = false;
  for (const mark of person.breaks) {
    if (mark.start_at && (!lastStart || Date.parse(mark.start_at) > Date.parse(lastStart))) lastStart = mark.start_at;
    if (mark.status === "review" || !mark.start_at) {
      needsReview = true;
      continue;
    }
    const start = Date.parse(mark.start_at);
    const finish = mark.status === "open" ? now : Date.parse(mark.end_at || "");
    if (!Number.isFinite(start) || !Number.isFinite(finish) || start > finish) {
      needsReview = true;
      continue;
    }
    if (mark.status === "open") activeStart = mark.start_at;
    total += Math.max(0, Math.min(now, finish) - Math.max(startOfDay, start));
  }
  // Merge adjacent BR slots so they are displayed as one planned break.
  const windows: Window[] = [];
  for (const slot of person.planned) {
    const previous = windows.at(-1);
    if (previous && Date.parse(slot.start_at) <= Date.parse(previous.end_at)) {
      if (Date.parse(slot.end_at) > Date.parse(previous.end_at)) previous.end_at = slot.end_at;
    } else windows.push({...slot});
  }
  const due = windows.find(slot => Date.parse(slot.start_at) <= now && now < Date.parse(slot.end_at));
  const upcoming = windows.find(slot => Date.parse(slot.start_at) > now);
  return {
    total, activeStart, lastStart, needsReview, due: !!due, plan: due || upcoming || windows.at(-1),
    current: activeStart ? Math.max(0, now - Date.parse(activeStart)) : null,
  };
}

function duration(ms: number, live: boolean) {
  const seconds = Math.floor(ms / 1000);
  if (live) {
    const minutes = Math.floor(seconds / 60);
    const remainder = String(seconds % 60).padStart(2, "0");
    return minutes < 60 ? minutes + ":" + remainder
      : Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0") + ":" + remainder;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return seconds ? "<1 min" : "0 min";
  if (minutes < 60) return minutes + " min";
  return Math.floor(minutes / 60) + " h " + minutes % 60 + " min";
}

export function StaffBreaks({casinoId}: {casinoId: string}) {
  const {data, dataUpdatedAt, isError, isFetching, refetch} = useQuery({
    queryKey:["staff-breaks", casinoId],
    queryFn:() => peopleRpc<BreakBoard>("cms_staff_breaks", {p_casino:casinoId}),
    refetchInterval:15000,
  });
  const [clock, setClock] = useState(Date.now);
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Column>("status");
  const [descending, setDescending] = useState(false);
  const clockHost = useStaffHeaderSlot("staff-clock", true);
  useEffect(() => {
    if (!data) return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [dataUpdatedAt, data]);
  const now = data ? Date.parse(data.observed_at) + (isError ? 0 : Math.max(0, clock - dataUpdatedAt)) : 0;
  const day = data ? staffDay(new Date(now).toISOString()) : null;
  const rollingOver = !!day && day.date !== data?.business_date;
  const people = rollingOver ? [] : data?.people || [];
  const departments = choices(people.map(person => person.department || ""));
  const term = search.trim().toLowerCase();
  const scoped = people.filter(person => (!department || person.department === department) &&
    [person.name, person.department, person.position].join(" ").toLowerCase().includes(term))
    .map(person => ({...person, ...breakStats(person, now, day!.from)}));
  type Row = typeof scoped[number];
  const matches = (row: Row, key: Filter) => key === "all" || (key === "active" ? !!row.activeStart :
    key === "due" ? row.due : row.needsReview);
  const score = (row: Row): string | number | null => {
    switch (sort) {
      case "status": return row.activeStart ? 0 : row.due ? 1 : row.needsReview ? 2 : 3;
      case "plan": return row.plan ? Date.parse(row.plan.start_at) : null;
      case "started": return row.lastStart ? Date.parse(row.lastStart) : null;
      default: return row[sort];
    }
  };
  const visible = scoped.filter(row => matches(row, filter)).sort((a,b) => {
    const x = score(a), y = score(b);
    const delta = x == null || y == null ? Number(x == null) - Number(y == null)
      : (typeof x === "number" && typeof y === "number" ? x - y : byText(String(x),String(y))) * (descending ? -1 : 1);
    return delta || byText(a.name,b.name);
  });
  const refresh = <div className="ml-auto flex items-center gap-2">
    {data && <time dateTime={data.observed_at} title="Last verified update" className="text-xs font-semibold tabular-nums">
      {staffClock(data.observed_at)} EAT
    </time>}
    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Refresh breaks" disabled={isFetching} onClick={() => void refetch()}>
      <RefreshCw aria-hidden className="size-3.5"/>
    </Button>
  </div>;
  return <section aria-label="Staff breaks" className="hr-dir staff-list space-y-2">
    {clockHost && createPortal(refresh, clockHost)}
    <div className="hr-toolbar hr-tools">
      <StaffSearch value={search} change={setSearch}/>
      <select aria-label="Department" value={department} onChange={e => setDepartment(e.target.value)}>
        <option value="">All departments</option>
        {choices([...departments,department]).map(name => <option key={name}>{name}</option>)}
      </select>
      <div className="hr-filters" role="group" aria-label="Filter breaks">
        {filters.map(({key,label}) => <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
          {label} <b data-tone={key === "active" ? "warn" : key === "due" ? "info" : undefined}>
            {scoped.filter(row => matches(row, key)).length}
          </b>
        </button>)}
      </div>
      {day && <small className="business-date ml-auto text-muted-foreground">Business day · {displayDay(day.date)}</small>}
      {!clockHost && refresh}
    </div>
    {isError && <p role="alert" className="border border-border rounded-md px-3 py-2 text-sm text-destructive">
      {data ? "Breaks could not be refreshed. Showing the last recorded status." : "Breaks could not be loaded."}
    </p>}
    {(!data && !isError || rollingOver) && <p role="status" className="py-6 text-center text-sm text-muted-foreground">Loading breaks…</p>}
    {data && !rollingOver && <StaffTable label="Staff breaks" columns={columns} sort={sort} desc={descending}
      order={(key, desc) => {setSort(key); setDescending(desc);}}
      empty={visible.length ? undefined : people.length ? "No breaks match these filters." : "No recorded or planned breaks this business day."}>
      {visible.map(row => <tr key={row.id}>
        <td><div className="hr-name"><PersonLabel id={row.id} name={row.name}/></div></td>
        <td data-field="Department">{row.department || "—"}{row.position && <small className="ml-2 sm:ml-0 sm:block text-muted-foreground">{row.position}</small>}</td>
        <td className="hr-status">
          <span className="hr-tag" data-tone={row.activeStart ? "warn" : row.presence === "inside" ? "good" : undefined}>
            {row.activeStart ? "On break" : row.presence ? presenceLabels[row.presence] : "No check-in"}
          </span>
          {row.needsReview && <small className="ml-1.5 text-muted-foreground">Incomplete record</small>}
        </td>
        <td data-field="Planned break">
          <span className={row.due ? "hr-tag" : "staff-time"} data-tone={row.due ? "info" : undefined}>
            {row.plan ? staffClock(row.plan.start_at) + " – " + staffClock(row.plan.end_at) : "No plan"}
          </span>{row.due && <small className="ml-1.5 text-muted-foreground">Due now</small>}
        </td>
        <td data-field="Last break start">{row.lastStart
          ? <time className="staff-time" dateTime={row.lastStart} title={fullTime(row.lastStart)}>{staffClock(row.lastStart)}</time>
          : "—"}</td>
        <td data-field="Current break" className="tabular-nums">{row.current == null ? "—" : duration(row.current, true)}</td>
        <td data-field="Total this day" className="tabular-nums font-semibold">{row.total === 0 && row.needsReview && !row.activeStart ? "—" : duration(row.total, false)}</td>
      </tr>)}
    </StaffTable>}
  </section>;
}
