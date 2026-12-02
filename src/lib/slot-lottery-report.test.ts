import { describe, expect, it } from "vitest";
import { addDaysIso } from "./lottery-period";
import { defaultSlotPeriod, isSlotPeriodAllowed, parseSlotAccess, parseSlotReport, SLOT_REPORT_UPDATE_REQUIRED } from "./slot-lottery-report";

const accessPayload = (horizon = "all", scope = "all", today = "2026-12-02") => ({
  slot_report_version: 2,
  business_date_today: today,
  slot_financial_scope: scope,
  slot_day_horizon: horizon,
  slot_min_date: horizon === "all" ? null : addDaysIso(today, horizon === "7d" ? -6 : horizon === "30d" ? -29 : 0),
  slot_max_date_exclusive: horizon === "all" ? null : addDaysIso(today, 1),
});

describe("Slot access and business-date periods", () => {
  it("uses the server business date for the complete Wednesday–Tuesday default", () => {
    const access = parseSlotAccess(accessPayload("all", "all", "2026-12-01"))!;
    expect(defaultSlotPeriod(access)).toEqual({ from: "2026-11-18", to: "2026-11-24" });
    expect(defaultSlotPeriod(parseSlotAccess(accessPayload())!)).toEqual({ from: "2026-11-25", to: "2026-12-01" });
  });

  it("today-only financial scope defaults to one full business day and rejects historical/future dates", () => {
    const access = parseSlotAccess(accessPayload("today", "shift"))!;
    expect(defaultSlotPeriod(access)).toEqual({ from: "2026-12-02", to: "2026-12-02" });
    expect(isSlotPeriodAllowed(access, { from: "2026-12-01", to: "2026-12-02" })).toBe(false);
    expect(isSlotPeriodAllowed(access, { from: "2026-12-02", to: "2026-12-03" })).toBe(false);
    expect(isSlotPeriodAllowed(access, { from: "2026-12-02", to: "2026-12-02" })).toBe(true);
  });

  it("does not silently shorten a full week for 7-day access; 30-day access permits the complete week", () => {
    const seven = parseSlotAccess(accessPayload("7d"))!;
    expect(isSlotPeriodAllowed(seven, { from: "2026-11-25", to: "2026-12-01" })).toBe(false);
    expect(defaultSlotPeriod(seven)).toEqual({ from: "2026-12-02", to: "2026-12-02" });
    expect(isSlotPeriodAllowed(seven, { from: "2026-11-26", to: "2026-12-02" })).toBe(true);
    expect(defaultSlotPeriod(parseSlotAccess(accessPayload("30d"))!)).toEqual({ from: "2026-11-25", to: "2026-12-01" });
  });

  it("keeps no-financial-access roles denied despite valid metadata", () => {
    const access = parseSlotAccess(accessPayload("today", "none"))!;
    expect(isSlotPeriodAllowed(access, { from: "2026-12-02", to: "2026-12-02" })).toBe(false);
  });

  it("fails closed for legacy, missing, contradictory, or malformed access metadata", () => {
    for (const payload of [
      {}, { ...accessPayload(), slot_report_version: undefined },
      { ...accessPayload("today"), slot_min_date: null },
      { ...accessPayload("7d"), slot_max_date_exclusive: "2026-12-04" },
      accessPayload("all", "shift"), { ...accessPayload(), business_date_today: "2026-02-30" },
    ]) expect(parseSlotAccess(payload)).toBeNull();
  });
});

const expected = { casinoId: "test-casino", from: "2026-11-25", toExclusive: "2026-12-02" };
const goodReport = () => ({
  casino_id: expected.casinoId, from: expected.from, to_exclusive: expected.toExclusive,
  source_quality_version: 1,
  business_date_today: "2026-12-02",
  dates: ["2026-11-25", "2026-11-26"],
  source_rows: 2, null_handle_count: 0, negative_handle_count: 0,
  rows: [{
    identity_id: "test-profile-a", ace_id: "test-001", name: "Example Player", handle: 3_200_000,
    days: 2, source_rows: 2, null_handle_count: 0, negative_handle_count: 0,
  }],
});

describe("Slot report quality contract", () => {
  it("accepts a complete period aggregate without merging identities or rounding daily amounts", () => {
    const parsed = parseSlotReport(goodReport(), expected);
    expect(parsed.rows[0].handle).toBe(3_200_000);
    expect(parsed.sourceRows).toBe(2);
  });

  it("retains explicit unknown Handle for an identity with incomplete daily data", () => {
    const payload = goodReport();
    payload.null_handle_count = 1;
    payload.rows[0].null_handle_count = 1;
    payload.rows[0].handle = null;
    expect(parseSlotReport(payload, expected).rows[0].handle).toBeNull();
  });

  it("rejects old or partially upgraded responses instead of treating omitted counts as zero", () => {
    for (const payload of [
      { ...goodReport(), source_quality_version: undefined },
      { ...goodReport(), negative_handle_count: undefined },
      { ...goodReport(), rows: [{ ...goodReport().rows[0], null_handle_count: undefined }] },
    ]) expect(() => parseSlotReport(payload, expected)).toThrow(SLOT_REPORT_UPDATE_REQUIRED);
  });

  it("rejects incomplete row sets and invalid counters that could understate totals", () => {
    for (const payload of [
      { ...goodReport(), rows: [] },
      { ...goodReport(), null_handle_count: -1 },
      { ...goodReport(), rows: [goodReport().rows[0], goodReport().rows[0]] },
      { ...goodReport(), dates: ["2026-12-02"] },
    ]) expect(() => parseSlotReport(payload, expected)).toThrow(SLOT_REPORT_UPDATE_REQUIRED);
  });

  it("rejects a different casino or period", () => {
    expect(() => parseSlotReport({ ...goodReport(), casino_id: "another-casino" }, expected)).toThrow("different casino or period");
    expect(() => parseSlotReport({ ...goodReport(), from: "2026-11-26" }, expected)).toThrow("different casino or period");
  });
});
