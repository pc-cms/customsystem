import { useEffect, useRef, useState } from "react";
import { peopleRpc, eat } from "./people-api";
type Plan = { plan_key: string; employee_id: string; full_name: string; department: string; shift_code: string; plan_date: string; starts_at: string | null; ends_at: string | null };
type Presence = { employee_id: string; full_name: string; department: string; state: "inside" | "away"; last_event_at: string; effective_last_event_at: string|null; last_recorded_at:string; has_unknown_times:boolean; review_required: boolean; planned: boolean };
type Board = { date: string; observed_at: string; plans: Plan[]; presence: Presence[] };
type Action = "start" | "temporary_exit" | "return" | "end";
const ACTIONS: Record<Action,string> = { start: "Start shift / check-in", temporary_exit: "Temporary exit", return: "Return / check-in", end: "End shift / check-out" };
const inputClass = "border rounded-md bg-background px-3 py-2";
export function StaffPresencePanel({ casinoId }: { casinoId: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uid, setUid] = useState("");
  const [station, setStation] = useState("");
  useEffect(() => {
    try { setStation(localStorage.getItem("cms.staff.station." + casinoId) || ""); }
    catch { setStation(""); }
  }, [casinoId]);
  const [action, setAction] = useState<Action>("start");
  const [plan, setPlan] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const request = useRef<{ fingerprint: string; id: string } | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      const serial = ++generation.current;
      try {
        const next = await peopleRpc<Board>("cms_staff_board_v2", { p_casino: casinoId });
        if (live && serial === generation.current) { setBoard(next); setError(""); }
      } catch (e) { if (live && serial === generation.current) { setBoard(null); setError((e as Error).message); } }
    };
    void refresh();
    const timer = setInterval(refresh, 15000);
    // This is a monotonic request counter, not a DOM ref; cleanup invalidates pending responses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { live = false; clearInterval(timer); generation.current++; };
  }, [casinoId]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current || !uid.trim() || !station.trim()) return;
    try { localStorage.setItem("cms.staff.station." + casinoId, station.trim()); } catch { /* Recording still works if browser storage is unavailable. */ }
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    const args = { p_casino: casinoId, p_uid: uid.trim(), p_kind: action, p_device: station.trim() + " (operator-declared, unverified)",
      p_plan_key: action === "start" ? plan || null : null, p_unplanned_reason: action === "start" && !plan ? reason.trim() || null : null };
    const fingerprint = JSON.stringify(args);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
    let saved = false;
    try {
      const result = await peopleRpc<{ recorded_at: string }>("cms_staff_presence_record", { ...args, p_request: request.current.id });
      saved = true;
      setNotice(ACTIONS[action] + " recorded at " + eat(result.recorded_at) + ". Card event remains unverified.");
      request.current = null; setUid("");
      const serial = ++generation.current;
      const next = await peopleRpc<Board>("cms_staff_board_v2", { p_casino: casinoId });
      if (serial === generation.current) setBoard(next);
    } catch (err) { if (saved) { setBoard(null); setError("Action recorded; current roster could not be refreshed."); } else setError((err as Error).message + " You may retry the same request."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section className="cms-panel p-4 space-y-4 mb-4" aria-label="Staff roster and presence">
    <h2 className="text-lg font-semibold">Staff — today's shifts and last recorded presence</h2>
    <p className="text-sm text-muted-foreground">Location time (EAT). Roster is the plan. Card events are unverified and are not payroll evidence.</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!board && !error && <p>Loading staff roster…</p>}
    {board && <>
      <p className="text-xs text-muted-foreground">Updated {eat(board.observed_at)}</p>
      <h3 className="font-semibold">Who is scheduled today</h3>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>Name / department</th><th>Roster date / shift</th><th>Planned time</th></tr></thead><tbody>
        {board.plans.map(p => <tr key={p.plan_key}><td>{p.full_name} · {p.department}</td><td>{p.plan_date} · {p.shift_code}</td><td>{eat(p.starts_at)} — {eat(p.ends_at)}</td></tr>)}
      </tbody></table>{board.plans.length === 0 && <p>No employee roster entries. Management identities need an explicit employee mapping.</p>}</div>
      <h3 className="font-semibold">Last recorded presence</h3>
      <ul>{board.presence.map(p => <li key={p.employee_id}>{p.full_name} · {p.department}: {p.state === "inside" ? "Inside (unverified)" : "Temporarily away"} · {p.effective_last_event_at?eat(p.effective_last_event_at):"Actual time unknown"} · server recorded {eat(p.last_recorded_at)}{!p.planned && " · Unplanned"}{p.review_required && " · Open shift needs review; no automatic checkout"}</li>)}</ul>
      {board.presence.length === 0 && <p>No open staff shifts recorded.</p>}
      <form onSubmit={submit} className="flex flex-wrap gap-3 items-end">
        <label className="grid gap-1">Action<select className={inputClass} aria-label="Staff action" value={action} onChange={e => setAction(e.target.value as Action)}>{Object.entries(ACTIONS).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {action === "start" && <label className="grid gap-1">Planned shift<select className={inputClass} value={plan} onChange={e => setPlan(e.target.value)}><option value="">Unplanned / roster unresolved</option>{board.plans.map(p => <option key={p.plan_key} value={p.plan_key}>{p.full_name} · {p.plan_date} · {p.shift_code}</option>)}</select></label>}
        {action === "start" && !plan && <label className="grid gap-1">Reason for unplanned entry<input className={inputClass} value={reason} required onChange={e => setReason(e.target.value)} /></label>}
        <label className="grid gap-1">Station / reader reference<input className={inputClass} aria-label="Station / reader reference" maxLength={128} value={station} onChange={e => setStation(e.target.value)} required /></label>
        <label className="grid gap-1">Personal staff card<input className={inputClass} type="password" autoComplete="off" aria-label="Personal staff card" maxLength={128} value={uid} onChange={e => setUid(e.target.value)} required /></label>
        <button className="border rounded-md px-4 py-2 bg-primary text-primary-foreground" disabled={busy || !uid.trim() || !station.trim()} type="submit">{busy ? "Recording…" : "Record selected action"}</button>
      </form>
      <p className="text-xs text-muted-foreground">If the reader or connection fails, keep the real time and ask a manager for a confirmed fallback record. Use the confirmed correction panel below; original facts remain in history.</p>
    </>}
  </section>;
}
