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

Deno.serve(createProvisionGate({
  async authenticate(token: string) {
    if (!productionContext || !anonKey) return null;
    const { data, error } = await createClient(expectedProject, anonKey, authOptions).auth.getUser(token);
    return error ? null : data.user?.id ?? null;
  },
  async isSuperAdmin(userId: string) {
    if (!productionContext || !serviceKey) return false;
    const admin = createClient(expectedProject, serviceKey, authOptions);
    const [role, profile] = await Promise.all([
      admin.rpc("has_role", { _user_id: userId, _role: "super_admin" }),
      admin.from("profiles").select("disabled_at").eq("user_id", userId).maybeSingle(),
    ]);
    return !role.error && role.data === true && !profile.error && profile.data?.disabled_at === null;
  },
  readStage() {
    if (!productionContext) return null;
    const value = Deno.env.get("CMS_ARU_HIKVISION_PROVISION_STAGE_V2");
    return value && value.length <= 8192 ? JSON.parse(value) : null;
  },
  async register(artifact: unknown, callerId: string) {
    if (!productionContext) return null;
    const databaseUrl = Deno.env.get("SUPABASE_DB_URL");
    if (!databaseUrl) return null;
    const client = new pg.Client(connectionConfig(databaseUrl));
    try {
      await client.connect();
      return await registerInactive(client, artifact, callerId, registrationSql);
    } finally {
      await client.end().catch(() => {});
    }
  },
}));
