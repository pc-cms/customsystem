import {afterEach, expect, it, vi} from "vitest";
import {cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Directory} from "./Directory";
import type {Employee} from "@/hooks/use-payroll";

vi.mock("@/lib/auth-context",()=>({useAuth:()=>({user:{id:"demo"},roles:["hr"]})}));
vi.mock("@/hooks/use-module-permissions",()=>({useMyEffectivePerms:()=>({data:[]})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{}}));
vi.mock("../people/people-api",()=>({peopleRpc:async()=>{throw Error("No source")}}));
afterEach(cleanup);

it("distinguishes contract dates and preserves the filtered list when returning from a profile",async()=>{
  const day = (delta:number)=>new Date(Date.now()+10800000+delta*86400000).toISOString().slice(0,10);
  const staff = [-1,0,30,31,null,-2].map((days,i)=>({
    id:String(i), full_name:"Sample "+i, casino_id:i===5?"other":"local", department:i===2?"Office":"Floor",
    contract_end:days===null?null:day(days), payroll_status:"active", position:"Staff",
  })) as Employee[];
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<MemoryRouter initialEntries={["/staff/master"]}><QueryClientProvider client={client}>
    <Directory employees={staff} site="local" photo={()=>null} canEdit={false}/>
  </QueryClientProvider></MemoryRouter>);
  expect(screen.queryByText("Add employee")).toBeNull();
  expect(screen.queryByText("Sample 5")).toBeNull();
  for (const [i,status] of ["Expired","Ends today","Due soon"].entries()) {
    const row = screen.getByText("Sample "+i).closest("tr")!;
    expect(within(row).getByText(status)).toBeTruthy();
  }
  const contracts = screen.getByRole("button",{name:/Contract review/});
  fireEvent.click(contracts);
  expect(contracts.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("3 of 5 employees")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Department"),{target:{value:"Office"}});
  fireEvent.click(screen.getByText("Sample 2"));
  expect(screen.getByRole("heading",{name:"Sample 2"})).toBeTruthy();
  fireEvent.click(screen.getByText("← Employees"));
  expect(screen.getByText("1 of 5 employees")).toBeTruthy();
  fireEvent.click(screen.getByText("Reset"));
  expect(screen.getByText("5 of 5 employees")).toBeTruthy();
  client.clear();
});

it("combines status with department and clears conflicting active-only shortcuts",()=>{
  const employees=["active","inactive","inactive"].map((payroll_status,i)=>({
    id:String(i),full_name:"Example "+i,casino_id:"scope",department:i===2?"Pit":"Floor",payroll_status
  })) as Employee[];
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}>
    <Directory site="scope" employees={employees} canEdit={false} photo={()=>null}/>
  </QueryClientProvider></MemoryRouter>);
  fireEvent.click(screen.getByRole("button",{name:/Active/}));
  fireEvent.change(screen.getByLabelText("Employment status"),{target:{value:"inactive"}});
  fireEvent.change(screen.getByLabelText("Department"),{target:{value:"Floor"}});
  expect(screen.getByText("Example 1")).toBeTruthy();
  expect(screen.queryByText("Example 0")).toBeNull();
  expect(screen.queryByText("Example 2")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:/Reset/}));
  expect(screen.getAllByText(/^Example /)).toHaveLength(3);
});
