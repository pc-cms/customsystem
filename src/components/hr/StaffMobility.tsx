import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, Search } from "lucide-react";
import { invalidateEmployeeCaches } from "@/lib/invalidate-employees";
import { peopleRpc } from "../people/people-api";
import "./candidates.css";
const rpc = <T,>(site: string, action: string, data: object = {}) =>
  peopleRpc<T>("cms_staff_mobility", { p_casino: site, p_action: action, p_data: data });
const columns = {
  name: "Employee",
  number: "Employee No.",
  site: "Last casino",
  department: "Department",
  position: "Position",
  left: "Left on",
};
type Key = keyof typeof columns;
type Previous = Record<Key, string | null>;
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
  const [rows, setRows] = useState<Previous[]>(),
    [failed, fail] = useState(false);
  const [q, setQ] = useState(""),
    [branch, pick] = useState(""),
    [by, sort] = useState<Key>("left"),
    [desc, reverse] = useState(true);
  useEffect(() => {
    let alive = true;
    rpc<Previous[]>(site, "Former")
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
  const matches = rows
    .filter(
      (r) =>
        (!branch || r.site === branch) &&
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
  const keys = Object.keys(columns) as Key[];
  const order = (k: Key) => {
    reverse(k === by ? !desc : k === "left");
    sort(k);
  };
  return (
    <section className="recruit">
      <div className="rc-line hr-toolbar">
        <label className="rc-find">
          <Search />
          <input
            type="search"
            placeholder="Search name, employee no. or department"
            aria-label="Search former employees"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <select aria-label="Last casino" value={branch} onChange={(e) => pick(e.target.value)}>
          <option value="">All casinos</option>
          {[...new Set(rows.map((r) => r.site))].sort().map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
        {(branch || q) && (
          <button
            onClick={() => {
              pick("");
              setQ("");
            }}
          >
            Reset
          </button>
        )}
        <small>{matches.length} former employees</small>
      </div>
      <div className="rc-sort">
        <select aria-label="Sort by" value={by} onChange={(e) => order(e.target.value as Key)}>
          {keys.map((k) => (
            <option key={k} value={k}>
              {columns[k]}
            </option>
          ))}
        </select>
        <button onClick={() => reverse(!desc)}>{desc ? "Descending ↓" : "Ascending ↑"}</button>
      </div>
      {matches.length ? (
        <table aria-label="Former employees">
          <thead>
            <tr>
              {keys.map((k) => (
                <th key={k} aria-sort={by === k ? (desc ? "descending" : "ascending") : "none"}>
                  <button onClick={() => order(k)}>
                    {columns[k]} {by === k ? (desc ? "↓" : "↑") : "↕"}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matches.map((r, i) => (
              <tr key={i}>
                {keys.map((k) => (
                  <td key={k} className="break-words">
                    {k === "name" ? (
                      <strong>{r.name}</strong>
                    ) : (
                      <>
                        <small className="md:hidden">{columns[k]} · </small>
                        {k === "left" ? date(r.left) : r[k] || "—"}
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>No former employees match this search.</p>
      )}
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
export function AssignmentHistory({ site, employee }: { site: string; employee: string }) {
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
  if (!info.destinations.length && !info.moves.length) return null;
  return (
    <section className="recruit mb-3">
      {!open && (
        <div className="relative min-h-[44px]">
          {current && !!info.destinations.length && (
            <button
              className={info.moves.length ? "absolute top-0 right-0" : ""}
              onClick={() => toggle(true)}
            >
              <ArrowRightLeft />
              Transfer
            </button>
          )}
          {info.moves.length > 0 && (
            <details>
              <summary className="cursor-pointer font-semibold min-h-[44px] pt-3 pr-28">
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
        </div>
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
    </section>
  );
}
