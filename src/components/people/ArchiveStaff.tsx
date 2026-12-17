import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { peopleRpc } from "./people-api";
import type { Source } from "./IncidentRegister";

type Link = { id: string; employee: string; name: string; duty: string };
type Archive = {
  version: string;
  links: Link[];
  staff: { id: string; label: string }[];
};

export function ArchiveStaff({ site, actor, report, disabled }: {
  site: string; actor: string; report: Source; disabled?: boolean;
}) {
  const client = useQueryClient();
  const [employee, select] = useState("");
  const [duty, role] = useState("");
  const [remove, confirm] = useState<Link>();
  const [reason, explain] = useState("");
  const [busy, wait] = useState(false);
  const [message, notify] = useState("");
  const args = { p_casino: site, p_incident: report.id };
  const {data, isLoading, isError, refetch, isFetching} = useQuery({
    queryKey: ["archive-staff",site,actor,report.id],
    queryFn: () => peopleRpc<Archive>("cms_archive_staff",args),
    retry: false, gcTime: 0, meta: {persist:false},
  });
  if (isLoading) return <p>Checking linked employees…</p>;
  if (!Array.isArray(data?.staff) || !Array.isArray(data?.links) || !data.version || isError) return <p role="alert">Employee links unavailable. <button onClick={()=>void refetch()}>Retry</button></p>;
  const ambiguous = new Set<string>();
  const seen = new Set<string>();
  for (const p of data.staff) {
    const label = p.label.trim().toLowerCase();
    if (seen.has(label)) ambiguous.add(label);
    seen.add(label);
  }
  const available = data.staff.filter(p=>!data.links.some(l=>l.employee===p.id));
  const locked = disabled || busy || isFetching;
  async function save() {
    if (locked || !data) return;
    wait(true);
    notify("");
    try {
      await peopleRpc("cms_archive_staff", {
        ...args, p_action: remove ? "Unlink" : "Link", p_version: data.version,
        p_employee: remove?.employee || employee, p_request: crypto.randomUUID(),
        ...(remove ? {p_link:remove.id,p_reason:reason.trim()} : {p_duty:duty}),
      });
      select(""); role(""); explain(""); confirm(undefined);
      await Promise.all([refetch(),client.invalidateQueries({queryKey:["archive-names",site]}),client.invalidateQueries({queryKey:["hr-cctv",site]})]);
      notify(remove ? "Link removed. Original report unchanged." : "Added to employee history.");
    } catch {
      notify("Could not confirm the change. Check the refreshed list and assignment.");
      await refetch();
    } finally {wait(false);}
  }
  return <section aria-label="Employee history links" className="border-y border-border py-2 my-2 space-y-2">
    <strong>Employee history · {data.links.length} linked</strong>
    {data.links.map(l=><div key={l.id} className="flex flex-wrap items-center gap-2">
      <span className="text-emerald-400">{l.duty}</span> {l.name}
      {!disabled && <button type="button" disabled={locked || !!remove} onClick={()=>{confirm(l);notify("");}}>Remove link</button>}
    </div>)}
    {!disabled && (remove ? <div className="flex flex-wrap items-center gap-2">
      <span>Remove {remove.name} from this report’s history links?</span>
      <input className="bg-background border rounded h-9 px-2 max-w-full" placeholder="Reason for removal" aria-label="Reason for removal" maxLength={300} value={reason} onChange={e=>explain(e.target.value)}/>
      <button type="button" disabled={locked || reason.trim().length<3} onClick={save}>Confirm removal</button>
      <button type="button" disabled={busy} onClick={()=>{confirm(undefined);explain("");}}>Cancel</button>
    </div> : <>
      <p>Check the name and role on the report date. Linking adds history only. No case is opened.</p>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Role on report" disabled={locked} value={duty} onChange={e=>role(e.target.value)}>
          <option value="">Role on report</option>
          {["Dealer","Inspector","Pit boss","Employee"].map(d=><option key={d}>{d}</option>)}
        </select>
        <select className="max-w-full min-w-0" aria-label="Staff on report date" disabled={locked} value={employee} onChange={e=>select(e.target.value)}>
          <option value="">Select employee on {report.incident_date}</option>
          {available.map(p=><option key={p.id} value={p.id} disabled={ambiguous.has(p.label.trim().toLowerCase())}>{p.label}</option>)}
        </select>
        <button className="text-primary" type="button" disabled={locked || !duty || !available.some(p=>p.id===employee)} onClick={save}>Link to employee</button>
      </div>
    </>)}
    {message && <p role="status">{message}</p>}
  </section>;
}
