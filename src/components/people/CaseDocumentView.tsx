import {useState} from "react";
import PrintPortal from "@/components/cage/PrintPortal";
import {peopleRpc,eat} from "./people-api";
import {BUTTON,DOC_TITLES} from "./people-types";
export type PrintableDocument={id:string;sha256:string;payload:{matter_id:string;kind:string;version:number;issued_at:string;employee:{full_name:string;department:string;position:string};branding:{name:string;logo_url:string|null};incidents:{id:string;snapshot:Record<string,unknown>}[];content:Record<string,unknown>;participants?:Record<string,string>;fact_review?:Record<string,unknown>;receipt_notice:string}};
const labels:Record<string,string>={hr_review:"Independent HR review",rights:"Hearing rights",occurred_at:"Actual recorded occurrence",facts:"Facts observed",allegations:"Specific allegations",rule_reference:"Applicable rule / procedure",evidence_review:"Evidence and uncertainties",evidence_access:"Evidence access arrangements",response_due:"Requested response deadline",understood_language:"Language / interpretation",hearing_at:"Hearing time",place:"Place",chair_name:"Independent chair",representative_kind:"Representation",representative_name:"Representative",minutes:"Hearing minutes",employee_response:"Employee response considered",representative_record:"Representation at the hearing",reasons:"Decision reasons",outcome:"Human decision",challenge_route:"Review / appeal route",challenge_deadline:"Review / appeal deadline",improvement:"Required improvement and support",issued_on:"Actual issue date",expires_on:"Operative until 00:00 EAT on",expiry_semantics:"Expiry rule",policy_version:"Reviewed policy version",note:"Record",preparation_hours:"Normal preparation time (hours)",employee_opportunity:"Employee opportunity"};
function Structured({data}:{data:Record<string,unknown>}){
 return <>{Object.entries(data).map(([key,value])=>{
  if(value===null||value===undefined||["id","matter_id","actor_id","decision_id","file_id","scan_id","supersedes_id","kind","base64","chair_id","recorded_at","created_at","independence_declared","no_inference_from_silence","response_considered"].includes(key))return null;
  if(key==="findings"&&Array.isArray(value))return <section key={key}><h3>Individual human findings</h3><ol>{value.map((f,i)=><li key={i}><strong>{String(f.allegation)}</strong><p>Finding: {f.finding==="confirmed"?"Established":"Not established"}</p><p>Reasons: {String(f.reason)}</p></li>)}</ol></section>;
  if(typeof value==="object"&&!Array.isArray(value))return <section key={key}><h3>{key.replace(/_/g," ")}</h3><Structured data={value as Record<string,unknown>}/></section>;
  if(!labels[key])return null;
  return <section key={key}><h3>{labels[key]}</h3><p>{typeof value==="string"&&(key.endsWith("_at")||key==="response_due")?eat(String(value)):String(value).replace(/_/g," ")}</p></section>;
 })}</>;
}
export function CaseDocumentView({document:doc,onClose}:{document:PrintableDocument;onClose:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const p=doc.payload,logo=p.branding.logo_url&&((p.branding.logo_url.startsWith("/")&&!p.branding.logo_url.startsWith("//"))||p.branding.logo_url.startsWith("https://"))?p.branding.logo_url:null;
 async function print(){setBusy(true);setError("");try{await peopleRpc("cms_case_document_access",{p_document:doc.id,p_action:"print_requested"});window.print();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <PrintPortal><style>{`
 .cms-print-root:has(.people-print-sheet){position:fixed;inset:0;z-index:100;background:#e5e7eb;overflow:auto;color:#111;padding:20px;}
 .people-print-toolbar{max-width:210mm;margin:0 auto 12px;display:flex;gap:10px;align-items:center;background:white;padding:10px;}
 .people-print-sheet{box-sizing:border-box;width:210mm;min-height:297mm;margin:auto;background:white;padding:18mm;font:11pt/1.45 Arial,sans-serif;page:people-case;}
 .people-print-sheet header{display:flex;align-items:center;gap:20px;border-bottom:2px solid #333;padding-bottom:12px;}
 .people-print-sheet img{width:40mm;max-height:25mm;object-fit:contain;}
 .people-print-sheet h1{font-size:18pt;margin:15px 0 8px;}.people-print-sheet h3{font-size:11pt;font-weight:bold;margin:12px 0 3px;}.people-print-sheet p{white-space:pre-wrap;overflow-wrap:anywhere;margin:3px 0 8px;}.people-print-sheet section{break-inside:auto;}.people-print-sheet h3{break-after:avoid;}.people-print-sheet footer{font-size:8pt;overflow-wrap:anywhere;border-top:1px solid #999;margin-top:20px;padding-top:8px;}
 @page people-case{size:A4 portrait;margin:12mm;}
 @media print{html:has(.people-print-sheet),body:has(.people-print-sheet),.cms-print-root:has(.people-print-sheet){page:people-case;}body:has(.people-print-sheet)>*:not(.cms-print-root){display:none!important;}.cms-print-root:has(.people-print-sheet){display:block!important;position:static!important;overflow:visible!important;padding:0!important;background:white!important;}.people-print-toolbar{display:none!important;}.people-print-sheet{width:auto!important;min-height:0!important;margin:0!important;padding:0!important;box-shadow:none!important;}.people-print-sheet header,.people-print-sheet footer,.people-print-sheet .people-receipt{break-inside:avoid;}.people-print-sheet{font-size:10.5pt;line-height:1.35;}.people-print-sheet .people-receipt{break-after:avoid;}.people-print-sheet h3{font-size:10.5pt;margin:9px 0 2px;}.people-print-sheet p{margin:2px 0 6px;}.people-print-sheet[data-kind="hearing_record_outcome"]{font-size:10pt;line-height:1.3;}.people-print-sheet[data-kind="hearing_record_outcome"] h3{font-size:10pt;margin:7px 0 2px;}}
 `}</style>
 <div className="people-print-toolbar"><button className={BUTTON} onClick={onClose}>Close document preview</button><button className={BUTTON} disabled={busy} onClick={()=>void print()}>Print / save PDF</button><span>Printing does not record service.</span>{error&&<p role="alert">{error}</p>}</div>
 <article data-kind={p.kind} className="people-print-sheet" aria-label="Printable disciplinary document">
  <header>{logo&&<img src={logo} referrerPolicy="no-referrer" alt={p.branding.name+" logo"}/>}<div><strong>{p.branding.name}</strong><p>CONFIDENTIAL — EMPLOYEE / AUTHORIZED CASE PARTICIPANTS</p></div></header>
  <h1>{DOC_TITLES[p.kind]||p.kind}</h1>
  <p>Employee: <strong>{p.employee.full_name}</strong><br/>Department: {p.employee.department} · Position: {p.employee.position}</p>
  <p>Incident ID(s): {p.incidents.map(i=>i.id).join(", ")}<br/>Matter: {p.matter_id}<br/>Document version: {p.version} · Prepared: {eat(p.issued_at)}</p>
  {p.participants&&<p>Assigned manager: {p.participants.manager_name}<br/>HR controller: {p.participants.hr_name}<br/>Prepared by: {p.participants.prepared_by}</p>}
  {p.fact_review&&<Structured data={p.fact_review}/>}
  <Structured data={p.content}/>
  {p.kind==="hearing_notice"&&<p>You may be assisted by a fellow employee or trade union representative. Normally allow at least 48 hours from actual service to prepare. Contact the assigned manager / HR to arrange evidence access, interpretation or address preparation concerns. An independent chair will hear the matter.</p>}
  {p.kind==="employee_explanation"&&<><h3>Employee explanation (attach additional signed pages if needed)</h3><div style={{minHeight:"70mm",borderBottom:"1px solid #777"}}/><p>Employee name / signature: ______________________ Date and time: ______________</p><p>Manager name / signature (receipt only, not agreement with the contents): ______________________ Date and time received: ______________</p></>}
  {p.kind==="explanation_request"&&<p>This is an opportunity to respond. No finding of misconduct has been made by this request. Missing an explanation does not establish guilt.</p>}
  <section className="people-receipt"><h3>Receipt acknowledgment</h3>{p.kind==="hearing_record_outcome"&&<p>Incident ID(s): {p.incidents.map(i=>i.id).join(", ")} · document version {p.version}</p>}<p>Employee signature (receipt only): __________________ Date / time: ____________</p><p>Served by: __________________ If receipt refused, witness name / signature: __________________</p></section>
  <footer>{p.receipt_notice}<br/>Evidence of actual service must be recorded separately against this exact version.<br/>SHA256: {doc.sha256}</footer>
 </article></PrintPortal>;
}
