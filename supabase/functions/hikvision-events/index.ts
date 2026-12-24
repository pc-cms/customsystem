import { receiver, type Device, type Event } from "./handler.ts";

const projectUrl = Deno.env.get("SUPABASE_URL");
const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
const region = Deno.env.get("SB_REGION");

async function exchange(device: Device, event: Event | null): Promise<string> {
  if (!projectUrl || !/^https:\/\/[a-z]{20}\.supabase\.co\/?$/.test(projectUrl) || !publicKey) {
    return "unavailable";
  }
  const endpoint = new URL("/rest/v1/rpc/cms_hikvision_push", projectUrl);
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(7_500),
    headers: {
      apikey: publicKey,
      Authorization: "Bearer " + publicKey,
      "Content-Type": "application/json",
      "x-hikvision-gateway-key": device.gatewayKey,
      "x-hikvision-device-key": device.password,
    },
    body: JSON.stringify({ p_hostname: device.hostname, p_device_username: device.username, p_event: event }),
  });
  if (!response.ok) return "unavailable";
  const payload = await response.json();
  return typeof payload?.status === "string" ? payload.status : "unavailable";
}

Deno.serve(receiver({
  region,
  approvedRegion: Deno.env.get("HIKVISION_APPROVED_REGION"),
  // The hosted Supabase API enforces public TLS before the private runtime hop.
  managedArushaGateway: projectUrl?.replace(/\/$/, "") === "https://rpehngjvwcnipvkouluu.supabase.co"
    && region === "eu-central-1",
  mode: Deno.env.get("HIKVISION_PUSH_MODE"),
  exchange,
}));
