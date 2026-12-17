import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {PayrollBankCell} from "./PayrollBankCell";
import type {PayrollEntry} from "@/hooks/use-payroll";
const state=vi.hoisted(()=>({roles:["hr"],site:"synthetic",rpc:vi.fn().mockResolvedValue({error:null}),invalidate:vi.fn()}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:state.roles,casinoId:state.site})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:"synthetic"})}));
vi.mock("@tanstack/react-query",()=>({useQueryClient:()=>({invalidateQueries:state.invalidate})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:state.rpc}}));
const entry={id:"entry",employee_id:"employee",casino_id:"synthetic",snapshot_full_name:"Synthetic Employee",snapshot_account_number:"SYN00001234",snapshot_bank_code:"SYN",snapshot_branch_code:"SYN"} as PayrollEntry;
afterEach(()=>{cleanup();state.roles=["hr"];state.site="synthetic";state.rpc.mockClear();state.invalidate.mockClear()});
it("masks bank details until the authorised editor is opened",()=>{
 render(<PayrollBankCell entry={entry} editable/>);
 expect(screen.getByText("•••• 1234")).toBeTruthy();expect(screen.queryByDisplayValue("SYN00001234")).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:/Edit bank/}));
 expect(screen.getByLabelText("Account number")).toHaveProperty("value","SYN00001234");
});
it.each(["hr","finance_manager"])("allows local %s to save only through the guarded RPC",async role=>{
 state.roles=[role];render(<PayrollBankCell entry={entry} editable/>);
 fireEvent.click(screen.getByRole("button",{name:/Edit bank/}));
 fireEvent.change(screen.getByLabelText("Account number"),{target:{value:"SYN00005678"}});
 fireEvent.click(screen.getByRole("button",{name:"Save bank details"}));
 await waitFor(()=>expect(state.rpc).toHaveBeenCalledOnce());
 expect(state.rpc).toHaveBeenCalledWith("payroll_save_bank",{_entry:"entry",_bank_name:"",_account:"SYN00005678",_bank_code:"SYN",_branch:"SYN"});
});
it("denies manager and foreign-branch finance before revealing values",()=>{
 state.roles=["manager"];const {rerender}=render(<PayrollBankCell entry={entry} editable/>);
 expect(screen.getByText("Restricted")).toBeTruthy();expect(screen.queryByRole("button")).toBeNull();
 state.roles=["finance_manager"];state.site="other";rerender(<PayrollBankCell entry={entry} editable/>);
 expect(screen.queryByText("•••• 1234")).toBeNull();expect(state.rpc).not.toHaveBeenCalled();
});
it("does not infer bank permission from admin-only access",()=>{
 state.roles=["super_admin"];render(<PayrollBankCell entry={entry} editable/>);expect(screen.getByText("Restricted")).toBeTruthy();
});
it("has no editor on signed payroll",()=>{
 render(<PayrollBankCell entry={entry} editable={false}/>);expect(screen.queryByRole("button")).toBeNull();
});
