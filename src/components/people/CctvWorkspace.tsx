import { useCasino } from "@/lib/casino-context";
import HrWarnings from "@/pages/hr/Warnings";
import {CctvNotes} from "./CctvNotes";
import { ReportInbox, ReportPhoto } from "./ReportInbox";
import { useReportOptions } from "./report-options";
import { Fragment, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Archive, Lock, Plus, Search, RefreshCw, Unlock } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useUpdateIncidentFollowup } from "@/hooks/use-incidents";
import { useAuth } from "@/lib/auth-context";
import { useModuleWrite } from "@/hooks/use-module-permissions";
import { SignedImage } from "@/components/SignedImage";
import { peopleRpc } from "./people-api";
import { usePeopleCommand } from "./use-people-command";
import { IncidentRegister } from "./IncidentRegister";
import { CaseQueuePanel } from "./CaseQueuePanel";
import { CctvEntry } from "./CctvEntry";
import {
  localNow,
  areas,
  business,
  addDays,
  canAct,
  needsReview,
  compare,
  ref,
  metrics,
  summary,
  type List,
  type Report,
  type Area,
} from "./cctv-model";
import "./cctv.css";

const columns = {
  id: "Report",
  at: "Time · EAT",
  place: "Table / area",
  name: "Employee",
  duty: "Role",
  shift: "Shift",
  kind: "Kind",
  type: "Type",
  managerName: "Manager",
  state: "Review",
};
type Col = keyof typeof columns;
function cell(r: Report, k: Col) {
  return k === "place" ? r.place || areas[r.area] : r[k] || "";
}
function Analysis({ rows }: { rows: Report[] }) {
  const [metric, set] = useState<(typeof metrics)[number]>("Incident type");
  const [column, choose] = useState(1);
  const [down, reverse] = useState(true);
  const labels = [metric, "Total", "Observations", "Pending", "Case linked"];
  const totals = summary(rows, metric).sort((a, b) => {
    const key = (["title", "total", "observations", "pending", "linked"] as const)[column];
    return compare(String(a[key]), String(b[key])) * (down ? -1 : 1) || compare(a.title, b.title);
  });
  return (
    <>
      <div className="ct-bar">
        <label>
          Group by{" "}
          <select value={metric} onChange={(e) => set(e.target.value as typeof metric)}>
            {metrics.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <span>Distinct reports per group · repeated observations are not findings</span>
      </div>
      <div className="ct-sort">
        <select value={column} aria-label="Sort analysis" onChange={(e) => choose(+e.target.value)}>
          {labels.map((label, i) => (
            <option value={i} key={label}>
              {label}
            </option>
          ))}
        </select>
        <button onClick={() => reverse(!down)}>{down ? "Descending" : "Ascending"}</button>
      </div>
      <table>
        <thead>
          <tr>
            {labels.map((n, i) => (
              <th key={n} aria-sort={column !== i ? "none" : down ? "descending" : "ascending"}>
                <button
                  onClick={() => {
                    choose(i);
                    reverse(i === column ? !down : i !== 0);
                  }}
                >
                  {n} {column === i ? (down ? "↓" : "↑") : "↕"}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {totals.map((t) => (
            <tr key={t.key}>
              {[t.title, t.total, t.observations, t.pending, t.linked].map((v, i) => (
                <td key={i} data-label={labels[i]}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!totals.length && <p>No matching reports.</p>}
    </>
  );
}
function Catalogue({ site, list, refresh }: { site: string; list: List; refresh: () => Promise<void> }) {
  const [area, pick] = useState<Area>("game"),
    [label, change] = useState("");
  const cmd = usePeopleCommand();
  async function edit(action: string, id?: string) {
    const done = await cmd.command(
      "cms_cctv_write",
      { p_casino: site, p_action: action, p_data: id ? { id } : { area, label: label.trim() } },
      refresh,
    );
    if (done) change("");
  }
  return (
    <>
      <form
        className="ct-bar"
        onSubmit={(e) => {
          e.preventDefault();
          void edit("Add type");
        }}
      >
        <select aria-label="Catalogue area" value={area} onChange={(e) => pick(e.target.value as Area)}>
          {Object.entries(areas).map(([id, n]) => (
            <option value={id} key={id}>
              {n}
            </option>
          ))}
        </select>
        <input
          aria-label="New type"
          placeholder="New type"
          required
          minLength={2}
          maxLength={70}
          value={label}
          onChange={(e) => change(e.target.value)}
        />
        <button disabled={cmd.busy} className="ct-main">
          Add type
        </button>
      </form>
      {cmd.error && <p role="alert">{cmd.error}</p>}
      <p>Archive a type to stop new use. Earlier reports keep their original label.</p>
      {list.types
        .filter((t) => t.area === area)
        .map((t) => (
          <div className="ct-bar ct-line" key={t.id}>
            <strong>{t.label}</strong>
            <button disabled={cmd.busy} onClick={() => edit(t.active ? "Archive" : "Restore", t.id)}>
              {t.active ? "Archive" : "Restore"}
            </button>
          </div>
        ))}
    </>
  );
}
function Review({
  r,
  site,
  canWrite,
  close,
  inline = false,
  refresh,
}: {
  r: Report;
  site: string;
  canWrite: boolean;
  close: () => void;
  inline?: boolean;
  refresh: () => Promise<void>;
}) {
  const {user,roles}=useAuth();
  const reviewer = roles.includes("manager") || roles.includes("super_admin");
  const canLink = useModuleWrite("disciplinary_cases") && reviewer;
  const cmd = usePeopleCommand(),
    [reason, write] = useState(""),
    [link, setLink] = useState(false);
  const actions = reviewer && canAct(r)
    ? ["No violation", "Clarification requested", "Coaching"]
    : r.author && r.state === "Clarification requested"
      ? ["Clarified"]
      : [];
  async function submit(action: string) {
    const done = await cmd.command(
      "cms_cctv_write",
      {
        p_casino: site,
        p_action: action,
        p_data: { id: r.id, employee: r.employee, version: r.version, reason },
      },
      refresh,
    );
    if (done) close();
  }
  return (
    <section className="ct-review">
      <div className="ct-bar">
        <button className={inline ? "ct-close-review" : undefined} onClick={close}>{inline ? "Close details" : "← Back to list"}</button>
        <strong>
          {ref(r.id)} · {r.name} · {r.duty}
        </strong>
        <span>{r.state}</span>
      </div>
      <p>
        {r.at.replace("T", " ").slice(0, 16)} EAT · {r.place || areas[r.area]} · {r.type} ·{" "}
        {inline ? "Manager on duty · " : ""}{r.managerName || "Unspecified"}
      </p>
      <p className="whitespace-pre-wrap">{r.facts}</p>
      {user&&<CctvNotes site={site} incident={r.id} actor={user.id} canWrite={canWrite}/>}
      {"privatePhoto" in r && !!r.privatePhoto && <ReportPhoto site={site} incident={r.id}/>}
      {r.photo && (
        <SignedImage className="max-h-64" alt="Incident evidence" bucket="incident-photos" src={r.photo} />
      )}
      {r.history?.map((h, i) => (
        <p key={i}>
          {new Date(h.at).toLocaleString("en-GB", { timeZone: "Africa/Dar_es_Salaam" })} EAT · {h.action}{" "}
          {h.reason}
        </p>
      ))}
      {r.matter && (
        <Link
          className="text-primary underline"
          to={"/people/cases?employee=" + r.employee + "&matter=" + r.matter}
        >
          Open linked case →
        </Link>
      )}
      {canWrite && actions.length > 0 && (
        <>
          <label>
            Reason / clarification
            <textarea
              className="block w-full"
              rows={2}
              maxLength={2000}
              value={reason}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <div className="ct-bar">
            {actions.map((a) => (
              <button key={a} disabled={!reason.trim() || cmd.busy} onClick={() => submit(a)}>
                {a === "Clarification requested"
                  ? "Request clarification"
                  : a === "Clarified"
                    ? "Send clarification"
                    : a === "No violation"
                      ? "Close · No violation"
                      : a}
              </button>
            ))}
            {canLink && canAct(r) && (
              <button className="ct-main" disabled={cmd.busy} onClick={() => setLink(true)}>
                Send to HR…
              </button>
            )}
          </div>
        </>
      )}
      {cmd.error && <p role="alert">{cmd.error}</p>}
      {link && (
        <CaseQueuePanel
          key={r.id + r.employee}
          casinoId={site}
          embedded
          canRead
          inline={inline}
          incidents={[
            {
              id: r.id,
              incident_date: r.at.slice(0, 10),
              incident_time: r.at.slice(11, 16),
              incident: r.facts ?? "",
            },
          ]}
          selection={{ id: r.id, employee: r.employee, manager: r.manager }}
          onLinked={linked => {
            setLink(false);
            if (linked) close();
            void refresh();
          }}
        />
      )}
    </section>
  );
}
export function CctvWorkspace({ site, legacy, fallback }: { site: string; legacy: ReactNode; fallback?: ReactNode }) {
  const { roles, user } = useAuth(),
    admin = roles.includes("super_admin"),
    canWrite = useModuleWrite("incidents"),
    client = useQueryClient();
  const [at, setAt] = useState(localNow),
    [end, through] = useState(() => business(localNow()));
  const [days, range] = useState(30),
    [area, pick] = useState<Area | "all">("all"),
    [search, find] = useState("");
  const [id, select] = useState(""),
    [order, sort] = useState<Col>("at"),
    [desc, reverse] = useState(true);
  const [success, saved] = useState(""),
    [status, filter] = useState(""),
    [draftView, start] = useState<string>();
  const routing = useReportOptions(site);
  const {activeCasino} = useCasino();
  const aru = activeCasino?.code === "ARU" && activeCasino.id === site;
  const manager = admin || roles.includes("manager");
  const localManager = !aru && activeCasino?.id === site && !admin && roles.includes("manager");
  const caseWrite = useModuleWrite("disciplinary_cases");
  const [direct, setDirect] = useState(false);
  const [draftRevision, resetDraft] = useState(0);
  const [edit, setEdit] = useState<{id:string; original:string; text:string}>();
  const [editError, setEditError] = useState("");
  const updateIncident = useUpdateIncidentFollowup();
  const [handoff, setHandoff] = useState<{id:string;employee:string;manager:string;at:string}>();
  const directManager = (aru || (localManager && caseWrite)) && manager && !routing.data ? user?.id : undefined;
  const [params, setParams] = useSearchParams();
  const primary = aru ? ["Reports"] : ["All", "Reports", "Journal", ...((localManager || routing.data?.manager) ? ["Manager Inbox"] : []),
    ...(!routing.data && !localManager ? ["Queue"] : []), ...(routing.data ? ["Report photos"] : [])];
  const cctvOnly = aru && roles.includes("surveillance") && !roles.some(role => ["manager","hr","super_admin"].includes(role));
  const secondary = [...(aru ? ["All", "Journal", ...(routing.data ? ["Report photos"] : [])] : []),
    ...(!aru && routing.data ? ["Queue"] : []), "Analytics", ...(admin ? ["Types"] : [])];
  const menu = [...primary, ...secondary, ...(aru && manager ? ["Manager Inbox"] : []), ...(cctvOnly ? ["Attendance"] : [])];
  const requested = params.get("cctv");
  // Outside Arusha the existing assigned review feed is the inbox. Keep explicit All links.
  const home = aru ? "Reports" : localManager ? "Manager Inbox" : "All";
  const current = requested==="Queue" && (aru && manager || localManager && !routing.data)
    ? "Manager Inbox" : requested || home;
  const view = menu.includes(current) ? current : home;
  const creating = draftView === view;
  const legacyManager = view==="Manager Inbox" && !routing.data?.manager && !routing.isLoading && !routing.isError;
  const feedView = legacyManager ? "Queue" : view;
  const label = (v: string) => {
    if (localManager && v === "Manager Inbox") return "Pending review";
    if (v === "All") return "All records";
    if (v === "Reports") return aru ? "Reports" : "Staff reports";
    if (v === "Journal" && aru) return "Old journal";
    if (v === "Queue") return routing.data ? "Earlier reviews" : aru && manager ? "Manager Inbox" : "Pending review";
    if (v === "Types") return "Report types";
    return v;
  };
  function navigate(v: string) {
    const next = new URLSearchParams(params);
    if (v === home) next.delete("cctv");
    else next.set("cctv", v);
    if (v !== view) setParams(next);
    if (aru && v === "Queue") {find(""); filter(""); pick("all"); through(business(localNow()));}
    select("");
    setEdit(undefined);
    setEditError("");
    saved("");
  }
  const query = ["hr-cctv", site, user?.id, roles];
  const options = useQuery({
    queryKey: [...query, "report-options", at],
    queryFn: () => peopleRpc<List>("cms_cctv_report_options", { p_casino: site, p_at: at }),
    gcTime: 0,
    retry: false,
    enabled: !!at,
    placeholderData: (prev) => prev,
    staleTime: 30000,
  });
  const records = useQuery({
    queryKey: [...query, "feed", days, end],
    enabled: !!options.data && !!end && ["Reports","Queue","Analytics"].includes(feedView),
    queryFn: () =>
      peopleRpc<Report[]>("cms_cctv_feed", {
        p_casino: site,
        p_from: addDays(end, 1 - days),
        p_until: addDays(end, 1),
      }),
    retry: false,
    gcTime: 0,
    refetchInterval: 60000,
  });
  async function refresh() {
    await client.invalidateQueries({ queryKey: ["hr-cctv", site] });
    await client.invalidateQueries({ queryKey: ["incidents", site] });
    await client.invalidateQueries({ queryKey: ["incident-review", site] });
    await client.invalidateQueries({ queryKey: ["report-inbox", site] });
  }
  if (view==="Attendance" && cctvOnly) return <HrWarnings cctvView/>;
  if (aru && view==="Manager Inbox" && routing.data?.manager) return <ReportInbox site={site} box="manager"/>;
  if (options.isLoading && !options.data) return <p role="status">Opening CCTV reports…</p>;
  if (!options.data) return <>{aru && (admin||roles.includes("hr")) && <Link className="ct-old-link" to="/people/cases?view=inbox"><Archive size={15} aria-hidden="true"/> Old</Link>}{fallback && <p role="alert">Staff list unavailable. <button className="underline" onClick={()=>void options.refetch()}>Retry</button></p>}{fallback ?? legacy}</>;
  const canStartReport = canWrite && (admin || roles.includes("surveillance")) && (aru ? view === "Reports" : view !== "Manager Inbox");
  const inlineCreator = aru && view === "Reports" && canStartReport && !routing.isLoading && !routing.isError;
  const inCreateDialog = inlineCreator && creating;
  const canStartIncident = canWrite && view === "Manager Inbox" && !!directManager && options.data.managers.some(m => m.id === directManager);
  const inCctv = aru && view !== "Manager Inbox";
  const canOpenOld = aru && (admin || roles.includes("hr"));
  const rows = records.data ?? [];
  const visible = rows
    .filter(
      (r) =>
        (area === "all" || area === r.area) &&
        (!status || r.state === status) &&
        (feedView !== "Queue" || (needsReview(r) && (admin || r.mine || r.author)) ||
          ((aru || localManager) && manager && r.state === "Logged" && r.canReview)) &&
        [r.name, r.type, r.department, r.place, r.duty, r.shift, r.id, r.managerName, ref(r.id)]
          .join(" ")
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => {
      const x = cell(a, order),
        y = cell(b, order);
      return (
        (!x || !y ? Number(!x) - Number(!y) : compare(x, y) * (desc ? -1 : 1)) ||
        compare(a.id + a.employee, b.id + b.employee)
      );
    });
  const selected = rows.find((r) => r.id + r.employee === id);
  const reset = () => {
    pick("all");
    find("");
    filter("");
    select("");
  };
  const inlineWorkspace = aru ? ["Reports", "Manager Inbox"].includes(view) : creating && (direct ? !!directManager : canStartReport);
  const editableReports = new Set(rows.filter(r => r.author && !!r.facts).map(r => r.id));
  for (const row of rows) if (row.state !== "Logged" && row.state !== "To review") editableReports.delete(row.id);
  const reportEditable = (r: Report) => view === "Reports" && aru && canWrite && !!user && editableReports.has(r.id);
  async function saveDescription(r: Report) {
    if (!edit || edit.id !== r.id || !user || !reportEditable(r) || updateIncident.isPending) return;
    const description = edit.text.trim();
    if (!description) return;
    setEditError("");
    try {
      if (description !== edit.original) await updateIncident.mutateAsync({
        id: r.id, patch: {incident:description},
        ownDescription:{casinoId:site,author:user.id,previous:edit.original},
      });
      setEdit(undefined);
      saved("Saved " + ref(r.id));
      await refresh();
    } catch {
      setEditError("Could not save this report. Refresh and check whether it changed.");
    }
  }
  const actions = (
    <div className="ct-actions">
      {view !== "All" && <button aria-label="Refresh CCTV" title="Refresh" onClick={refresh}>
        <RefreshCw size={15} />
      </button>}
      {aru && view === "Reports" && <button type="button" className="ct-old-link" onClick={()=>navigate("Journal")}>Journal</button>}
      {canOpenOld && <Link className="ct-old-link" to="/people/cases?view=inbox"><Archive size={15} aria-hidden="true"/> Old</Link>}
      {canStartIncident && !handoff && !creating && (
        <button className="ct-main" disabled={routing.isLoading || routing.isError} onClick={() => {
          setDirect(true); setAt(localNow()); start(view); saved("");
        }}><Plus size={16}/> New incident</button>
      )}
      {canStartReport && !creating && (
        <button className="ct-main" disabled={routing.isLoading || routing.isError}
          onClick={() => { setDirect(false); setAt(localNow()); navigate("Reports"); start("Reports"); saved(""); }}>
          <Plus size={16} /> {inlineCreator ? "New incident" : "New report"}
        </button>
      )}
    </div>
  );
  const sendingDirect = creating && direct && view === "Manager Inbox";
  const entry = (creating || inlineCreator) && (!sendingDirect || directManager) && (
    <CctvEntry
      key={(routing.data ? "routed" : "legacy") + ":" + draftRevision}
      inline={inlineWorkspace && !inCreateDialog}
      directManager={sendingDirect ? directManager : undefined}
      inbox={routing.data}
      site={site}
      list={options.data}
      at={at}
      setAt={(v) => {
        if (v) setAt(v);
      }}
      initial={area === "all" ? "game" : area}
      loading={!at || options.isFetching || options.isError}
      close={() => {start(undefined); resetDraft(n=>n+1); setAt(localNow());}}
      done={(key, employee) => {
        navigate(sendingDirect ? "Manager Inbox" : "Reports");
        if (sendingDirect && directManager) setHandoff({id:key, employee, manager:directManager, at});
        saved("Saved " + ref(key) + (sendingDirect ? " · Awaiting HR selection" : routing.data?.shared ? " · Sent to Manager Inbox" : aru ? " · Sent for manager review" : " · Available in All records"));
        start(undefined);
        reset();
        through(business(at));
        resetDraft(n=>n+1);
        setAt(localNow());
        void refresh();
      }}
    />
  );
  return (
    <>
      <section className="ct-work" data-journal={!creating && view === "Journal"}>
        <h1 className="sr-only">{localManager && view === home ? "Manager Inbox" : "CCTV Reports"}</h1>
        {!inlineWorkspace && !creating && (
          <nav className="ct-switch" aria-label="CCTV views">
            {!aru && <>
              <div className="ct-views">
                {primary.map((v) => (
                  <button key={v} aria-pressed={view === v} onClick={() => navigate(v)}>
                    {label(v)}
                  </button>
                ))}
              </div>
              <select className="ct-mobile" aria-label="CCTV view" value={view}
                onChange={(e) => navigate(e.target.value)}>
                {menu.map((v) => <option key={v} value={v}>{label(v)}</option>)}
              </select>
              <select aria-label="More CCTV views" className="ct-tools" data-active={secondary.includes(view)}
                value={secondary.includes(view) ? view : ""} onChange={(e) => navigate(e.target.value)}>
                <option value="" disabled>More</option>
                {secondary.map((v) => <option key={v} value={v}>{label(v)}</option>)}
              </select>
            </>}
            {inCctv && view !== "Reports" && <Link className="ct-reports-link" to="/incidents" onClick={()=>{select("");saved("");}}>Reports</Link>}
            {actions}
          </nav>
        )}
        {routing.isError && <p role="alert">Cannot verify report routing. <button onClick={() => routing.refetch()}>Retry</button></p>}
        {options.isError && (
          <p role="alert">
            Staff options unavailable. <button onClick={() => options.refetch()}>Try again</button>
          </p>
        )}
        {success && <p role="status">{success}</p>}
        {view === "Manager Inbox" && canWrite && manager && caseWrite && handoff && <CaseQueuePanel key={handoff.id} casinoId={site} embedded canRead inline
          incidents={[{id:handoff.id,incident_date:handoff.at.slice(0,10),incident_time:handoff.at.slice(11,16)}]}
          selection={handoff} onLinked={linked=>{
            setHandoff(undefined);
            saved(linked ? "Sent to HR · " + ref(handoff.id) : "Incident saved · Continue in Manager Inbox");
            void refresh();
          }}/>}
        {creating && direct && !directManager ? <button onClick={()=>start(undefined)}>Routing changed · Return to reports</button> : creating && !inlineWorkspace ? (
          entry
        ) : view === "Types" && admin ? (
          <Catalogue site={site} list={options.data} refresh={refresh} />
        ) : view === "Manager Inbox" && routing.isLoading ? <p role="status">Opening Manager Inbox…</p> :
          (view === "Manager Inbox" && routing.data?.manager) || view === "Report photos" ? (
          <ReportInbox key={view} site={site} box={view === "Manager Inbox" ? "manager" : "photos"}/>
        ) : view === "All" ? <IncidentRegister key={site+user?.id} site={site}/> : view === "Journal" ? null : selected && !aru && !creating ? (
          <Review
            r={selected}
            site={site}
            key={id}
            canWrite={canWrite}
            refresh={refresh}
            close={() => select("")}
          />
        ) : (
          <>
            <div className={"ct-bar" + (inlineWorkspace ? " ct-inline-tools" : "")} role="group" aria-label="Report controls">
              <label className="ct-search">
                <Search size={16} />
                <input
                  placeholder="Search employee, table or report"
                  aria-label="Search CCTV"
                  value={search}
                  onChange={(e) => find(e.target.value)}
                />
              </label>
              {(["all", "game", "floor", "other"] as const).map((v) => (
                <button key={v} aria-pressed={area === v} onClick={() => pick(v)}>
                  {v === "all" ? "All" : areas[v]}
                </button>
              ))}
              <select aria-label="Review status" value={status} onChange={(e) => filter(e.target.value)}>
                <option value="">All statuses</option>
                {[...new Set(rows.map((r) => r.state))].sort().map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <select aria-label="Period" value={days} onChange={(e) => range(Number(e.target.value))}>
                {[1, 7, 30, 90].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "One day" : n + " days"}
                  </option>
                ))}
              </select>
              <label>
                Through{" "}
                <input
                  type="date"
                  value={end}
                  onChange={(e) => {
                    if (e.target.value) through(e.target.value);
                  }}
                />
              </label>
              {(area !== "all" || status || search) && <button onClick={reset}>Reset</button>}
              {inlineWorkspace && actions}
            </div>
            <p>{new Set(visible.map((r) => r.id)).size} reports · {visible.length} participants · EAT</p>
            {records.isError && <p role="alert">{aru ? "Could not load reports. Refresh to try again." : "Could not load reviews. Refresh or use All records."}</p>}
            {records.isError && !creating && !inlineCreator ? null : records.isLoading && !creating && !inlineCreator ? (
              <p>Loading reports…</p>
            ) : view === "Analytics" ? (
              <Analysis rows={visible} />
            ) : !visible.length && !creating && !inlineCreator ? (
              <p>{feedView === "Queue" ? "No pending reports match these filters." : "No staff reports match these filters."}</p>
            ) : (
              <>
                <div className="ct-sort">
                  <select aria-label="Sort reports" value={order} onChange={(e) => sort(e.target.value as Col)}>
                    {Object.entries(columns).map(([k, n]) => (
                      <option key={k} value={k}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <button onClick={() => reverse(!desc)}>{desc ? "Descending" : "Ascending"}</button>
                </div>
                <table>
                  <thead>
                    <tr>
                      {(Object.keys(columns) as Col[]).map((k) => (
                        <th key={k} aria-sort={k !== order ? "none" : desc ? "descending" : "ascending"}>
                          <button
                            onClick={() => {
                              sort(k);
                              reverse(k === order ? !desc : false);
                            }}
                          >
                            {columns[k]} {order === k ? (desc ? "↓" : "↑") : "↕"}
                          </button>
                        </th>
                      ))}
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inlineWorkspace && !inCreateDialog && (creating || inlineCreator) && <tr className="ct-draft-row">
                      <td colSpan={Object.keys(columns).length + 1}>{entry}</td>
                    </tr>}
                    {visible.map((r) => (
                      <Fragment key={r.id + r.employee}>
                        <tr className="ct-report-row" onClick={event=>{
                          if (!(event.target as HTMLElement).closest("button,a")) select(aru && selected === r ? "" : r.id+r.employee);
                        }}>
                          {(Object.keys(columns) as Col[]).map((k) => (
                            <td key={k} data-label={columns[k]}>
                              {k === "at" ? (
                                <time dateTime={r.at + "+03:00"}>{r.at.slice(0, 16).replace("T", " ")}</time>
                              ) : k === "id" ? (
                                ref(r.id)
                              ) : k === "state" ? (
                                <span className={needsReview(r) ? "ct-pending" : "ct-status"}>{r.state}</span>
                              ) : (
                                cell(r, k) || "—"
                              )}
                            </td>
                          ))}
                          <td data-label="Action">
                            {reportEditable(r) && <button type="button" className="ct-open" aria-expanded={edit?.id===r.id && selected===r}
                              disabled={updateIncident.isPending}
                              onClick={()=>{setEditError(""); if(edit?.id===r.id && selected===r){void saveDescription(r);return;}
                                setEdit({id:r.id,original:r.facts!,text:r.facts!}); select(r.id+r.employee);}}>
                              {edit?.id===r.id && selected===r ? <><Lock size={14}/> Lock</> : <><Unlock size={14}/> Unlock</>}
                            </button>}
                            <button className="ct-open" aria-expanded={aru ? selected === r : undefined}
                              onClick={() => select(aru && selected === r ? "" : r.id + r.employee)}>
                              {canWrite && r.author && r.state === "Clarification requested"
                                ? "Reply"
                                : canAct(r) && canWrite
                                  ? "Review"
                                  : "View"}{" "}
                              →
                            </button>
                          </td>
                        </tr>
                        {aru && selected === r && <tr className="ct-report-details-row">
                          <td colSpan={Object.keys(columns).length + 1}>
                            {edit?.id===r.id && reportEditable(r) ? <form className="ct-bar wide" onSubmit={event=>{event.preventDefault();void saveDescription(r);}}>
                              <label className="w-full">Incident description
                                <textarea className="block w-full rounded border bg-background px-2 py-1" required maxLength={4000}
                                  value={edit.text} onChange={event=>setEdit({...edit,text:event.target.value})}/>
                              </label>
                              <button type="submit" className="ct-main" disabled={!edit.text.trim()||updateIncident.isPending}><Lock size={14}/> Save & lock</button>
                              <button type="button" disabled={updateIncident.isPending} onClick={()=>{setEdit(undefined);setEditError("");}}>Cancel</button>
                              {editError&&<p role="alert">{editError}</p>}
                            </form> : <Review r={r} site={site} canWrite={canWrite} refresh={refresh} close={() => select("")} inline/>}
                          </td>
                        </tr>}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </>
        )}
      </section>
      {inCreateDialog && <Dialog open onOpenChange={open=>{if(!open){start(undefined);resetDraft(n=>n+1);setAt(localNow());}}}>
        <DialogContent className="max-h-[90dvh] max-w-4xl overflow-y-auto">
          <DialogHeader><DialogTitle>New incident</DialogTitle><DialogDescription>Record the incident and select the staff involved.</DialogDescription></DialogHeader>
          {entry}
        </DialogContent>
      </Dialog>}
      {!creating && view === "Journal" && legacy}
    </>
  );
}
