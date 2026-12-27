import { expect, it } from "vitest";
import { Settings } from "lucide-react";
import { buildNavigation } from "./DesktopMenu";
import { SmartTable } from "../ui/smart-table";
import { render, fireEvent, cleanup } from "@testing-library/react";

const item = (to: string) => ({
  label: to,
  to,
  icon: Settings,
  section: "MANAGEMENT",
});
for (const to of [
  "/blacklist",
  "/guests",
  "/reports/blanks",
  "/groups",
  "/tables",
  "/analytics/ace-control",
  "/cage-slots",
  "/reception",
]) {
  it("preserves single-route access " + to, () => {
    const groups = buildNavigation([item(to)], false, to, "");
    expect(groups.flatMap((g) => g.entries.map((e) => e.to))).toEqual([to]);
    expect(groups[0].active).toBe(true);
  });
}
it("splits promo navigation only for users with the original module", () => {
  expect(
    buildNavigation([], false, "/tips-and-bonuses", "?tab=lottery"),
  ).toEqual([]);
  for (const tab of ["weekly", "monthly", "tips", "lottery", "slot-lottery"]) {
    const groups = buildNavigation(
      [item("/tips-and-bonuses")],
      false,
      "/tips-and-bonuses",
      "?tab=" + tab,
    );
    expect(groups.filter((g) => g.active).map((g) => g.label)).toEqual([
      tab.includes("lottery") ? "Promo" : "Bonuses",
    ]);
  }
});
it("keeps totals, sort and row actions identical in both layouts", () => {
  for (const above of [false, true]) {
    let clicked = 0;
    const { container } = render(
      <SmartTable<number>
        data={[8, 3]}
        columns={[
          {
            key: "n",
            header: "Amount",
            accessor: (n) => n,
            sortValue: (n) => n,
          },
        ]}
        rowKey={String}
        totalsAbove={above}
        footerRows={[{ key: "total", cell: () => 11 }]}
        onRowClick={(n) => {
          clicked = n;
        }}
      />,
    );
    expect(
      container.querySelectorAll(above ? "thead td" : "tfoot td"),
    ).toHaveLength(1);
    fireEvent.click(container.querySelector("th")!);
    expect(container.querySelector("tbody")?.textContent).toBe("38");
    fireEvent.click(container.querySelector("tbody td")!);
    expect(clicked).toBe(3);
    expect(
      container.querySelector(above ? "thead td" : "tfoot td")?.textContent,
    ).toBe("11");
    cleanup();
  }
});
