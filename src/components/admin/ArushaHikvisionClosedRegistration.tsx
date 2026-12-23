import { useRef, useState } from "react";
import { FunctionRegion } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";

export function ArushaHikvisionClosedRegistration() {
  const { roles, user } = useAuth();
  const { activeCasino } = useCasino();
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const requestRunning = useRef(false);
  const hasAccess = roles.includes("super_admin") && !!user && activeCasino?.code === "ARU"
    && window.location.origin === "https://arusha.casinosystem.app";

  if (!hasAccess) return null;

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
    <section className="mt-6 rounded-md border p-4" aria-labelledby="aru-hikvision-registration">
      <h2 id="aru-hikvision-registration" className="font-medium">Arusha Hikvision closed registration</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Use your CMS user ID in the approved stage. Registration keeps event intake disabled.
      </p>
      <p className="my-2 break-all font-mono text-xs">{user?.id}</p>
      <Button variant="outline" disabled={running} onClick={register} type="button">
        {running ? "Registering…" : "Register inactive device"}
      </Button>
      {status && <p className="mt-2 text-sm" role="status">{status}</p>}
    </section>
  );
}
