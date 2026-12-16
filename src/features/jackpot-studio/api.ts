import { supabase } from "@/integrations/supabase/client";
import type { Draft, Feed, Release, Screen } from "./types";

type StudioRpc = {
  jp_native_list: { args: { site: string }; result: { screens: Draft[]; writable: boolean } };
  jp_native_save: { args: { site: string; expected: number; scene: Screen }; result: Draft };
  jp_native_publish: { args: { site: string; screen_id: string; expected: number }; result: Draft };
  jp_native_versions: { args: { site: string; screen_id: string }; result: Release[] };
  jp_native_archive: { args: { site: string; screen_id: string; expected: number }; result: null };
  jp_native_feed: { args: { site: string }; result: Feed };
  jp_native_player_seen: { args: { player: string; slug: string; revision: number }; result: null };
  jp_native_player: { args: { player: string; slug: string }; result: { release: Release; feed: Feed } | null };
};

// Migration-owned function signatures until CMS regenerates its full Database type.
const call = supabase.rpc.bind(supabase) as unknown as (
  name: keyof StudioRpc, args: object,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

export async function studioRpc<K extends keyof StudioRpc>(name: K, args: StudioRpc[K]["args"]) {
  const { data, error } = await call(name, args);
  if (error) throw new Error(error.message);
  return data as StudioRpc[K]["result"];
}

export async function uploadMedia(site: string, file: File) {
  if (!/^(image\/(png|jpeg|webp|gif|avif)|video\/(mp4|webm)|audio\/(mpeg|mp4|ogg|wav))$/.test(file.type))
    throw new Error("Choose a supported image, video or audio file.");
  const path = site + "/" + crypto.randomUUID();
  const bucket = supabase.storage.from("jackpot-studio-media");
  const { error } = await bucket.upload(path, file, { contentType: file.type, cacheControl: "3600", upsert: false });
  if (error) throw new Error(error.message);
  return bucket.getPublicUrl(path).data.publicUrl;
}

export function playerPath(row: Draft) {
  return "/jackpot-tv/" + row.player_key + "/" + row.slug;
}
