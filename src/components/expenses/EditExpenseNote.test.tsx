import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { EditExpenseNote } from "./EditExpenseNote";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

it("saves only the expense note and uses the original text as the compare value", async () => {
  rpc.mockResolvedValue({ data: true, error: null });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <EditExpenseNote site="arusha" expenseId="expense" description="Original note" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit note" }));
  const box = await screen.findByRole("textbox", { name: "Expense note" });
  expect((box as HTMLTextAreaElement).value).toBe("Original note");
  fireEvent.change(box, { target: { value: "Theresia: Trainee Salary" } });
  fireEvent.click(screen.getByRole("button", { name: "Save note" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledExactlyOnceWith("edit_office_expense_note", {
    p_site: "arusha", p_expense_id: "expense", p_expected: "Original note", p_note: "Theresia: Trainee Salary",
  }));
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Expense note" })).toBeNull());
});
