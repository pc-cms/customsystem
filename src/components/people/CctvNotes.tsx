import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {eat, peopleRpc} from "./people-api";

type Note = {version:number; note:string; at:string};
type Record = {version:number; editable:boolean; history:Note[]};

export function CctvNotes({site, incident, actor, canWrite}:{
  site:string; incident:string; actor:string; canWrite:boolean;
}) {
  const [draft, setDraft] = useState<{text:string; version:number}>();
  const [error, fail] = useState("");
  const [saving, setSaving] = useState(false);
  const query = useQuery({
    queryKey:["cctv-note", site, actor, incident], gcTime:0, retry:false, meta:{persist:false},
    queryFn:()=>peopleRpc<Record>("cms_cctv_note",{p_casino:site,p_incident:incident}),
  });
  if (!query.data) return null;
  const notes = query.data;
  const latest = notes.history[0];
  return <section className="ri-detail" aria-label="Report notes">
    <div className="ri-tools">
      <strong>Report note</strong>
      {canWrite && notes.editable && !draft && <Button variant="outline" size="compact"
        onClick={()=>{fail("");setDraft({text:latest?.note||"",version:notes.version});}}>
        {latest ? "Edit note" : "Add note"}
      </Button>}
    </div>
    {draft ? <form className="ri-form" onSubmit={async event=>{
      event.preventDefault();
      if (saving || !draft.text.trim() || draft.text.trim()===latest?.note || draft.version!==notes.version) return;
      setSaving(true);
      fail("");
      try {
        await peopleRpc("cms_cctv_note",{p_casino:site,p_incident:incident,p_expected:draft.version,p_note:draft.text.trim()});
        setDraft(undefined);
        await query.refetch();
      } catch {
        fail("Could not save the note. Refresh to check the current version.");
        await query.refetch();
      } finally {setSaving(false);}
    }}>
      <label>Note<textarea aria-label="Report note text" required rows={3} maxLength={2000} value={draft.text}
        onChange={event=>setDraft({...draft,text:event.target.value})} disabled={saving}/></label>
      <Button type="submit" size="compact" disabled={saving||!draft.text.trim()||draft.text.trim()===latest?.note||draft.version!==notes.version}>Save note</Button>
      <Button type="button" variant="ghost" size="compact" disabled={saving} onClick={()=>{setDraft(undefined);fail("");}}>Cancel</Button>
      {error&&<p role="alert">{error}</p>}
    </form> : latest ? <p className="whitespace-pre-wrap">{latest.note}</p> : null}
    {notes.history.length>1&&<details>
      <summary>Earlier revisions ({notes.history.length-1})</summary>
      {notes.history.slice(1).map(entry=><div key={entry.version}><small>{eat(entry.at)}</small><p className="whitespace-pre-wrap">{entry.note}</p></div>)}
    </details>}
  </section>;
}
