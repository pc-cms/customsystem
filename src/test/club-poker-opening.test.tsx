import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useOpenTable } from "@/hooks/use-table-lifecycle";

const state = vi.hoisted(() => ({ allowed: false, from: vi.fn(), update: vi.fn(), eq: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: state.from } }));
vi.mock("@/lib/casino-context", () => ({ useCasino: () => ({ activeCasinoId: "test-arusha" }) }));
vi.mock("@/hooks/use-live-start", () => ({ useLiveStart: () => ({ allowedNow: state.allowed, label: "18:00" }) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/lib/logging", () => ({ logAction: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks(); state.allowed = false;
  state.from.mockReturnValue({ update: state.update });
  state.update.mockReturnValue({ eq: state.eq });
  state.eq.mockResolvedValue({ error: null });
});
function openHook() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  return renderHook(() => useOpenTable(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}
describe("Club Poker opening (mock service only)", () => {
  it.each([1, 2, 3])("refuses opening table %s before Live Start", async n => {
    const { result } = openHook();
    await act(async () => {
      await expect(result.current.mutateAsync(`test-club-${n}`)).rejects.toThrow("Live operations available from 18:00");
    });
    expect(state.from).not.toHaveBeenCalled();
  });
  it.each([1, 2, 3])("opens only the selected table %s after Live Start", async n => {
    state.allowed = true;
    const { result } = openHook();
    await act(async () => { await result.current.mutateAsync(`test-club-${n}`); });
    expect(state.from).toHaveBeenCalledWith("gaming_tables");
    expect(state.update).toHaveBeenCalledWith({ status: "open", closing_chips: null, closing_result: null });
    expect(state.eq).toHaveBeenCalledTimes(1);
    expect(state.eq).toHaveBeenCalledWith("id", `test-club-${n}`);
  });
});