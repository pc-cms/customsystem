import {useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {useAuth} from "@/lib/auth-context";
import {useCasino} from "@/lib/casino-context";
import {supabase} from "@/integrations/supabase/client";
import type {PayrollEntry} from "@/hooks/use-payroll";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter,DialogDescription} from "@/components/ui/dialog";

export function PayrollBankCell({entry,editable}:{entry:PayrollEntry;editable:boolean}){
 const {roles,casinoId}=useAuth(),{activeCasinoId}=useCasino();
 const allowed=casinoId===entry.casino_id&&roles.some(r=>["hr","finance_manager"].includes(r));
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [account,setAccount]=useState(""),[code,setCode]=useState(""),[branch,setBranch]=useState("");
 const qc=useQueryClient();
 if(!allowed||activeCasinoId!==entry.casino_id)return <span>Restricted</span>;
 const close=(value:boolean)=>{if(!busy){setOpen(value);if(!value){setAccount("");setCode("");setBranch("");setError("")}}};
 return <>
  <span className="font-mono text-xs">{entry.snapshot_account_number?"•••• "+entry.snapshot_account_number.slice(-4):"Missing"}</span>
  {editable&&<Button size="compact" variant="ghost" onClick={()=>{setAccount(entry.snapshot_account_number);setCode(entry.snapshot_bank_code);setBranch(entry.snapshot_branch_code);setOpen(true)}} aria-label={"Edit bank details for "+entry.snapshot_full_name}>Edit</Button>}
  <Dialog open={open} onOpenChange={close}><DialogContent><DialogHeader><DialogTitle>Bank details · {entry.snapshot_full_name}</DialogTitle></DialogHeader>
   <DialogDescription>Saves the primary account and this draft’s payment details. Other payroll months keep their payment details.</DialogDescription>
   <label>Account number<Input autoComplete="off" disabled={busy} value={account} maxLength={64} onChange={e=>setAccount(e.target.value)}/></label>
   <label>Bank code<Input autoComplete="off" disabled={busy} value={code} maxLength={32} onChange={e=>setCode(e.target.value)}/></label>
   <label>Branch code<Input autoComplete="off" disabled={busy} value={branch} maxLength={32} onChange={e=>setBranch(e.target.value)}/></label>
   {error&&<p role="alert">{error}</p>}
   <DialogFooter><Button disabled={busy} variant="outline" onClick={()=>close(false)}>Cancel</Button><Button disabled={busy||!account.trim()||!code.trim()} onClick={async()=>{
    setBusy(true);setError("");
    try {
     const {error}=await supabase.rpc("payroll_save_bank" as never,{_entry:entry.id,_bank_name:"",_account:account,_bank_code:code,_branch:branch} as never);
     if(error)throw Error("Save unavailable");
     setOpen(false);setAccount("");setCode("");setBranch("");
     for(const key of ["employees","payroll_entries","payroll_bank_export","payroll_audit_log"])void qc.invalidateQueries({queryKey:[key]});
    } catch {setError("Bank save could not be confirmed. Refresh this draft to check the current details before retrying.")}
    finally {setBusy(false)}
   }}>Save bank details</Button></DialogFooter>
  </DialogContent></Dialog>
 </>;
}
