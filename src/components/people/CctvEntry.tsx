import { STANDING_MANAGERS } from "./standing-managers";
import { checkJournalUpload, type ReportOptions } from "./report-options";
import { useCasino } from "@/lib/casino-context";
import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { compressImage } from "@/lib/image-compress";
import { usePeopleCommand } from "./use-people-command";
import { areas, staffLabel, tableCandidates, candidates, localNow, type Area, type List } from "./cctv-model";
type Participant = { id: string; duty: string; plan: string };
export function CctvEntry({
  site,
  inline = false,
  directManager,
  inbox,
  list,
  initial,
  at,
  setAt,
  done,
  close,
  loading,
  unified = false,
  observation = false,
}: {
  site: string;
  inline?: boolean;
  directManager?: string;
  inbox?: ReportOptions | null;
  list: List;
  initial: Area;
  at: string;
  setAt: (v: string) => void;
  done: (id: string, employee: string) => void;
  close: () => void;
  loading: boolean;
  unified?: boolean;
  observation?: boolean;
}) {
  const { activeCasino } = useCasino();
  const arusha = activeCasino?.code==="ARU" && activeCasino.id===site;
  const [showAll,setShowAll]=useState(false);
  const [staffSearch,searchStaff]=useState("");
  const cityReport = !inbox && !directManager && activeCasino?.code === "ARU" && activeCasino.id === site;
  const photoInput = useRef<HTMLInputElement>(null);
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
  // Reports refer to any local staff member; legacy standalone incidents retain their roster rules.
  const reportPicker = !!inbox || kind === "Observation";
  const searchEnabled = arusha || reportPicker;
  const cmd = usePeopleCommand(),
    people = candidates(list.staff, area, reportPicker);
  const labels = people.map(staffLabel),
    ambiguous = new Set(labels.filter((v, i) => labels.indexOf(v) !== i));
  const submitLabel = observation ? "Send to Manager" : unified ? "Create incident" : directManager ? "Save & choose HR" : inbox ? "Submit report" : kind === "Observation" ? "Save observation" : "Send for review";
  const managerRequired = !inbox && !directManager && kind === "Incident";
  const invalidStaff = staff.some(p => !people.some(v => v.id === p.id && !ambiguous.has(staffLabel(v))));
  const staffFull = loading || staff.length >= (directManager ? 1 : 16);
  const assigned = candidates(list.staff, area).filter(p=>p.present || p.breakRole || p.plans.length);
  const narrow = arusha && !showAll && !staffSearch.trim() && assigned.length>0;
  const available = (narrow ? assigned : people).filter(p => !staff.some(s => s.id === p.id) &&
    (!searchEnabled || staffLabel(p).toLowerCase().includes(staffSearch.trim().toLowerCase())));
  function choices(role:string){
    const pit = available.filter(p => p.department === "Pit");
    if(!narrow || !table)return pit;
    return tableCandidates(pit,table,role);
  }
  function add(id: string, role?: "Dealer" | "Inspector") {
    const p = people.find((v) => v.id === id);
    if ((directManager && staff.length) || !p || ambiguous.has(staffLabel(p)) || staff.some((v) => v.id === id)) return;
    const duty = area !== "game" || p.department !== "Pit" ? "Employee" : role ?? (
      /inspect/i.test(p.position) ? "Inspector" :
      /boss/i.test(p.position) ? "Pit boss" :
      /dealer/i.test(p.position) ? "Dealer" : "Employee");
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
      className={inline ? "ct-form ct-draft" : "ct-form"}
      aria-label={observation ? "New report" : unified || directManager ? "New incident" : "New report"}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!staff.length || loading || uploading || photoFailed || !type || !text.trim() || invalidStaff || (managerRequired && !manager)) return;
        const result = inbox ? await cmd.command<{ id: string }>(observation ? "cms_observation_submit" : "cms_report_submit", {
          p_casino: site,
          p_data: { at, area, type, table, people: staff, description: text, image: photo, code, catalog: inbox.catalog,
            ...(inbox.shared ? { manager_label: unified && !observation ? list.observer : reportedManager } : {}) },
        }) : await cmd.command<{ id: string }>("cms_cctv_write", {
          p_casino: site,
          p_action: "Record",
          p_data: { at, area, kind, type, manager, table, people: staff, description: text, photo },
        });
        if (result) done(result.id, staff[0].id);
      }}
    >
      {!inline && <div className="ct-bar wide">
        {!arusha && <button type="button" onClick={close} disabled={cmd.busy || uploading}>← Back</button>}
        <strong>{directManager || (unified && !observation) ? "New incident" : "New report"}</strong>
        <span>{arusha ? (directManager ? "Manager on duty · " : "CCTV operator · ") : ""}{list.observer} · EAT</span>
      </div>}
      <label className="ct-draft-time">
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
      {inline && <div className="ct-draft-operator">
        <span>{directManager || (unified && !observation) ? "Manager on duty" : "CCTV operator"}</span>
        <strong title={list.observer}>{list.observer}</strong>
      </div>}
      {inbox?.shared && (!unified || observation) && <label className="ct-draft-manager">
        Manager on duty
        <select required value={reportedManager} onChange={(e) => setReportedManager(e.target.value)}>
          <option value="">Select manager</option>
          {STANDING_MANAGERS.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>}
      {!inbox && !directManager && <label className="ct-draft-manager">
        {cityReport ? "Manager on duty" : "Responsible manager"}
        <select value={manager} required={managerRequired} onChange={(e) => route(e.target.value)}>
          <option value="">{managerRequired ? "Select manager" : "Any manager"}</option>
          {list.managers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>}
      <label className="ct-draft-area">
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
      {!inbox && !directManager && <label>
        Record as
        <select value={kind} onChange={(e) => {setKind(e.target.value); assign([]); searchStaff("");}}>
          <option>Incident</option>
          <option>Observation</option>
        </select>
      </label>}
      {area === "game" && (
        <label className="ct-draft-table">
          Table
          <select value={table} onChange={(e) => {seat(e.target.value);setShowAll(false);}}>
            <option value="">{inline ? "—" : "No table"}</option>
            {list.tables.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      )}
      {!!inbox?.codes.length && <label>Matrix code
        <select value={code} onChange={e=>selectCode(e.target.value)} title={hint} aria-describedby={hint?"matrix-help":undefined}>
          <option value="">Leave for review</option>
          {inbox.codes.map(c=><option key={c.code} value={c.code}>{c.code} · {c.label}</option>)}
        </select>
        {hint && <span id="matrix-help">{hint}</span>}
      </label>}
      <div className={inline ? "ct-draft-staff" : "wide ct-staff-fields"}>
        {searchEnabled && (!directManager || !staff.length) && <label>
          Find staff
          <input type="search" value={staffSearch} placeholder="Search" onChange={e=>searchStaff(e.target.value)}
            onKeyDown={e=>{if(e.key==="Enter")e.preventDefault();}}/>
        </label>}
        {arusha && (!directManager || !staff.length) && <label>
          Staff list
          <select aria-label="Staff list" title="IN, Break List assignments and planned Rota" value={narrow?"shift":"all"} disabled={!assigned.length || !!staffSearch.trim()}
            onChange={e=>setShowAll(e.target.value==="all")}>
            <option value="shift">Shift ({assigned.length})</option>
            <option value="all">All staff ({people.length})</option>
          </select>
        </label>}
        {inline && area === "game" && (["Dealer", "Inspector"] as const).map(role=><label key={role}>
          {role}
          <select aria-label={role} value="" disabled={staffFull} onChange={e=>add(e.target.value, role)}>
            <option value="">—</option>
            {narrow && table && !choices(role).length && <option disabled>No assignment · choose All staff</option>}
            {choices(role).map(p=><option key={p.id} value={p.id} disabled={ambiguous.has(staffLabel(p))}>{staffLabel(p)}</option>)}
          </select>
        </label>)}
        <label>
          {inline ? "Staff" : "Participants · Staff Master"}
          <select aria-label={inline ? "Participants · Staff Master" : undefined} value="" disabled={staffFull}
            onChange={e=>add(e.target.value)}>
            <option value="">{loading ? "Loading staff…" : inline ? "—" : "Select employee"}</option>
            {available.map(p=><option key={p.id} value={p.id} disabled={ambiguous.has(staffLabel(p))}>
              {staffLabel(p)}
              {ambiguous.has(staffLabel(p)) ? " · Verify identity with HR" : ""}
            </option>)}
          </select>
        </label>
      </div>
      {invalidStaff ? <p role="alert" className="wide">Remove unavailable or ambiguous staff and select again.</p> : !inline && staff.length > 0 && <p className="wide" role="status">{directManager ? "Save the incident, then confirm the HR reviewer. No disciplinary decision is made." : cityReport || inbox?.shared ? "Saving adds this report to each selected employee’s history for manager review." : "Saving adds this report to each selected employee’s history."}</p>}
      <label className="ct-draft-type">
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
      <label className={inline ? "ct-draft-facts" : "wide"}>
        {inline ? "Report" : "Observed facts and evidence reference"}
        <textarea aria-label="Observed facts and evidence reference" required maxLength={4000} rows={inline ? 1 : 3} value={text} onChange={(e) => describe(e.target.value)} />
      </label>
      <div className={inline ? "ct-draft-actions" : "wide"}>
        <label className={inline ? "ct-draft-photo" : "wide"}>
          {inline ? "Photo" : photo ? "Photo attached" : uploading ? "Uploading…" : "Incident photo (optional)"}
          {inline && <button type="button" title={photo ? "Replace photo" : "Attach photo"} aria-label={photo ? "Photo attached" : "Attach photo"} disabled={uploading || cmd.busy}
            onClick={()=>photoInput.current?.click()}><Camera size={15}/> {photo ? "Attached" : uploading ? "Uploading…" : "Attach"}</button>}
          <input
            ref={photoInput}
            className={inline ? "hidden" : undefined}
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
        <div className={inline ? "ct-draft-save" : "ct-bar wide"}>
          <button
            type="submit"
            className="ct-main"
            aria-label={submitLabel}
            title={submitLabel}
            disabled={cmd.busy || uploading || photoFailed || invalidStaff || loading || !type || !staff.length || !text.trim() || (managerRequired && !manager) || (!!inbox?.shared && (!unified || observation) && !reportedManager)}
          >
            {inline && !directManager && !unified ? "Send" : submitLabel}
          </button>
          <button type="button" disabled={cmd.busy || uploading} onClick={close}>
            Cancel
          </button>
        </div>
      </div>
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

      {staff.map((p) => {
        const who = people.find((x) => x.id === p.id);
        return (
          <div key={p.id} className="ct-bar wide">
            <strong>
              {who?.name || "Employee unavailable"}
              {who?.number ? " · " + who.number : ""}
              {arusha && who && <span className="font-normal"> · {who.position} · {who.department}</span>}{who?.payrollStatus === "inactive" && <span className="font-normal"> · Inactive</span>}
            </strong>
            {area === "game" && who?.department === "Pit" && (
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
    </form>
  );
}
