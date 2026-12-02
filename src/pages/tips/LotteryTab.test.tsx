import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { parseLedgerReport, parseLotteryRules, type LedgerReport, type LotteryRulesState } from "@/lib/lottery-ledger";
import { CASINO, liveCutoverOvernightPayload, liveWeekPayload, rulesPayload } from "@/lib/lottery-ledger.fixture";
import LotteryTab from "./LotteryTab";

const state = vi.hoisted(() => ({
  rulesData: null as LotteryRulesState | null,
  rulesError: false,
  reportData: null as LedgerReport | null,
  saving: false,
  reportCall: vi.fn(),
  save: vi.fn(),
}));

vi.mock("@/lib/casino-context", () => ({
  useCasino: () => ({ activeCasinoId: "test-casino", activeCasino: { name: "Example Casino" } }),
}));
vi.mock("@/components/layout/PageHeader", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("@/hooks/use-debounce", () => ({ useDebouncedValue: (value: string) => value }));
vi.mock("@/hooks/use-lottery-reports", () => ({
  useLotteryRules: () => ({ data: state.rulesData, isError: state.rulesError, isFetching: false, error: new Error("Network unavailable"), refetch: vi.fn() }),
  useLotteryWeekReport: (...args: unknown[]) => {
    state.reportCall(...args);
    return { data: state.reportData, isError: false, isFetching: false, error: null, refetch: vi.fn() };
  },
  useScheduleLiveRules: () => ({ isPending: state.saving, mutateAsync: state.save }),
  useRetryLotteryDays: () => ({ isPending: false, mutateAsync: vi.fn() }),
  lotteryErrorMessage: (error: Error) => error.message,
}));

const rules = (over: Record<string, unknown> = {}) => parseLotteryRules(CASINO, rulesPayload(over));
const live = () => { const p = liveWeekPayload(); return parseLedgerReport(p, { casinoId: CASINO, kind: "live", from: p.from, toExclusive: p.to_exclusive }); };
const printArea = () => document.querySelector(".lottery-print-area");

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(state, { rulesData: rules(), rulesError: false, reportData: live(), saving: false });
});

describe("Live Lottery", () => {
  it("opens on the current Friday–Thursday week of the casino's business day", () => {
    render(<LotteryTab />);
    expect(screen.getByRole("heading", { name: "Live Lottery" })).toBeInTheDocument();
    expect(state.reportCall).toHaveBeenLastCalledWith(CASINO, "live", "2026-12-04", "2026-12-11", true);
    expect(screen.getByText(/Live week runs Friday – Thursday/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next week" })).toBeDisabled();
  });

  it("counts recorded days only; the open day is shown apart and not printed as final", () => {
    render(<LotteryTab />);
    expect(screen.getByText("Tickets · closed days").nextSibling?.textContent).toBe("2");
    expect(screen.getByText(/is still open/)).toBeInTheDocument();
    const printed = printArea()?.textContent ?? "";
    expect(printed).toContain("Not final — 1 of 7 days closed");
    expect(printed).toContain("Total tickets: 2");
  });

  it("includes overnight historical-only players in the complete printout, even when search hides them", () => {
    const p = liveCutoverOvernightPayload();
    state.reportData = parseLedgerReport(p, { casinoId: CASINO, kind: "live", from: p.from, toExclusive: p.to_exclusive });
    render(<LotteryTab />);
    expect(screen.getByText("Tickets · historical + closed").nextSibling?.textContent).toBe("5");
    fireEvent.change(screen.getByLabelText("Search name"), { target: { value: "Overnight" } });
    expect(screen.getByTestId("live-shown-count")).toHaveTextContent("Showing 1 of 2 players");
    expect(printArea()?.textContent).toContain("Earlier Player");
    expect(printArea()?.textContent).toContain("Total tickets: 5");
    expect(printArea()?.textContent).toContain("Not final — 7 of 7 days closed; includes historical calculation");
  });

  it.each(["pending", "incomplete"] as const)("does not mount a printout while a closed day is %s", (dayState) => {
    const report = live();
    report.days[1] = { ...report.days[1], state: dayState, reason: "queued" };
    report.rows[0].cells = report.rows[0].cells.filter((cell) => cell.state !== "open");
    state.reportData = report;
    render(<LotteryTab />);
    expect(screen.getByRole("button", { name: "Print full report" })).toBeDisabled();
    expect(printArea()).toBeNull();
  });

  it("Shift Manager depth: 30 dates back, and an earlier week is refused whole", () => {
    state.rulesData = rules({ can_write: false, live: { ...rulesPayload().live, min_date: "2026-11-06", depth: "30d" } });
    render(<LotteryTab />);
    const previous = screen.getByRole("button", { name: "Previous week" });
    for (let i = 0; i < 4; i += 1) fireEvent.click(previous);
    expect(state.reportCall).toHaveBeenLastCalledWith(CASINO, "live", "2026-11-06", "2026-11-13", true);
    expect(previous).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Rules" }));
    expect(screen.getByLabelText("Player loss per ticket (TZS)")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save rules" })).toBeNull();
  });

  it("weekly viewer: the latest complete week is available, nothing earlier", () => {
    state.rulesData = rules({ can_write: false, live: { ...rulesPayload().live, min_date: "2026-11-27", depth: "week" } });
    render(<LotteryTab />);
    fireEvent.click(screen.getByRole("button", { name: "Last complete week" }));
    expect(state.reportCall).toHaveBeenLastCalledWith(CASINO, "live", "2026-11-27", "2026-12-04", true);
    expect(screen.getByRole("button", { name: "Previous week" })).toBeDisabled();
  });

  it("a Manager saves all three amounts; they are sent as entered and nothing is recalculated", async () => {
    state.save.mockResolvedValue(undefined);
    render(<LotteryTab />);
    fireEvent.click(screen.getByRole("button", { name: "Rules" }));
    fireEvent.change(screen.getByLabelText("Player loss per ticket (TZS)"), { target: { value: "1000000" } });
    expect(screen.getByText("Tickets · closed days").nextSibling?.textContent).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Save rules" }));
    expect(state.save).toHaveBeenCalledWith({ casinoId: CASINO, rules: { lossPerTicket: 1_000_000, winPerTicket: 500_000, roundUpFrom: 270_000 } });
  });

  it("keeps the report usable but pauses saving and printing when the rules cannot refresh", () => {
    state.rulesError = true;
    render(<LotteryTab />);
    expect(screen.getByText("Could not refresh the lottery rules")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print full report" })).toBeDisabled();
    expect(printArea()).toBeNull();
  });
});
