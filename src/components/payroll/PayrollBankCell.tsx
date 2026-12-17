import {useAuth} from "@/lib/auth-context";
import {useCasino} from "@/lib/casino-context";
import type {PayrollEntry} from "@/hooks/use-payroll";
export function PayrollBankCell({entry}:{entry:PayrollEntry}){
 const {roles,casinoId}=useAuth(),{activeCasinoId}=useCasino();
 if(casinoId!==entry.casino_id||activeCasinoId!==entry.casino_id||!roles.some(r=>["hr","finance_manager"].includes(r)))return <span>Restricted</span>;
 return <span className="text-xs" title="Edit bank details in the employee card">
  <span className="block">{entry.snapshot_bank_name||"—"}</span>
  <span className="font-mono">{entry.snapshot_account_number?"•••• "+entry.snapshot_account_number.slice(-4):"Missing"}</span>
  <span className="block text-muted-foreground">{entry.snapshot_bank_code||"—"} / {entry.snapshot_branch_code||"—"}</span>
 </span>;
}
