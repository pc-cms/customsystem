import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {DepartmentEditor,EmployeeDepartment} from "./DepartmentEditor";
const state=vi.hoisted(()=>({roles:["hr"],site:"synthetic",rpc:vi.fn().mockResolvedValue({data:"new-department",error:null}),invalidate:vi.fn(),rows:[{id:"office",casino_id:"synthetic",name:"Office",rota_group:"Office",is_default:true},{id:"support",casino_id:"synthetic",name:"Support",rota_group:"Office",is_default:false}]}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:state.roles,casinoId:state.site})}));
vi.mock("@tanstack/react-query",()=>({useQueryClient:()=>({invalidateQueries:state.invalidate})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:state.rpc}}));
vi.mock("@/hooks/use-hr-departments",()=>({ROTA_GROUPS:["Pit","Floor","Security","Office","Unassigned"],useHrDepartments:()=>({data:state.rows,isError:false})}));
afterEach(()=>{cleanup();state.roles=["hr"];state.site="synthetic";state.rpc.mockClear();state.invalidate.mockClear()});
it("creates and edits departments with a stable Rota group",async()=>{
 render(<DepartmentEditor site="synthetic"/>);fireEvent.click(screen.getByRole("button",{name:"Manage departments"}));
 fireEvent.change(screen.getByLabelText("Department name"),{target:{value:"Synthetic Reception Support"}});fireEvent.click(screen.getByRole("button",{name:"Create department"}));
 await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith("hr_department_save",{_casino:"synthetic",_id:null,_name:"Synthetic Reception Support",_rota_group:"Office"}));
 await waitFor(()=>expect(screen.getByRole("button",{name:"Edit Support"})).not.toBeDisabled());
 fireEvent.click(screen.getByRole("button",{name:"Edit Support"}));fireEvent.change(screen.getByLabelText("Department name"),{target:{value:"Technical Support"}});fireEvent.click(screen.getByRole("button",{name:"Save department"}));
 await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith("hr_department_save",{_casino:"synthetic",_id:"support",_name:"Technical Support",_rota_group:"Office"}));
});
it("assigns an employee's department without changing shift rules",async()=>{
 render(<EmployeeDepartment person={{id:"employee",casino_id:"synthetic",department:"Office"}}/>);
 fireEvent.change(screen.getByLabelText("Employee department"),{target:{value:"support"}});
 await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith("hr_employee_department_set",{_employee:"employee",_department:"support"}));
});
it.each(["manager","finance_manager"])("keeps department management unavailable to %s",role=>{
 state.roles=[role];render(<DepartmentEditor site="synthetic"/>);expect(screen.queryByRole("button")).toBeNull();
});
it("does not edit another location's catalogue",()=>{
 state.site="other";render(<DepartmentEditor site="synthetic"/>);expect(screen.queryByRole("button")).toBeNull();
});
