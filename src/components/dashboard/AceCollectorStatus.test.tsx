import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { AceCollectorStatus } from "./AceCollectorStatus";

const setup = vi.hoisted(() => ({
  roles: [] as string[], permissions: [] as string[], code: "ARU", rpc: vi.fn(),
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: "test" }, roles: setup.roles }) }));
vi.mock("@/lib/casino-context", () => ({ useCasino: () => ({ activeCasino: { id: "site", code: setup.code } }) }));
vi.mock("@/hooks/use-module-permissions", () => ({
  useMyModulePermissions: () => ({ data: new Set(setup.permissions) }),
}));
vi.mock("@/components/people/people-api", () => ({ peopleRpc: setup.rpc }));
afterEach(() => { cleanup(); setup.rpc.mockReset(); });

function mount(role: string, permissions: string[], code = "ARU") {
  Object.assign(setup, { roles: [role], permissions, code });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><AceCollectorStatus /></QueryClientProvider>);
}

it.each([["manager", "dashboard"], ["surveillance", "cctv_dashboard"]])(
  "shows operational counts and EAT observation time for %s",
  async (role, permission) => {
    setup.rpc.mockResolvedValue({ observed: "2026-12-29T15:30:00Z", machines: 5, operational: 4 });
    mount(role, [permission]);
    expect(await screen.findByText("4 operational / 5 reporting")).toBeVisible();
    expect(screen.getByText("· 18:30 EAT")).toBeVisible();
    expect(setup.rpc).toHaveBeenCalledWith("cms_camera_ace_status", { p_casino: "site" });
  },
);

it.each([["manager", [], "ARU"], ["hr", ["dashboard"], "ARU"], ["manager", ["dashboard"], "DOD"]] as const)(
  "skips the call outside the approved role, module or branch for %s",
  (role, permissions, code) => {
    mount(role, [...permissions], code);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(setup.rpc).not.toHaveBeenCalled();
  },
);
