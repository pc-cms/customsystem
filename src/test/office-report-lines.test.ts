import { it, expect } from "vitest";
import { currentBalance, cardTotal } from "@/lib/office-report-lines";
it("uses signed transactions, including the open month", () => {
  expect(
    currentBalance(300, 200, { transactions_total: -100, expenses_total: 220 }),
  ).toBe(180);
  expect(
    currentBalance(300, 200, { transactions_total: 100, expenses_total: 220 }),
  ).toBe(380);
});
it("does not invent a balance when the frozen expense is missing", () => {
  expect(
    currentBalance(200, 30, { transactions_total: 0, expenses_total: null }),
  ).toBeNull();
});
it("sums all signed daily card figures, including zero", () => {
  expect(
    cardTotal(
      [12, -8, 0, 5].map((players_card_balance) => ({
        existing: { players_card_balance },
      })),
    ),
  ).toBe(9);
});
