import { render, screen } from "@testing-library/react";
import { TableCheckSummaryRows } from "@/components/tables/TableCheckSummaryRows";
import type { TableCheckHourlyMetric } from "@/hooks/use-table-check-hourly-metrics";

const metric = (time_slot: string, head_count: number | null, fill: number | null, credit: number | null): TableCheckHourlyMetric => ({
  time_slot,
  head_count,
  fill,
  credit,
  cutoff_at: head_count === null ? null : `${time_slot}:00`,
  has_check: head_count !== null,
});

describe("TableCheckSummaryRows", () => {
  it("shows casino-wide hourly metrics without editable cells or changing the result rows", () => {
    render(
      <table>
        <tbody>
          <tr data-testid="existing-total"><td>Total</td></tr>
          <TableCheckSummaryRows
            slots={["20:00", "21:00", "22:00"]}
            currentSlot="21:00"
            isToday
            metrics={[
              metric("20:00", 0, 0, 0),
              metric("21:00", 4, 3000, 500),
              metric("22:00", null, null, null),
            ]}
          />
        </tbody>
      </table>,
    );

    expect(screen.getByTestId("table-check-head-count-row")).toHaveTextContent("Head Count");
    expect(screen.getByTestId("table-check-head-count-20:00")).toHaveTextContent("0");
    expect(screen.getByTestId("table-check-head-count-21:00")).toHaveTextContent("4");
    expect(screen.getByTestId("table-check-head-count-22:00")).toHaveTextContent("·");
    expect(screen.getByTestId("table-check-fill-21:00")).toHaveTextContent("3 000");
    expect(screen.getByTestId("table-check-credit-21:00")).toHaveTextContent("500");
    expect(screen.getByTestId("table-check-fill-20:00")).toHaveTextContent("0");
    expect(screen.getByTestId("table-check-credit-20:00")).toHaveTextContent("0");
    expect(screen.getByTestId("existing-total")).toHaveTextContent("Total");
    expect(document.querySelectorAll("input")).toHaveLength(0);
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });
});
