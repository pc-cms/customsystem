const ui = "https://arusha.casinosystem.app";
const apiHost = "hik.arusha.casinosystem.app";
const serial = "DS-K1T342MFWX-E120260629V044840ENLD7005470";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hash = /^[0-9a-f]{64}$/;

function isApprovedArtifact(a) {
  return a && a.version === 3 && a.hostname === apiHost && a.cloudflare_mode === "probe"
    && a.live_enabled === false && a.canonical_source_serial_verified === true
    && a.physical_terminal_serial_verified === true
    && a.canonical_source_terminal_serial === serial && uuid.test(a.source_id)
    && a.terminal_serial_verified === true && a.admin_tls_pin_and_dates_validated === true
    && a.selected_notification_slot === 2
    && a.photo_flags_verified?.uploadCapPic === false
    && a.photo_flags_verified?.uploadVerificationPic === false
    && a.photo_flags_verified?.saveCapPic === true
    && a.photo_flags_verified?.saveVerificationPic === true
    && a.photo_flags_verified?.saveFacePic === true
    && /^[a-z0-9]{8,16}$/.test(a.device_username) && Number.isFinite(Date.parse(a.source_cutover))
    && hash.test(a.gateway_key_hash) && hash.test(a.device_key_hash) && a.gateway_key_hash !== a.device_key_hash;
}

async function containsNoBytes(body) {
  if (!body) return true;

  // A proxy may represent an empty POST as a zero-byte stream rather than null.
  const reader = body.getReader();
  let timer;
  const readFirstBytes = async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return true;
      if (value.byteLength !== 0) return false;
    }
  };
  try {
    return await Promise.race([
      readFirstBytes(),
      new Promise(resolve => { timer = setTimeout(() => resolve(false), 1000); }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
  }
}

export function createProvisionGate({
  authenticate, isSuperAdmin, readStage, register, reportFailure = () => {}, now = Date.now,
  managedGatewayTerminatesTls = false,
}) {
  return async function provision(request) {
    const origin = request.headers.get("origin");
    const headers = { "Cache-Control": "no-store", "Vary": "Origin" };
    if (origin === ui) Object.assign(headers, {
      "Access-Control-Allow-Origin": ui,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-region",
    });
    const reply = (status, result) => new Response(result ? JSON.stringify({ status: result }) : null,
      { status, headers: { ...headers, ...(result ? { "Content-Type": "application/json" } : {}) } });

    const rejected = (code, status = 503) => {
      reportFailure(code);
      return reply(status);
    };

    if (origin && origin !== ui) return reply(403);
    if (request.method === "OPTIONS" && origin === ui) return reply(204);
    if (request.method !== "POST") return reply(405);
    const protocol = new URL(request.url).protocol;
    const behindManagedGateway = protocol === "http:" && managedGatewayTerminatesTls && origin === ui;
    if (protocol !== "https:" && !behindManagedGateway) return rejected("request_scheme_rejected", 400);
    if (![null, "0"].includes(request.headers.get("content-length"))) {
      return rejected("request_length_rejected", 400);
    }
    const auth = request.headers.get("authorization") ?? "";
    if (!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(auth)) return reply(401);
    try {
      const userId = await authenticate(auth.slice(7));
      if (!userId) return rejected("authentication_failed", 401);
      if (!await isSuperAdmin(userId)) return rejected("role_denied", 403);
      if (!await containsNoBytes(request.body)) return rejected("request_body_rejected", 400);

      let stage;
      try {
        stage = readStage();
      } catch {
        return rejected("stage_unreadable");
      }
      if (!stage) return rejected("stage_unavailable");
      const expiry = Date.parse(stage.expires_at);
      const current = now();
      if (!uuid.test(stage.owner_user_id ?? "") || !Number.isFinite(expiry)
        || expiry - current > 60 * 60 * 1000) return rejected("stage_metadata_invalid");
      if (expiry <= current) return rejected("stage_expired");
      if (stage.owner_user_id !== userId) return rejected("stage_owner_mismatch", 403);
      if (!isApprovedArtifact(stage.verifier)) return rejected("stage_verifier_rejected");

      const result = await register(stage.verifier, userId);
      if (result !== "registered_inactive" && result !== "already_inactive") return rejected("db_registration_failed");
      return reply(200, result);
    } catch {
      // Do not expose error objects, client input or environment values.
      return rejected("registration_exception");
    }
  };
}
