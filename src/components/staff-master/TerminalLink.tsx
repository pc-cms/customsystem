import {useEffect,useState} from "react";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";
import {peopleRpc} from "@/components/people/people-api";

type Person={id:string;full_name:string;department:string;payroll_status:string};
type Terminal={id:string;label:string};
export function TerminalLink({casinoId,employees}:{casinoId:string;employees:Person[]}){
 const [open,setOpen]=useState(false),[devices,setDevices]=useState<Terminal[]>([]);
 const [source,setSource]=useState(""),[employee,setEmployee]=useState(""),[number,setNumber]=useState("");
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const single=employees.length===1&&employees[0].payroll_status==="active"?employees[0].id:"";
 useEffect(()=>{
  if(!open)return;
  let live=true;
  setDevices([]);setMessage("");setSource("");setEmployee(single);setNumber("");
  peopleRpc<Terminal[]>("cms_hik_sources",{p_casino:casinoId}).then(list=>{
   if(!live)return;
   setDevices(list);
   if(!list.length)setMessage("No verified terminal at this location.");
   if(list.length===1)setSource(list[0].id);
  }).catch(()=>{if(live)setMessage("Terminal linking is unavailable.");});
  return ()=>{live=false;};
 },[open,casinoId,single]);
 async function save(){
  if(!source||!employee||!number.trim()||busy)return;
  setBusy(true);setMessage("");
  try{
   const result=await peopleRpc<string>("cms_hik_link",{p_casino:casinoId,p_source:source,p_employee:employee,p_number:number.trim()});
   setMessage(result==="linked"?"Terminal ID linked.":"Already linked to this employee.");
  }catch{setMessage("Link not saved. Check the terminal, employee, existing ID and permissions.");}
  finally{setBusy(false);}
 }
 return <>
  <Button size="sm" variant="outline" onClick={()=>setOpen(true)}>Terminal ID</Button>
  <Dialog open={open} onOpenChange={v=>{if(!busy)setOpen(v);}}>
   <DialogContent><DialogHeader><DialogTitle>Link terminal employee ID</DialogTitle>
    <DialogDescription>Select an existing staff member and enter the exact ID from the terminal.</DialogDescription>
   </DialogHeader>
   {devices.length>0&&<form className="grid gap-3" onSubmit={e=>{e.preventDefault();void save();}} onChange={()=>setMessage("")}>
    <label>Terminal<select required className="w-full border bg-background p-2" disabled={busy} value={source} onChange={e=>setSource(e.target.value)}>
     <option value="">Select device</option>{devices.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
    </select></label>
    <label>Staff member<select required className="w-full border bg-background p-2" disabled={busy} value={employee} onChange={e=>setEmployee(e.target.value)}>
     <option value="">Select employee</option>{employees.filter(e=>e.payroll_status==="active").map(e=><option key={e.id} value={e.id}>{e.full_name} · {e.department}</option>)}
    </select></label>
    <label>Terminal employee ID<Input required autoComplete="off" disabled={busy} value={number} maxLength={64} onChange={e=>setNumber(e.target.value)}/></label>
    <Button disabled={busy||!employee||!source||!number.trim()} type="submit">Link ID</Button>
   </form>}
   {message&&<p role="status">{message}</p>}
   </DialogContent>
  </Dialog>
 </>;
}
