import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {MemoryRouter} from "react-router-dom";
import {HrListMemory} from "./list-memory";
import Payroll from "@/pages/Payroll";

const auth=vi.hoisted(()=>({roles:["manager"]}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>auth}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{code:"ARU"}})}));
vi.mock("@/hooks/use-business-day-closure",()=>({useEffectiveBusinessDate:()=>({data:"2026-01-01"})}));
vi.mock("@/hooks/use-payroll",()=>({
  usePayrollPeriods:()=>({data:[1,2].map(month=>({id:String(month),year:2026,month,status:"draft"}))}),
  useCreatePayrollPeriod:()=>({}),useDuplicatePayrollPeriod:()=>({})
}));
afterEach(cleanup);
const page=(scope:string,shown=true)=><MemoryRouter>
  <HrListMemory scope={scope}>{shown && <Payroll/>}</HrListMemory>
</MemoryRouter>;
it("restores the period search within HR and clears it on site change",()=>{
  auth.roles=["manager"];
  const view=render(page("user:site-a"));
  expect(screen.queryByRole("columnheader",{name:"Action"})).toBeNull();
  fireEvent.change(screen.getByPlaceholderText("Search period or status"),{target:{value:"Feb"}});
  view.rerender(page("user:site-a",false));
  view.rerender(page("user:site-a"));
  expect(screen.getByPlaceholderText("Search period or status")).toHaveValue("Feb");
  view.rerender(page("user:site-b"));
  expect(screen.getByPlaceholderText("Search period or status")).toHaveValue("");
});
it("keeps the period actions for HR",()=>{
  auth.roles=["hr"];
  render(page("hr:site-a"));
  expect(screen.getByRole("columnheader",{name:"Action"})).toBeVisible();
  expect(screen.getAllByRole("button",{name:"Duplicate"})).toHaveLength(2);
});
