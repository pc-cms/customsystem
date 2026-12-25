import {isHrOperator} from "@/lib/hr-access";
import {useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {useAuth} from "@/lib/auth-context";
import {supabase} from "@/integrations/supabase/client";
import {useHrDepartments,ROTA_GROUPS,type HrDepartment} from "@/hooks/use-hr-departments";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
export function DepartmentEditor({site,members}:{site:string;members?:{id:string;full_name:string;department:string;hr_department_id?:string|null}[]}){
 const {roles,casinoId}=useAuth(),query=useHrDepartments(site),qc=useQueryClient();
 const [open,setOpen]=useState(false),[id,setId]=useState<string|null>(null),[name,setName]=useState(""),[group,setGroup]=useState("Office"),[busy,setBusy]=useState(false),[error,setError]=useState("");
 if(casinoId!==site||!isHrOperator(roles))return null;
 const current=query.data?.find(d=>d.id===id);
 const assigned=(members||[]).filter(e=>e.hr_department_id===id||(!e.hr_department_id&&current?.is_default&&e.department===current.rota_group));
 const edit=(d?:HrDepartment)=>{setId(d?.id||null);setName(d?.name||"");setGroup(d?.rota_group||"Office");setError("")};
 return <><Button size="compact" variant="outline" onClick={()=>{edit();setOpen(true)}}>Manage departments</Button>
 <Dialog open={open} onOpenChange={v=>{if(!busy)setOpen(v)}}><DialogContent><DialogHeader><DialogTitle>Departments</DialogTitle><DialogDescription>Create or rename departments for this location. Rota groups retain existing shift rules.</DialogDescription></DialogHeader>
 {query.isError?<p role="alert">Departments unavailable. Check the release migration.</p>:<><div className="max-h-48 overflow-auto">{query.data?.map(d=><div className="flex justify-between gap-2 py-1" key={d.id}><span>{d.name} · {d.rota_group}</span><Button size="compact" variant="ghost" disabled={busy} onClick={()=>edit(d)}>Edit {d.name}</Button></div>)}</div>
 {current&&members&&<div className="max-h-40 overflow-auto border rounded p-2"><p className="text-sm font-medium">Employees in {current.name} ({assigned.length})</p>{assigned.map(e=><p className="text-sm" key={e.id}>{e.full_name}</p>)}{!assigned.length&&<p className="text-sm text-muted-foreground">No employees assigned.</p>}</div>}
 {current&&!members&&<p className="text-sm text-muted-foreground">Open Employee List and select this department to view its members.</p>}
 <form className="space-y-3" onSubmit={async e=>{e.preventDefault();if(busy||!name.trim())return;setBusy(true);setError("");try{
  const {error}=await supabase.rpc("hr_department_save" as never,{_casino:site,_id:id,_name:name.trim(),_rota_group:group} as never);if(error)throw Error("Save failed");edit();await qc.invalidateQueries({queryKey:["hr-departments"]});await qc.invalidateQueries({queryKey:["employees"]});
 }catch{setError("Department could not be saved. Check duplicate names, location and Rota group.")}finally{setBusy(false)}}}>
 <label>Department name<Input value={name} maxLength={80} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
 <label>Rota group<select className="block h-9 w-full border rounded bg-background" value={group} disabled={busy} onChange={e=>setGroup(e.target.value)}>{ROTA_GROUPS.map(g=><option key={g}>{g}</option>)}</select></label>
 <div className="flex gap-2"><Button type="submit" disabled={busy||!name.trim()}>{id?"Save department":"Create department"}</Button>{id&&<Button type="button" variant="outline" disabled={busy} onClick={()=>edit()}>New department</Button>}</div>
 </form></>}{error&&<p role="alert">{error}</p>}
 </DialogContent></Dialog></>;
}
export function EmployeeDepartment({person}:{person:{id:string;casino_id:string;department:string;hr_department_id?:string|null}}){
 const {roles,casinoId}=useAuth(),query=useHrDepartments(person.casino_id),qc=useQueryClient();
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const rows=query.data?.filter(d=>d.rota_group===person.department)||[];
 const selected=rows.find(d=>d.id===person.hr_department_id)?.id||rows.find(d=>d.is_default)?.id||"";
 const canEdit=casinoId===person.casino_id&&isHrOperator(roles);
 return <div className="space-y-2"><label>Department<select aria-label="Employee department" className="block h-9 w-full border rounded bg-background" value={selected} disabled={!canEdit||busy||query.isError||!rows.length} onChange={async e=>{
  setBusy(true);setError("");try{const {error}=await supabase.rpc("hr_employee_department_set" as never,{_employee:person.id,_department:e.target.value} as never);if(error)throw Error("Save failed");await qc.invalidateQueries({queryKey:["employees"]})}catch{setError("Department could not be assigned. Check the employee’s Rota group and location.")}finally{setBusy(false)}
 }}>{!selected&&<option value="">{person.department}</option>}{rows.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
 <p className="text-xs text-muted-foreground">Rota group: {person.department}</p>
 {canEdit&&<DepartmentEditor site={person.casino_id}/>}{(error||query.isError)&&<p role="alert">{error||"Departments unavailable"}</p>}
 </div>;
}
