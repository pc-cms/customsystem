import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import LotteryTab from "./LotteryTab";

const state = vi.hoisted(() => ({
  activeCasinoId: "arusha",
  authCasinoId: "arusha",
  businessDate: "2026-12-03" as string | undefined,
  pending: false,
  rulesError: false,
  saved: {
    casinoId: "arusha", canWrite: true,
    live: { lossPerTicket: 500_000, winPerTicket: 500_000, roundUpFrom: 270_000 },
    liveUpdatedAt: "1", slotHandlePerTicket: null, slotUpdatedAt: null,
  },
  rulesQuery: vi.fn(),
}));
const emptyQuery = () => ({ data: new Map(), isError: false, isFetching: false, refetch: vi.fn() });

vi.mock("@/lib/casino-context", () => ({
  useCasino: () => ({ activeCasinoId: state.activeCasinoId, activeCasino: { name: "Arusha" } }),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ casinoId: state.authCasinoId, roles: ["shift_manager"] }),
}));
vi.mock("@/hooks/use-business-day-closure", () => ({
  useEffectiveBusinessDate: () => ({ data: state.businessDate }),
}));
vi.mock("@/hooks/use-lottery-reports", () => ({
  useLotteryRules: (casinoId: string) => {
    state.rulesQuery(casinoId);
    return { data: state.saved, isError: state.rulesError, error: new Error("Network unavailable"), refetch: vi.fn() };
  },
  useSaveLiveRules: () => ({ isPending: state.pending, mutateAsync: vi.fn().mockResolvedValue(undefined) }),
  lotteryErrorMessage: String,
}));
vi.mock("@/hooks/use-players", () => ({
  usePlayers: () => ({ data: [], isError: false, isFetching: false, refetch: vi.fn() }),
  usePlayerEconomyRange: () => emptyQuery(),
}));
vi.mock("@/hooks/use-debounce", () => ({ useDebouncedValue: (value: string) => value }));
vi.mock("@/lib/format-date", () => ({ fmtDateOnly: (date: string) => date, fmtDateTime: (date: string) => date }));
vi.mock("@/components/layout/PageShell", () => ({
  PageShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PageSection: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));
vi.mock("@/components/layout/PageHeader", () => ({ PageHeader: () => <h1>Live</h1> }));
vi.mock("@/components/ui/smart-table", () => ({ SmartTable: () => null }));
vi.mock("@/components/lottery/LotteryPrint", () => ({ LotteryPrint: () => null }));

beforeEach(() => {
  state.activeCasinoId = "arusha";
  state.authCasinoId = "arusha";
  state.businessDate = "2026-12-03";
  state.pending = false;
  state.rulesError = false;
  state.saved = {
    casinoId: "arusha", canWrite: true,
    live: { lossPerTicket: 500_000, winPerTicket: 500_000, roundUpFrom: 270_000 },
    liveUpdatedAt: "1", slotHandlePerTicket: null, slotUpdatedAt: null,
  };
  state.rulesQuery.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Live lottery access, business week and editable rules", () => {
  it("keeps module-authorized shift-manager access and uses the open business day on Friday morning", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T22:00:00Z")); // Friday 01:00 EAT; Thursday remains open.
    render(<LotteryTab />);
    expect(state.rulesQuery).toHaveBeenCalledWith("arusha");
    expect(screen.queryByText("Full history access is required")).not.toBeInTheDocument();
    expect(screen.getByTestId("live-period")).toHaveTextContent("Fri 2026-11-27 – Thu 2026-12-03");
  });

  it("waits for the selected casino's date, follows its refresh, and preserves a manually selected week", () => {
    state.businessDate = undefined;
    const { rerender } = render(<LotteryTab />);
    expect(screen.queryByTestId("live-period")).not.toBeInTheDocument();
    state.businessDate = "2026-12-03";
    rerender(<LotteryTab />);
    expect(screen.getByTestId("live-period")).toHaveTextContent("2026-11-27");

    state.businessDate = "2026-12-04";
    rerender(<LotteryTab />);
    expect(screen.getByTestId("live-period")).toHaveTextContent("2026-12-04");
    fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
    state.businessDate = "2026-12-11";
    rerender(<LotteryTab />);
    expect(screen.getByTestId("live-period")).toHaveTextContent("2026-11-27");
    fireEvent.click(screen.getByRole("button", { name: "Current week" }));
    expect(screen.getByTestId("live-period")).toHaveTextContent("2026-12-11");
  });

  it("does not render data while the authentication casino is switching", () => {
    state.authCasinoId = "dodoma";
    render(<LotteryTab />);
    expect(screen.queryByTestId("live-period")).not.toBeInTheDocument();
  });

  it("keeps edited rates after settings refetch and locks fields and Reset during a save", () => {
    const { rerender } = render(<LotteryTab />);
    fireEvent.click(screen.getByRole("button", { name: "Rules" }));
    fireEvent.change(screen.getByLabelText("Player loss per ticket (TZS)"), { target: { value: "750000" } });
    state.saved = { ...state.saved, live: { ...state.saved.live, lossPerTicket: 600_000 }, liveUpdatedAt: "2" };
    rerender(<LotteryTab />);
    expect(screen.getByLabelText("Player loss per ticket (TZS)")).toHaveValue("750 000");

    state.rulesError = true;
    rerender(<LotteryTab />);
    expect(screen.getByText("Could not refresh saved rules")).toBeInTheDocument();
    expect(screen.getByLabelText("Player loss per ticket (TZS)")).toHaveValue("750 000");

    state.pending = true;
    rerender(<LotteryTab />);
    expect(screen.getByLabelText("Player loss per ticket (TZS)")).toBeDisabled();
    expect(screen.getByLabelText("Player win per ticket (TZS)")).toBeDisabled();
    expect(screen.getByLabelText("Round up from remainder (TZS)")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();
  });
});
