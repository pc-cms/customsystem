import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { StaffNavigation } from "../hr/StaffNavigation";
import { CctvWorkspace } from "./CctvWorkspace";
const state = vi.hoisted(() => ({ roles: ["manager"], write: true, rpc: vi.fn() }));
vi.mock("./people-api", () => ({ peopleRpc: state.rpc }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ roles: state.roles, user: { id: "operator" }, casinoId: "aru" }),
}));
vi.mock("@/hooks/use-module-permissions", () => ({
  useModuleWrite: () => state.write,
  useMyModulePermissions: () => ({
    data: new Set(["staff_presence", "employee_playlist", "incidents", "disciplinary_cases"]),
  }),
}));
vi.mock("@/lib/casino-context", () => ({
  useCasino: () => ({ activeCasino: { id: "aru", code: "ARU", name: "Synthetic" } }),
}));
vi.mock("@/hooks/use-license", () => ({ useLicense: () => ({}), hasModule: () => true }));
vi.mock("@/components/SignedImage", () => ({ SignedImage: () => null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("./CaseQueuePanel", () => ({ CaseQueuePanel: () => null }));
const list = {
  managers: [{ id: "m", label: "Manager A" }],
  types: [{ id: "f", area: "floor", label: "Service", active: true }],
  tables: [],
  staff: [
    { id: "p", name: "Sample", department: "Floor", position: "Server", plans: [{ key: "slot1", code: "A" }] },
  ],
};
function mount() {
  return render(
    <MemoryRouter initialEntries={["/incidents"]}>
      <QueryClientProvider client={new QueryClient()}>
        <CctvWorkspace site="aru" legacy={<div>Original journal</div>} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  state.roles = ["manager"];
  state.write = true;
  state.rpc
    .mockReset()
    .mockImplementation(async (name) =>
      name === "cms_cctv_options" ? list : name === "cms_cctv_write" ? { id: "demo1" } : [],
    );
});
afterEach(cleanup);
it("uses the selected department and sends one source with stable staff and slot IDs", async () => {
  mount();
  expect((await screen.findByRole("button",{name:"All records"})).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", {name:"Staff reports"}))
  fireEvent.click(await screen.findByRole("button", { name: "Floor" }));
  fireEvent.click(screen.getByRole("button", { name: "New report" }));
  fireEvent.change(screen.getByLabelText(/^Type/), { target: { value: "f" } });
  fireEvent.change(screen.getByLabelText(/^Participants/), { target: { value: "p" } });
  fireEvent.change(screen.getByLabelText(/^Observed facts/), { target: { value: "Synthetic observation" } });
  fireEvent.click(screen.getByRole("button", { name: "Send for review" }));
  await waitFor(() => expect(screen.getByText(/Saved #DEMO1/)).toBeTruthy());
  const calls = state.rpc.mock.calls.filter(([name]) => name === "cms_cctv_write");
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toMatchObject({
    p_casino: "aru",
    p_action: "Record",
    p_data: { type: "f", area: "floor", manager: "m", people: [{ id: "p", plan: "slot1", duty: "Employee" }] },
  });
});
it("keeps the journal available without the site feature", async () => {
  state.rpc.mockRejectedValue(new Error("disabled"));
  mount();
  expect(await screen.findByText("Original journal")).toBeTruthy();
  expect(state.rpc).toHaveBeenCalledTimes(1);
});
it("does not offer authoring or catalogue controls to read-only staff", async () => {
  state.write = false;
  mount();
  await screen.findByText("Staff reports");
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
  expect(screen.getByRole("link", { name: "Rota" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getAllByRole("link").map((l) => l.textContent)).toEqual(["Check-in", "Rota"]);
});

it("combines review status, shift and department and resets the date range without a write", async () => {
  const base = {at:"2026-12-08T14:00", state:"To review", mine:true, area:"game", department:"Pit", shift:"D"};
  const reports = [{}, {department:"Floor"}, {shift:"N"}, {state:"Clarified"}]
    .map((extra,i)=>({...base,...extra,id:"sample-"+i,employee:String(i),name:"Sample "+i}));
  state.rpc.mockImplementation(async name=>name==="cms_cctv_options"?list:reports);
  mount();
  fireEvent.click(await screen.findByRole("button",{name:"Queue"}));
  await screen.findByText("Sample 0");
  const pick=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
  pick("Report department","Pit");
  pick("Report shift","D");
  pick("Review status","To review");
  expect(screen.getAllByText(/^Sample [0-9]$/)).toHaveLength(1);
  const end = (screen.getByLabelText(/Through/) as HTMLInputElement).value;
  pick("Period","7");
  fireEvent.change(screen.getByLabelText(/Through/),{target:{value:"2026-12-08"}});
  fireEvent.click(screen.getByRole("button",{name:"Reset filters"}));
  expect(await screen.findAllByText(/^Sample [0-9]$/)).toHaveLength(4);
  expect(screen.getByLabelText("Period")).toHaveValue("30");
  expect(screen.getByLabelText(/Through/)).toHaveValue(end);
  expect(state.rpc.mock.calls.every(([rpc])=>["cms_cctv_options","cms_cctv_feed"].includes(rpc))).toBe(true);
});
