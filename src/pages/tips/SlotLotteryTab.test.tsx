import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LotteryRulesSaved, SlotLotteryReport } from "@/hooks/use-lottery-reports";
import SlotLotteryTab from "./SlotLotteryTab";

const state = vi.hoisted(() => ({
  casinoId: "test-casino",
  rulesData: null as LotteryRulesSaved | null,
  rulesError: false,
  rulesFetching: false,
  reportData: null as SlotLotteryReport | null,
  reportError: false,
  reportFetching: false,
  saving: false,
  reportCall: vi.fn(),
  refetch: vi.fn(),
  save: vi.fn(),
}));

vi.mock("@/lib/casino-context", () => ({
  useCasino: () => ({ activeCasinoId: state.casinoId, activeCasino: { name: "Example Casino" } }),
}));
vi.mock("@/components/layout/PageHeader", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("@/hooks/use-lottery-reports", () => ({
  useLotteryRules: () => ({ data: state.rulesData, isError: state.rulesError, isFetching: state.rulesFetching, error: new Error("Refresh failed"), refetch: state.refetch }),
  useSlotLotteryReport: (...args: unknown[]) => {
    state.reportCall(...args);
    return { data: state.reportData, isError: state.reportError, isFetching: state.reportFetching, error: new Error("Report failed"), refetch: state.refetch };
  },
  useSaveSlotRule: () => ({ isPending: state.saving, mutateAsync: state.save }),
  lotteryErrorMessage: (error: Error) => error.message,
}));

const rules = (): LotteryRulesSaved => ({
  casinoId: "test-casino", canWrite: true, slotHandlePerTicket: 3_000_000,
  slotUpdatedAt: "2026-12-02T09:00:00Z", live: null, liveUpdatedAt: null,
  slotAccess: { financialScope: "all", dayHorizon: "all", businessDateToday: "2026-12-02", minDate: null, maxDateExclusive: null },
});
const report = (): SlotLotteryReport => ({
  casinoId: "test-casino", from: "2026-11-25", toExclusive: "2026-12-02",
  businessDateToday: "2026-12-02", dates: ["2026-11-25"], lastSourceUpdate: null, allFinal: true,
  sourceRows: 1, nullHandleCount: 0, negativeHandleCount: 0,
  rows: [{ identity_id: "test-profile", ace_id: "test-001", name: "Example Player", handle: 9_000_000, days: 1, source_rows: 1, null_handle_count: 0, negative_handle_count: 0 }],
});
const printButton = () => screen.getByRole("button", { name: "Print full report" });
const printArea = () => document.querySelector(".lottery-print-area");

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(state, {
    casinoId: "test-casino", rulesData: rules(), rulesError: false, rulesFetching: false,
    reportData: report(), reportError: false, reportFetching: false, saving: false,
  });
});

describe("Slot Lottery period and printing states", () => {
  it("initializes from the server business date and offers a complete printable week", () => {
    render(<SlotLotteryTab />);
    expect(screen.getByLabelText("From")).toHaveValue("2026-11-25");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-01");
    expect(printButton()).toBeEnabled();
    expect(printArea()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Current business day" }));
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-02");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-02");
  });

  it("defaults restricted access to today, labels the limitation, and never fetches a partial week", () => {
    state.rulesData!.slotAccess = { financialScope: "shift", dayHorizon: "today", businessDateToday: "2026-12-02", minDate: "2026-12-02", maxDateExclusive: "2026-12-03" };
    render(<SlotLotteryTab />);
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-02");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-02");
    expect(screen.getByText(/This is a one-day report/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Last complete week" })).toBeDisabled();
    expect(state.reportCall).toHaveBeenLastCalledWith("test-casino", "2026-12-02", "2026-12-03", true);
  });

  it("does not request a report before the versioned access contract is available", () => {
    state.rulesData!.slotAccess = null;
    render(<SlotLotteryTab />);
    expect(screen.getByText("Slot Lottery needs a database update")).toBeInTheDocument();
    expect(state.reportCall).not.toHaveBeenCalled();
    expect(printArea()).toBeNull();
  });

  it("unmounts the print portal for a failed background refresh even when cached rows remain", () => {
    const view = render(<SlotLotteryTab />);
    expect(printArea()).not.toBeNull();
    state.reportError = true;
    view.rerender(<SlotLotteryTab />);
    expect(screen.getByText("Could not load Slot Lottery data")).toBeInTheDocument();
    expect(printButton()).toBeDisabled();
    expect(printArea()).toBeNull();
  });

  it("pauses printing during source or access refreshes and for an invalid period", () => {
    const view = render(<SlotLotteryTab />);
    state.reportFetching = true;
    view.rerender(<SlotLotteryTab />);
    expect(printButton()).toBeDisabled();
    expect(printArea()).toBeNull();
    state.reportFetching = false;
    state.rulesFetching = true;
    view.rerender(<SlotLotteryTab />);
    expect(printButton()).toBeDisabled();
    state.rulesFetching = false;
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-03" } });
    expect(printButton()).toBeDisabled();
    expect(printArea()).toBeNull();
    expect(state.reportCall.mock.lastCall?.[3]).toBe(false);
  });

  it("shows unknown tickets and incomplete totals for missing source Handle, with no printout", () => {
    state.reportData!.nullHandleCount = 1;
    state.reportData!.rows[0] = { ...state.reportData!.rows[0], handle: null, null_handle_count: 1 };
    render(<SlotLotteryTab />);
    expect(screen.getByText("Handle data is incomplete")).toBeInTheDocument();
    expect(screen.getByText("Known tickets · incomplete")).toBeInTheDocument();
    expect(screen.getAllByText("unknown")).toHaveLength(2);
    expect(printButton()).toBeDisabled();
    expect(printArea()).toBeNull();
  });
});

describe("Slot Lottery rule drafts", () => {
  it("preserves edits across successful and failed rule refreshes, then resets on casino switch", () => {
    const view = render(<SlotLotteryTab />);
    fireEvent.click(screen.getByRole("button", { name: "Rules" }));
    const input = () => screen.getByLabelText("Handle per ticket (TZS)") as HTMLInputElement;
    fireEvent.change(input(), { target: { value: "4000000" } });
    state.rulesData = { ...state.rulesData!, slotHandlePerTicket: 2_000_000, slotUpdatedAt: "2026-12-02T10:00:00Z" };
    view.rerender(<SlotLotteryTab />);
    expect(input().value.replace(/\s/g, "")).toBe("4000000");
    state.rulesError = true;
    view.rerender(<SlotLotteryTab />);
    expect(input().value.replace(/\s/g, "")).toBe("4000000");
    expect(printButton()).toBeDisabled();
    state.rulesError = false;
    state.casinoId = "test-casino-b";
    state.rulesData = { ...rules(), casinoId: state.casinoId, slotHandlePerTicket: 6_000_000 };
    view.rerender(<SlotLotteryTab />);
    expect(input().value.replace(/\s/g, "")).toBe("6000000");
  });

  it("disables the editable amount and Reset while a save is pending", () => {
    const view = render(<SlotLotteryTab />);
    fireEvent.click(screen.getByRole("button", { name: "Rules" }));
    fireEvent.change(screen.getByLabelText("Handle per ticket (TZS)"), { target: { value: "4000000" } });
    state.saving = true;
    view.rerender(<SlotLotteryTab />);
    expect(screen.getByLabelText("Handle per ticket (TZS)")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();
  });
});
