import {useEffect,useState} from "react";
import {peopleRpc} from "./people-api";
import {usePeopleCommand} from "./use-people-command";
import {BUTTON,CONTROL,type Choice} from "./people-types";
export function StaffCardPanel({casinoId}:{casinoId:string}){
 const [employees,setEmployees]=useState<Choice[]>([]),[employee,setEmployee]=useState(""),[action,setAction]=useState("issue"),[uid,setUid]=useState(""),[reason,setReason]=useState("");
 const cmd=usePeopleCommand(),setError=cmd.setError;
 useEffect(()=>{let live=true;peopleRpc<{employees:Choice[]}>("cms_staff_correction_context",{p_casino:casinoId,p_session:null}).then(c=>{if(live)setEmployees(c.employees);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[casinoId,setError]);
 return <details><summary>Personal staff card issue / lost-card revocation</summary><p>Each card is linked to an employee ID. Revoke a lost card first, then issue its replacement. Guest card identifiers are rejected. Card possession alone does not prove physical presence.</p>
 {cmd.error&&<p role="alert">{cmd.error}</p>}{cmd.notice&&<p role="status">{cmd.notice}</p>}
 <form className="grid gap-2" onSubmit={async e=>{e.preventDefault();await cmd.command("cms_staff_card_manage_v2",{p_casino:casinoId,p_employee:employee,p_action:action,p_uid:action==="issue"?uid:null,p_reason:reason},async()=>{setUid("");setReason("");});}}>
 <label>Employee ID / name<select className={CONTROL} required value={employee} onChange={e=>setEmployee(e.target.value)}><option value="">Select employee</option>{employees.map(e=><option key={e.id} value={e.id}>{e.label} · {e.id}</option>)}</select></label>
 <label>Card action<select className={CONTROL} value={action} onChange={e=>setAction(e.target.value)}><option value="issue">Issue personal staff card</option><option value="revoke">Revoke current card</option></select></label>
 {action==="issue"&&<label>New personal staff card<input type="password" className={CONTROL} required maxLength={128} autoComplete="off" value={uid} onChange={e=>setUid(e.target.value)}/></label>}
 <label>Reason / replacement reference<textarea className={CONTROL} required value={reason} onChange={e=>setReason(e.target.value)}/></label>
 <button className={BUTTON} disabled={cmd.busy}>Record staff card action</button></form></details>;
}
