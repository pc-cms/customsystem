import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {MemoryRouter, Route, Routes} from "react-router-dom";
import {afterEach, expect, it, vi} from "vitest";
import {StaffPresencePage} from "@/pages/People";
import {staffDay} from "./business-staff";
import {breakStats} from "./StaffBreaks";

const {rpc} = vi.hoisted(() => ({rpc:vi.fn()}));
vi.mock("./people-api", () => ({PEOPLE_BUILD_ENABLED:true, peopleRpc:rpc, eat:(date:string) => date}));
vi.mock("@/lib/auth-context", () => ({useAuth:() => ({user:{id:"manager"}, casinoId:"aru", roles:["manager"]})}));
vi.mock("@/lib/casino-context", () => ({useCasino:() => ({activeCasino:{id:"aru", code:"ARU", name:"Arusha"}})}));
vi.mock("@/integrations/supabase/client", () => ({supabase:{}}));
vi.mock("@/components/layout/PageShell", () => ({PageShell:({children}:{children:React.ReactNode}) => <main>{children}</main>}));
vi.mock("@/components/layout/PageHeader", () => ({PageHeader:({title}:{title:string}) => <h1>{title}</h1>}));

afterEach(cleanup);

const now = "2026-12-20T01:42:30+03:00";
const person = (id:string,name:string,department:string) => ({id,name,department,position:"Staff",
  presence:"inside" as const, breaks:[], planned:[]});
const closed = {start_at:"2026-12-19T22:50:00+03:00", end_at:"2026-12-19T23:15:00+03:00", status:"complete" as const};
const open = {start_at:"2026-12-20T01:30:00+03:00", end_at:null, status:"open" as const};

it("opens Breaks within Check-in and compares live and planned breaks across midnight", async () => {
  const people = [
    {...person("1","Avery Example","Floor"), presence:"away", breaks:[closed,open]},
    {...person("2","Bailey Sample","Pit"), planned:[
      {start_at:"2026-12-20T01:20:00+03:00",end_at:"2026-12-20T01:40:00+03:00"},
      {start_at:"2026-12-20T01:40:00+03:00",end_at:"2026-12-20T02:00:00+03:00"},
    ]},
    {...person("3","Cameron Demo","Floor"), breaks:[closed]},
    {...person("4","Dorian Sample","Office"), presence:"ended",
      breaks:[{...closed,status:"review",end_at:null}]},
  ];
  rpc.mockImplementation(async (name:string) => {
    if (name === "cms_people_capabilities") return {presence:true,staff_actual:true};
    if (name === "cms_staff_actual_desk") return {desk_version:2, date:"2026-12-20", observed_at:now, people:[], attendance:[], plans:[], presence:[]};
    if (name === "cms_staff_correction_context") return {employees:[],proposals:[],sessions:[],events:[]};
    if (name === "cms_staff_breaks") return {business_date:"2026-12-19", observed_at:now, people};
    throw new Error(name);
  });
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/people/staff"]}>
    <Routes><Route path="/people/staff" element={<StaffPresencePage/>}/></Routes>
  </MemoryRouter></QueryClientProvider>);

  await screen.findByRole("table",{name:"Staff check-in list"});
  fireEvent.click(screen.getByRole("button",{name:/^Breaks$/}));
  const table = await screen.findByRole("table",{name:"Staff breaks"});
  expect(rpc).toHaveBeenCalledWith("cms_staff_breaks",{p_casino:"aru"});
  expect(screen.getByText(/Business day.*19 Dec/i)).toBeVisible();
  const active = within(table).getByRole("row",{name:/Avery Example/});
  expect(within(active).getByText("On break")).toBeVisible();
  expect(within(active).getByText(/^12:3[0-9]$/)).toBeVisible();
  expect(within(active).getByText("37 min")).toBeVisible();
  const waiting = within(table).getByRole("row",{name:/Bailey Sample/});
  expect(within(waiting).getByText("01:20 – 02:00")).toBeVisible();
  expect(within(waiting).getByText("Due now")).toBeVisible();
  expect(within(table).getByRole("row",{name:/Cameron Demo.*At work.*25 min/})).toBeVisible();
  expect(within(table).getByRole("row",{name:/Dorian Sample.*Incomplete record/})).toBeVisible();

  fireEvent.click(within(screen.getByRole("group",{name:"Filter breaks"})).getByRole("button",{name:/Due now/}));
  expect(within(table).queryByRole("row",{name:/Avery Example/})).toBeNull();
  expect(within(table).getByRole("row",{name:/Bailey Sample/})).toBeVisible();
  fireEvent.change(screen.getByLabelText("Department"),{target:{value:"Floor"}});
  expect(screen.getByText("No breaks match these filters.")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:/^Check-in$/}));
  expect(await screen.findByRole("table",{name:"Staff check-in list"})).toBeVisible();
  client.clear();
});

it("clips daily totals at 07:00 EAT without restarting an ongoing timer", () => {
  const afterOpen = "2026-12-20T07:12:00+03:00";
  const day = staffDay(afterOpen);
  const result = breakStats({...person("1","Avery Example","Floor"),
    breaks:[closed,{...open,start_at:"2026-12-20T06:50:00+03:00"}]}, Date.parse(afterOpen), day.from);
  expect(day.date).toBe("2026-12-20");
  expect(result.current).toBe(22*60_000);
  expect(result.total).toBe(12*60_000);
});
