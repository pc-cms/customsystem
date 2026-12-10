import {useEffect,useState} from "react";
import {peopleRpc,eat} from "./people-api";
import {BUTTON,CONTROL,DOC_TITLES,HUMAN_STATES,type CaseDetail,type LinkOptions} from "./people-types";
import {usePeopleCommand} from "./use-people-command";
import {WorkflowForm} from "./WorkflowForm";
import {fieldsFor,workflowActions} from "./workflow-fields";
import {CaseDocumentView,type PrintableDocument} from "./CaseDocumentView";
export function CaseWorkspace({matterId,options,onChanged}:{matterId:string;options:LinkOptions;onChanged:()=>Promise<void>}){
 const [detail,setDetail]=useState<CaseDetail|null>(null),[action,setAction]=useState("archive_note"),[category,setCategory]=useState("incident_evidence"),[file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<PrintableDocument|null>(null),[loading,setLoading]=useState(true);
 const cmd=usePeopleCommand();
 const refresh=async()=>{setDetail(await peopleRpc("cms_case_detail_v2",{p_matter:matterId}));setLoading(false);};
 const setError=cmd.setError;
 useEffect(()=>{let live=true;peopleRpc<CaseDetail>("cms_case_detail_v2",{p_matter:matterId}).then(d=>{if(live){setDetail(d);setLoading(false);}}).catch(e=>{if(live){setError(e.message);setLoading(false);}});return()=>{live=false;};},[matterId,setError]);
 async function record(kind:string,data:Record<string,unknown>){
  if(!detail)return false;let saved=false;
  await cmd.command("cms_case_workflow",{p_matter:matterId,p_action:kind,p_data:data,p_expected_version:detail.matter.version},async()=>{saved=true;setDetail(null);await refresh();await onChanged();});
  return saved;
 }
 async function upload(e:React.FormEvent){e.preventDefault();if(!file)return;if(file.size>5242880){cmd.setError("Choose a PDF, JPEG or PNG up to 5 MiB.");return;}
  try{const base64=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]);reader.onerror=()=>reject(Error("Cannot read selected file"));reader.readAsDataURL(file);});
   if(await record(detail?.referrals.length?"archive_file":"file_upload",{category,filename:file.name,mime:file.type,base64}))setFile(null);
  }catch(e){cmd.setError((e as Error).message);}
 }
 async function showDocument(id:string){try{setPreview(await peopleRpc("cms_case_document_access",{p_document:id,p_action:"view"}));}catch(e){cmd.setError((e as Error).message);}}
 async function download(id:string){
  const r=await cmd.command<{filename:string;mime:string;base64:string}>("cms_case_file_download",{p_file:id});
  if(r){const b=Uint8Array.from(atob(r.base64.replace(/\s/g,"")),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([b],{type:r.mime})),a=document.createElement("a");a.href=url;a.download=r.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 }
 const actions=detail?workflowActions(detail):[],chosen=actions.some(x=>x.id===action)?action:"archive_note";
 return <section className="border rounded-md p-4 space-y-4" aria-label="Disciplinary matter workspace">
  <h3 className="font-semibold">Matter workspace</h3>
  {cmd.error&&<p role="alert">{cmd.error}</p>}{cmd.notice&&<p role="status">{cmd.notice}</p>}
  <button className={BUTTON} disabled={cmd.busy} onClick={()=>{setPreview(null);void refresh().catch(e=>cmd.setError(e.message));}}>Reload matter</button>
  {loading&&<p>Loading matter…</p>}
  {detail&&<>
   <p>{detail.matter.subject_snapshot.full_name} · {detail.matter.subject_snapshot.department} · {HUMAN_STATES[detail.matter.state]} · version {detail.matter.version}</p>
   <p>Original Incident IDs: {detail.incidents.map(i=>i.id).join(", ")}</p>
   {!!detail.referrals.length&&<p role="status">ELRA §37(6): this referred matter is blocked. Archive records do not advance the proceeding.</p>}
   <label className="block">Record action<select className={CONTROL} value={chosen} disabled={cmd.busy} onChange={e=>setAction(e.target.value)}>{actions.map(a=><option value={a.id} key={a.id}>{a.label}</option>)}</select></label>
   <WorkflowForm key={chosen+"-"+detail.matter.version} busy={cmd.busy} fields={fieldsFor(chosen,detail,options)} onSubmit={data=>record(chosen,data)}/>
   <details><summary>Private attachments</summary>
    <p>Case participants only. Downloads are audited when the response is prepared. No public links. Uploading a scan does not record service.</p>
    <form onSubmit={upload} className="grid gap-2">
     <label>Attachment category<select className={CONTROL} value={category} onChange={e=>setCategory(e.target.value)}>{["incident_evidence","service_scan","explanation_signed","hearing_record","consent"].map(c=><option key={c} value={c}>{c.replace(/_/g," ")}</option>)}</select></label>
     <label>Private PDF / JPEG / PNG (5 MiB maximum)<input type="file" accept="application/pdf,image/jpeg,image/png" required onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
     <button className={BUTTON} disabled={cmd.busy||!file}>Upload privately</button>
    </form>
    <ul>{detail.files.map(f=><li key={f.id}>{f.filename} · {f.category} · SHA256 {f.sha256}<button className={BUTTON} disabled={cmd.busy} onClick={()=>void download(f.id)}>Download {f.filename}</button></li>)}</ul>
   </details>
   <h4 className="font-semibold">Documents and actual service</h4>
   <ul>{detail.documents.map(d=><li key={d.id} className="border-b py-2"><button className={BUTTON} onClick={()=>void showDocument(d.id)}>{DOC_TITLES[d.kind]||d.kind} · version {d.version} · preview / print</button>
    <ul>{detail.services.filter(s=>s.document_id===d.id).map(s=><li key={s.id}>{s.supersedes_id?"Correction (original retained): ":"Actual service: "}{eat(s.occurred_at)} · {s.served_by} · {s.method}{s.witness_name&&" · Witness: "+s.witness_name}{detail.services.some(n=>n.supersedes_id===s.id)&&" · Superseded by a recorded correction"}</li>)}</ul>
    {!detail.services.some(s=>s.document_id===d.id)&&<span> Service not recorded.</span>}
   </li>)}</ul>
   <h4 className="font-semibold">Warnings: individual issue dates and expiry</h4>
   <ul>{detail.warnings.map(w=><li key={w.id}>{DOC_TITLES[w.kind]} · issued {w.issued_on} · expires at 00:00 EAT {w.expires_on} · {w.withdrawn?"Withdrawn; history retained":w.expires_on<=new Date(new Date(detail.server_now).getTime()+10800000).toISOString().slice(0,10)?"Expired; history restricted":"Check as-of dashboard for active status"}</li>)}</ul>
   <details><summary>Full action history ({detail.events.length})</summary><ol>{detail.events.map(e=><li key={e.id} className="border-b py-2">Version {e.version} · {e.kind.replace(/_/g," ")} · recorded {eat(e.recorded_at)}<dl>{Object.entries(e.data).filter(([,v])=>typeof v==="string"||typeof v==="boolean").map(([k,v])=><div key={k}><dt className="font-medium inline">{k.replace(/_/g," ")}: </dt><dd className="inline whitespace-pre-wrap">{String(v)}</dd></div>)}</dl></li>)}</ol></details>
  </>}
  {preview&&<CaseDocumentView document={preview} onClose={()=>setPreview(null)}/>}
 </section>;
}
