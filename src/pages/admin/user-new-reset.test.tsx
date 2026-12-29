import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import UserNewPage from "./UserNewPage";

const create = vi.hoisted(() => vi.fn());
afterEach(() => {
  cleanup();
  create.mockReset();
  vi.restoreAllMocks();
});

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "synthetic-admin" }, roles: ["super_admin"] }),
}));
vi.mock("@/components/layout/PageShell", () => ({
  PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/layout/PageHeader", () => ({
  PageHeader: () => null,
}));
vi.mock("@/components/admin/users/users-hooks", () => {
  const mutation = () => ({ isPending: false, mutateAsync: vi.fn() });
  return {
    ROLE_LABELS: { surveillance: "Surveillance" },
    ALL_ROLES: ["surveillance"],
    NON_SUPER_ROLES: ["surveillance"],
    MIN_PASSWORD_LENGTH: 8,
    useAllCasinos: () => ({ data: [{ id: "synthetic-aru", name: "Arusha" }] }),
    useCreateUser: () => ({isPending:false, mutateAsync:create}),
    useUpdateUserRoles: mutation,
    useResetPassword: mutation,
    useDisableUser: mutation,
  };
});

it("keeps the new username and single role when the admin page rerenders", () => {
  function Page({ revision }: { revision: number }) {
    return (
      <MemoryRouter>
        <div data-revision={revision}><UserNewPage /></div>
      </MemoryRouter>
    );
  }

  const { rerender } = render(<Page revision={1} />);
  fireEvent.change(screen.getByPlaceholderText("e.g. cashier2"), {
    target: { value: "syntheticcctv" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "Surveillance" }));

  rerender(<Page revision={2} />);

  expect(screen.getByPlaceholderText("e.g. cashier2")).toHaveValue("syntheticcctv");
  expect(screen.getByRole("radio", { name: "Surveillance" })).toBeChecked();
});

it("retains the selected casino and form values through rerenders and a rejected save", async () => {
  const noop = () => {};
  const stubs = {hasPointerCapture: () => false,releasePointerCapture: noop,scrollIntoView: noop};
  const saved = Object.getOwnPropertyDescriptors(HTMLElement.prototype);
  for (const [key,value] of Object.entries(stubs))
    Object.defineProperty(HTMLElement.prototype,key,{configurable:true,value});
  try {
    const page = (revision:number) => <MemoryRouter><div data-revision={revision}><UserNewPage /></div></MemoryRouter>;
    const {rerender} = render(page(1));
    const submit = () => screen.getByRole("button",{name:"Create User"});
    const input = (placeholder:string,value:string) =>
      fireEvent.change(screen.getByPlaceholderText(placeholder),{target:{value}});
    expect(submit()).toBeDisabled();
    input("e.g. cashier2","syntheticcctv");
    input("e.g. John Smith","Synthetic CCTV");
    fireEvent.click(screen.getByRole("radio",{name:"Surveillance"}));
    input("min 8 characters","short");
    fireEvent.keyDown(screen.getByRole("combobox"),{key:"ArrowDown"});
    fireEvent.click(await screen.findByRole("option",{name:"Arusha"}));
    expect(submit()).toBeDisabled();
    input("min 8 characters","synthetic-test-only");
    rerender(page(2));
    expect(screen.getByRole("combobox")).toHaveTextContent("Arusha");
    expect(submit()).toBeEnabled();
    create.mockRejectedValueOnce(new Error("Login already exists"));
    fireEvent.click(submit());
    await waitFor(()=>expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith({login:"syntheticcctv",display_name:"Synthetic CCTV",
      password:"synthetic-test-only",casino_id:"synthetic-aru",roles:["surveillance"]});
    rerender(page(3));
    expect(screen.getByRole("combobox")).toHaveTextContent("Arusha");
    expect(screen.getByPlaceholderText("e.g. cashier2")).toHaveValue("syntheticcctv");
    expect(screen.getByRole("radio",{name:"Surveillance"})).toBeChecked();
    input("e.g. cashier2"," ");
    expect(submit()).toBeDisabled();
  } finally {
    for (const key of Object.keys(stubs)) {
      if(saved[key]) Object.defineProperty(HTMLElement.prototype,key,saved[key]);
      else Reflect.deleteProperty(HTMLElement.prototype,key);
    }
  }
});
