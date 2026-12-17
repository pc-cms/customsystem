import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {Button} from "@/components/ui/button";
import {StaffTable} from "./StaffTable";
import {PersonLabel} from "./PeopleList";
import { useState, useEffect, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Search, UserPlus, Mail, RefreshCw, FileDown, ChevronRight } from "lucide-react";
import { peopleRpc } from "../people/people-api";
import "./candidates.css";
const stages = [
  "New",
  "Reviewed",
  "First Response",
  "Interview Invited",
  "Interview Scheduled",
  "Waiting List",
  "Not Suitable",
  "Internship Started",
];
const titles = [
  "Casino Dealer",
  "Slot Attendant",
  "Floor Supervisor",
  "Bartender",
  "Waiter/Waitress",
  "Security Officer",
  "Housekeeping Staff",
];
const labels = {
  name: "Full name",
  phone: "Phone",
  email: "Email",
  whatsapp: "WhatsApp",
  city: "City",
  education: "Education",
  experience_years: "Experience (years)",
  employers: "Employers",
  languages: "Languages",
  summary: "Summary",
};
type Fields = Record<string, string>;
type Job = { stage: string; position: string };
type Source = Job & {
  id: string;
  source: string;
  received: string;
  observed: Fields;
  interview?: string;
  reply: string;
  docs: { id: string; kind: string }[];
};
type Person = { id: string; full_name: string; department: string; position: string };
type Row = {
  id: string;
  employee_id: string | null;
  ref: number;
  hrm_number?: number;
  legacy_sender?: boolean;
  name: string;
  email: string;
  phone: string;
  first: string;
  last: string;
  review: boolean;
  sources: number;
  jobs: Job[];
};
type Board = {
  write: boolean;
  rows: Row[];
  pending?: boolean;
  connected: boolean;
  failed: boolean;
  mailbox: string;
  last: string;
  since: string;
};
type Detail = Row & {
  revision: number;
  fields: Fields;
  applications: Source[];
  history: { at: string; action: string; note: string; stage: string; possible?: string[] }[];
};
const eat = (v: string) =>
  v
    ? new Date(v).toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Africa/Dar_es_Salaam",
      })
    : "—";
// Keep explicit proxies and self-hosted installations. Only city CMS uses the cloud gateway.
function inboxEndpoint(path: "ready" | "connect") {
  const base = import.meta.env.VITE_SUPABASE_URL;
  const cloud = /^https:\/\/[a-z0-9-]+\.casinosystem\.app$/.test(location.origin)
    && /^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(base || "");
  const fallback = cloud ? new URL("/functions/v1/recruitment/", base).href : "/recruitment/";
  const url = new URL(import.meta.env.VITE_RECRUIT_ORIGIN || fallback, location.origin);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
    throw Error("Invalid inbox configuration");
  url.pathname = url.pathname.replace(/\/?$/, "/") + path;
  return url;
}

async function ensureReady(site:string) {
  const response = await fetch(inboxEndpoint("ready"), {
    method: "POST", body: site, credentials: "omit", cache: "no-store",
    redirect: "error", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok || (await response.json()).ready !== true) throw Error();
}
function openGoogle(ticket:string) {
  const u = inboxEndpoint("connect");
  if (!/^[a-f0-9-]{36}$/.test(ticket)) throw Error();
  u.searchParams.set("ticket", ticket);
  location.assign(u.toString());
}

type InboxStatus = {connected:boolean; failed:boolean; last:string|null; pending:boolean};
export function CityInbox({site,city}:{site:string;city:string}) {
  const [status,setStatus] = useState<InboxStatus>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const alive = useRef(false);
  const rpc = <T,>(action:string) => peopleRpc<T>("cms_recruit_inbox",{p_casino:site,p_action:action});
  async function run(action:"Status"|"Connect"|"Disconnect") {
    if (busy) return;
    if (action==="Disconnect" && !confirm("Stop future imports for this casino? Existing candidates and CVs will be kept.")) return;
    setBusy(true); setError("");
    try {
      if (action==="Connect") {
        await ensureReady(site);
        if (!alive.current) return;
        const res = await rpc<{ticket:string}>("Connect");
        if (alive.current) openGoogle(res.ticket);
      } else {
        if (action==="Disconnect") await rpc("Disconnect");
        setStatus(await rpc<InboxStatus>("Status"));
      }
    } catch {
      if (action==="Status") setStatus(undefined);
      setError(action==="Connect" ? "Gmail setup is pending for this casino. Check the service and try again." : "Inbox unavailable. Check your city and Staff Master access.");
    } finally { setBusy(false); }
  }
  useEffect(()=>{ alive.current=true; void run("Status"); return ()=>{alive.current=false;}; },[site]);
  return <section className="recruit rc-city" aria-label="Recruitment inbox" aria-busy={busy}>
    <h1>{city} · HR inbox</h1>
    {status && <>
      <strong role="status">{status.pending ? "Waiting for the Arusha transfer" : status.failed ? "Sync interrupted" : status.connected ? "Gmail connected" : "Gmail disconnected"}</strong>
      <p>Only use the dedicated {city} HR account. Applications stay in {city}. Google access is read-only.</p>
      {status.last && <span>Last successful sync · {new Date(status.last).toLocaleString("en-GB",{timeZone:"Africa/Dar_es_Salaam"})} EAT</span>}
      {!status.pending && <button className={status.connected?"":"rc-primary"} disabled={busy}
        onClick={()=>void run(status.connected?"Disconnect":"Connect")}><Mail/>{status.connected?"Disconnect Gmail":"Connect Gmail"}</button>}
    </>}
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} onClick={()=>void run("Status")}><RefreshCw/>Check again</button>
  </section>;
}

const candidateColumns = {name:"Name",position:"Position",stage:"Status",phone:"Phone"};
const stageTone:Record<string,string>={"New":"info","Interview Invited":"warn","Interview Scheduled":"good","Waiting List":"warn","Not Suitable":"bad","Internship Started":"good"};

function ApplicationStatus({row,site,close,saved}:{row:Row;site:string;close:()=>void;saved:()=>Promise<void>}){
  const [profile,setProfile]=useState<Detail>();
  const [selection,choose]=useState(""),[next,pick]=useState("");
  const [error,fail]=useState(""),[busy,setBusy]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{
    let active=true;
    peopleRpc<Detail>("cms_candidates",{p_casino:site,p_action:"Profile",p_data:{id:row.id}}).then(p=>{
      if(!active)return;
      if(p.id!==row.id||!p.applications?.length||!Number.isInteger(p.revision))throw Error();
      setProfile(p);
      if(p.applications.length===1)choose(p.applications[0].id);
    }).catch(()=>{if(active)fail("Unable to load applications. Close and refresh the list.")});
    return ()=>{active=false};
  },[row.id,site]);
  const job=profile?.applications.find(j=>j.id===selection);
  async function submit(){
    if(!profile||!job||!next||next===job.stage||lock.current||error)return;
    lock.current=true;setBusy(true);
    try{
      await peopleRpc("cms_candidates",{p_casino:site,p_action:"Application",p_data:{
        id:row.id,revision:profile.revision,application:job.id,position:job.position,stage:next
      }});
      await saved();
    }catch{
      fail("Status could not be confirmed. Close and refresh before trying again.");
    }finally{lock.current=false;setBusy(false)}
  }
  return <Dialog open onOpenChange={v=>{if(!v&&!lock.current)close()}}>
    <DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>Change status</DialogTitle>
        <DialogDescription>{row.name||"Unverified"} · #{row.ref}</DialogDescription>
      </DialogHeader>
      {error?<p role="alert">{error}</p>:!profile?<p role="status">Loading applications…</p>:<>
        <label className="grid gap-1 text-sm">Application
          <select className="h-10 w-full min-w-0 px-2 bg-background border rounded-md" value={selection}
            onChange={e=>{choose(e.target.value);pick("")}} disabled={busy||profile.applications.length===1}>
            {!selection&&<option value="">Select application</option>}
            {profile.applications.map((j,i)=><option key={j.id} value={j.id}>{i+1}. {j.position} · {eat(j.received)} EAT · {j.stage}</option>)}
          </select>
        </label>
        {job&&<label className="grid gap-1 text-sm">Status
          <select className="h-10 px-2 bg-background border rounded-md" disabled={busy} value={next||job.stage} onChange={e=>pick(e.target.value)}>
            {stages.map(s=><option key={s}>{s}</option>)}
          </select></label>}
      </>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>
        <Button onClick={()=>void submit()} disabled={!!error||busy||!job||!next||next===job.stage}>{busy?"Saving…":"Save status"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

export function Candidates({
  site,
  employees,
  canEdit,
}: {
  site: string;
  employees: Person[];
  canEdit: boolean;
}) {
  const [url, go] = useSearchParams(),
    id = url.get("candidate") || "";
  const [board, set] = useState<Board>(),
    [detail, show] = useState<Detail>(),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const [search, find] = useState(""),
    [position, pick] = useState(""),
    [stage, filter] = useState(""),
    [only, review] = useState(false);
  const [target,setTarget]=useState<Row>();
  const [sort, order] = useState<keyof typeof candidateColumns|"last">("last"),
    [desc, reverse] = useState(true),
    [mail, settings] = useState(false);
  const [available, setAvailable] = useState<boolean>();
  const request = useRef(crypto.randomUUID()),
    seq = useRef(0),
    lock = useRef(false);
  const rpc = <T,>(a: string, d: object = {}) =>
    peopleRpc<T>("cms_candidates", { p_casino: site, p_action: a, p_data: d });
  const open = (target = "") => go({ view: "candidates", ...(target ? { candidate: target } : {}) });
  async function load() {
    const n = ++seq.current;
    warn("");
    try {
      const enabled = await rpc<boolean>("enabled");
      if (n !== seq.current) return;
      setAvailable(enabled);
      if (!enabled) {
        set(undefined);
        show(undefined);
        return;
      }
      const b = await rpc<Board>("List"),
        p = id && id !== "new" ? await rpc<Detail>("Profile", { id }) : undefined;
      if (n === seq.current) {
        set(b);
        show(p);
      }
    } catch {
      if (n === seq.current) {
        set(undefined);
        show(undefined);
        warn("Candidates unavailable. Check this location and your HR access.");
      }
    }
  }
  useEffect(() => {
    show(undefined);
    setTarget(undefined);
    settings(false);
    setMailError(false);
    request.current = crypto.randomUUID();
    void load();
    return () => {
      seq.current++;
    };
  }, [id, site]);
  const write = canEdit && board?.write;
  const [mailError, setMailError] = useState(false);
  async function act(action: string, extra: object = {}) {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    warn("");
    try {
      if (action === "Connect") {
        if (!write || board?.connected) return;
        setMailError(false);
        // Creating a ticket rotates credentials. Never do that against an unavailable worker.
        try {
          await ensureReady(site);
        } catch {
          setMailError(true);
          return;
        }
      }
      const res = await rpc<{ id: string; kind: string; data: string; size: number; ticket: string }>(
        action,
        {
          id,
          revision: detail?.revision,
          ...extra,
        },
      );
      if (action === "Connect") {
        openGoogle(res.ticket);
        return;
      }
      if (action === "Download") {
        if (!Number.isInteger(res.size) || res.size < 1 || res.size > 33554432) throw Error();
        const buffer = new Uint8Array(res.size);
        for (let offset = 0; offset < res.size; offset += 393216) {
          const part = offset === 0 ? res : await rpc<typeof res>("Download", { id, ...extra, offset });
          const bytes = Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0));
          if (
            part.kind !== res.kind ||
            part.size !== res.size ||
            bytes.length !== Math.min(393216, res.size - offset)
          )
            throw Error();
          buffer.set(bytes, offset);
        }
        const obj = URL.createObjectURL(new Blob([buffer], { type: "application/octet-stream" }));
        const a = document.createElement("a");
        a.href = obj;
        a.download = "CV-" + detail?.ref + "." + res.kind;
        a.click();
        setTimeout(() => URL.revokeObjectURL(obj), 10000);
        return;
      }
      if (action === "New") {
        open(res.id);
        return;
      }
      await load();
    } catch {
      warn("Could not save or open. Check the details and refresh before retrying.");
    } finally {
      wait(false);
      lock.current = false;
    }
  }
  const positions = [
    ...new Set([...(board?.rows ?? []).flatMap((r) => r.jobs.map((j) => j.position)), ...titles]),
  ].sort();
  const columns = ["name","position","stage","phone","last"];
  const match = (r: Row) =>
    r.jobs.find((j) => (!position || j.position === position) && (!stage || j.stage === stage))!;
  const key = (r: Row, col: string) =>
    String(
      [r.name, match(r).position, match(r).stage, r.phone, r.last][columns.indexOf(col)] || "",
    );
  const rows = (board?.rows || [])
    .filter(
      (r) =>
        (!only || r.review) &&
        r.jobs.some((j) => (!position || j.position === position) && (!stage || j.stage === stage)) &&
        [r.name, r.phone, r.email, r.ref, r.hrm_number || "", ...r.jobs.map((j) => j.position)]
          .join(" ")
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => {
      const x = key(a, sort),
        y = key(b, sort);
      return (
        (!x || !y
          ? Number(!x) - Number(!y)
          : x.localeCompare(y, "en", { numeric: true }) * (desc ? -1 : 1)) || a.ref - b.ref
      );
    });
  const p = detail?.id === id ? detail : undefined;
  const fields = (names: string[]) =>
    names.map((k) => (
      <label key={k}>
        {labels[k as keyof typeof labels]}
        <input
          defaultValue={p?.fields[k] || ""}
          name={k}
          required={k === "name"}
          maxLength={6000}
          type={k === "email" ? "email" : "text"}
        />
      </label>
    ));
  if (available === false && !error) {
    return (
      <section className="recruit">
        <h1>Candidates</h1>
        <p role="status">Recruitment is not available for this location or account.</p>
        <p>Ask the administrator to verify the city recruitment inbox and your HR access.</p>
        <div className="rc-line">
          <Link to="/staff/master">Employee List</Link>
          <button onClick={() => void load()}><RefreshCw /> Check again</button>
        </div>
      </section>
    );
  }
  const candidate = p || id === "new";
  return (
    <section className={!id&&board?"grid gap-3 min-w-0":"recruit"}>
      <div className={!id && board ? "sr-only" : "rc-line"}>
        {id && (
          <button disabled={busy} onClick={() => open()}>
            <ArrowLeft />
            All candidates
          </button>
        )}
        <h1>{id === "new" ? "New candidate" : p ? p.fields.name || "Verify candidate" : "Candidates"}</h1>
        {(id || !board) && (
        <button aria-label="Refresh candidates" disabled={busy} onClick={load}>
          <RefreshCw />
        </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!error && !board && <p>Loading…</p>}
      {!id && board && mail && (
        <section className="recruit" id="candidate-inbox" aria-label="Recruitment inbox">
            <div className="rc-line rc-section">
              <div className="rc-mail-info">
                <strong>{board.mailbox}</strong>
                <span>Read-only · Applications since {eat(board.since)} EAT</span>
                {board.connected && <span role="status">{board.failed ? "Sync interrupted" : board.last
                  ? "Last completed " + eat(board.last) + " EAT" : "Waiting for first sync"}</span>}
                {!board.connected && !write && <span>Ask a location HR editor to connect this inbox.</span>}
                {mailError && <span role="alert">Gmail setup is pending for this location. You can still add candidates manually.</span>}
              </div>
              {board.pending ? <span>Gmail starts after the Arusha transfer.</span> : write && (board.connected ? (
                <button disabled={busy} onClick={() => {
                  if (confirm("Stop future imports? Existing candidates and CVs will be kept.")) void act("Disconnect");
                }}>Disconnect Gmail</button>
              ) : (
                <button className="rc-primary" disabled={busy} onClick={() => void act("Connect")}>
                  {busy ? "Checking…" : "Continue with Google"}
                </button>
              ))}
            </div>
        </section>
      )}
      <datalist id="rc-options">
        {positions.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </datalist>
      {board && !id && (
        <section className="hr-dir staff-list candidate-list">
          <div className="recruit"><div className="rc-line hr-toolbar">
            <label className="rc-find">
              <Search />
              <input
                aria-label="Find candidate"
                type="search" placeholder="Search name, phone or position"
                value={search}
                onChange={(e) => find(e.target.value)}
              />
            </label>
            <select aria-label="Position" value={position} onChange={(e) => pick(e.target.value)}>
              <option value="">All positions</option>
              {positions.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <select aria-label="Status" value={stage} onChange={(e) => filter(e.target.value)}>
              <option value="">All statuses</option>
              {stages.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button aria-pressed={only} onClick={() => review(!only)}>
              Needs review · {board.rows.filter((r) => r.review).length}
            </button>
            {(only || search || stage || position) && (
              <button
                onClick={() => {
                  review(false);
                  find("");
                  pick("");
                  filter("");
                }}
              >
                Reset
              </button>
            )}
            <span role="status" className="rc-push">
              {rows.length} of {board.rows.length}
            </span>
            <button aria-expanded={mail} aria-controls="candidate-inbox"
              onClick={() => { settings(!mail); setMailError(false); }}>
              <Mail />
              {board.pending ? "HR inbox" : board.failed ? "Check sync" : board.connected ? "Gmail connected" : write ? "Connect Gmail" : "City inbox"}
            </button>
            {write && (
              <button className="rc-primary" onClick={() => open("new")}>
                <UserPlus />
                Add candidate
              </button>
            )}
        <button aria-label="Refresh candidates" disabled={busy} onClick={load}>
          <RefreshCw />
        </button>
          </div>
          </div>
          <StaffTable label="Candidates" columns={candidateColumns} extraSort={{key:"last",label:"Last contact"}} sort={sort} desc={desc} action
            order={(k,d)=>{order(k);reverse(d)}} empty={rows.length?undefined:"No candidates match this view."}>
            {rows.map(r=>{
              const job=match(r);
              return <tr key={r.id}>
                <td><div className="hr-name">
                  <button onClick={()=>open(r.id)}>
                    {r.name?<PersonLabel id={r.id} name={r.name}/>:<span className="people-avatar"><span aria-hidden="true" className="people-letter">?</span><span>Unverified #{r.ref}</span></span>}
                    {r.name&&<small className="text-muted-foreground">#{r.ref}</small>}
                    <ChevronRight aria-hidden className="ml-auto"/>
                  </button>
                </div>
                  {(r.review||r.employee_id||r.hrm_number)&&<div className="candidate-flags flex gap-1 flex-wrap pl-9 text-xs text-muted-foreground">
                    {r.review&&<span className="hr-tag" data-tone="warn">Review</span>}
                    {r.employee_id&&<span>Staff linked</span>}
                    {r.hrm_number&&<span>HRM #{r.hrm_number}</span>}
                  </div>}
                </td>
                <td data-field="Position">{job.position}
                  {r.jobs.length>1&&<small className="ml-1 text-muted-foreground">+{r.jobs.length-1}</small>}
                </td>
                <td className="hr-status"><span className="hr-tag" data-tone={stageTone[job.stage]}>{job.stage}</span></td>
                <td data-field="Phone" className="tabular-nums">{r.phone||"—"}</td>
                <td className="staff-actions"><div className="flex items-center flex-wrap gap-1">
                  <Button className={write?"open-candidate":""} size="sm" variant="ghost" onClick={()=>open(r.id)}>Open</Button>
                  {write&&<Button variant="outline" size="sm" onClick={()=>setTarget(r)}>Change status</Button>}
                </div></td>
              </tr>
            })}
          </StaffTable>
          {write&&target&&<ApplicationStatus key={site+target.id} site={site} row={target} close={()=>setTarget(undefined)}
            saved={async()=>{setTarget(undefined);await load()}}/>}
        </section>
      )}
      {candidate && board && (
        <div className="rc-grid" key={id}>
          <div className="rc-section">
            <h2>Contact & experience</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const obj = Object.fromEntries(new FormData(e.currentTarget));
                const { vacancy, ...fields } = obj;
                void act(p ? "Verify" : "New", {
                  fields,
                  positions: vacancy ? [vacancy] : [],
                  key: request.current,
                });
              }}
            >
              {p?.hrm_number && (
                <small>
                  Arusha HRM #{p.hrm_number}
                  {p.legacy_sender && " · Original email came from sender. Verify contact."}
                </small>
              )}
              <fieldset className="rc-fields" disabled={!write || busy}>
                {fields(["name", "phone", "email", "city"])}
                {p && (
                  <details className="rc-more">
                    <summary>Experience & other details</summary>
                    <div className="rc-fields">
                      {fields([
                        "whatsapp",
                        "education",
                        "experience_years",
                        "employers",
                        "languages",
                        "summary",
                      ])}
                    </div>
                  </details>
                )}
                {!p && (
                  <label>
                    Position
                    <input name="vacancy" required list="rc-options" maxLength={100} />
                  </label>
                )}
                {write && <button className="rc-primary">{p ? "Save & verify" : "Create profile"}</button>}
              </fieldset>
            </form>
            {p && (
              <>
                <h2>Staff Master</h2>
                {p.employee_id ? (
                  <div className="rc-line">
                    <Link to={"/staff/master?profile=" + p.employee_id}>Open employee →</Link>
                    {write && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (confirm("Remove this link? Both records will be kept.")) void act("Unlink");
                        }}
                      >
                        Unlink
                      </button>
                    )}
                  </div>
                ) : p.review ? (
                  <p>Verify the details before linking an employee.</p>
                ) : (
                  write && (
                    <>
                      <form
                        className="rc-line"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const employee = String(new FormData(e.currentTarget).get("employee"));
                          if (
                            confirm(
                              "Link to " +
                                employees.find((x) => x.id === employee)?.full_name +
                                " in Staff Master?",
                            )
                          )
                            void act("Link", { employee });
                        }}
                      >
                        <select aria-label="Local employee" name="employee" required>
                          <option value="">Select existing employee</option>
                          {employees.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.full_name} · {e.department} · {e.position}
                            </option>
                          ))}
                        </select>
                        <button disabled={busy}>Link employee</button>
                      </form>
                      <Link to="/staff/master?view=sheet&focus=new">Open new employee form →</Link>
                    </>
                  )
                )}
              </>
            )}
          </div>
          {p && (
            <section>
              <h2>Applications · {p.applications.length}</h2>
              {p.applications.map((j) => (
                <article className="rc-section" key={j.id}>
                  <small>
                    {j.source} · {eat(j.received)} EAT
                  </small>
                  <form
                    className="rc-line"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act("Application", {
                        application: j.id,
                        ...Object.fromEntries(new FormData(e.currentTarget)),
                      });
                    }}
                  >
                    <input
                      aria-label="Applied position"
                      name="position"
                      required
                      list="rc-options"
                      defaultValue={j.position}
                      disabled={!write}
                      maxLength={100}
                    />
                    <select
                      aria-label="Application stage"
                      name="stage"
                      defaultValue={j.stage}
                      disabled={!write}
                    >
                      {stages.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                    {write && <button disabled={busy}>Save stage</button>}
                  </form>
                  {j.interview && <p>Interview · {eat(j.interview)} EAT</p>}
                  {j.reply && <p>Sender · {j.reply}</p>}
                  <div className="rc-line">
                    {j.docs.map((d, i) => (
                      <button key={d.id} disabled={busy} onClick={() => act("Download", { doc: d.id })}>
                        <FileDown />
                        CV {i + 1} · {d.kind}
                      </button>
                    ))}
                    <details>
                      <summary>Original fields</summary>
                      {Object.entries(j.observed).map(([k, v]) => (
                        <p key={k}>
                          {k} · {v}
                        </p>
                      ))}
                    </details>
                  </div>
                </article>
              ))}
              <h2>Notes & history</h2>
              {write && (
                <form
                  key={p.revision}
                  className="rc-line"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act("Note", { note: new FormData(e.currentTarget).get("note") });
                  }}
                >
                  <input
                    name="note"
                    aria-label="Note"
                    required
                    maxLength={2000}
                    placeholder="Interview or follow-up note"
                  />
                  <button disabled={busy}>Add note</button>
                </form>
              )}
              {p.history.map((e, i) => (
                <p key={i}>
                  <small>{eat(e.at)} EAT</small> · {e.action} {e.note || e.stage}
                  {e.possible?.map((k) => (
                    <button key={k} onClick={() => open(k)}>
                      Compare possible duplicate →
                    </button>
                  ))}
                </p>
              ))}
            </section>
          )}
        </div>
      )}
    </section>
  );
}
