import { describe, expect, it } from "vitest";
import { layoutLotteryPrint, splitLotteryPrintColumns } from "./LotteryPrint";

const names = (n: number, name = "MOHAMED ABDALLAH SULEIMAN") => Array.from({ length: n }, () => name);
/** Printable height of an A4 landscape sheet below the title band, in mm. */
const BODY_MM = 174;

describe("lottery print layout", () => {
  it.each([1, 20, 56, 120, 300, 600])("keeps %i rows on one sheet", (n) => {
    const l = layoutLotteryPrint(names(n));
    expect(l.columns * l.rowsPerColumn).toBeGreaterThanOrEqual(n);
    expect((l.rowsPerColumn + 1) * l.rowMm).toBeLessThanOrEqual(BODY_MM + 0.001);
    expect(splitLotteryPrintColumns(names(n), l.rowsPerColumn).length).toBeLessThanOrEqual(l.columns);
  });

  it("uses the full text size for a short list", () => {
    expect(layoutLotteryPrint(names(20)).fontPx).toBe(12.5);
  });

  it("gives long names fewer, wider columns than short names", () => {
    const long = layoutLotteryPrint(names(200, "ABDULRAHMAN MWINYIMKUU KHAMIS ABDALLAH JUMA"));
    const short = layoutLotteryPrint(names(200, "JUMA ALI"));
    expect(long.columns).toBeLessThanOrEqual(short.columns);
  });
});
