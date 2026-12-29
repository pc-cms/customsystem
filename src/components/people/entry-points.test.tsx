import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StaffPresencePage, DisciplinaryCasesPage } from "@/pages/People";
import { moduleKeyForRoute } from "@/lib/route-module-map";
import { MODULES } from "@/lib/modules";
const m = vi.hoisted(() => ({ roles: ["manager"] as string[], enabled: true, user: true, rpc: vi.fn() }));
vi.mock("@/lib/casino-context", () => ({ useCasino: () => ({ activeCasino: { id: "SYNTHETIC-LOCATION", code: "ARU" } }) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ casinoId: "SYNTHETIC-LOCATION", user: m.user ? { id: "SYNTHETIC-OPERATOR" } : null, roles: m.roles }) }));
vi.mock("./people-api", () => ({ PEOPLE_BUILD_ENABLED: true, peopleRpc: (...a: unknown[]) => m.rpc(...a), eat: (s: string) => s }));
vi.mock("@/components/layout/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/layout/PageHeader", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
beforeEach(() => {
  m.roles = ["manager"]; m.enabled = true; m.user = true; m.rpc.mockReset();
  m.rpc.mockImplementation(async (name: string) => {
    if (name === "cms_people_capabilities") return { presence: m.enabled, intake: m.enabled };
    if (name === "cms_staff_checkin_desk") return { desk_version:2,people:[],attendance:[],date: "2026-12-10", observed_at: "2026-12-10T12:00:00Z", plans: [], presence: [] };
    if (name === "cms_staff_correction_context") return { actor_id: "SYNTHETIC-OPERATOR", can_review: true, employees: [], sessions: [], events: [], proposals: [] };
    if (name === "cms_case_link_options") return { employees: [], managers: [], hr: [] };
    if (name === "cms_case_inbox_v2") return [];
    if (name === "cms_people_policy_get") return null;
    throw Error("Unexpected RPC: " + name);
  });
});
afterEach(cleanup);
describe("dedicated existing-CMS people entry points", () => {
  it("maps both routes to independent permissions and preserves legacy keys", () => {
    expect(moduleKeyForRoute("/people/staff")).toBe("staff_presence");
    expect(moduleKeyForRoute("/people/cases")).toBe("disciplinary_cases");
    expect(moduleKeyForRoute("/reception")).toBe("reception");
    expect(moduleKeyForRoute("/incidents")).toBe("incidents");
    expect(MODULES.some(m => m.key === "staff_presence")).toBe(true);
    expect(MODULES.some(m => m.key === "disciplinary_cases")).toBe(true);
  });
  it("lets a manager reach card administration without loading guest Reception", async () => {
    render(<StaffPresencePage />);
    fireEvent.mouseDown(await screen.findByRole("tab",{name:"Staff cards"}),{button:0,ctrlKey:false});
    expect(await screen.findByRole("region",{name:"Staff card registration"})).toBeTruthy();
    expect(m.rpc.mock.calls.every(([name]) => String(name).startsWith("cms_staff_") || name === "cms_people_capabilities")).toBe(true);
  });
  it("lets HR reach its inbox and policy without reading the CCTV journal", async () => {
    m.roles = ["hr"]; render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DisciplinaryCasesPage /></MemoryRouter></QueryClientProvider>);
    fireEvent.mouseDown(await screen.findByRole("tab",{name:"HR policy"}),{button:0,ctrlKey:false});
    expect(await screen.findByText("No reviewed policy. HR review is required before issuing warnings.")).toBeTruthy();
    expect(screen.getByRole("tab",{name:"Cases"})).toBeTruthy();
    expect(screen.queryByLabelText("Source incident")).toBeNull();
    expect(m.rpc.mock.calls.some(([name]) => name === "cms_case_inbox_v2")).toBe(true);
  });
  it("does not expose disciplinary requests to Reception", async () => {
    m.roles = ["reception"]; render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DisciplinaryCasesPage /></MemoryRouter></QueryClientProvider>);
    expect(screen.getByText("Disciplinary cases are unavailable for this location or role.")).toBeTruthy();
    await waitFor(() => expect(m.rpc).not.toHaveBeenCalled());
  });
  it("respects the server off flag on the dedicated staff route", async () => {
    m.enabled = false; render(<StaffPresencePage />);
    expect(await screen.findByText("Staff attendance is unavailable for this location or role.")).toBeTruthy();
    expect(m.rpc.mock.calls.map(([name]) => name)).toEqual(["cms_people_capabilities"]);
  });
  it("does not load a staff board without a signed-in operator", () => {
    m.user = false; render(<StaffPresencePage />);
    expect(screen.getByText("Staff attendance is unavailable for this location or role.")).toBeTruthy();
    expect(m.rpc).not.toHaveBeenCalled();
  });
});
