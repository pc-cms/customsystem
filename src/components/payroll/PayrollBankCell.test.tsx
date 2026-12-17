import {afterEach,expect,it,vi} from "vitest";
import {cleanup,render,screen} from "@testing-library/react";
import {PayrollBankCell} from "./PayrollBankCell";
import type {PayrollEntry} from "@/hooks/use-payroll";
const state=vi.hoisted(()=>({roles:["hr"],site:"synthetic"}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:state.roles,casinoId:state.site})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:"synthetic"})}));
const entry={casino_id:"synthetic",snapshot_bank_name:"Synthetic Bank",snapshot_account_number:"SYN00001234",snapshot_bank_code:"SYN",snapshot_branch_code:"001"} as PayrollEntry;
afterEach(()=>{cleanup();state.roles=["hr"];state.site="synthetic"});
it.each(["hr","finance_manager"])("shows all bank fields read-only to local %s",role=>{
 state.roles=[role];render(<PayrollBankCell entry={entry}/>);
 expect(screen.getByText("Synthetic Bank")).toBeTruthy();expect(screen.getByText("•••• 1234")).toBeTruthy();expect(screen.getByText("SYN / 001")).toBeTruthy();
 expect(screen.queryByRole("button")).toBeNull();expect(screen.queryByRole("textbox")).toBeNull();expect(document.body.textContent).not.toContain("SYN00001234");
});
it.each(["manager","super_admin"])("does not reveal banks to %s without a local HR/Finance role",role=>{
 state.roles=[role];render(<PayrollBankCell entry={entry}/>);expect(screen.getByText("Restricted")).toBeTruthy();
});
it("denies foreign-branch finance",()=>{
 state.roles=["finance_manager"];state.site="other";render(<PayrollBankCell entry={entry}/>);expect(screen.getByText("Restricted")).toBeTruthy();
});
