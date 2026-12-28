import { describe, expect, it } from "vitest";
import { isFloatOpenEditActive } from "@/lib/float-open-edit";

const now = new Date("2026-12-28T17:00:00Z");

describe("float open-edit window", () => {
  it("is off when the casino has no window", () => {
    expect(isFloatOpenEditActive(null, now)).toBe(false);
    expect(isFloatOpenEditActive(undefined, now)).toBe(false);
  });
  it("is on while the window end is in the future", () => {
    expect(isFloatOpenEditActive("2026-12-28T19:00:00Z", now)).toBe(true);
  });
  it("is off once the window has expired", () => {
    expect(isFloatOpenEditActive("2026-12-28T17:00:00Z", now)).toBe(false);
    expect(isFloatOpenEditActive("2026-12-28T16:59:59Z", now)).toBe(false);
  });
  it("is off for an unreadable value", () => {
    expect(isFloatOpenEditActive("not-a-date", now)).toBe(false);
  });
});
