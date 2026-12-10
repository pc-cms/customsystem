import { supabase } from "@/integrations/supabase/client";
export async function peopleRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}
export const PEOPLE_BUILD_ENABLED = import.meta.env.VITE_CMS_PEOPLE_LAB === "true";
export {eat} from "./people-time-format";
