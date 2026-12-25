import {useEffect, useState} from "react";
import {Button} from "@/components/ui/button";
import {peopleRpc, eat} from "./people-api";
import {usePeopleCommand} from "./use-people-command";
import {StaffCorrectionEditor, ChangeList} from "./StaffCorrectionEditor";
import type {StaffContext, StaffRow} from "./staff-desk";

type SessionNote = {
  id: string;
  category: "work" | "visit";
  departure_reason: string | null;
  reason: string;
  actor_id: string;
  actor_name: string;
  recorded_at: string;
};
const departureReasons = {illness: "Illness", authorised: "Authorised departure", personal: "Personal reason", other: "Other"};

export function StaffAttendanceManagement({casinoId, row, saved}: {
  casinoId: string; row: StaffRow; saved: () => Promise<void>;
}) {
  const session = row.presence?.session_id ?? row.latest?.session_id;
  const [context, setContext] = useState<StaffContext>();
  const [notes, setNotes] = useState<SessionNote[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [changingPurpose, setChangingPurpose] = useState(false);
  const [newVisit, setNewVisit] = useState(false);
  const [category, setCategory] = useState("work");
  const [departure, setDeparture] = useState("");
  const [reason, setReason] = useState("");
  const command = usePeopleCommand();
  useEffect(() => {
    let active = true;
    setContext(undefined);
    setError("");
    Promise.all([
      peopleRpc<StaffContext>("cms_staff_correction_context", {p_casino: casinoId, p_session: session ?? null}),
      session ? peopleRpc<SessionNote[]>("cms_staff_session_notes", {p_casino: casinoId, p_session: session}) : Promise.resolve([]),
    ]).then(([context, history]) => {
      if (!active) return;
      setContext(context);
      setNotes(history);
      setCategory(history[0]?.category ?? "work");
      setDeparture(history[0]?.departure_reason ?? "");
    }).catch(() => {if (active) setError("Attendance management could not be loaded. Refresh before saving.");});
    return () => {active = false;};
  }, [casinoId, session]);
  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!context?.can_save_direct) return null;
  const corrections = context.proposals.filter(p => p.employee_id === row.person.id && p.review);
  return <section className="border-t pt-3 space-y-3" aria-label="Manage attendance">
    <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setEditing(true)}>Edit attendance time</Button><Button variant="outline" onClick={()=>{setNewVisit(!row.presence);setCategory("visit");setChangingPurpose(true);}}>Visit</Button>{session&&<Button variant="ghost" onClick={()=>{setNewVisit(false);setChangingPurpose(value=>!value);}}>Edit recorded reason</Button>}</div>
    {editing && <StaffCorrectionEditor context={context} casinoId={casinoId} searchHistory
      initialEmployee={row.person.id} initialSession={session ?? "new"}
      close={() => setEditing(false)} saved={saved}/>} 
    {changingPurpose && <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      if (!reason.trim()) return;
      if(newVisit){
        void command.command("cms_staff_visit_save",{p_casino:casinoId,p_employee:row.person.id,p_reason:reason.trim()},saved);
        return;
      }
      void command.command("cms_staff_session_note", {
        p_casino: casinoId, p_session: session, p_category: category,
        p_departure_reason: departure || null, p_reason: reason.trim(), p_previous: notes[0]?.id ?? null,
      }, saved);
    }}>
      <fieldset disabled={command.busy} className="space-y-3 text-sm">
        {newVisit&&<p>Record an observed visit now.</p>}
        <label className="grid gap-1">Attendance purpose
          <select className="h-10 rounded-md border bg-background px-2" value={category} onChange={e => setCategory(e.target.value)}>
            <option value="work" disabled={newVisit}>Work</option><option value="visit">Visit</option>
          </select>
        </label>
        {category === "visit" && <p className="text-xs text-muted-foreground">Presence is retained. This visit contributes no worked hours.</p>}
        {!newVisit&&<label className="grid gap-1">Recorded departure reason
          <select className="h-10 rounded-md border bg-background px-2" value={departure} onChange={e => setDeparture(e.target.value)}>
            <option value="">Not specified</option>
            {Object.entries(departureReasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        <label className="grid gap-1">Reason for this change
          <input className="h-10 rounded-md border bg-background px-2" required maxLength={500} value={reason} onChange={e => setReason(e.target.value)}/>
        </label>
        <Button type="submit" disabled={!reason.trim()}>Save</Button>
      </fieldset>
      {command.error && <p role="alert" className="text-sm text-destructive">{command.error}</p>}
    </form>}
    {(notes.length > 0 || corrections.length > 0) && <details>
      <summary className="cursor-pointer text-sm font-medium">Change history</summary>
      <ol className="divide-y text-sm">
        {notes.map(note => <li key={note.id} className="py-2">
          <p>{note.category === "visit" ? "Visit" : "Work"}{note.departure_reason ? " · " + (departureReasons[note.departure_reason as keyof typeof departureReasons] ?? note.departure_reason) : ""}</p>
          <p>{note.reason}</p><small>{note.actor_name} · {eat(note.recorded_at)}</small>
        </li>)}
        {corrections.map(correction => <li key={correction.id} className="py-2">
          <ChangeList changes={correction.changes} events={context.events}/>
          <p>{correction.reason}</p><small>{correction.actor_name ?? correction.actor_id} · {eat(correction.recorded_at)}</small>
        </li>)}
      </ol>
    </details>}
  </section>;
}
