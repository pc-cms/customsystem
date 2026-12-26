import {CaseReport} from "./ReportInbox";
import {IncidentPhotoButton} from "./IncidentRegister";
import {useEffect,useState} from "react";
import {FileBarChart,Upload,Download,RefreshCw,ChevronRight,CheckCircle2,ShieldAlert} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Badge} from "@/components/ui/badge";
import {Input} from "@/components/ui/input";
import {Tabs,TabsContent,TabsList,TabsTrigger} from "@/components/ui/tabs";
import {peopleRpc,eat} from "./people-api";
import {CONTROL,DOC_TITLES,HUMAN_STATES,type CaseDetail,type LinkOptions} from "./people-types";
import {usePeopleCommand} from "./use-people-command";
import {WorkflowForm} from "./WorkflowForm";
import {fieldsFor,workflowActions} from "./workflow-fields";
import {ACTION_COPY,nextCaseAction,existingCaseValues,caseStage} from "./case-flow";
import {CaseDocumentView,type PrintableDocument} from "./CaseDocumentView";
const FILE_LABELS:Record<string,string>={incident_evidence:"Incident evidence",service_scan:"Delivery receipt / refusal witness",explanation_signed:"Signed employee explanation",hearing_record:"Signed hearing record",consent:"Employee agreement / consent"};

export function CaseWorkspace({matterId,options,onChanged}:{matterId:string;options:LinkOptions;onChanged:()=>Promise<void>}){
 const [detail,setDetail]=useState<CaseDetail|null>(null),[action,setAction]=useState(""),[tab,setTab]=useState(()=>{const params=new URLSearchParams(location.search);const section=params.get("section");return params.get("matter")===matterId && (section==="documents"||section==="files"||section==="history") ? section : "action";}),[category,setCategory]=useState("incident_evidence"),[file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<PrintableDocument|null>(null),[loading,setLoading]=useState(true),[more,setMore]=useState(false);
 const cmd=usePeopleCommand(),setError=cmd.setError;
 async function refresh(){setLoading(true);try{setDetail(await peopleRpc("cms_case_detail_v2",{p_matter:matterId}));}finally{setLoading(false);}}
 useEffect(()=>{let live=true;peopleRpc<CaseDetail>("cms_case_detail_v2",{p_matter:matterId}).then(d=>{if(live){setDetail(d);setLoading(false);}}).catch(e=>{if(live){setError(e.message);setLoading(false);}});return()=>{live=false;};},[matterId,setError]);
 async function record(kind:string,data:Record<string,unknown>){
  if(!detail)return false;
  const result=await cmd.command("cms_case_workflow",{p_matter:matterId,p_action:kind,p_data:data,p_expected_version:detail.matter.version});
  if(!result)return false;
  setAction("");setMore(false);
  try{await refresh();await onChanged();}catch{cmd.setError("Saved. Reload this case before recording another action.");setDetail(null);}
  return true;
 }
 async function upload(e:React.FormEvent){
  e.preventDefault();if(!file)return;if(file.size>5242880){cmd.setError("Choose a PDF, JPEG or PNG up to 5 MiB.");return;}
  try{
   const base64=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]);reader.onerror=()=>reject(Error("Cannot read selected file"));reader.readAsDataURL(file);});
   if(await record(detail?.referrals.length?"archive_file":"file_upload",{category,filename:file.name,mime:file.type,base64})){setFile(null);setTab("action");}
  }catch(e){cmd.setError((e as Error).message);}
 }
 async function showDocument(id:string){try{setPreview(await peopleRpc("cms_case_document_access",{p_document:id,p_action:"view"}));}catch(e){cmd.setError((e as Error).message);}}
 async function download(id:string){
  const r=await cmd.command<{filename:string;mime:string;base64:string}>("cms_case_file_download",{p_file:id});
  if(r){const b=Uint8Array.from(atob(r.base64.replace(/\s/g,"")),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([b],{type:r.mime})),a=document.createElement("a");a.href=url;a.download=r.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 }
 const actions=detail?workflowActions(detail):[],next=detail?nextCaseAction(detail,actions):null,chosen=actions.some(a=>a.id===action)?action:next,copy=chosen?{...ACTION_COPY[chosen],...(chosen==="document_prepare"&&next==="document_prepare"?{title:"Prepare the explanation request",submit:"Prepare document"}:{})}:null;
 const needs=chosen==="service_record"?"service_scan":chosen==="explanation_record"?"explanation_signed":chosen==="hearing_hold"?"hearing_record":null;
 function filesFor(value:string){setCategory(value);setTab("files");}
 return <section className="cms-panel p-4 sm:p-5 space-y-4" aria-label="Disciplinary matter workspace">
  {cmd.error&&<p role="alert" className="text-sm text-destructive">{cmd.error}</p>}{cmd.notice&&!cmd.error&&<p role="status" className="text-sm text-primary">{cmd.notice}</p>}
  {loading&&!detail&&<p className="text-sm text-muted-foreground">Loading case…</p>}
  {!detail&&!loading&&<Button variant="outline" onClick={()=>void refresh().catch(e=>cmd.setError(e.message))}>Reload case</Button>}
  {detail&&<>
   <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs text-muted-foreground mb-1">Case {detail.matter.id.slice(0,8)}</p><h3 className="text-xl font-semibold">{detail.matter.subject_snapshot.full_name}</h3><p className="text-sm text-muted-foreground">{detail.matter.subject_snapshot.department} · Manager: {options.managers.find(p=>p.id===detail.matter.manager_id)?.label||"Assigned manager"} · HR: {options.hr.find(p=>p.id===detail.matter.hr_id)?.label||"Assigned HR"}</p></div><div className="flex gap-2 items-center"><Badge variant="secondary">{HUMAN_STATES[detail.matter.state]||detail.matter.state}</Badge><Button variant="outline" size="icon" aria-label="Reload case" disabled={cmd.busy||loading} onClick={()=>void refresh().catch(e=>cmd.setError(e.message))}><RefreshCw className="w-4 h-4"/></Button></div></div>
   {!!detail.referrals.length&&<div role="status" className="border border-amber-500/40 bg-amber-500/10 p-3 rounded-md text-sm flex gap-2"><ShieldAlert className="w-5 h-5 shrink-0"/><div><p className="font-medium">CMA / Court referral — proceeding blocked</p><p>ELRA §37(6). Only historical notes and records can be added.</p></div></div>}
   {detail.events.filter(e=>e.kind==="case_opened").map(e=><div key={e.id} className="border rounded-md p-3"><strong>Case facts</strong><p className="whitespace-pre-wrap break-words">{String(e.data.facts)}</p></div>)}
   <CaseReport site={detail.matter.casino_id} matter={matterId}/>
   <ol className="grid grid-cols-3 sm:grid-cols-6 gap-2" aria-label="Case procedure">{["Facts","Explanation",detail.matter.hearing_required?"Hearing":"Opportunity to respond","Decision","Delivery","Closed"].map((label,i)=><li key={label} className={"border rounded-md p-2 text-xs "+(i===caseStage(detail)?"border-primary bg-primary/10 text-primary":"text-muted-foreground")}><span className="font-medium">{i+1}. {label}</span></li>)}</ol>
   <Tabs value={tab} onValueChange={setTab}>
    <TabsList className="w-full justify-start flex-wrap h-auto gap-1"><TabsTrigger value="action">Next step</TabsTrigger><TabsTrigger value="documents">Documents ({detail.documents.length})</TabsTrigger><TabsTrigger value="files">Attachments ({detail.files.length})</TabsTrigger><TabsTrigger value="history">History ({detail.events.length})</TabsTrigger></TabsList>
    <TabsContent value="action" className="space-y-4">
     {caseStage(detail)===0&&detail.incidents.map(i=><div key={i.id} className="border rounded-md p-4 text-sm"><p className="font-medium">Reported incident · {String(i.snapshot.incident_date||"")} {String(i.snapshot.incident_time||"")}</p><p className="whitespace-pre-wrap mt-2">{String(i.snapshot.incident||"See the linked source incident for reported details.")}</p><p className="text-xs text-muted-foreground mt-2">Incident ID: {i.id}</p></div>)}
     {copy&&chosen?<div className="border rounded-md p-4 space-y-4"><div><p className="text-xs font-medium text-primary uppercase tracking-wide">Next step</p><h4 className="text-lg font-semibold mt-1">{copy.title}</h4><p className="text-sm text-muted-foreground mt-1">{copy.help}</p></div>
      {chosen==="decision_accept"&&detail.matter.proposed_decision_id&&<div className="cms-panel p-3 text-sm"><p className="font-medium">Proposed decision</p>{detail.decisions.filter(d=>d.id===detail.matter.proposed_decision_id).map(d=><div key={String(d.id)}><p>{String(d.outcome||"").replace(/_/g," ")}</p><p className="whitespace-pre-wrap text-muted-foreground">{String(d.reasons||"")}</p></div>)}</div>}
      {chosen==="service_record"&&detail.documents.length>0&&<Button variant="outline" onClick={()=>void showDocument(String(existingCaseValues(detail,"service_record").document_id||detail.documents.at(-1)!.id))}>Preview / print document</Button>}
      {needs&&!detail.files.some(f=>f.category===needs)&&<div className="flex flex-wrap gap-2 items-center border border-dashed rounded-md p-3"><p className="text-sm flex-1">Add the {FILE_LABELS[needs].toLowerCase()} first, if this action requires it.</p><Button size="sm" variant="outline" onClick={()=>filesFor(needs)}><Upload className="w-4 h-4 mr-2"/>Upload attachment</Button></div>}
      <WorkflowForm key={chosen+"-"+detail.matter.version} busy={cmd.busy} fields={fieldsFor(chosen,detail,options)} initialValues={existingCaseValues(detail,chosen)} submitLabel={copy.submit} onSubmit={data=>record(chosen,data)}/>
      {chosen==="decision_accept"&&actions.some(a=>a.id==="decision_reject")&&<Button variant="outline" disabled={cmd.busy} onClick={()=>setAction("decision_reject")}>Return proposal for correction</Button>}
     </div>:<div className="border rounded-md p-5"><p className="font-medium">{detail.referrals.length?"This proceeding is on hold.":["closed","cancelled"].includes(detail.matter.state)?"This matter is complete.":"Waiting for the responsible person or required record."}</p><p className="text-sm text-muted-foreground mt-1">Use Documents and History to review what has already been recorded.</p></div>}
     <Button variant="outline" size="sm" onClick={()=>setMore(v=>!v)} disabled={cmd.busy}>{more?"Hide additional actions":"Other case actions"}<ChevronRight className="w-4 h-4 ml-2"/></Button>
     {more&&<div className="grid gap-2 sm:grid-cols-2">{actions.filter(a=>a.id!==chosen).map(a=><Button key={a.id} variant="outline" className="justify-start h-auto whitespace-normal py-3 text-left" disabled={cmd.busy} onClick={()=>{setAction(a.id);setMore(false);}}>{ACTION_COPY[a.id]?.title||a.label}</Button>)}</div>}
    </TabsContent>
    <TabsContent value="documents" className="space-y-3">
     <p className="text-sm text-muted-foreground">Preview and print the exact version. Delivery is recorded separately in the next step.</p>
     {!detail.documents.length&&<div className="border rounded-md p-6 text-center text-sm text-muted-foreground">No documents prepared yet.</div>}
     {detail.documents.map(d=>{const service=detail.services.filter(s=>s.document_id===d.id&&!detail.services.some(n=>n.supersedes_id===s.id));return <div key={d.id} className="border rounded-md p-4"><div className="flex flex-wrap gap-3 justify-between items-center"><div className="flex gap-3 items-center"><FileBarChart className="w-5 h-5 text-primary"/><div><p className="font-medium">{DOC_TITLES[d.kind]||d.kind}</p><p className="text-xs text-muted-foreground">Version {d.version} · prepared {eat(d.issued_at)}</p></div></div><Button variant="outline" size="sm" onClick={()=>void showDocument(d.id)}>Preview / print</Button></div>{service.length?<div className="text-xs text-muted-foreground mt-3 space-y-1">{service.map(s=><p key={s.id} className="flex gap-1 items-center"><CheckCircle2 className="w-3.5 h-3.5 text-primary"/>Delivered {eat(s.occurred_at)} · {s.served_by} · {s.method==="refused"?"Receipt refused; witness recorded":"Signed receipt"}{s.witness_name?" · "+s.witness_name:""}</p>)}</div>:<Badge variant="outline" className="mt-3">Delivery not recorded</Badge>}</div>;})}
     {detail.warnings.length>0&&<div className="border rounded-md p-4"><h4 className="font-semibold">Warning validity</h4>{detail.warnings.map(w=><p key={w.id} className="text-sm mt-2">{DOC_TITLES[w.kind]} · issued {w.issued_on} · expires {w.expires_on} · {w.withdrawn?"Withdrawn; history kept":w.expires_on<=new Date(Date.parse(detail.server_now)+10800000).toISOString().slice(0,10)?"Expired":"See as-of report for active status"}</p>)}</div>}
    </TabsContent>
    <TabsContent value="files" className="space-y-3"><p className="text-sm text-muted-foreground">Private case attachments. Uploading does not record delivery or receipt.</p>
     <form onSubmit={upload} className="border rounded-md p-4 grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-sm">Document / evidence type<select className={CONTROL} value={category} onChange={e=>setCategory(e.target.value)}>{Object.entries(FILE_LABELS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label className="grid gap-1 text-sm">PDF, JPEG or PNG · up to 5 MiB<Input type="file" accept="application/pdf,image/jpeg,image/png" required onChange={e=>setFile(e.target.files?.[0]||null)}/></label><Button className="sm:col-span-2" disabled={cmd.busy||!file}><Upload className="w-4 h-4 mr-2"/>{cmd.busy?"Uploading…":"Upload private attachment"}</Button></form>
     {detail.files.map(f=><div key={f.id} className="border rounded-md p-3 flex items-center justify-between gap-3"><div className="min-w-0"><p className="text-sm font-medium truncate">{f.filename}</p><p className="text-xs text-muted-foreground">{FILE_LABELS[f.category]||f.category} · {eat(f.recorded_at)}</p></div><Button variant="outline" size="sm" disabled={cmd.busy} onClick={()=>void download(f.id)}><Download className="w-4 h-4 mr-2"/>Download</Button></div>)}
    </TabsContent>
    <TabsContent value="history" className="space-y-3">
     <section className="space-y-2" aria-label="Original incident record">
       <h4 className="font-medium">Original incident record</h4>
       {detail.incidents.map(item=><article key={item.id} className="border rounded-md p-3 text-sm space-y-1">
         <strong>{String(item.snapshot.violation_type||"Incident")} · {String(item.snapshot.incident_date||"")} {String(item.snapshot.incident_time||"").slice(0,5)} EAT</strong>
         <p className="whitespace-pre-wrap break-words">{String(item.snapshot.incident||"No description recorded.")}</p>
         {!!item.snapshot.comments&&<p className="whitespace-pre-wrap break-words">Comment · {String(item.snapshot.comments)}</p>}
         {typeof item.snapshot.photo_url==="string"&&<IncidentPhotoButton label="Original photo" site={detail.matter.casino_id} row={{
           id:item.id,photo_url:item.snapshot.photo_url,incident_date:String(item.snapshot.incident_date||""),incident_time:String(item.snapshot.incident_time||""),
         }}/>}
         <p className="text-muted-foreground">{[item.snapshot.cctv_observer,item.snapshot.manager,item.snapshot.table_name].filter(Boolean).map(String).join(" · ")} · #{item.id.slice(0,8)}</p>
       </article>)}
       <div className="flex gap-2 flex-wrap">
         {detail.files.length>0&&<Button type="button" size="sm" variant="outline" onClick={()=>setTab("files")}>View evidence and attachments ({detail.files.length})</Button>}
         {detail.documents.length>0&&<Button type="button" size="sm" variant="outline" onClick={()=>setTab("documents")}>View documents ({detail.documents.length})</Button>}
       </div>
     </section>
     <ol className="space-y-3">{detail.events.map(e=><li key={e.id} className="border-l-2 border-primary/30 pl-4 py-1"><p className="font-medium text-sm">{ACTION_COPY[e.kind]?.title||e.kind.replace(/_/g," ")}</p><p className="text-xs text-muted-foreground">{eat(e.recorded_at)} · version {e.version}</p><details className="mt-1"><summary className="text-xs cursor-pointer text-muted-foreground">Recorded details</summary><dl className="text-sm mt-2 space-y-1">{Object.entries(e.data).filter(([,v])=>typeof v==="string"||typeof v==="boolean").map(([k,v])=><div key={k}><dt className="text-xs text-muted-foreground">{k.replace(/_/g," ")}</dt><dd className="whitespace-pre-wrap break-words">{String(v)}</dd></div>)}</dl></details></li>)}</ol></TabsContent>
   </Tabs>
  </>}
  {preview&&<CaseDocumentView document={preview} onClose={()=>setPreview(null)}/>}
 </section>;
}
