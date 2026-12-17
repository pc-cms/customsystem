import {useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {useAuth} from "@/lib/auth-context";
import {useCasino} from "@/lib/casino-context";
import {supabase} from "@/integrations/supabase/client";
import type {Employee} from "@/hooks/use-payroll";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter,DialogDescription} from "@/components/ui/dialog";
export function EmployeeBankDetails({person}:{person:Employee}){
 const {roles,casinoId}=useAuth(),{activeCasinoId}=useCasino();
 const allowed=casinoId===person.casino_id&&activeCasinoId===person.casino_id&&roles.some(r=>["hr","finance_manager"].includes(r));
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [name,setName]=useState(""),[account,setAccount]=useState(""),[code,setCode]=useState(""),[branch,setBranch]=useState("");
 const qc=useQueryClient();
 if(!allowed)return null;
 const close=(value:boolean)=>{if(!busy){setOpen(value);if(!value){setName("");setAccount("");setCode("");setBranch("");setError("")}}};
 const bank=person.bank;
 return <div className="space-y-2"><h3 className="font-semibold">Bank details</h3>
  <p>{bank?.bank_name||"No bank recorded"} · {bank?.account_number?"•••• "+bank.account_number.slice(-4):"No account"}</p>
  <p className="text-xs">Bank code: {bank?.bank_code||"—"} · Branch code: {bank?.branch_code||"—"}</p>
  <Button size="compact" variant="outline" onClick={()=>{setName(bank?.bank_name||"");setAccount(bank?.account_number||"");setCode(bank?.bank_code||"");setBranch(bank?.branch_code||"");setOpen(true)}}>Edit bank details</Button>
  <Dialog open={open} onOpenChange={close}><DialogContent><DialogHeader><DialogTitle>Bank details · {person.full_name}</DialogTitle></DialogHeader>
   <DialogDescription>Saves this employee’s primary account and updates draft payroll payment details. Approved payroll months keep their original details.</DialogDescription>
   <label>Bank name<Input autoComplete="off" disabled={busy} value={name} maxLength={100} onChange={e=>setName(e.target.value)}/></label>
   <label>Account number<Input autoComplete="off" disabled={busy} value={account} maxLength={64} onChange={e=>setAccount(e.target.value)}/></label>
   <label>Bank code<Input autoComplete="off" disabled={busy} value={code} maxLength={32} onChange={e=>setCode(e.target.value)}/></label>
   <label>Branch code<Input autoComplete="off" disabled={busy} value={branch} maxLength={32} onChange={e=>setBranch(e.target.value)}/></label>
   {error&&<p role="alert">{error}</p>}
   <DialogFooter><Button disabled={busy} variant="outline" onClick={()=>close(false)}>Cancel</Button><Button disabled={busy||!account.trim()||!code.trim()} onClick={async()=>{
    setBusy(true);setError("");
    try{
     const {error}=await supabase.rpc("hr_employee_bank_save" as never,{_employee:person.id,_bank_name:name,_account:account,_bank_code:code,_branch:branch} as never);
     if(error)throw Error("Save unavailable");
     setOpen(false);setName("");setAccount("");setCode("");setBranch("");
     for(const key of ["employees","payroll_entries","payroll_bank_export","payroll_audit_log"])void qc.invalidateQueries({queryKey:[key]});
    }catch{setError("Bank save could not be confirmed. Refresh this employee card before retrying.")}
    finally{setBusy(false)}
   }}>Save bank details</Button></DialogFooter>
  </DialogContent></Dialog>
 </div>;
}
