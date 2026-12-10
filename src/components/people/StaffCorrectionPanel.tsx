import {useEffect,useState} from "react";
import {peopleRpc,eat} from "./people-api";
import {BUTTON,CONTROL,type Choice} from "./people-types";
import {eatInputIso} from "./people-time";
import {usePeopleCommand} from "./use-people-command";
type Change={operation:string;event_kind?:string;target_event_id?:string;occurred_at?:string|null};
type Context={actor_id:string;can_review:boolean;employees:Choice[];sessions:{id:string;employee_id:string;full_name:string;state:string;last_event_at:string}[];events:{event_id:string;kind:string;event_kind?:string;occurred_at:string|null;recorded_at:string;method:string;voided?:boolean}[];proposals:{id:string;actor_id:string;employee_id:string;session_id:string|null;reason:string;source_reference:string;changes:Change[];recorded_at:string;review:{approved:boolean;note:string}|null}[]};
export function StaffCorrectionPanel({casinoId}:{casinoId:string}){
 const [context,setContext]=useState<Context|null>(null),[session,setSession]=useState(""),[employee,setEmployee]=useState(""),[operation,setOperation]=useState("append_manual"),[kind,setKind]=useState("start"),[target,setTarget]=useState(""),[time,setTime]=useState(""),[unknown,setUnknown]=useState(false),[changes,setChanges]=useState<Change[]>([]),[reason,setReason]=useState(""),[source,setSource]=useState(""),[proposal,setProposal]=useState(""),[approved,setApproved]=useState(""),[confirmed,setConfirmed]=useState(false),[note,setNote]=useState("");
 const cmd=usePeopleCommand();
 const refresh=async()=>setContext(await peopleRpc("cms_staff_correction_context",{p_casino:casinoId,p_session:session||null}));
 const setError=cmd.setError;
 useEffect(()=>{let live=true;setContext(null);setChanges([]);peopleRpc<Context>("cms_staff_correction_context",{p_casino:casinoId,p_session:session||null}).then(c=>{if(live)setContext(c);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[casinoId,session,setError]);
 const current=context?.sessions.find(s=>s.id===session),employeeId=current?.employee_id||employee;
 function add(e:React.FormEvent){e.preventDefault();setChanges(a=>[...a,{operation,...(operation==="append_manual"?{event_kind:kind}:{target_event_id:target}),...(operation!=="void"?{occurred_at:unknown?null:eatInputIso(time)}:{})}]);setTime("");setUnknown(false);setTarget("");}
 return <details className="border rounded-md p-3"><summary>Confirmed manual fallback / attendance corrections</summary>
 <p>Proposals do not change attendance. A different authorized manager / HR confirms the actual source and approves. Original card events remain. Unknown actual times remain unknown; server recording time is separate.</p>
 {cmd.error&&<p role="alert">{cmd.error}</p>}{cmd.notice&&<p role="status">{cmd.notice}</p>}
 <button className={BUTTON} disabled={cmd.busy} onClick={()=>void refresh().catch(e=>cmd.setError(e.message))}>Refresh correction history</button>
 {context&&<>
 <label className="block">Staff shift/session<select className={CONTROL} value={session} onChange={e=>{setSession(e.target.value);setTarget("");setOperation("append_manual");}}><option value="">New manual session (must start explicitly)</option>{context.sessions.map(s=><option key={s.id} value={s.id}>{s.full_name} · {s.state} · recorded {eat(s.last_event_at)} · {s.id}</option>)}</select></label>
 {!session&&<label className="block">Employee for manual fallback<select className={CONTROL} value={employee} onChange={e=>setEmployee(e.target.value)}><option value="">Select employee</option>{context.employees.map(e=><option key={e.id} value={e.id}>{e.label}</option>)}</select></label>}
 <h4>Effective event history</h4><ul>{context.events.map(e=><li key={e.event_id}>{e.kind||e.event_kind} · actual {e.occurred_at?eat(e.occurred_at):"Unknown"} · server recorded {eat(e.recorded_at)} · {e.method} {e.voided&&" · Voided by approved correction"}</li>)}</ul>
 <form onSubmit={add} className="grid gap-2">
 <label>Proposed correction<select className={CONTROL} value={operation} onChange={e=>setOperation(e.target.value)}><option value="append_manual">Add confirmed manual fact</option>{session&&<><option value="change_time">Correct actual time</option><option value="void">Void an event (retain original)</option></>}</select></label>
 {operation==="append_manual"?<label>Explicit staff action<select className={CONTROL} value={kind} onChange={e=>setKind(e.target.value)}><option value="start">Start shift / check-in</option><option value="temporary_exit">Temporary exit</option><option value="return">Return / check-in</option><option value="end">End shift / check-out</option></select></label>:<label>Exact event<select className={CONTROL} value={target} onChange={e=>setTarget(e.target.value)} required><option value="">Select event</option>{context.events.map(e=><option value={e.event_id} key={e.event_id}>{e.kind||e.event_kind} · {e.occurred_at||"actual time unknown"} · {e.event_id}</option>)}</select></label>}
 {operation!=="void"&&<><label>Actual EAT time<input className={CONTROL} type="datetime-local" required={!unknown} disabled={unknown} value={time} onChange={e=>setTime(e.target.value)}/></label><label><input type="checkbox" checked={unknown} onChange={e=>setUnknown(e.target.checked)}/> Actual time unknown — retain as unknown</label></>}
 <button className={BUTTON} disabled={cmd.busy||changes.length>=50||!employeeId}>Add to proposed batch</button>
 </form>
 <ol>{changes.map((c,i)=><li key={i}>{c.operation.replace(/_/g," ")} · {c.event_kind||c.target_event_id} · {c.operation==="void"?"Original retained":c.occurred_at||"Actual time unknown"}<button className={BUTTON} onClick={()=>setChanges(a=>a.filter((_,n)=>n!==i))}>Remove row</button></li>)}</ol>
 <form className="grid gap-2" onSubmit={async e=>{e.preventDefault();await cmd.command("cms_staff_correction_propose",{p_casino:casinoId,p_employee:employeeId,p_session:session||null,p_changes:changes,p_reason:reason,p_source_reference:source},async()=>{setChanges([]);setReason("");setSource("");await refresh();});}}>
 <label>Reason for correction / reader or connection failure<textarea className={CONTROL} required value={reason} onChange={e=>setReason(e.target.value)}/></label>
 <label>Actual supporting source / signed record reference<textarea className={CONTROL} required value={source} onChange={e=>setSource(e.target.value)}/></label>
 <button className={BUTTON} disabled={cmd.busy||!changes.length||!employeeId}>Submit batch for independent confirmation</button></form>
 <h4>Correction proposals and reviews</h4><ul>{context.proposals.map(p=><li className="border-b py-2" key={p.id}>{p.id} · recorded {eat(p.recorded_at)}<p>Reason: {p.reason}. Source: {p.source_reference}.</p><ul>{p.changes.map((c,i)=><li key={i}>{c.operation} · {c.event_kind||c.target_event_id} · {c.occurred_at||"Unknown actual time"}</li>)}</ul><p>{p.review?(p.review.approved?"Approved":"Rejected")+" · "+p.review.note:"Pending — facts unchanged"}</p></li>)}</ul>
 {context.can_review&&<form className="grid gap-2" onSubmit={async e=>{e.preventDefault();await cmd.command("cms_staff_correction_review",{p_proposal:proposal,p_approve:approved==="true",p_confirmed_actual_record:confirmed,p_note:note},async()=>{setProposal("");setApproved("");setConfirmed(false);setNote("");await refresh();});}}>
 <label>Pending proposal (another person)<select className={CONTROL} required value={proposal} onChange={e=>setProposal(e.target.value)}><option value="">Select proposal</option>{context.proposals.filter(p=>!p.review&&p.actor_id!==context.actor_id).map(p=><option key={p.id} value={p.id}>{p.id} · {p.reason}</option>)}</select></label>
 <label>Human review<select className={CONTROL} required value={approved} onChange={e=>setApproved(e.target.value)}><option value="">Select decision</option><option value="true">Approve confirmed facts</option><option value="false">Reject with reason</option></select></label>
 <label><input type="checkbox" required={approved==="true"} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I checked the actual supporting source; any unknown times remain unknown</label>
 <label>Independent review reasons<textarea className={CONTROL} required value={note} onChange={e=>setNote(e.target.value)}/></label>
 <button className={BUTTON} disabled={cmd.busy}>Record independent attendance review</button></form>}
 </>}
 </details>;
}
