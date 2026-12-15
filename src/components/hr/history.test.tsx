import {afterEach,expect,it,vi} from "vitest";
import {render,screen,cleanup,fireEvent,waitFor} from "@testing-library/react";
import {StaffCorrectionEditor} from "../people/StaffCorrectionEditor";
import type {StaffContext} from "../people/staff-desk";
const rpc=vi.hoisted(()=>vi.fn());
vi.mock("../people/people-api",()=>({peopleRpc:rpc,eat:(s:string)=>s}));
afterEach(cleanup);
it("searches outside the latest 200, scopes to the selected person and opens the old event",async()=>{
 const context:StaffContext={actor_id:"reviewer",can_review:true,employees:[{id:"a",label:"Example One"},{id:"b",label:"Example Two"}],
  sessions:Array.from({length:200},(_,i)=>({id:"new"+i,employee_id:"b",full_name:"Example Two",state:"ended"})),events:[],proposals:[]};
 rpc.mockImplementation(async(name:string)=>name==="cms_staff_actual_month"?[
  {employee_id:"a",id:"older",status:"closed",name:"Example One",start_at:"2026-09-08",shift:"N"},
  {employee_id:"b",id:"elsewhere",status:"closed",name:"Example Two",start_at:"2026-09-09",shift:"D"}
 ]:context);
 render(<StaffCorrectionEditor searchHistory context={context} casinoId="test" close={()=>{}} saved={async()=>{}}/>);
 fireEvent.change(screen.getByLabelText("Search staff"),{target:{value:"One"}});
 const staff=screen.getByRole("combobox",{name:/Employee/});
 fireEvent.change(staff,{target:{value:"a"}});
 fireEvent.change(screen.getByLabelText("Search all shifts by month"),{target:{value:"2026-09"}});
 await screen.findByText("1 shift found");
 expect(rpc).toHaveBeenCalledWith("cms_staff_actual_month",{p_casino:"test",p_month:"2026-09-01"});
 expect(screen.queryByText(/2026-09-09/)).toBeNull();
 fireEvent.change(screen.getByRole("combobox",{name:/Shift/}),{target:{value:"older"}});
 await waitFor(()=>expect(rpc).toHaveBeenCalledWith("cms_staff_correction_context",{p_casino:"test",p_session:"older"}));
 expect(rpc.mock.calls.every(c=>["cms_staff_actual_month","cms_staff_correction_context"].includes(c[0]))).toBe(true);
});
