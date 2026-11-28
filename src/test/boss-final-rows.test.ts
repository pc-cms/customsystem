import { describe, it, expect } from "vitest";
import { visibleTransactions } from "@/hooks/use-boss-final-rows";

describe("Transactions row visibility", () => {
  it("is hidden before month closure", () => {
    expect(visibleTransactions({ month_closed: false, transactions_total: 500000 })).toBe(0);
  });
  it("shows the total after month closure", () => {
    expect(visibleTransactions({ month_closed: true, transactions_total: 500000 })).toBe(500000);
  });
});
