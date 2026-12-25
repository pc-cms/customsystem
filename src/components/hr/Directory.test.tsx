import {afterEach, expect, it, vi} from "vitest";
import {cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Directory} from "./Directory";
import type {Employee} from "@/hooks/use-payroll";

vi.mock("@/lib/auth-context",()=>({useAuth:()=>({user:{id:"demo"},roles:["hr"]})}));
vi.mock("@/hooks/use-module-permissions",()=>({useMyEffectivePerms:()=>({data:[]})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{}}));
const m=vi.hoisted(()=>({mutate:vi.fn(),rpc:vi.fn()}));
vi.mock("../people/people-api",()=>({peopleRpc:m.rpc}));
vi.mock("@/hooks/use-payroll",()=>({useEndEmployeeEmployment:()=>({mutateAsync:m.mutate,isPending:false})}));
vi.mock("@/components/SignedImage",()=>({SignedImage:({alt}:{alt:string})=><img alt={alt}/>}));
afterEach(()=>{cleanup();vi.unstubAllEnvs();m.rpc.mockReset();m.mutate.mockReset();});

it("distinguishes contract dates and preserves the filtered list when returning from a profile",async()=>{
  m.rpc.mockResolvedValue(null);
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
  const filters = screen.getByRole("button",{name:"Filters"});
  expect(filters.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(filters);
  expect(filters.getAttribute("aria-expanded")).toBe("true");
  const active = screen.getByRole("button",{name:/^Active/});
  fireEvent.click(active);
  expect(active).toHaveAttribute("aria-pressed","true");
  const contracts = screen.getByRole("button",{name:/Contract review/});
  fireEvent.click(contracts);
  expect(contracts.getAttribute("aria-pressed")).toBe("true");
  expect(active).toHaveAttribute("aria-pressed","false");
  expect(screen.getByText("3 of 5 employees")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Department"),{target:{value:"Office"}});
  fireEvent.click(screen.getByRole("link",{name:"Review contract"}));
  expect(screen.getByRole("button",{name:"Job & access"})).toHaveAttribute("aria-current","page");
  expect(screen.getByRole("heading",{name:"Sample 2"})).toBeTruthy();
  fireEvent.click(screen.getByText("← Employees"));
  expect(screen.getByText("1 of 5 employees")).toBeTruthy();
  fireEvent.click(screen.getByText("Reset"));
  expect(screen.getByText("5 of 5 employees")).toBeTruthy();
  client.clear();
});

it("groups Transfer with Edit, enlarges the portrait and requires explicit end-of-employment confirmation",async()=>{
  vi.stubEnv("VITE_STAFF_MOBILITY","true");
  m.rpc.mockImplementation(async (name,params)=>{
    if(name==="cms_staff_mobility"&&params.p_action==="History")return {
      current:{position:"Staff",department:"Floor",salary:"100",jobs:{}},
      version:"1",name:"Sample employee",moves:[],destinations:[{id:"other",name:"Other casino"}],
    };
    throw Error("No source");
  });
  m.mutate.mockResolvedValue(undefined);
  const employee={id:"sample",full_name:"Sample employee",casino_id:"local",department:"Floor",position:"Staff",
    employment_date:"2026-01-01",payroll_status:"active",photo_url:"sample.jpg"} as Employee;
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<MemoryRouter initialEntries={["/staff/master?profile=sample"]}><QueryClientProvider client={client}>
    <Directory employees={[employee]} site="local" photo={()=> <img alt="Staff portrait"/>} canEdit/>
  </QueryClientProvider></MemoryRouter>);
  const edit=screen.getByRole("link",{name:"Edit employee"});
  const transfer=await screen.findByRole("button",{name:"Transfer"});
  expect(transfer.closest(".ep-head-actions")).toBe(edit.closest(".ep-head-actions"));
  fireEvent.click(transfer);
  expect(screen.getByLabelText("Destination casino")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  fireEvent.click(screen.getByRole("button",{name:"Enlarge photo of Sample employee"}));
  const portrait=screen.getByRole("dialog",{name:"Sample employee"});
  expect(within(portrait).getByRole("img",{name:"Sample employee"})).toBeVisible();
  fireEvent.click(within(portrait).getByRole("button",{name:"Close"}));
  fireEvent.click(screen.getByRole("button",{name:"End employment"}));
  const confirm=screen.getByRole("dialog",{name:"End employment"});
  expect(m.mutate).not.toHaveBeenCalled();
  fireEvent.change(within(confirm).getByLabelText("Final employment date · EAT"),{target:{value:"2026-12-20"}});
  fireEvent.click(within(confirm).getByRole("button",{name:"Confirm end of employment"}));
  await waitFor(()=>expect(m.mutate).toHaveBeenCalledExactlyOnceWith({id:"sample",site:"local",day:"2026-12-20"}));
  expect(await screen.findByRole("heading",{name:"Employee List"})).toBeTruthy();
  client.clear();
});


it("offers an enlarged photo from the normal scoped Employee List without opening the profile",()=>{
 m.rpc.mockResolvedValue(null);
 const staff=[{id:"photo",casino_id:"local",full_name:"Synthetic portrait",department:"Pit",position:"Dealer",payroll_status:"active",photo_url:"photo/portrait.jpg"},
  {id:"outside",casino_id:"other",full_name:"Other location",photo_url:"outside/portrait.jpg"}] as Employee[];
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 render(<MemoryRouter initialEntries={["/staff/master"]}><QueryClientProvider client={client}>
  <Directory employees={staff} site="local" canEdit={false} photo={e=><img src="/synthetic.jpg" alt={e.full_name}/>}/>
 </QueryClientProvider></MemoryRouter>);
 expect(screen.getByLabelText("Photo preview for Synthetic portrait")).toBeInTheDocument();
 expect(screen.queryByText("Other location")).toBeNull();
 expect(screen.queryByRole("figure")).toBeNull();
 expect(screen.queryByRole("heading",{name:"Synthetic portrait"})).toBeNull();
});
