import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { EditExpenseDialog, type EditableExpense } from "./EditExpenseDialog";

const { rpc, from, auth } = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  auth: { casinoId: "arusha", roles: ["manager"] },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from } }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/use-fin", () => ({
  useFinWallets: () => ({ data: [{ id: "cash", name: "Cash TZS", currency: "TZS" }] }),
}));
vi.mock("./CategoryCombobox", () => ({ CategoryCombobox: () => null }));
vi.mock("@/components/PlayerNameAutocomplete", () => ({ PlayerNameAutocomplete: () => null }));

const expense: EditableExpense = {
  id: "expense",
  approved: true,
  source: "office",
  amount: 313000,
  currency: "TZS",
  description: "Original note",
  fin_category_id: "payroll",
  wallet_id: "cash",
};

function openEditor(patch: Partial<EditableExpense> = {}) {
  const close = vi.fn();
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EditExpenseDialog open expense={{ ...expense, ...patch }} onOpenChange={close} />
    </QueryClientProvider>,
  );
  return close;
}
const setNote = (value: string) => fireEvent.change(screen.getByPlaceholderText("Describe the expense"), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "OK" }));

beforeEach(() => {
  vi.clearAllMocks();
  auth.roles = ["manager"];
  rpc.mockResolvedValue({ error: null, data: true });
});

it("updates only the note for an approved Office expense from the ordinary Edit dialog", async () => {
  const close = openEditor();
  setNote("  Theresia: Trainee Salary  ");
  save();
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(rpc).toHaveBeenCalledExactlyOnceWith("edit_office_expense_note", {
    p_site: "arusha", p_expense_id: "expense", p_expected: "Original note", p_note: "Theresia: Trainee Salary",
  });
  expect(from).not.toHaveBeenCalled();
});

it("keeps the Manager approval workflow for a mixed edit", async () => {
  const close = openEditor();
  setNote("Revised note");
  fireEvent.change(screen.getByPlaceholderText("0"), { target: { value: "313001" } });
  save();
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(rpc).toHaveBeenCalledExactlyOnceWith("edit_expense_as_manager", {
    p_expense_id: "expense",
    p_patch: expect.objectContaining({ amount: 313001, wallet_id: "cash", description: "Revised note" }),
  });
});

it("uses the existing route for an unapproved record", async () => {
  const close = openEditor({ approved: false });
  setNote("Revised note");
  save();
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(rpc).toHaveBeenCalledExactlyOnceWith("edit_expense_as_manager", expect.anything());
});

it("does not send a mutation if only surrounding spaces differ", async () => {
  const close = openEditor();
  setNote("  Original note   ");
  save();
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(rpc).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
});

it("preserves the Finance pathway for mixed edits", async () => {
  auth.roles = ["finance_manager"];
  const eq = vi.fn().mockResolvedValue({ error: null });
  const update = vi.fn().mockReturnValue({ eq });
  from.mockReturnValue({ update });
  const close = openEditor();
  setNote("Revised note");
  fireEvent.change(screen.getByPlaceholderText("0"), { target: { value: "313001" } });
  save();
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(from).toHaveBeenCalledExactlyOnceWith("expenses");
  expect(update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    amount: 313001, wallet_id: "cash", description: "Revised note",
  }));
  expect(eq).toHaveBeenCalledExactlyOnceWith("id", "expense");
  expect(rpc).not.toHaveBeenCalled();
});

it("keeps the draft after a stale note and never falls back to the full edit", async () => {
  rpc.mockResolvedValue({ error: { message: "Note changed. Refresh the expense and try again" } });
  const close = openEditor();
  setNote("My note");
  save();
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  await waitFor(() => expect((screen.getByRole("button", { name: "OK" }) as HTMLButtonElement).disabled).toBe(false));
  expect(rpc).toHaveBeenCalledExactlyOnceWith("edit_office_expense_note", expect.objectContaining({
    p_expected: "Original note", p_note: "My note",
  }));
  expect(from).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect((screen.getByPlaceholderText("Describe the expense") as HTMLTextAreaElement).value).toBe("My note");
});
