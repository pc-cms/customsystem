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
      name === "cms_report_board" ? null : name === "cms_cctv_options" ? list : name === "cms_cctv_write" ? { id: "demo1" } : [],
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
  expect(state.rpc.mock.calls.map(([name]) => name).sort()).toEqual(["cms_cctv_options", "cms_report_board"]);
});
it("does not offer authoring or catalogue controls to read-only staff", async () => {
  state.write = false;
  mount();
  await screen.findByRole("button",{name:"Staff reports"});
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

it("restores the journal from its URL and keeps report tools separate",async()=>{
 mount();
 fireEvent.click(await screen.findByRole("button",{name:"Journal"}));
 expect(screen.getByText("Original journal")).toBeTruthy();
 expect(screen.getByLabelText("CCTV view")).toHaveProperty("value","Journal");
 expect(screen.getByRole("button",{name:"All records"}).getAttribute("aria-pressed")).toBe("false");
 fireEvent.click(screen.getByRole("button",{name:"New report"}));
 expect(screen.queryByText("Original journal")).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
 expect(screen.getByText("Original journal")).toBeTruthy();
 fireEvent.change(screen.getByLabelText("CCTV view"),{target:{value:"Reports"}});
 expect(screen.getByRole("button",{name:"Staff reports"}).getAttribute("aria-pressed")).toBe("true");
});
