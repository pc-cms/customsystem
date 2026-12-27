// @vitest-environment-options {"url":"https://arusha.casinosystem.app/admin"}
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Admin from "@/pages/Admin";

const session = vi.hoisted(() => ({
  user: { id: "12345678-1234-1234-1234-123456789abc" },
  roles: ["super_admin"],
  invoke: vi.fn(),
  writeText: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({ useAuth: () => session }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: session.invoke } },
}));
import { MemoryRouter } from "react-router-dom";
vi.mock("@/lib/casino-context", () => ({ useCasino: () => ({activeCasinoId:"test"}) }));
vi.mock("@/components/admin/CasinoManagement", () => ({ CasinoManagement: () => null }));
vi.mock("@/components/admin/ResyncDataCard", () => ({ ResyncDataCard: () => null }));
function openDiagnostics() {
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Diagnostics" }), {button:0});
}
vi.mock("@/components/layout/PageHeader", () => ({ PageHeader: () => null }));
vi.mock("@/pages/admin/CasinoSettingsPage", () => ({ InactiveSettings: () => null, default: () => null }));
vi.mock("@/pages/admin/BrandingPage", () => ({ default: () => null }));
vi.mock("@/pages/admin/UsersAndRolesPage", () => ({ default: () => null }));
vi.mock("@/pages/admin/CloudManagementPage", () => ({ default: () => null }));
vi.mock("@/pages/admin/SuperadminLicensePage", () => ({ default: () => null }));

const approved = {
  version: 3, hostname: "hik.arusha.casinosystem.app", cloudflare_mode: "probe",
  live_enabled: false, canonical_source_serial_verified: true,
  physical_terminal_serial_verified: true, terminal_serial_verified: true,
  admin_tls_pin_and_dates_validated: true, selected_notification_slot: 2,
  canonical_source_terminal_serial: "DS-K1T342MFWX-E120260629V044840ENLD7005470",
  source_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", source_cutover: "2026-12-24T00:00:00Z",
  device_username: "syntheticdevice", gateway_key_hash: "a".repeat(64), device_key_hash: "b".repeat(64),
  photo_flags_verified: {
    uploadCapPic: false, uploadVerificationPic: false,
    saveCapPic: true, saveVerificationPic: true, saveFacePic: true,
  },
};

function chooseFile(content: object, size = 1500) {
  const file = { size, text: async () => JSON.stringify(content) };
  fireEvent.change(screen.getByLabelText("Approved verifier JSON"), { target: { files: [file] } });
}

beforeEach(() => {
  session.roles = ["super_admin"];
  session.invoke.mockReset();
  session.writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: session.writeText } });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
});

it("prepares the secret locally in Admin Diagnostics and binds it to the signed-in user", async () => {
  render(<MemoryRouter><Admin /></MemoryRouter>);
  expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
  openDiagnostics();
  expect(screen.getByText("CMS user ID " + session.user.id)).toBeInTheDocument();
  chooseFile({ ...approved, unexpected: "do not copy" });
  const copy = screen.getByRole("button", { name: "Copy secret value" });
  await waitFor(() => expect(copy).toBeEnabled());
  const before = Date.now();
  fireEvent.click(copy);
  const stage = JSON.parse(session.writeText.mock.calls[0][0]);
  expect(stage.owner_user_id).toBe(session.user.id);
  expect(stage.verifier).toEqual(approved);
  expect(Date.parse(stage.expires_at) - before).toBeGreaterThanOrEqual(45 * 60_000);
  expect(session.invoke).not.toHaveBeenCalled();
  expect(await screen.findByText(/Copied\. Paste it only/)).toBeInTheDocument();
});

it.each([
  [{ ...approved, physical_terminal_serial_verified: false }, 1500],
  [{ ...approved, photo_flags_verified: { ...approved.photo_flags_verified, uploadCapPic: true } }, 1500],
  [approved, 9000],
])("rejects an unconfirmed or oversized file before copy", async (artifact, size) => {
  render(<MemoryRouter><Admin /></MemoryRouter>);
  openDiagnostics();
  chooseFile(artifact, size);
  expect(await screen.findByText(/Choose the approved Arusha verifier JSON/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Copy secret value" })).toBeDisabled();
  expect(session.writeText).not.toHaveBeenCalled();
});

it("requires Super Admin and invokes the inactive registration separately with no file data", async () => {
  session.roles = ["admin"];
  const { rerender } = render(<MemoryRouter><Admin /></MemoryRouter>);
  expect(screen.queryByText("Arusha Hikvision closed registration")).not.toBeInTheDocument();
  session.roles = ["super_admin"];
  rerender(<MemoryRouter><Admin /></MemoryRouter>);
  openDiagnostics();
  session.invoke.mockResolvedValue({ data: { status: "registered_inactive" }, error: null });
  fireEvent.click(screen.getByRole("button", { name: "Register inactive device" }));
  expect(await screen.findByText(/Event intake is disabled/)).toBeInTheDocument();
  expect(session.invoke).toHaveBeenCalledExactlyOnceWith(
    "cms-aru-hikvision-register-inactive", { region: "eu-central-1" },
  );
});
