const projectRef = "rpehngjvwcnipvkouluu";
const terminalSerial = "DS-K1T342MFWX-E120260629V044840ENLD7005470";

export function connectionConfig(value) {
  const uri = new URL(value);
  const host = uri.hostname;
  const user = decodeURIComponent(uri.username);
  const port = Number(uri.port || 5432);
  const password = decodeURIComponent(uri.password);
  const direct = host === "db." + projectRef + ".supabase.co";
  const sessionPooler = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.pooler\.supabase\.com$/.test(host)
    && user.endsWith("." + projectRef);
  if (!["postgres:", "postgresql:"].includes(uri.protocol) || !(direct || sessionPooler)
    || port !== 5432 || !/^[a-zA-Z0-9_.-]+$/.test(user) || !password
    || uri.pathname !== "/postgres" || uri.hash) throw new Error("Production identity rejected");
  return {
    host, port, user, password, database: "postgres",
    ssl: { rejectUnauthorized: true, servername: host },
    connectionTimeoutMillis: 10000, query_timeout: 15000,
    application_name: "aru-hikvision-inactive-registration",
  };
}

export async function registerInactive(db, artifact, callerId, sql) {
  let commitRequested = false;
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL statement_timeout = '10s'");
    await db.query("SET LOCAL lock_timeout = '4s'");
    await db.query("SET LOCAL log_parameter_max_length = 0");
    await db.query("SET LOCAL log_parameter_max_length_on_error = 0");
    const { rows: [log] } = await db.query(
      "SELECT current_setting('log_parameter_max_length') AS normal, " +
      "current_setting('log_parameter_max_length_on_error') AS failed, " +
      "current_setting('pgaudit.log_parameter', true) AS audit",
    );
    if (log.normal !== "0" || log.failed !== "0" || ![null, "off"].includes(log.audit)) {
      throw new Error("Database bind logging could not be excluded");
    }

    const { rows: [role] } = await db.query(
      "SELECT public.has_role($1::uuid, 'super_admin'::public.app_role) AND EXISTS (" +
      "SELECT 1 FROM public.profiles WHERE user_id=$1::uuid AND disabled_at IS NULL) AS allowed",
      [callerId],
    );
    if (role?.allowed !== true) throw new Error("CMS authorization changed");
    const { rows: matches } = await db.query(
      "SELECT true AS valid FROM people_private.aru_hikvision_source s " +
      "JOIN public.casinos c ON c.id=s.casino_id AND c.code='ARU' " +
      "WHERE s.enabled AND s.source_id=$1::uuid AND s.terminal_serial=$2 AND s.first_live_at=$3::timestamptz FOR UPDATE OF s",
      [artifact.source_id, terminalSerial, artifact.source_cutover],
    );
    if (matches.length !== 1) throw new Error("CMS source mismatch");

    const { rows: [result] } = await db.query(sql, [
      terminalSerial, artifact.device_username, artifact.gateway_key_hash, artifact.device_key_hash,
    ]);
    const count = (key) => Number(result[key]);
    const fresh = count("inserted_routes") === 1 && count("inserted_credentials") === 1;
    const unchanged = count("inserted_routes") === 0 && count("inserted_credentials") === 0
      && result.exact_inactive_pair_already_exists === true;
    if (count("source_matches") !== 1 || !(fresh || unchanged)) throw new Error("Provisioning preconditions failed");

    const { rows: [state] } = await db.query(
      "SELECT NOT r.enabled AND NOT r.accept_events AND r.revoked_at IS NULL AND k.revoked_at IS NULL AS locked, " +
      "(SELECT count(*)::int FROM people_private.aru_hikvision_push_receipts h WHERE h.source_id=s.source_id) AS receipts " +
      "FROM people_private.aru_hikvision_source s " +
      "JOIN people_private.hikvision_push_routes r ON r.casino_id=s.casino_id AND r.hostname='hik.arusha.casinosystem.app' " +
      "JOIN people_private.aru_hikvision_push_credentials k ON k.source_id=s.source_id " +
      "WHERE s.source_id=$1::uuid",
      [artifact.source_id],
    );
    if (state?.locked !== true || state.receipts !== 0) throw new Error("Inactive readback rejected");

    commitRequested = true;
    await db.query("COMMIT");
    return fresh ? "registered_inactive" : "already_inactive";
  } catch {
    if (commitRequested) throw new Error("Commit outcome uncertain. Verify CMS counts before retrying.");
    try {
      await db.query("ROLLBACK");
    } catch {
      throw new Error("Connection ended before COMMIT. Verify CMS counts before retrying.");
    }
    throw new Error("Registration blocked and rolled back.");
  }
}

