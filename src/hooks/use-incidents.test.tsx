import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { useIncidents } from "./use-incidents";

const state = vi.hoisted(() => ({ or: vi.fn(), eq: vi.fn() }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ casinoId: "synthetic-aru" }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => {
    const chain = {
      select: () => chain,
      eq: (...args: unknown[]) => { state.eq(...args); return chain; },
      or: (filter: string) => { state.or(filter); return chain; },
      order: () => chain,
      limit: async () => ({ data: [], error: null }),
    };
    return chain;
  } },
}));

it("queries the 07:00 EAT window across the year boundary for the active casino", async () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useIncidents(null, "2026-12-31"), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(state.eq).toHaveBeenCalledWith("casino_id", "synthetic-aru");
  expect(state.or).toHaveBeenCalledWith(
    "and(incident_date.eq.2026-12-31,incident_time.gte.07:00:00)," +
    "and(incident_date.eq.2027-01-01,incident_time.lt.07:00:00)",
  );
});
