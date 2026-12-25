import { CctvHistory } from "./CctvHistory";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { StaffNavigation } from "../hr/StaffNavigation";
import { CctvWorkspace } from "./CctvWorkspace";
const state = vi.hoisted(() => ({ roles: ["manager"], write: true, rpc: vi.fn(), source:vi.fn(), all:false }));
vi.mock("./people-api", () => ({ peopleRpc: state.rpc }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ roles: state.roles, user: { id: "operator" }, casinoId: "aru" }),
}));
vi.mock("@/hooks/use-module-permissions", () => ({
  useModuleWrite: () => state.write,
  useMyEffectivePerms: () => ({data:state.all?[{module_key:"incidents",can_view:true,day_horizon:"all"}]:[]}),
  useMyModulePermissions: () => ({
    data: new Set(["staff_presence", "employee_playlist", "incidents", "disciplinary_cases"]),
  }),
}));
vi.mock("@/lib/casino-context", () => ({
  useCasino: () => ({ activeCasino: { id: "aru", code: "ARU", name: "Synthetic" } }),
}));
vi.mock("@/hooks/use-license", () => ({ useLicense: () => ({}), hasModule: () => true }));
vi.mock("@/components/SignedImage", () => ({ SignedImage: () => null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {from:state.source} }));
vi.mock("./CaseQueuePanel", () => ({ CaseQueuePanel: () => null }));
const list = {
  managers: [{ id: "m", label: "Manager A" }],
  types: [{ id: "f", area: "floor", label: "Service", active: true }],
  tables: [],
  staff: [
    { id: "p", name: "Sample", department: "Floor", position: "Server", plans: [{ key: "slot1", code: "A" }] },
  ],
};
function mount(route = "/incidents") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <QueryClientProvider client={new QueryClient()}>
        <CctvWorkspace site="aru" legacy={<div>Original journal</div>} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  state.roles = ["manager"];
  state.write = true; state.all=false; state.source.mockReset();
  state.rpc
    .mockReset()
    .mockImplementation(async (name) =>
      name === "cms_report_board" ? null : name === "cms_cctv_options" ? list : name === "cms_cctv_write" ? { id: "demo1" } : [],
    );
});
afterEach(cleanup);
it.each([false,true])("saves one incident from either entry point (dialog=%s)", async (dialog) => {
  state.roles=["surveillance"];
  mount();
  await screen.findByRole("button",{name:"New incident"});
  expect(screen.getAllByRole("form",{name:"New report"})).toHaveLength(1);
  expect(screen.queryByLabelText("More CCTV views")).toBeNull();
  if (dialog) {
    fireEvent.click(screen.getByRole("button", { name: "New incident" }));
    expect(screen.getByRole("dialog",{name:"New incident"})).toBeTruthy();
  }
  fireEvent.change(screen.getByLabelText("Area"),{target:{value:"floor"}});
  fireEvent.change(screen.getByLabelText(/^Type/), { target: { value: "f" } });
  fireEvent.change(screen.getByLabelText("Find staff"),{target:{value:"unknown"}});
  expect(screen.queryByRole("option",{name:/Sample/})).toBeNull();
  fireEvent.change(screen.getByLabelText("Find staff"),{target:{value:"Server"}});
  expect(screen.getByRole("option",{name:/Sample/})).toHaveProperty("value","p");
  fireEvent.change(screen.getByLabelText("Manager on duty"), { target: { value: "m" } });
  fireEvent.change(screen.getByLabelText(/^Participants/), { target: { value: "p" } });
  fireEvent.change(screen.getByLabelText(/^Observed facts/), { target: { value: "Synthetic observation" } });
  await waitFor(()=>expect(screen.getByRole("button", {name:"Send for review"})).toHaveProperty("disabled",false));
  fireEvent.click(screen.getByRole("button", { name: "Send for review" }));
  await waitFor(()=>expect(state.rpc.mock.calls.map(([name])=>name)).toContain("cms_cctv_write"));
  await waitFor(() => expect(screen.getByText(/Saved #DEMO1/)).toBeTruthy());
  const calls = state.rpc.mock.calls.filter(([name]) => name === "cms_cctv_write");
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toMatchObject({
    p_casino: "aru",
    p_action: "Record",
    p_data: { type: "f", area: "floor", kind: "Incident", manager: "m", people: [{ id: "p", plan: "slot1", duty: "Employee" }] },
  });
});
it("keeps the journal available without the site feature", async () => {
  state.rpc.mockRejectedValue(new Error("disabled"));
  mount();
  expect(await screen.findByText("Original journal")).toBeTruthy();
  expect(state.rpc.mock.calls.map(([name]) => name).sort()).toEqual(["cms_cctv_options", "cms_report_board"]);
});
it("does not offer authoring or catalogue controls to read-only staff", async () => {
  state.write = false;
  mount();
  await screen.findByRole("button",{name:"Refresh CCTV"});
  expect(screen.queryByText("New report")).toBeNull();
  expect(screen.queryByText("Types")).toBeNull();
});
it("retains the selected Rota tab without exposing employee or case links to Reception", () => {
  state.roles = ["reception"];
  render(
    <MemoryRouter initialEntries={["/people/staff?view=rota"]}>
      <StaffNavigation />
    </MemoryRouter>,
  );
  expect(screen.getByRole("link", {name:"Check-in"}).getAttribute("aria-current")).toBe("page");
  expect(screen.getAllByRole("link").map((l) => l.textContent)).toEqual(["Check-in"]);
});

it("keeps bookmarked journals readable with one way back to Reports",async()=>{
 state.roles=["surveillance"];
 mount("/incidents?cctv=Journal");
 expect(await screen.findByText("Original journal")).toBeTruthy();
 expect(screen.queryByLabelText("More CCTV views")).toBeNull();
 expect(screen.queryByRole("button",{name:/New report|New incident/})).toBeNull();
 fireEvent.click(screen.getByRole("link",{name:"Reports"}));
 expect(await screen.findByRole("button",{name:"New incident"})).toBeTruthy();
 expect(screen.queryByText("Original journal")).toBeNull();
});

it.each(["/incidents","/incidents?cctv=Manager%20Inbox"])(
 "limits even an admin to the current workspace action at %s",async(route)=>{
 state.roles=["super_admin"];
 state.rpc.mockImplementation(async name=>name==="cms_report_board"?null:name==="cms_cctv_options"
   ? {...list,managers:[{id:"operator",label:"Verified manager"}]} : []);
 mount(route);
 expect(await screen.findByRole("button",{name:"New incident"})).toBeTruthy();
 expect(screen.queryByRole("button",{name:"New report"})).toBeNull();
 if(route==="/incidents") expect(screen.getByRole("link",{name:"Old"})).toHaveAttribute("href","/people/cases?view=inbox");
});

it.each([true,false])("opens only a verified participant's source under incident access %s",async allowed=>{
  state.all=allowed;
  state.roles=allowed?["manager"]:["hr"];
  const eq=vi.fn().mockReturnThis();
  state.source.mockReturnValue({select:vi.fn().mockReturnThis(),eq,maybeSingle:async()=>({data:{incident:"Synthetic facts"}})});
  const report={employee:"p",id:"source",at:"2026-12-16T12:00",state:"Logged",type:"Table check",matter:"case"};
  state.rpc.mockResolvedValue([report,{...report,employee:"another",type:"Other employee"}]);
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><CctvHistory id="p" site="aru" actor="operator" month="2026-12"/></QueryClientProvider></MemoryRouter>);
  const summary=await screen.findByText(/Table check/);
  expect(screen.queryByText(/Other employee/)).toBeNull();
  expect(state.source).not.toHaveBeenCalled();
  fireEvent.click(summary);
  await waitFor(()=>expect(summary.parentElement).toHaveProperty("open",true));
  if(allowed){
    expect(await screen.findByText("Synthetic facts")).toBeTruthy();
    expect(eq.mock.calls).toEqual([["casino_id","aru"],["id","source"]]);
  } else expect(state.source).not.toHaveBeenCalled();
  expect(screen.getByRole("link",{name:/Case history/})).toHaveAttribute("href","/people/cases?employee=p&matter=case&section=history");
  expect(screen.getByRole("link",{name:"Evidence & attachments"})).toHaveAttribute("href","/people/cases?employee=p&matter=case&section=files");
});

it("unlocks only the author's pending report and relocks after one scoped update", async()=>{
  state.roles=["surveillance"];
  const own={id:"own",employee:"p",author:true,at:"2026-12-16T12:00",area:"floor",name:"Sample",
    kind:"Incident",state:"To review",type:"Service",facts:"Original description"};
  state.rpc.mockImplementation(async name=>name==="cms_report_board"?null:name==="cms_cctv_options"?list:
    name==="cms_cctv_note"?{history:[]}:name==="cms_cctv_feed"?[own,{...own,id:"peer",author:false},{...own,id:"reviewed",state:"Reviewed"}]:[]);
  const eq=vi.fn().mockReturnThis(),update=vi.fn().mockReturnThis();
  state.source.mockReturnValue({update,eq,select:vi.fn().mockReturnThis(),single:async()=>({data:{id:"own"}})});
  mount();
  expect(await screen.findAllByRole("button",{name:"Unlock"})).toHaveLength(1);
  fireEvent.click(screen.getByRole("button",{name:"Unlock"}));
  fireEvent.change(screen.getByLabelText("Incident description"),{target:{value:"Revised description"}});
  fireEvent.click(screen.getByRole("button",{name:"Save & lock"}));
  await waitFor(()=>expect(screen.queryByLabelText("Incident description")).toBeNull());
  expect(update).toHaveBeenCalledExactlyOnceWith({incident:"Revised description"});
  expect(eq.mock.calls).toEqual([["id","own"],["casino_id","aru"],["created_by","operator"],["incident","Original description"]]);
});
