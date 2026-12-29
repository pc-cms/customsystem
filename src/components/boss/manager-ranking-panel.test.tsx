import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ManagerRankingPanel } from "./manager-ranking-panel";

vi.mock("@/hooks/use-manager-ranking", () => ({ useManagerRanking: () => ({ isLoading: false, data: { days: [
  { casino_id: "aru", business_date: "2026-12-21", live: 1000, slots: -200, drop: 10000, managers: [{ id: "a", name: "Alice", shift: "N" }, { id: "b", name: "Bob", shift: "M" }] },
  { casino_id: "dod", business_date: "2026-12-20", live: -50, slots: 0, drop: 500, managers: [{ id: "b", name: "Bob", shift: "N" }] },
], facts:new Map([
 ["aru",[{day:"2026-12-21",amount:1000,drop_amount:10000,signer:"Alice",closed:true}]],
 ["dod",[{day:"2026-12-20",amount:-50,drop_amount:500,signer:"Bob",closed:true}]]
])} }) }));
afterEach(cleanup);
function Location() { return <output data-testid="url">{useLocation().search}</output>; }
function setup(url = "/?keep=1") {
  render(<MemoryRouter initialEntries={[url]}><ManagerRankingPanel casinos={[{ id: "aru", name: "Arusha" }, { id: "dod", name: "Dodoma" }] as any} year={2026} month={12} /><Location /></MemoryRouter>);
  return () => within(screen.getAllByRole("table")[1]).getAllByRole("row");
}
describe("By Day controls", () => {
  it("combines filters, resets only By Day filters and leaves the ranking untouched", () => {
    const rows = setup();
    expect(rows()).toHaveLength(3);
    fireEvent.change(screen.getByLabelText("By Day casino"), { target: { value: "aru" } });
    fireEvent.change(screen.getByLabelText("By Day manager"), { target: { value: "b" } });
    fireEvent.change(screen.getByLabelText("By Day Slots"), { target: { value: "negative" } });
    expect(rows()).toHaveLength(2);
    expect(rows()[1]).toHaveTextContent("Alice (N), Bob (M)");
    expect(within(screen.getAllByRole("table")[0]).getAllByRole("row")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: /^Reset filters$/ }));
    expect(rows()).toHaveLength(3);
    expect(screen.getByTestId("url")).toHaveTextContent("?keep=1");
  });
  it("restores filters from the URL and supports debounced search", async () => {
    const rows = setup("/?day_live=negative&keep=1");
    expect(rows()).toHaveLength(2);
    expect(rows()[1]).toHaveTextContent("Dodoma");
    fireEvent.change(screen.getByLabelText("By Day Live Game"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("By Day search"), { target: { value: " arusha " } });
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[1]).toHaveTextContent("Arusha");
    expect(screen.getByTestId("url")).toHaveTextContent("keep=1");
  });
  it("retains column sorting", () => {
    const rows = setup();
    fireEvent.click(within(screen.getAllByRole("table")[1]).getByRole("columnheader", { name: /^Slots$/ }));
    expect(rows()[1]).toHaveTextContent("Arusha");
    fireEvent.click(within(screen.getAllByRole("table")[1]).getByRole("columnheader", { name: /^Slots$/ }));
    expect(rows()[1]).toHaveTextContent("Dodoma");
  });
});