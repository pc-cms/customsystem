import { Button } from "@/components/ui/button";
import { useState } from "react";
import { BUTTON, CONTROL, type Choice, type Finding } from "./people-types";
export type Values = Record<string,string|boolean|Finding[]>;
export type Field = { name: string; label: string; type?: "text"|"textarea"|"datetime"|"date"|"checkbox"|"boolean"|"select"|"findings"; required?: boolean; options?: Choice[]|((values:Values)=>Choice[]); show?: (values:Values)=>boolean; help?: string };
import {eatInputIso} from "./people-time";
export function WorkflowForm({fields,onSubmit,busy,submitLabel="Save",initialValues={}}:{fields:Field[];onSubmit:(data:Record<string,unknown>)=>Promise<boolean>;busy:boolean;submitLabel?:string;initialValues?:Values}) {
 const [values,setValues]=useState<Values>(()=>initialValues);
 const findings=(values.findings as Finding[]|undefined)||[{allegation:"",finding:"",reason:""}];
 const set=(name:string,value:string|boolean|Finding[])=>setValues(v=>({...v,[name]:value}));
 async function submit(e:React.FormEvent) {
  e.preventDefault();
  const data:Record<string,unknown>={};
  for(const f of fields.filter(f=>!f.show||f.show(values))){
   const v=values[f.name];
   if(f.type==="findings") data[f.name]=findings;
   else if(f.type==="checkbox") data[f.name]=v===true;
   else if(f.type==="boolean") data[f.name]=v==="true";
   else if(f.type==="datetime") {if(v)data[f.name]=eatInputIso(String(v));}
   else if(v!==undefined&&v!=="")data[f.name]=typeof v==="string"?v.trim():v;
  }
  if(await onSubmit(data))setValues(initialValues);
 }
 return <form onSubmit={submit} className="space-y-3"><fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
  {fields.filter(f=>!f.show||f.show(values)).map(f=><label key={f.name} className={"grid gap-1 text-sm "+(f.type==="textarea"||f.type==="findings"?"sm:col-span-2":"")}>
   <span>{f.label}{f.required?" *":""}</span>
   {f.type==="textarea"?<textarea className={CONTROL} required={f.required} rows={3} value={String(values[f.name]||"")} onChange={e=>set(f.name,e.target.value)}/>
   :f.type==="checkbox"?<span className="flex items-start gap-2"><input type="checkbox" required={f.required} checked={values[f.name]===true} onChange={e=>set(f.name,e.target.checked)}/></span>
   :f.type==="select"||f.type==="boolean"?<select className={CONTROL} required={f.required} value={String(values[f.name]||"")} onChange={e=>set(f.name,e.target.value)}><option value="">Select…</option>{(f.type==="boolean"?[{id:"true",label:"Yes"},{id:"false",label:"No"}]:typeof f.options==="function"?f.options(values):f.options||[]).map(o=><option value={o.id} key={o.id}>{o.label}</option>)}</select>
   :f.type==="findings"?<div className="space-y-2">{findings.map((r,i)=><div key={i} className="border rounded-md p-3 grid gap-2">
    <input className={CONTROL} aria-label={"Allegation "+(i+1)} placeholder="Specific allegation" required value={r.allegation} onChange={e=>set("findings",findings.map((x,j)=>j===i?{...x,allegation:e.target.value}:x))}/>
    <select className={CONTROL} aria-label={"Human finding "+(i+1)} required value={r.finding} onChange={e=>set("findings",findings.map((x,j)=>j===i?{...x,finding:e.target.value}:x))}><option value="">Select human finding</option><option value="confirmed">Established by the evidence considered</option><option value="not_established">Not established</option></select>
    <textarea className={CONTROL} aria-label={"Finding reasons "+(i+1)} placeholder="Reasons, evidence and employee response considered" required value={r.reason} onChange={e=>set("findings",findings.map((x,j)=>j===i?{...x,reason:e.target.value}:x))}/>
    {i>0&&<button className={BUTTON} type="button" onClick={()=>set("findings",findings.filter((_,j)=>j!==i))}>Remove allegation row</button>}
   </div>)}<button className={BUTTON} type="button" onClick={()=>set("findings",[...findings,{allegation:"",finding:"",reason:""}])}>Add allegation</button></div>
   :<input className={CONTROL} type={f.type==="datetime"?"datetime-local":f.type==="date"?"date":"text"} required={f.required} value={String(values[f.name]||"")} onChange={e=>set(f.name,e.target.value)}/>}
   {f.help&&<span className="text-xs text-muted-foreground">{f.help}</span>}
  </label>)}
  <Button type="submit" className="sm:col-span-2 h-11" disabled={busy}>{busy?"Saving…":submitLabel}</Button>
 </fieldset></form>;
}
