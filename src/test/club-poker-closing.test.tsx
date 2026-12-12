import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CloseTableWizard } from "@/components/tables/CloseTableWizard";
import { ChipCountPanel } from "@/components/tables/ChipCountPanel";
import { formatChipLabel } from "@/lib/currency";
import { gameGroupOf, orderedGroupsFor } from "@/lib/table-game-group";
import { liveTableResult } from "@/lib/table-live-result";

const state = vi.hoisted(() => ({
  tables: [] as any[], baseline: [] as any[], snapshots: [] as any[],
  save: vi.fn(), close: vi.fn(), reopen: vi.fn(), tracker: vi.fn(),
  update: null as null | ((id: string, result: number) => void),
}));
vi.mock("@/hooks/use-table-lifecycle", () => ({
  useChipBaseline: () => ({ data: state.baseline }),
  baselineToMap: (rows: any[]) => rows.reduce((m, r) => {
    (m[r.location_id] ??= {})[r.denomination] = r.expected_quantity; return m;
  }, {}),
  useSetSingleTableResult: () => ({ isPending: false, mutate: (input: any, options: any) => {
    state.save(input); state.update?.(input.table_id, input.closing_result); options?.onSuccess?.();
  } }),
  useReopenSingleTable: () => ({ mutate: state.reopen }),
  useCloseAllTables: () => ({ isPending: false, mutate: state.close }),
}));
vi.mock("@/hooks/use-chips", () => ({
  useChipSnapshots: () => ({ data: state.snapshots }),
  useChipSnapshotsFull: () => ({ data: state.snapshots }),
  useBatchChipSnapshot: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/hooks/use-casino-data", () => ({
  useGamingTables: () => ({ data: state.tables }),
  useTableTracker: () => ({ data: [] }),
  useSetTableTrackerValue: () => ({ mutate: state.tracker }),
  useBatchSetTableTrackerValue: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/use-chip-colors", () => ({
  useChipColors: () => ({ data: {} }),
  resolveChipColor: () => ({ bg: "white", edge: "black", text: "black" }),
  useVisibleChipDenoms: () => [500, 1000, 2000, 5000, 10000, 25000, 50000, 100000, 500000, 1000000, 5000000],
}));
vi.mock("@/hooks/use-shift-table-adjustments", () => ({ useShiftTableAdjustments: () => ({ map: {}, adjustmentAt: () => 0 }) }));
vi.mock("@/hooks/use-shift", () => ({ useActiveShift: () => ({ data: null }) }));
vi.mock("@/hooks/use-game-types", () => ({ useGameTypes: () => ({ version: 1 }) }));
vi.mock("@/hooks/use-live-start", () => ({ useLiveStart: () => ({ startHour: 18 }) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ isManager: true }) }));
vi.mock("@/components/ManagerOverrideDialog", () => ({ default: () => null }));
vi.mock("@/lib/business-day", () => ({
  getBusinessDate: () => "2026-12-12", businessDateOf: () => "2026-12-12", nowEAT: () => new Date("2026-12-12T20:00:00"),
}));

const denoms = [500, 1000, 2000, 5000, 10000, 25000, 50000, 100000, 500000, 1000000, 5000000];
function Harness({ readOnly = false }: { readOnly?: boolean }) {
  const [tables, setTables] = useState(state.tables);
  state.update = (id, result) => setTables(old => old.map(t => t.id === id ? { ...t, closing_result: result } : t));
  return <CloseTableWizard open asPage readOnly={readOnly} tables={tables} date="2026-12-12" onClose={vi.fn()} />;
}
function count(denom: number, quantity: number) {
  const row = screen.getByText(formatChipLabel(denom), { exact: true }).closest("tr")!;
  fireEvent.change(within(row).getByRole("textbox"), { target: { value: String(quantity) } });
}

beforeEach(() => {
  vi.clearAllMocks(); state.baseline = []; state.snapshots = []; state.update = null;
  state.tables = [1, 2, 3].map(n => ({ id: `test-club-${n}`, name: `Club Poker ${n}`, game: "Club Poker", status: "open", denominations: denoms, closing_chips: null, closing_result: null }));
});
afterEach(cleanup);

describe("Club Poker closing flow (isolated, no live service)", () => {
  it.each([1, 2, 3])("saves table %s with all denominations and its own result", n => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: `Club Poker ${n}` }));
    count(500000, n);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const saved = state.save.mock.calls[0][0];
    expect(saved.table_id).toBe(`test-club-${n}`);
    expect(saved.closing_result).toBe(500000 * n);
    expect(saved.snapshot_rows).toHaveLength(11);
    expect(saved.snapshot_rows.every((r: any) => r.location_id === `test-club-${n}` && r.date === "2026-12-12")).toBe(true);
    expect(saved.closing_chips["500000"]).toBe(n);
    expect(state.tracker).toHaveBeenCalledWith({ table_id: `test-club-${n}`, date: "2026-12-12", time_slot: "05:00", value: n * 500000 });
    expect(screen.queryByRole("button", { name: /Tables Close/ })).not.toBeInTheDocument();
  });

  it("requires all three results before closing all three tables", () => {
    render(<Harness />);
    for (const n of [1, 2, 3]) {
      fireEvent.click(screen.getByRole("button", { name: `Club Poker ${n}` }));
      count(500000, n);
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      if (n < 3) expect(screen.queryByRole("button", { name: /Tables Close/ })).not.toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Tables Close (3)" }));
    expect(state.close.mock.calls[0][0]).toEqual(["test-club-1", "test-club-2", "test-club-3"]);
    expect(state.save.mock.calls.map(([r]) => r.closing_result).reduce((a, b) => a + b, 0)).toBe(3000000);
  });

  it("Closing Check cannot save, reopen or close tables", () => {
    render(<Harness readOnly />);
    for (const n of [1, 2, 3]) {
      fireEvent.click(screen.getByRole("button", { name: `Club Poker ${n}` }));
      screen.getAllByRole("textbox").forEach(input => expect(input).toBeDisabled());
    }
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Tables Close|Reopen/ })).not.toBeInTheDocument();
    expect(state.save).not.toHaveBeenCalled(); expect(state.close).not.toHaveBeenCalled(); expect(state.reopen).not.toHaveBeenCalled();
  });

  it("excludes Club Poker from intermediate Chip Count even with old snapshots", () => {
    state.snapshots = [{ location_type: "table", location_id: "test-club-1", denomination: 500000, actual_quantity: 1, expected_quantity: 0 }];
    render(<ChipCountPanel date="2026-12-12" />);
    expect(screen.getByText("No open tables", { exact: true })).toBeInTheDocument();
    for (const n of [1, 2, 3]) expect(screen.queryByText(`Club Poker ${n}`)).not.toBeInTheDocument();
  });

  it("subtracts an existing float without changing it", () => {
    state.baseline = [{ location_id: "test-club-1", denomination: 500000, expected_quantity: 2 }];
    render(<Harness />); count(500000, 1);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(state.save.mock.calls[0][0].closing_result).toBe(-500000);
    expect(state.baseline[0].expected_quantity).toBe(2);
  });

  it("keeps three numbered tables in one Club Poker group", () => {
    state.tables.forEach(t => expect(gameGroupOf(t.name, t.game)).toBe("CLUB"));
    expect(orderedGroupsFor(state.tables)).toEqual(["CLUB"]);
  });

  it("keeps saved results separate and sums the Club Poker category", () => {
    const results = state.tables.map((table, index) => liveTableResult({
      tableId: table.id,
      closingResult: (index + 1) * 500000,
      snapshotIndex: { [table.id]: { latestTime: "", perDenom: { 500000: 99 }, expectedPerDenom: { 500000: 0 } } },
      baselineMap: {}, adjustmentMap: {},
    }));
    expect(results).toEqual([500000, 1000000, 1500000]);
    expect(results.reduce((a, b) => a + b, 0)).toBe(3000000);
  });
});
