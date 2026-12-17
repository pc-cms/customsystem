import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { HrMonth } from "./HrMonth";

vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: "test" }, roles: ["super_admin"] }) }));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:"test",code:"ARU"}})}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("../people/people-api", () => ({
  peopleRpc: async () => ({ from_day: "2026-12-01", actual: [], leave: [], plans: [] }),
  eat: () => "",
}));

afterEach(cleanup);

it("opens old preview links in Summary and keeps the four attendance views on desktop and mobile", async () => {
  const previous = location.href;
  history.replaceState(null, "", "/attendance/monthly?view=preview");
  const client = new QueryClient();
  try {
    render(<QueryClientProvider client={client}>
      <HrMonth casino="test" month="2026-12-01" rows={[]} setMonth={vi.fn()} timesheet={vi.fn()} canEdit={false} />
    </QueryClientProvider>);
    const views=screen.getByRole("combobox",{name:"Monthly attendance view"});
    expect(within(views).getAllByRole("option").map(el=>el.textContent)).toEqual(["Summary","Actual","Difference","Leave"]);
    expect(views).toHaveValue("Summary");
    fireEvent.change(views,{target:{value:"Actual"}});
    expect(views).toHaveValue("Actual");
    expect(await screen.findByLabelText("Department")).toBeTruthy();
    expect(screen.queryByRole("navigation",{name:"Attendance departments"})).toBeNull();
    expect(screen.getAllByRole("combobox",{name:"Department"})).toHaveLength(1);
  } finally {
    history.replaceState(null, "", previous);
    client.clear();
  }
});
