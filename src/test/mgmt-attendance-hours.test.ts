import { describe, it, expect } from "vitest";
import { parseAttHours } from "@/components/management/ManagementGrid";

describe("Management attendance actual hours", () => {
  it("accepts whole and half hours", () => {
    expect(parseAttHours("7")).toBe("7");
    expect(parseAttHours("10.5")).toBe("10.5");
    expect(parseAttHours("10,5")).toBe("10.5");
  });
  it("rejects zero and more than 24 hours", () => {
    expect(parseAttHours("0")).toBeUndefined();
    expect(parseAttHours("25")).toBeUndefined();
  });
});
