import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import pg from "npm:pg@8.16.3";
import { createProvisionGate } from "./gate.mjs";
import { connectionConfig, registerInactive } from "./writer.mjs";
import { registrationSql } from "./sql.mjs";

const expectedProject = "https://rpehngjvwcnipvkouluu.supabase.co";
const projectUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const authOptions = { auth: { autoRefreshToken: false, persistSession: false } };
const productionContext = projectUrl === expectedProject && Deno.env.get("SB_REGION") === "eu-central-1";

function reportFailure(code?: string) {
  // All callers pass fixed codes. No values from the request, secrets or caught errors.
  console.warn("aru_hikvision_registration " + code);
}

Deno.serve(createProvisionGate({
  // Hosted project APIs enforce external HTTPS. The private runtime hop can use HTTP.
  // This trust comes from the checked runtime context, never client forwarding headers.
  managedGatewayTerminatesTls: productionContext,
  reportFailure,
  async authenticate(token: string) {
    if (!productionContext || !anonKey) {
      reportFailure(!productionContext ? "edge_context_rejected" : "auth_environment_unavailable");
      return null;
    }
    const { data, error } = await createClient(expectedProject, anonKey, authOptions).auth.getUser(token);
    return error ? null : data.user?.id ?? null;
  },
  async isSuperAdmin(userId: string) {
    if (!productionContext || !serviceKey) {
      reportFailure(!productionContext ? "edge_context_rejected" : "role_environment_unavailable");
      return false;
    }
    const admin = createClient(expectedProject, serviceKey, authOptions);
    const [role, profile] = await Promise.all([
      admin.rpc("has_role", { _user_id: userId, _role: "super_admin" }),
      admin.from("profiles").select("disabled_at").eq("user_id", userId).maybeSingle(),
    ]);
    if (role.error || profile.error) {
      reportFailure("role_lookup_failed");
      return false;
    }
    return role.data === true && profile.data?.disabled_at === null;
  },
  readStage() {
    if (!productionContext) return null;
    const value = Deno.env.get("CMS_ARU_HIKVISION_PROVISION_STAGE_V2");
    if (!value) return null;
    if (value.length > 8192) throw new Error("Stage exceeds application limit");
    return JSON.parse(value);
  },
  async register(artifact: unknown, callerId: string) {
    if (!productionContext) return null;
    const databaseUrl = Deno.env.get("SUPABASE_DB_URL");
    if (!databaseUrl) {
      reportFailure("db_environment_unavailable");
      return null;
    }
    let client: pg.Client;
    try {
      client = new pg.Client(connectionConfig(databaseUrl));
    } catch {
      reportFailure("db_connection_config_rejected");
      return null;
    }
    try {
      try {
        await client.connect();
      } catch {
        reportFailure("db_connection_failed");
        return null;
      }
      try {
        return await registerInactive(client, artifact, callerId, registrationSql);
      } catch {
        reportFailure("db_transaction_failed");
        return null;
      }
    } finally {
      await client.end().catch(() => {});
    }
  },
}));
