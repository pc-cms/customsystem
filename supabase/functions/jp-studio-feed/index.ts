import { createClient } from "npm:@supabase/supabase-js@2";

const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const sourceId = /^[a-z0-9][a-z0-9_-]{1,79}$/;
const amountPattern = /^(0|[1-9][0-9]{0,21})$/;
const accepted = new Map([["ace.raw.v1", "ace"], ["collector.normalized.v1", "collector"]]);
const text = (value: unknown, max = 120) => typeof value === "string" && value.trim().length > 0 && value.length <= max;

async function keyMatches(value: string, expected: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  if (!/^[a-f0-9]{64}$/.test(expected)) return false;
  let differences = 0;
  for (let i = 0; i < 64; i++) differences |= hash.charCodeAt(i) ^ expected.charCodeAt(i);
  return differences === 0;
}

Deno.serve(async request => {
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const key = request.headers.get("x-ace-key") ?? "";
  if (key.length < 16 || key.length > 256) return reply({ error: "unauthorized" }, 401);
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 128_000) return reply({ error: "payload_too_large" }, 413);
  const raw = await request.text();
  if (raw.length > 128_000) return reply({ error: "payload_too_large" }, 413);
  let payload;
  try { payload = JSON.parse(raw); } catch { return reply({ error: "invalid_json" }, 400); }
  if (!payload || !sourceId.test(payload.location_code ?? "") || !sourceId.test(payload.source_id ?? "") ||
      !accepted.has(payload.namespace) || !text(payload.name) || !/^[A-Z]{3}$/.test(payload.currency ?? "") ||
      !Array.isArray(payload.records) || payload.records.length > 200 || !Array.isArray(payload.wins) || payload.wins.length > 100 ||
      !Number.isSafeInteger(payload.sequence) || Math.abs(Date.now() - payload.sequence) > 300_000)
    return reply({ error: "invalid_snapshot" }, 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: credential, error } = await admin.from("ace_ingest_keys")
    .select("casino_id,key_sha256,is_active").eq("location_code", payload.location_code).maybeSingle();
  if (error) return reply({ error: "credential_lookup_failed" }, 500);
  if (!credential?.casino_id || !credential.is_active || !await keyMatches(key, credential.key_sha256))
    return reply({ error: "unauthorized" }, 401);

  const { namespace, source_id, currency, name, sequence } = payload;
  const ids = new Set<string>();
  const records = [];
  const now = Date.now();
  for (const row of payload.records) {
    if (!row || !text(row.jackpotId) || !text(row.name) || ids.has(row.jackpotId) ||
        (row.amount !== null && (typeof row.amount !== "string" || !amountPattern.test(row.amount))) ||
        !Number.isSafeInteger(row.updatedAt) || row.updatedAt < 0 || row.updatedAt > now + 5000)
      return reply({ error: "invalid_record" }, 400);
    ids.add(row.jackpotId);
    const problem = !row.updatedAt ? "invalid-time" : row.amount == null ? "invalid" : payload.healthy === false ? "stale" : null;
    records.push({
      key: JSON.stringify([source_id, namespace, row.jackpotId]), jackpotId: row.jackpotId, name: row.name,
      currency, amount: row.amount, updatedAt: row.updatedAt, problem,
      lastGood: problem ? null : row.amount, lastNonZero: problem || row.amount === "0" ? null : row.amount,
    });
  }
  const wins = [];
  for (const win of payload.wins) {
    if (!win || !text(win.jackpotId) || !text(win.name) || !text(win.id) || typeof win.amount !== "string" ||
        !amountPattern.test(win.amount) || !Number.isSafeInteger(win.at) || win.at <= 0 || win.at > now + 5000)
      return reply({ error: "invalid_win" }, 400);
    wins.push({ id: JSON.stringify([source_id, namespace, win.id]), sourceId: source_id, namespace,
      jackpotId: win.jackpotId, name: win.name, amount: win.amount, at: win.at, terminal: text(win.terminal) ? win.terminal : "" });
  }
  const { error: ingestError } = await admin.rpc("jp_native_ingest", {
    site: credential.casino_id, source_id, source_namespace: namespace,
    payload: { currency, name, sequence, enabled: true, adapter: accepted.get(namespace), staleMs: 15000, records, wins },
  });
  return ingestError ? reply({ error: "snapshot_not_saved" }, 500) : reply({ ok: true });
});
