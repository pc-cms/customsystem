import {useListValue} from "@/components/hr/list-memory";
import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft } from "lucide-react";
import { invalidateEmployeeCaches } from "@/lib/invalidate-employees";
import { peopleRpc } from "../people/people-api";
import "./candidates.css";
import "./employee-profile.css";
import { PersonLabel } from "./PeopleList";
import { StaffSearch, StaffTable } from "./StaffTable";
import { Button } from "@/components/ui/button";
const rpc = <T,>(site: string, action: string, data: object = {}) =>
  peopleRpc<T>("cms_staff_mobility", { p_casino: site, p_action: action, p_data: data });
const columns = {
  name: "Employee",
  department: "Department",
  position: "Position",
  site: "Last casino",
  left: "Left on",
};
type Key = keyof typeof columns;
type Previous = Record<Key | "number", string | null> & {profile?:string|null};
const date = (d: string | null) =>
  d
    ? new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";
export function FormerEmployees({ site }: { site: string }) {
  const [params, setParams] = useSearchParams();
  const profileId = params.get("profile");
  const [rows, setRows] = useState<Previous[]>(),
    [failed, fail] = useState(false);
  const [q, setQ] = useListValue("former.q", ""),
    [branch, pick] = useListValue("former.branch", ""),
    [department, choose] = useListValue("former.department", ""),
    [by, sort] = useListValue<Key>("former.by", "left"),
    [desc, reverse] = useListValue("former.desc", true);
  useEffect(() => {
    let alive = true;
    setRows(undefined); fail(false);
    peopleRpc<Previous[]>("cms_former_staff",{p_casino:site}).catch(error=>{
      if (/could not find the function/i.test(error.message)) return rpc<Previous[]>(site,"Former");
      throw error;
    })
      .then((x) => {
        if (alive) setRows(x);
      })
      .catch(() => {
        if (alive) fail(true);
      });
    return () => {
      alive = false;
    };
  }, [site]);
  if (failed)
    return <p role="alert">Former employees unavailable. Check HR permissions and location settings.</p>;
  if (!rows) return <p>Loading former employees…</p>;
  const profile = profileId && rows.find(row=>row.profile === profileId);
  if (profileId) {
    const back = new URLSearchParams(params);
    back.delete("profile");
    return <section className="ep">
      <Button asChild variant="outline" size="compact"><Link to={"?"+back}>Former employees</Link></Button>
      {profile ? <>
        <div className="ep-person">
          <span className="ep-face" aria-hidden="true">{(profile.name||"?").split(" ").slice(0,2).map(part=>part[0]).join("")}</span>
          <div><h1>{profile.name}</h1><p>{[profile.position,profile.department,profile.site].filter(Boolean).join(" · ")}</p></div>
          <span className="ep-tag">Former employee</span>
        </div>
        <section className="ep-panel">
          <header><h2>Employment</h2></header>
          <div className="ep-line"><span>Employee No.</span><b>{profile.number||"—"}</b></div>
          <div className="ep-line"><span>Last casino</span><b>{profile.site||"—"}</b></div>
          <div className="ep-line"><span>Department</span><b>{profile.department||"—"}</b></div>
          <div className="ep-line"><span>Position</span><b>{profile.position||"—"}</b></div>
          <div className="ep-line"><span>Left on</span><b>{date(profile.left)}</b></div>
        </section>
      </> : <p role="status">Former employee profile unavailable at this location.</p>}
    </section>;
  }
  const matches = rows
    .filter(
      (r) =>
        (!branch || r.site === branch) && (!department || r.department === department) &&
        Object.values(r).join(" ").toLowerCase().includes(q.trim().toLowerCase()),
    )
    .sort((a, b) => {
      const x = a[by],
        y = b[by];
      return x && y
        ? x.localeCompare(y, undefined, { numeric: true }) * (desc ? -1 : 1) ||
            String(a.name).localeCompare(String(b.name))
        : Number(!x) - Number(!y);
    });
  return (
    <section className="hr-dir staff-list">
      <div className="hr-tools hr-toolbar">
        <StaffSearch value={q} change={setQ} label="Search former employees" hint="Search staff or employee no."/>
        <select aria-label="Department" value={department} onChange={e=>choose(e.target.value)}>
          <option value="">All departments</option>
          {[...new Set(rows.map(r=>r.department).filter(Boolean))].sort().map(d=><option key={d}>{d}</option>)}
        </select>
        <select aria-label="Last casino" value={branch} onChange={e=>pick(e.target.value)}>
          <option value="">All casinos</option>
          {[...new Set(rows.map(r=>r.site).filter(Boolean))].sort().map(b=><option key={b}>{b}</option>)}
        </select>
        {(branch||department||q)&&<Button variant="ghost" size="compact" onClick={()=>{pick("");choose("");setQ("")}}>Reset</Button>}
        <small className="ml-auto text-muted-foreground">{matches.length} of {rows.length} former employees</small>
      </div>
      <StaffTable label="Former employees" columns={columns} sort={by} desc={desc}
        order={(k,d)=>{sort(k);reverse(d)}} empty={matches.length?undefined:"No former employees match this search."}>
        {matches.map((r,i)=><tr key={r.profile || r.site+":"+r.number+":"+i} className={r.profile?"former-profile-row":undefined}
          onClick={r.profile ? event=>{
            if ((event.target as HTMLElement).closest("a,button")) return;
            const next=new URLSearchParams(params);next.set("profile",r.profile!);setParams(next);
          } : undefined}>
          <td><div className="hr-name">{r.profile ?
            <Link to={"?"+new URLSearchParams({...Object.fromEntries(params),profile:r.profile})}>
              <PersonLabel id={r.profile} name={r.name||"—"}/>
            </Link> : <PersonLabel id={String(i)} name={r.name||"—"}/>}
            {r.number&&<small className="text-muted-foreground">{r.number}</small>}</div></td>
          <td data-field="Department">{r.department||"—"}</td>
          <td data-field="Position">{r.position||"—"}</td>
          <td data-field="Last casino">{r.site||"—"}</td>
          <td className="hr-contract" data-field="Left on"><div><time dateTime={r.left||undefined}>{date(r.left)}</time>
            <span className="hr-tag">Former</span></div></td>
        </tr>)}
      </StaffTable>
    </section>
  );
}
const validPay = (s: string) =>
  /^(0|[1-9][0-9]{0,18})$/.test(s) && (s.length < 19 || s <= "9223372036854775807");
const cash = (s: string) => "TZS " + s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
type Info = {
  current?: { position: string; department: string; salary: string; jobs: Record<string, string> } | null;
  version: string;
  name: string;
  destinations: { id: string; name: string; returning: boolean }[];
  moves: {
    step: number;
    time: string;
    next_position: string;
    next_department: string;
    from: string;
    to: string;
    day: string;
    position: string;
    department: string;
    start: string | null;
  }[];
};
export function AssignmentHistory({ site, employee, actionsHost, showMoves }: {
  site: string; employee: string; actionsHost: HTMLElement | null; showMoves: boolean;
}) {
  const [info, set] = useState<Info>(),
    [open, toggle] = useState(false),
    [busy, wait] = useState(false),
    [destination, pick] = useState(""),
    [error, warn] = useState("");
  const [position, chooseJob] = useState(""),
    [pay, choosePay] = useState<string | null>(null);
  const [shown, show] = useState(10);
  const [request] = useState(() => crypto.randomUUID());
  const go = useNavigate(),
    qc = useQueryClient();
  useEffect(() => {
    let alive = true;
    rpc<Info>(site, "History", { employee })
      .then((x) => {
        if (alive) set(x);
      })
      .catch(() => {
        if (alive) warn("Branch history unavailable");
      });
    return () => {
      alive = false;
    };
  }, [site, employee]);
  if (!info) return error ? <small>{error}</small> : null;
  const target = info.destinations.find((x) => x.id === destination);
  const current = info.current;
  const salary = pay ?? current?.salary ?? "";
  const valid = validPay(salary);
  const changeJob =
    !!position && (position !== current?.position || current?.jobs[position] !== current?.department);
  const changePay = salary !== current?.salary;
  const resetTerms = () => {
    chooseJob("");
    choosePay(null);
    warn("");
  };
  const move = async () => {
    if (!target || !current || !valid || busy) return;
    const terms = { ...(changeJob ? { position } : {}), ...(changePay ? { salary } : {}) };
    wait(true);
    warn("");
    try {
      await rpc(site, "Move", { employee, version: info.version, to: target.id, request, terms });
      invalidateEmployeeCaches(qc);
      await qc.invalidateQueries({ queryKey: ["employees"] });
      go("/staff/master", { replace: true });
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      warn(
        /^(Review |Close |Revoke |Refresh |Destination unavailable)/.test(message)
          ? message
          : "Transfer not confirmed. Refresh before retrying.",
      );
    } finally {
      wait(false);
    }
  };

  const showHistory = showMoves && info.moves.length > 0 && !open;
  return (
    <>
      {actionsHost && current && info.destinations.length > 0 && createPortal(
        <Button type="button" variant="outline" size="compact" disabled={open} onClick={() => toggle(true)}>
          <ArrowRightLeft/>Transfer
        </Button>,
        actionsHost,
      )}
      {(showHistory || open && current) && <section className="recruit ep-mobility">
          {showHistory && (
            <details>
              <summary className="cursor-pointer font-semibold">
                Branch history · {info.moves.length}
              </summary>
              {info.moves.slice(0, shown).map((m) => (
                <p
                  key={m.step}
                  className="grid items-center gap-x-3 border-t py-2 break-words md:grid-cols-[216px_minmax(0,1fr)_minmax(0,1fr)]"
                >
                  <small>
                    #{m.step} · {date(m.day)} · {m.time} EAT
                  </small>
                  <strong>
                    {m.from} → {m.to}
                  </strong>
                  <span>
                    {m.department} · {m.position || "Unassigned"}
                    {(m.next_position !== m.position || m.next_department !== m.department) && (
                      <>
                        {" "}
                        → {m.next_department} · {m.next_position || "Unassigned"}
                      </>
                    )}
                  </span>
                </p>
              ))}
              {shown < info.moves.length && (
                <button onClick={() => show((n) => n + 10)}>
                  Show earlier transfers · {info.moves.length - shown}
                </button>
              )}
            </details>
          )}
      {open && current && (
        <form
          className="rc-section grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void move();
          }}
        >
          <div className="rc-line">
            <strong>Transfer · {info.name}</strong>
            <small>Effective immediately</small>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="grid gap-1">
              Destination casino
              <select
                aria-label="Destination casino"
                required
                disabled={busy}
                value={destination}
                onChange={(e) => {
                  pick(e.target.value);
                  resetTerms();
                }}
              >
                <option value="">Choose casino</option>
                {info.destinations.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                    {d.returning ? " · Return" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              Position
              <select
                aria-label="Position"
                disabled={busy || !target}
                value={position}
                onChange={(e) => {
                  chooseJob(e.target.value);
                  warn("");
                }}
              >
                <option value="">
                  Keep · {current.department} · {current.position || "Unassigned"}
                </option>
                {[...new Set(Object.values(current.jobs))].sort().map((dept) => {
                  const options = Object.keys(current.jobs)
                    .filter(
                      (k) =>
                        current.jobs[k] === dept &&
                        (k !== current.position || dept !== current.department),
                    )
                    .sort();
                  return options.length ? (
                    <optgroup key={dept} label={dept}>
                      {options.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </select>
            </label>
            <label className="grid gap-1">
              Basic salary · TZS
              <input
                aria-label="Basic salary"
                inputMode="numeric"
                disabled={busy || !target}
                required
                autoComplete="off"
                aria-invalid={!valid}
                value={salary}
                onChange={(e) => {
                  choosePay(e.target.value);
                  warn("");
                }}
              />
            </label>
          </div>
          {target && (
            <div className="grid gap-1" aria-live="polite">
              <strong>
                {target.name} · {changeJob ? current.jobs[position] : current.department} ·{" "}
                {changeJob ? position : current.position || "Unassigned"}{" "}
                {valid ? "· " + cash(salary) : ""}
              </strong>
              {!valid && <p role="alert">Enter a whole TZS amount of zero or more, using digits only.</p>}
              {changeJob || changePay ? (
                <small>
                  Previously · {current.department} · {current.position || "Unassigned"} ·{" "}
                  {cash(current.salary)}
                </small>
              ) : (
                <small>Position and basic salary unchanged</small>
              )}
            </div>
          )}
          <div className="rc-line">
            <button type="submit" disabled={!target || !valid || busy} className="rc-primary">
              {busy ? "Transferring…" : "Confirm transfer"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                toggle(false);
                pick("");
                resetTerms();
              }}
            >
              Cancel
            </button>
            {(changeJob || changePay) && (
              <button type="button" disabled={busy} onClick={resetTerms}>
                Keep current terms
              </button>
            )}
          </div>
          <small>Previous records stay at the original casino. Cards and access do not transfer.</small>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      </section>}
    </>
  );
}
