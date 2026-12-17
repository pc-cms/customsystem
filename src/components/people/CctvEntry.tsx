import { STANDING_MANAGERS } from "./standing-managers";
import { checkJournalUpload, type ReportOptions } from "./report-options";
import { useCasino } from "@/lib/casino-context";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { compressImage } from "@/lib/image-compress";
import { usePeopleCommand } from "./use-people-command";
import { areas, staffLabel, candidates, localNow, type Area, type List } from "./cctv-model";
type Participant = { id: string; duty: string; plan: string };
export function CctvEntry({
  site,
  directManager,
  inbox,
  list,
  initial,
  at,
  setAt,
  done,
  close,
  loading,
}: {
  site: string;
  directManager?: string;
  inbox?: ReportOptions | null;
  list: List;
  initial: Area;
  at: string;
  setAt: (v: string) => void;
  done: (id: string, employee: string) => void;
  close: () => void;
  loading: boolean;
}) {
  const { activeCasino } = useCasino();
  const arusha = activeCasino?.code==="ARU" && activeCasino.id===site;
  const [staffSearch,searchStaff]=useState("");
  const cityReport = !inbox && !directManager && activeCasino?.code === "ARU" && activeCasino.id === site;
  const [photoFailed, setPhotoFailed] = useState(false);
  const [reportedManager, setReportedManager] = useState("");
  const [code, selectCode] = useState("");
  const hint = inbox?.codes.find(c => c.code === code)?.explanation;
  const [area, change] = useState(initial),
    [kind, setKind] = useState("Incident"),
    [type, pick] = useState(""),
    [table, seat] = useState("");
  const [staff, assign] = useState<Participant[]>([]),
    [manager, route] = useState(directManager || (!cityReport && list.managers.length === 1 ? list.managers[0].id : ""));
  const [text, describe] = useState(""),
    [photo, attach] = useState(""),
    [uploading, upload] = useState(false);
  const cmd = usePeopleCommand(),
    people = candidates(list.staff, area);
  const labels = people.map(staffLabel),
    ambiguous = new Set(labels.filter((v, i) => labels.indexOf(v) !== i));
  const invalidStaff = staff.some(p => !people.some(v => v.id === p.id && !ambiguous.has(staffLabel(v))));
  function add(id: string) {
    const p = people.find((v) => v.id === id);
    if ((directManager && staff.length) || !p || ambiguous.has(staffLabel(p)) || staff.some((v) => v.id === id)) return;
    const duty =
      area !== "game"
        ? "Employee"
        : /inspect/i.test(p.position)
          ? "Inspector"
          : /boss/i.test(p.position)
            ? "Pit boss"
            : /dealer/i.test(p.position)
              ? "Dealer"
              : "Employee";
    searchStaff("");
    assign([...staff, { id, duty, plan: p.plans.length === 1 ? p.plans[0].key : "" }]);
  }
  const patch = (id: string, values: Partial<Participant>) =>
    assign(staff.map((p) => (p.id === id ? { ...p, ...values } : p)));
  async function addPhoto(file: File) {
    upload(true);
    if (inbox?.shared) attach("");
    setPhotoFailed(false);
    cmd.setError("");
    try {
      const compressed = await compressImage(file);
      URL.revokeObjectURL(compressed.thumbnailUrl);
      if (inbox) {
        const data = new Uint8Array(await compressed.thumbnail.arrayBuffer());
        if (!data.length || data.length > 1500000) throw Error("Invalid size");
        let binary = "";
        for (const value of data) binary += String.fromCharCode(value);
        attach(btoa(binary));
        return;
      }
      if (activeCasino?.code === "ARU") await checkJournalUpload(site);
      const path = localNow().slice(0, 10) + "/" + Date.now() + ".jpg";
      const { error } = await supabase.storage
        .from("incident-photos")
        .upload(path, compressed.thumbnail, { contentType: "image/jpeg", upsert: false });
      if (error) throw error;
      attach(path);
    } catch {
      setPhotoFailed(!!inbox?.shared);
      cmd.setError(inbox?.shared ? "Photo could not be prepared. Choose another image or continue without a photo." : "Photo upload failed. Refresh and select the image again.");
    } finally {
      upload(false);
    }
  }
  return (
    <form
      className="ct-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!staff.length || loading || uploading || photoFailed || !type || invalidStaff) return;
        const result = inbox ? await cmd.command<{ id: string }>("cms_report_submit", {
          p_casino: site,
          p_data: { at, area, type, table, people: staff, description: text, image: photo, code, catalog: inbox.catalog,
            ...(inbox.shared ? { manager_label: reportedManager } : {}) },
        }) : await cmd.command<{ id: string }>("cms_cctv_write", {
          p_casino: site,
          p_action: "Record",
          p_data: { at, area, kind: cityReport ? "Observation" : kind, type, manager, table, people: staff, description: text, photo },
        });
        if (result) done(result.id, staff[0].id);
      }}
    >
      <div className="ct-bar wide">
        {!arusha && <button type="button" onClick={close} disabled={cmd.busy || uploading}>← Back</button>}
        <strong>{directManager ? "New incident" : "New report"}</strong>
        <span>{arusha ? (directManager ? "Manager on duty · " : "CCTV operator · ") : ""}{list.observer} · EAT</span>
      </div>
      <label>
        Area
        <select
          value={area}
          onChange={(e) => {
            change(e.target.value as Area);
            pick("");
            searchStaff("");
            assign([]);
            seat("");
          }}
        >
          {Object.entries(areas).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label>
        Event time · EAT
        <input
          type="datetime-local"
          required
          max={localNow()}
          value={at}
          onChange={(e) => {
            setAt(e.target.value);
            assign(staff.map((p) => ({ ...p, plan: "" })));
          }}
        />
      </label>
      {!inbox && !cityReport && !directManager && <label>
        Record as
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option>Incident</option>
          <option>Observation</option>
        </select>
      </label>}
      <label>
        Type
        <select required value={type} onChange={(e) => pick(e.target.value)}>
          <option value="">Select type</option>
          {list.types
            .filter((t) => t.active && t.area === area)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
        </select>
      </label>
      {area === "game" && (
        <label>
          Table
          <select value={table} onChange={(e) => seat(e.target.value)}>
            <option value="">No table</option>
            {list.tables.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      )}
      {inbox?.shared && <label>
        Manager on duty
        <select required value={reportedManager} onChange={(e) => setReportedManager(e.target.value)}>
          <option value="">Select manager</option>
          {STANDING_MANAGERS.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>}
      {!inbox && !directManager && <label>
        {cityReport ? "Manager on duty" : "Responsible manager"}
        <select value={manager} required={!cityReport && kind === "Incident"} onChange={(e) => route(e.target.value)}>
          <option value="">{cityReport ? "Unspecified · All managers" : "Select manager"}</option>
          {list.managers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>}
      {!!inbox?.codes.length && <label>Matrix code
        <select value={code} onChange={e=>selectCode(e.target.value)} title={hint} aria-describedby={hint?"matrix-help":undefined}>
          <option value="">Leave for review</option>
          {inbox.codes.map(c=><option key={c.code} value={c.code}>{c.code} · {c.label}</option>)}
        </select>
        {hint && <span id="matrix-help">{hint}</span>}
      </label>}
      {arusha && (!directManager || !staff.length) && <label>
        Find staff
        <input type="search" value={staffSearch} placeholder="Name, position or staff no." onChange={e=>searchStaff(e.target.value)}
          onKeyDown={e=>{if(e.key==="Enter")e.preventDefault();}}/>
      </label>}
      <label className={arusha && (!directManager || !staff.length) ? "" : "wide"}>
        Participants · Staff Master
        <select value="" disabled={loading || staff.length >= (directManager ? 1 : 16)} onChange={(e) => add(e.target.value)}>
          <option value="">{loading ? "Loading staff…" : area === "game" ? "Select dealer, inspector or other staff" : "Select employee"}</option>
          {people
            .filter((p) => !staff.some((s) => s.id === p.id) &&
              (!arusha || staffLabel(p).toLowerCase().includes(staffSearch.trim().toLowerCase())))
            .map((p) => (
              <option disabled={ambiguous.has(staffLabel(p))} value={p.id} key={p.id}>
                {staffLabel(p)}
                {ambiguous.has(staffLabel(p)) ? " · Verify identity with HR" : ""}
              </option>
            ))}
        </select>
      </label>
      {invalidStaff ? <p role="alert" className="wide">Remove unavailable or ambiguous staff and select again.</p> : staff.length > 0 && <p className="wide" role="status">{directManager ? "Save the incident, then confirm the HR reviewer. No disciplinary decision is made." : cityReport || inbox?.shared ? "Saving adds this report to each selected employee’s history for manager review." : "Saving adds this report to each selected employee’s history."}</p>}
      {staff.map((p) => {
        const who = people.find((x) => x.id === p.id);
        return (
          <div key={p.id} className="ct-bar wide">
            <strong>
              {who?.name || "Employee unavailable"}
              {who?.number ? " · " + who.number : ""}
              {arusha && who && <span className="font-normal"> · {who.position} · {who.department}</span>}
            </strong>
            {area === "game" && (
              <select
                aria-label={"Role for " + who?.name}
                value={p.duty}
                onChange={(e) => patch(p.id, { duty: e.target.value })}
              >
                {["Dealer", "Inspector", "Pit boss", "Employee"].map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            )}
            <select
              aria-label={"Shift for " + who?.name}
              value={p.plan}
              onChange={(e) => patch(p.id, { plan: e.target.value })}
            >
              <option value="">No shift selected</option>
              {who?.plans.map((v, i) => (
                <option key={v.key} value={v.key}>
                  {v.code}
                  {v.start ? " · " + v.start : who.plans.length > 1 ? " · Slot " + (i + 1) : ""}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => assign(staff.filter((s) => s.id !== p.id))}>
              Remove
            </button>
          </div>
        );
      })}
      <label className="wide">
        Observed facts and evidence reference
        <textarea required maxLength={4000} rows={3} value={text} onChange={(e) => describe(e.target.value)} />
      </label>
      <label className="wide">
        {photo ? "Photo attached" : uploading ? "Uploading…" : "Incident photo (optional)"}
        <input
          type="file"
          accept="image/*"
          disabled={uploading || cmd.busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void addPhoto(file);
            if (inbox?.shared) e.target.value = "";
          }}
        />
      </label>
      {inbox?.shared && (photo || photoFailed) && !uploading && (
        <div className="wide">
          {photo && <img className="max-h-36 object-contain" src={"data:image/jpeg;base64,"+photo} alt="Selected report photo" />}
          <button type="button" disabled={cmd.busy} onClick={()=>{attach("");setPhotoFailed(false);cmd.setError("")}}>
            {photoFailed ? "Continue without photo" : "Remove photo"}
          </button>
        </div>
      )}
      {cmd.error && (
        <p role="alert" className="wide">
          {cmd.error}
        </p>
      )}
      <div className="ct-bar wide">
        <button
          type="submit"
          className="ct-main"
          disabled={cmd.busy || uploading || photoFailed || invalidStaff || loading || !staff.length || !text.trim() || (!!inbox?.shared && !reportedManager)}
        >
          {directManager ? "Save & choose HR" : inbox ? "Submit report" : cityReport ? "Send to manager" : kind === "Observation" ? "Save observation" : "Send for review"}
        </button>
        <button type="button" disabled={cmd.busy || uploading} onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}
