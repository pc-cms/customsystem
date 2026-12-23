import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ExpenseHistoryTable } from "@/components/expenses/ExpenseHistoryTable";

describe("Expense history print snapshot", () => {
  it("prints the current sorted selection, visible fields and footer, then clears it", () => {
    const rows = [{ amount: 100 }, { amount: 300 }];
    const view = (data: typeof rows) => (
      <ExpenseHistoryTable
        casinoName="QA Arusha"
        from="2026-12-01"
        to="2026-12-31"
        data={data}
        rowKey={row => row.amount}
        columns={[
          { key: "amount", header: "Amount", accessor: r => r.amount, sortValue: r => r.amount },
          { key: "secret", header: "Private", hidden: () => true, accessor: () => "secret" },
          { key: "actions", header: "", accessor: () => "Delete" },
        ]}
        sort={{ key: "amount", dir: "desc" }}
        footerRows={[{ key: "total", cell: () => "400 TZS" }]}
        empty="No expenses match the filters"
      />
    );
    const { rerender, unmount } = render(view(rows));
    const paper = () => document.querySelector(".expense-history-print");
    const print = () => act(() => { window.dispatchEvent(new Event("beforeprint")); });
    expect(paper()).toBeNull();
    print();
    expect(paper()).toHaveTextContent("QA Arusha");
    expect(paper()).toHaveTextContent("01/12/2026 – 31/12/2026");
    expect(Array.from(paper()!.querySelectorAll("tbody td"), cell => cell.textContent)).toEqual(["300", "100"]);
    expect(paper()).toHaveTextContent("400 TZS");
    expect(paper()).not.toHaveTextContent(/Delete|Private|secret/);
    expect(rows.map(row => row.amount)).toEqual([100, 300]);
    act(() => { window.dispatchEvent(new Event("afterprint")); });
    expect(paper()).toBeNull();
    rerender(view([]));
    print();
    expect(paper()).toHaveTextContent("No expenses match the filters");
    expect(paper()).not.toHaveTextContent("400 TZS");
    unmount();
    expect(paper()).toBeNull();
  });
});
