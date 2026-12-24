import { useRef, useState } from "react";
import { FunctionRegion } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";

const adminOrigin = "https://arusha.casinosystem.app";
const secretName = "CMS_ARU_HIKVISION_PROVISION_STAGE_V2";

function readApprovedHandoff(text: string) {
  const artifact = JSON.parse(text.replace(/^\uFEFF/, ""));
  const {
    version, hostname, cloudflare_mode, live_enabled,
    canonical_source_serial_verified, physical_terminal_serial_verified,
    canonical_source_terminal_serial, source_id, terminal_serial_verified,
    admin_tls_pin_and_dates_validated, selected_notification_slot, photo_flags_verified,
    device_username, source_cutover, gateway_key_hash, device_key_hash,
  } = artifact ?? {};
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const hash = /^[0-9a-f]{64}$/;
  if (version !== 3 || hostname !== "hik.arusha.casinosystem.app" || cloudflare_mode !== "probe"
    || live_enabled !== false || canonical_source_serial_verified !== true
    || physical_terminal_serial_verified !== true || terminal_serial_verified !== true
    || admin_tls_pin_and_dates_validated !== true || selected_notification_slot !== 2
    || canonical_source_terminal_serial !== "DS-K1T342MFWX-E120260629V044840ENLD7005470"
    || typeof source_id !== "string" || !uuid.test(source_id)
    || typeof device_username !== "string" || !/^[a-z0-9]{8,16}$/.test(device_username)
    || typeof source_cutover !== "string" || !Number.isFinite(Date.parse(source_cutover))
    || typeof gateway_key_hash !== "string" || !hash.test(gateway_key_hash)
    || typeof device_key_hash !== "string" || !hash.test(device_key_hash)
    || gateway_key_hash === device_key_hash
    || photo_flags_verified?.uploadCapPic !== false
    || photo_flags_verified?.uploadVerificationPic !== false
    || photo_flags_verified?.saveCapPic !== true
    || photo_flags_verified?.saveVerificationPic !== true
    || photo_flags_verified?.saveFacePic !== true) {
    throw new Error("Invalid Arusha handoff");
  }

  return {
    version, hostname, cloudflare_mode, live_enabled,
    canonical_source_serial_verified, physical_terminal_serial_verified,
    canonical_source_terminal_serial, source_id, terminal_serial_verified,
    admin_tls_pin_and_dates_validated, selected_notification_slot,
    photo_flags_verified: {
      uploadCapPic: false,
      uploadVerificationPic: false,
      saveCapPic: true,
      saveVerificationPic: true,
      saveFacePic: true,
    },
    device_username, source_cutover, gateway_key_hash, device_key_hash,
  };
}

export function ArushaHikvisionClosedRegistration() {
  const { roles, user } = useAuth();
  if (!roles.includes("super_admin") || !user || window.location.origin !== adminOrigin) return null;

  return <RegistrationForm key={user.id} userId={user.id} />;
}

function RegistrationForm({ userId }: { userId: string }) {
  const [fileReady, setFileReady] = useState(false);
  const [stageStatus, setStageStatus] = useState("");
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const requestRunning = useRef(false);
  const fileRead = useRef(0);
  const verifier = useRef<ReturnType<typeof readApprovedHandoff> | null>(null);

  const prepare = async (file?: File) => {
    const readId = ++fileRead.current;
    verifier.current = null;
    setFileReady(false);
    setStageStatus("");
    if (!file) return;

    try {
      if (file.size > 8_192) throw new Error("Handoff is too large");
      const approvedHandoff = readApprovedHandoff(await file.text());
      if (readId !== fileRead.current) return;
      verifier.current = approvedHandoff;
      setFileReady(true);
      setStageStatus("File checked. Copy the value into Lovable Cloud Secrets.");
    } catch {
      if (readId === fileRead.current) {
        setStageStatus("Choose the approved Arusha verifier JSON (v2, verified terminal).");
      }
    }
  };

  const copyStage = async () => {
    if (!verifier.current) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify({
        owner_user_id: userId,
        expires_at: new Date(Date.now() + 45 * 60 * 1000).toISOString(),
        verifier: verifier.current,
      }));
      setStageStatus("Copied. Paste it only into the named Lovable Cloud secret. The value expires in 45 minutes.");
    } catch {
      setStageStatus("Clipboard access was blocked. Allow clipboard access for Arusha CMS and try again.");
    }
  };

  const register = async () => {
    if (requestRunning.current) return;
    requestRunning.current = true;
    setRunning(true);
    setStatus("");
    try {
      const { data, error } = await supabase.functions.invoke<{ status: string }>(
        "cms-aru-hikvision-register-inactive",
        { region: FunctionRegion.EuCentral1 },
      );
      if (error || !data || !["registered_inactive", "already_inactive"].includes(data.status)) {
        setStatus("Registration was not confirmed. Check the approved stage and the CMS record before retrying.");
      } else {
        verifier.current = null;
        setFileReady(false);
        setStageStatus("");
        setStatus("Arusha registration confirmed. Event intake is disabled; direct receipts: 0.");
      }
    } catch {
      setStatus("Registration was not confirmed. Check the CMS record before retrying.");
    } finally {
      requestRunning.current = false;
      setRunning(false);
    }
  };

  return (
    <section className="rounded-md border p-4" aria-labelledby="aru-hikvision-registration">
      <h2 id="aru-hikvision-registration" className="font-medium">Arusha Hikvision closed registration</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Your CMS user ID is filled in automatically. The browser reads the file locally. Registration keeps event intake disabled.
      </p>
      <p className="my-2 break-all font-mono text-xs">CMS user ID {userId}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm" htmlFor="aru-verifier-file">Approved verifier JSON</label>
        <input
          id="aru-verifier-file"
          type="file"
          accept=".json,application/json"
          className="max-w-full text-sm"
          disabled={running}
          onChange={(event) => void prepare(event.currentTarget.files?.[0])}
        />
        <Button variant="outline" disabled={!fileReady || running} onClick={copyStage} type="button">
          Copy secret value
        </Button>
      </div>
      <p className="my-2 break-all text-sm text-muted-foreground">
        In Lovable Cloud Secrets, save the value as <code>{secretName}</code>, then register below.
      </p>
      {stageStatus && <p className="my-2 text-sm" role="status">{stageStatus}</p>}
      <Button variant="outline" disabled={running} onClick={register} type="button">
        {running ? "Registering…" : "Register inactive device"}
      </Button>
      {status && <p className="mt-2 text-sm" role="status">{status}</p>}
    </section>
  );
}
