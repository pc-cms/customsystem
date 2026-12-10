import {useEffect,useState} from "react";
import {peopleRpc,eat} from "./people-api";
import {BUTTON,CONTROL,HUMAN_STATES,type LinkOptions,type MatterSummary} from "./people-types";
import {usePeopleCommand} from "./use-people-command";
import {CaseWorkspace} from "./CaseWorkspace";
import {MonthlyDashboard,PolicyPanel} from "./PeopleReports";
import {useAuth} from "@/lib/auth-context";
type Incident={id:string;incident_date:string;incident_time:string};
export function CaseQueuePanel({casinoId,incidents,canRead}:{casinoId:string;incidents:Incident[];canRead:boolean}){
 const {roles}=useAuth();
 const [options,setOptions]=useState<LinkOptions>({employees:[],managers:[],hr:[]}),[cases,setCases]=useState<MatterSummary[]>([]);
 const [incident,setIncident]=useState(""),[employee,setEmployee]=useState(""),[manager,setManager]=useState(""),[hr,setHr]=useState(""),[related,setRelated]=useState(""),[reason,setReason]=useState(""),[selected,setSelected]=useState("");
 const cmd=usePeopleCommand();
 const refresh=async()=>{if(canRead)setCases(await peopleRpc("cms_case_inbox_v2",{p_casino:casinoId}));};
 const setError=cmd.setError;
 useEffect(()=>{let live=true;Promise.all([peopleRpc<LinkOptions>("cms_case_link_options",{p_casino:casinoId}),canRead?peopleRpc<MatterSummary[]>("cms_case_inbox_v2",{p_casino:casinoId}):Promise.resolve([])]).then(([o,c])=>{if(live){setOptions(o);setCases(c);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[casinoId,canRead,setError]);
 return <section aria-label="Disciplinary case queue" className="cms-panel p-4 space-y-4 mb-4">
  <h2 className="text-lg font-semibold">Incident-linked disciplinary matters</h2>
  <p>An incoming incident is an allegation. Findings require a human decision and separate HR review. Original CCTV incidents remain in the existing journal.</p>
  {cmd.error&&<p role="alert">{cmd.error}</p>}{cmd.notice&&<p role="status">{cmd.notice}</p>}
  {incidents.length > 0 && <form className="grid gap-3 md:grid-cols-2" onSubmit={async e=>{e.preventDefault();await cmd.command("cms_case_open_v2",{p_casino:casinoId,p_incident:incident,p_employee:employee,p_manager:manager,p_hr:hr,p_matter:related||null,p_unrelated_rationale:reason||null},refresh);}}>
   <label>Source incident<select required className={CONTROL} value={incident} onChange={e=>setIncident(e.target.value)}><option value="">Select existing incident</option>{incidents.map(i=><option key={i.id} value={i.id}>{i.incident_date} {i.incident_time} · Incident {i.id}</option>)}</select></label>
   {([["Employee",employee,setEmployee,options.employees],["Assigned manager",manager,setManager,options.managers],["HR controller",hr,setHr,options.hr]] as const).map(([label,value,setter,list])=><label key={label}>{label}<select required className={CONTROL} value={value} onChange={e=>{setter(e.target.value);if(label==="Employee")setRelated("");}}><option value="">Select {label.toLowerCase()}</option>{list.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>)}
   {canRead&&<label>Related existing matter<select className={CONTROL} value={related} onChange={e=>setRelated(e.target.value)}><option value="">New matter (server checks existing matters)</option>{cases.filter(c=>c.employee_id===employee).map(c=><option key={c.id} value={c.id}>{c.full_name} · {HUMAN_STATES[c.state]} · {c.id}</option>)}</select></label>}
   {roles.some(r=>["hr","super_admin"].includes(r))&&!related&&<label>HR/legal rationale if this is a separate unrelated matter<textarea className={CONTROL} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
   <button type="submit" disabled={cmd.busy} className={BUTTON}>Link case to incident</button>
  </form>}
  {canRead&&<>
   <h3 className="font-semibold">Assigned manager inbox / HR oversight</h3>
   <button className={BUTTON} disabled={cmd.busy} onClick={()=>void refresh().catch(e=>cmd.setError(e.message))}>Refresh queue</button>
   <ul>{cases.map(c=><li key={c.id}><button className="underline text-left py-2" onClick={()=>setSelected(c.id)}>{c.full_name} · {c.department} · {c.referred?"Blocked: CMA / Court":HUMAN_STATES[c.state]} · {eat(c.created_at)} · {c.incident_ids.length} source incident(s)</button></li>)}</ul>
   {!cases.length&&<p>No assigned matters.</p>}
   {selected&&<CaseWorkspace key={selected} matterId={selected} options={options} onChanged={refresh}/>}
   <MonthlyDashboard casinoId={casinoId}/>
   <PolicyPanel casinoId={casinoId} canReview={roles.some(r=>["hr","super_admin"].includes(r))}/>
  </>}
 </section>;
}
