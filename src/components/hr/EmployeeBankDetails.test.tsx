import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {EmployeeBankDetails} from "./EmployeeBankDetails";
import type {Employee} from "@/hooks/use-payroll";
const state=vi.hoisted(()=>({roles:["hr"],site:"synthetic",rpc:vi.fn().mockResolvedValue({error:null}),invalidate:vi.fn()}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:state.roles,casinoId:state.site})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:"synthetic"})}));
vi.mock("@tanstack/react-query",()=>({useQueryClient:()=>({invalidateQueries:state.invalidate})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:state.rpc}}));
const person={id:"employee",casino_id:"synthetic",full_name:"Synthetic Employee",bank:{bank_name:"Synthetic Bank",account_number:"SYN00001234",bank_code:"SYN",branch_code:"001"}} as Employee;
afterEach(()=>{cleanup();state.roles=["hr"];state.site="synthetic";state.rpc.mockReset().mockResolvedValue({error:null});state.invalidate.mockClear()});
it.each(["hr","finance_manager"])("allows local %s to edit all bank fields in the employee card",async role=>{
 state.roles=[role];render(<EmployeeBankDetails person={person}/>);
 expect(screen.queryByDisplayValue("SYN00001234")).toBeNull();fireEvent.click(screen.getByRole("button",{name:"Edit bank details"}));
 expect(screen.getByLabelText("Bank name")).toHaveProperty("value","Synthetic Bank");
 fireEvent.change(screen.getByLabelText("Account number"),{target:{value:"SYN00005678"}});fireEvent.click(screen.getByRole("button",{name:"Save bank details"}));
 await waitFor(()=>expect(state.rpc).toHaveBeenCalledOnce());
 expect(state.rpc).toHaveBeenCalledWith("hr_employee_bank_save",{_employee:"employee",_bank_name:"Synthetic Bank",_account:"SYN00005678",_bank_code:"SYN",_branch:"001"});
});
it("fails closed without logging account values when a save is uncertain",async()=>{
 state.rpc.mockRejectedValueOnce(Error("Synthetic transport failure"));render(<EmployeeBankDetails person={person}/>);fireEvent.click(screen.getByRole("button",{name:"Edit bank details"}));fireEvent.click(screen.getByRole("button",{name:"Save bank details"}));await waitFor(()=>expect(screen.getByRole("alert").textContent).toMatch(/could not be confirmed/));
});
it.each(["manager","super_admin"])("does not infer bank editing permission from %s",role=>{
 state.roles=[role];render(<EmployeeBankDetails person={person}/>);expect(screen.queryByRole("button")).toBeNull();expect(document.body.textContent).toBe("");
});
it("denies foreign-branch finance",()=>{
 state.roles=["finance_manager"];state.site="other";render(<EmployeeBankDetails person={person}/>);expect(screen.queryByRole("button")).toBeNull();
});
