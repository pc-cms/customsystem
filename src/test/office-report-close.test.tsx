import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CloseMonthWizard } from "@/pages/office/CloseMonthWizard";

const stub = vi.hoisted(() => ({ cash: vi.fn(), freeze: vi.fn(), status: "open", error: false }));
vi.mock("@/hooks/use-fin-month-closures", () => ({
  useMonthClosures: () => ({data:[{casino_id:"site",year:2026,month:7}]}),
  useRunCloseMonth: () => ({mutateAsync:stub.cash}),
}));
vi.mock("@/hooks/use-fin-month-opening", () => ({
  useMonthOpenings: () => ({data:[]}), monthStatusOf: () => "opened",
}));
vi.mock("@/hooks/use-fin-month-finance", () => ({
  useMonthFinance: () => ({data:{status:stub.status},isError:stub.error}),
  useCloseMonthReport: () => ({mutate:stub.freeze}),
}));
vi.mock("@/components/ui/responsive-dialog", () => ({
  ResponsiveDialog: ({children}:{children:React.ReactNode}) => <div>{children}</div>,
}));
const show = (casinoId="site") => render(<CloseMonthWizard open onOpenChange={vi.fn()} wallets={[]} usdTzs={2600} year={2026} month={7} status="closed" casinoId={casinoId}/>);
afterEach(() => { cleanup(); vi.clearAllMocks(); stub.status="open"; stub.error=false; });
it("locks the report without repeating cash movements", () => {
  show();
  fireEvent.click(screen.getByText("Lock report only"));
  expect(stub.freeze).toHaveBeenCalledWith(expect.objectContaining({casino_id:"site",year:2026,month:7}), expect.anything());
  expect(stub.cash).not.toHaveBeenCalled();
});
it.each([["closed",false,"site"],["open",true,"site"],["open",false,"elsewhere"]] as const)("blocks an unsafe report lock %s %s %s", (status,error,site) => {
  stub.status=status; stub.error=error; show(site);
  expect(screen.queryByRole("button")).toBeNull();
});
