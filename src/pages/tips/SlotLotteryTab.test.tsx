import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { parseLedgerReport, parseLotteryRules, type LedgerReport, type LotteryRulesState } from "@/lib/lottery-ledger";
import {
  CASINO, rulesPayload, slotClosedWeekPayload, slotHistoricalPayload, slotTransitionPayload,
} from "@/lib/lottery-ledger.fixture";
import SlotLotteryTab from "./SlotLotteryTab";

const state = vi.hoisted(() => ({
  casinoId: "test-casino",
  rulesData: null as LotteryRulesState | null,
  rulesError: false,
  rulesFetching: false,
  reportData: null as LedgerReport | null,
  reportError: false,
  reportFetching: false,
  saving: false,
  reportCall: vi.fn(),
  refetch: vi.fn(),
  save: vi.fn(),
  retry: vi.fn(),
}));

vi.mock("@/lib/casino-context", () => ({
  useCasino: () => ({ activeCasinoId: state.casinoId, activeCasino: { name: "Example Casino" } }),
}));
vi.mock("@/components/layout/PageHeader", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("@/hooks/use-debounce", () => ({ useDebouncedValue: (value: string) => value }));
vi.mock("@/hooks/use-lottery-reports", () => ({
  useLotteryRules: () => ({ data: state.rulesData, isError: state.rulesError, isFetching: state.rulesFetching, error: new Error("Refresh failed"), refetch: state.refetch }),
  useLotteryWeekReport: (...args: unknown[]) => {
    state.reportCall(...args);
    return { data: state.reportData, isError: state.reportError, isFetching: state.reportFetching, error: new Error("Report failed"), refetch: state.refetch };
  },
  useScheduleSlotRules: () => ({ isPending: state.saving, mutateAsync: state.save }),
  useRetryLotteryDays: () => ({ isPending: false, mutateAsync: state.retry }),
  lotteryErrorMessage: (error: Error) => error.message,
}));

const rules = (over: Record<string, unknown> = {}) => parseLotteryRules(CASINO, rulesPayload(over));
const report = (p: { from: string; to_exclusive: string }) =>
  parseLedgerReport(p, { casinoId: CASINO, kind: "slot", from: p.from, toExclusive: p.to_exclusive });
const printButton = () => screen.getByRole("button", { name: "Print full report" });
const printArea = () => document.querySelector(".lottery-print-area");
const amount = (label: string) => (screen.getByLabelText(label) as HTMLInputElement);

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(state, {
    casinoId: CASINO, rulesData: rules({ business_date_today: "2026-12-16", next_effective_business_date: "2026-12-17" }),
    rulesError: false, rulesFetching: false,
    reportData: report(slotClosedWeekPayload()), reportError: false, reportFetching: false, saving: false,
  });
});

describe("Slot Lottery period", () => {
  it("opens on the latest complete Wednesday–Tuesday week and prints a final list", () => {
    render(<SlotLotteryTab />);
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-09");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-15");
    expect(state.reportCall).toHaveBeenLastCalledWith(CASINO, "slot", "2026-12-09", "2026-12-16", true);
    expect(screen.getByText(/Slot week runs Wednesday – Tuesday/)).toBeInTheDocument();
    expect(printButton()).toBeEnabled();
    expect(printArea()?.textContent).toContain("Final — all days closed");
  });

  it("refuses a period before the allowed dates without shortening or fetching it", () => {
    state.rulesData = rules({
      business_date_today: "2026-12-16", next_effective_business_date: "2026-12-17",
      slot: { ...rulesPayload().slot, min_date: "2026-12-09", depth: "week" },
    });
    render(<SlotLotteryTab />);
    expect(screen.getByRole("button", { name: "Previous week" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-08" } });
    expect(screen.getByText("This period is outside the dates you can view")).toBeInTheDocument();
    expect(state.reportCall.mock.lastCall?.[4]).toBe(false);
    expect(printButton()).toBeDisabled();
    expect(printArea()).toBeNull();
  });

  it("stops printing for a failed or running refresh, even when rows are cached", () => {
    const view = render(<SlotLotteryTab />);
    expect(printArea()).not.toBeNull();
    state.reportError = true;
    view.rerender(<SlotLotteryTab />);
    expect(screen.getByText("Could not load Slot Lottery")).toBeInTheDocument();
    expect(printButton()).toBeDisabled();
    expect(printArea()).toBeNull();
    state.reportError = false;
    state.reportFetching = true;
    view.rerender(<SlotLotteryTab />);
    expect(printArea()).toBeNull();
    state.reportFetching = false;
    state.rulesFetching = true;
    view.rerender(<SlotLotteryTab />);
    expect(printButton()).toBeDisabled();
  });
});

describe("Slot Lottery states", () => {
  it("includes historical tickets and excludes the open day from the period total and printout", () => {
    state.rulesData = rules();
    state.reportData = report(slotTransitionPayload());
    render(<SlotLotteryTab />);
    fireEvent.click(screen.getByRole("button", { name: "Current week" }));
    expect(screen.getByText("Tickets · historical + closed").nextSibling?.textContent).toBe("6");
    expect(screen.getByText("Open day · provisional", { selector: "div" })).toBeInTheDocument();
    expect(screen.getByText(/Source changed after closing/)).toBeInTheDocument();
    expect(screen.getAllByText("Not started")).toHaveLength(3);
    const printed = printArea()?.textContent ?? "";
    expect(printed).toContain("Not final — 2 of 7 days closed");
    expect(printed).toContain("Total tickets: 6");
    expect(printed).toContain("includes historical calculation");
    expect(printed).not.toContain("Open Only");
  });

  it.each(["pending", "incomplete"] as const)("blocks the button and print portal for a %s day", (dayState) => {
    state.reportData!.days[6] = { ...state.reportData!.days[6], state: dayState, reason: "invalid_source" };
    render(<SlotLotteryTab />);
    expect(printButton()).toBeDisabled();
    expect(printArea()).toBeNull();
    expect(screen.getByText(/printing is paused until every closed day is recorded/)).toBeInTheDocument();
  });

  it("uses the same locale, null order and stable ties on screen and in the full printout", () => {
    const nativeCompare = String.prototype.localeCompare;
    const locale = vi.spyOn(String.prototype, "localeCompare").mockImplementation(function (other, locales, options) {
      return nativeCompare.call(this, other, locales ?? "sv", options);
    });
    try {
      const p = slotTransitionPayload();
      p.rows[1].name = "Zach";
      p.rows[2].name = "Åke";
      state.rulesData = rules();
      state.reportData = report(p);
      render(<SlotLotteryTab />);
      fireEvent.click(screen.getByRole("button", { name: "Current week" }));
      const table = screen.getAllByRole("table").find((t) => !t.closest(".lottery-print-area"))!;
      const displayed = () => Array.from(table.querySelectorAll("tbody tr")).flatMap((row) => {
        const cells = row.querySelectorAll("td");
        const tickets = Number(cells[3]?.textContent);
        return tickets >= 1 ? [{ name: cells[1].textContent!.split("#")[0].trim(), tickets }] : [];
      });
      const printed = () => Array.from(printArea()!.querySelectorAll("tbody tr")).map((row) => {
        const cells = row.querySelectorAll("td");
        return { name: cells[0].textContent, tickets: Number(cells[1].textContent) };
      });
      for (const header of ["Name", "Handle (TZS)", "Tickets", "Open day · provisional", "Historical · included"]) {
        fireEvent.click(within(table).getByRole("columnheader", { name: header }));
        expect(printed()).toEqual(displayed());
        if (header === "Name") expect(printed().map((r) => r.name)).toEqual(["Zach", "Åke"]);
        fireEvent.click(within(table).getByRole("columnheader", { name: header }));
        expect(printed()).toEqual(displayed());
      }
      const complete = printed();
      fireEvent.change(screen.getByLabelText("Search name or ACE ID"), { target: { value: "Åke" } });
      expect(displayed()).toHaveLength(1);
      expect(printed()).toEqual(complete);
    } finally {
      locale.mockRestore();
    }
  });

  it("labels a period before daily records as a historical calculation and stops printing on unknown Handle", () => {
    state.rulesData = rules();
    state.reportData = report(slotHistoricalPayload());
    render(<SlotLotteryTab />);
    expect(screen.getAllByText("Historical calculation").length).toBeGreaterThan(0);
    expect(screen.getByText("Tickets · historical")).toBeInTheDocument();
    expect(screen.getByText(/Handle is missing or not valid for 1 profile/)).toBeInTheDocument();
    expect(printButton()).toBeDisabled();
    expect(printArea()).toBeNull();
  });

  it("opens the day-by-day record of a row", () => {
    render(<SlotLotteryTab />);
    fireEvent.click(screen.getAllByText("Alpha Player")[0]);
    expect(screen.getByText("Rule applied")).toBeInTheDocument();
    expect(screen.getByText(/added up day by day/)).toBeInTheDocument();
  });
});

describe("Slot Lottery amounts", () => {
  it("lets a writer edit both amounts; an unsaved edit never changes the tickets or the printout", () => {
    render(<SlotLotteryTab />);
    const before = printArea()?.textContent;
    fireEvent.click(screen.getByRole("button", { name: "Rules" }));
    fireEvent.change(amount("Handle per ticket (TZS)"), { target: { value: "1000000" } });
    fireEvent.change(amount("Round up from remainder (TZS)"), { target: { value: "500000" } });
    expect(screen.getByTestId("lottery-rule-status")).toHaveTextContent("Unsaved changes — reports are not affected");
    expect(screen.getByText(/apply from 17\/12\/2026, the next business day/)).toBeInTheDocument();
    expect(screen.getByText("Tickets · closed days").nextSibling?.textContent).toBe("3");
    expect(printArea()?.textContent).toBe(before);
    fireEvent.change(amount("Round up from remainder (TZS)"), { target: { value: "1000001" } });
    expect(screen.getByText("Cannot be more than Handle per ticket")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save rules" })).toBeDisabled();
  });

  it("shows a saved change with the day it starts", () => {
    state.rulesData = rules({
      slot: {
        ...rulesPayload().slot,
        scheduled: { id: "next", effective_business_date: "2026-12-06", handle_per_ticket: 1_000_000, round_up_from: 500_000, saved_at: "2026-12-05T08:00:00Z" },
      },
    });
    render(<SlotLotteryTab />);
    const summary = screen.getByTestId("lottery-rule-summary");
    expect(summary).toHaveTextContent("In effect since 03/12/2026: 1 ticket per 3 000 000 TZS Handle per day · round up from 2 000 000");
    expect(summary).toHaveTextContent("From 06/12/2026: 1 ticket per 1 000 000 TZS Handle per day · round up from 500 000");
  });

  it("is read-only for a viewer: no Save, disabled fields", () => {
    state.rulesData = rules({ business_date_today: "2026-12-16", next_effective_business_date: "2026-12-17", can_write: false });
    render(<SlotLotteryTab />);
    fireEvent.click(screen.getByRole("button", { name: "Rules" }));
    expect(amount("Handle per ticket (TZS)")).toBeDisabled();
    expect(amount("Round up from remainder (TZS)")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save rules" })).toBeNull();
    expect(screen.getByText(/Only a Manager or Super Admin can change these amounts/)).toBeInTheDocument();
    expect(printButton()).toBeEnabled();
  });

  it("keeps an edit across a rules refresh and locks the fields while saving", () => {
    const view = render(<SlotLotteryTab />);
    fireEvent.click(screen.getByRole("button", { name: "Rules" }));
    fireEvent.change(amount("Handle per ticket (TZS)"), { target: { value: "4000000" } });
    state.rulesData = rules({
      business_date_today: "2026-12-16", next_effective_business_date: "2026-12-17",
      slot: { ...rulesPayload().slot, scheduled: { id: "other", effective_business_date: "2026-12-17", handle_per_ticket: 2_000_000, round_up_from: 1_000_000, saved_at: "2026-12-16T08:00:00Z" } },
    });
    view.rerender(<SlotLotteryTab />);
    expect(amount("Handle per ticket (TZS)").value.replace(/\s/g, "")).toBe("4000000");
    state.saving = true;
    view.rerender(<SlotLotteryTab />);
    expect(amount("Handle per ticket (TZS)")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();
  });
});
