import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { HrMonth } from "./HrMonth";

vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: "test" }, roles: ["super_admin"] }) }));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:"test",code:"ARU"}})}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const monthApi = vi.hoisted(()=>({ load: vi.fn(async () => ({ from_day: "2026-12-01", actual: [], leave: [], plans: [] })) }));
vi.mock("../people/people-api", () => ({
  peopleRpc: monthApi.load,
  eat: () => "",
}));

afterEach(cleanup);

it("opens old preview links in Summary and keeps the four attendance views on desktop and mobile", async () => {
  const previous = location.href;
  history.replaceState(null, "", "/attendance/monthly?view=preview");
  const client = new QueryClient();
  try {
    render(<QueryClientProvider client={client}>
      <HrMonth casino="test" month="2026-12-01" rows={[]} setMonth={vi.fn()} timesheet={vi.fn()} canEdit={false} />
    </QueryClientProvider>);
    const views=screen.getByRole("combobox",{name:"Monthly attendance view"});
    expect(within(views).getAllByRole("option").map(el=>el.textContent)).toEqual(["Summary","Actual","Difference","Leave"]);
    expect(views).toHaveValue("Summary");
    fireEvent.change(views,{target:{value:"Actual"}});
    expect(views).toHaveValue("Actual");
    expect(await screen.findByLabelText("Department")).toBeTruthy();
    expect(screen.queryByRole("navigation",{name:"Attendance departments"})).toBeNull();
    expect(screen.getAllByRole("combobox",{name:"Department"})).toHaveLength(1);
  } finally {
    history.replaceState(null, "", previous);
    client.clear();
  }
});

it("shows Pit as Live Game and keeps Excel with Import", async () => {
  const client = new QueryClient();
  const row = {
    employee_id: "dealer", full_name: "Synthetic Dealer", department: "Pit",
    job_position: "Dealer", is_pit_boss: false, dealer_category: null, photo_url: null,
    d: "2026-12-01", auto_hours: 8, manual_hours: null, effective_hours: 8,
    raw_value: null, is_holiday: false, holiday_multiplier: 1,
  };
  render(<QueryClientProvider client={client}>
    <HrMonth casino="test" month="2026-12-01" rows={[row]} setMonth={vi.fn()} timesheet={vi.fn()}
      canEdit importAction={<button>Import</button>}/>
  </QueryClientProvider>);
  const filter = await screen.findByRole("combobox",{name:"Department"});
  expect(within(filter).getByRole("option",{name:"Live Game"})).toHaveValue("Pit");
  fireEvent.change(filter,{target:{value:"Pit"}});
  expect(screen.getByText("Synthetic Dealer")).toBeVisible();
  const actions = within(screen.getByRole("group",{name:"Attendance actions"}));
  expect(actions.getByRole("button",{name:"Import"}).nextElementSibling).toBe(actions.getByRole("button",{name:"Excel"}));
  expect(actions.getByRole("button",{name:"Excel"})).toBeEnabled();
  client.clear();
});

it("keeps Arusha Excel disabled for cached or failed actuals", async()=>{
  const client=new QueryClient();
  const row={employee_id:"a", full_name:"Synthetic Staff", department:"Floor",job_position:null,is_pit_boss:false,dealer_category:null,
    photo_url:null,d:"2026-12-21",auto_hours:9,manual_hours:null,effective_hours:9,raw_value:"9",is_holiday:false,holiday_multiplier:1};
  client.setQueryData(["hr-month","test","2026-12-01","test",["super_admin"]],{from_day:"2026-12-01",actual:[],leave:[],plans:[]});
  let fail: (error: Error)=>void=()=>{};
  monthApi.load.mockImplementationOnce(()=>new Promise((_,reject)=>{fail=reject;}));
  render(<QueryClientProvider client={client}>
   <HrMonth casino="test" month="2026-12-01" rows={[row]} decemberMaster setMonth={vi.fn()} timesheet={vi.fn()} canEdit={false}/>
  </QueryClientProvider>);
  const excel=await screen.findByRole("button",{name:"Excel"});
  expect(excel).toBeDisabled();
  fail(Error("Synthetic source failure"));
  await waitFor(()=>expect(screen.getByText(/could not be loaded. Refresh before exporting/)).toBeVisible());
  expect(excel).toBeDisabled();
  client.clear();
});

it("allows Arusha Excel after a fresh successful empty actuals query", async()=>{
  const client=new QueryClient();
  const row={employee_id:"a", full_name:"Synthetic Staff", department:"Floor",job_position:null,is_pit_boss:false,dealer_category:null,
    photo_url:null,d:"2026-12-21",auto_hours:9,manual_hours:null,effective_hours:9,raw_value:"9",is_holiday:false,holiday_multiplier:1};
  render(<QueryClientProvider client={client}>
   <HrMonth casino="test" month="2026-12-01" rows={[row]} decemberMaster setMonth={vi.fn()} timesheet={vi.fn()} canEdit={false}/>
  </QueryClientProvider>);
  await waitFor(()=>expect(screen.getByRole("button",{name:"Excel"})).toBeEnabled());
  client.clear();
});
