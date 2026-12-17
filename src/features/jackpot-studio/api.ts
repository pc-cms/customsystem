import { supabase } from "@/integrations/supabase/client";
import { jackpotScreenTvPath } from "@/lib/jackpot-tv-path";
import type { Draft, Feed, Release, Screen } from "./types";

type StudioRpc = {
  jp_native_list: { args: { site: string }; result: { screens: Draft[]; writable: boolean } };
  jp_native_save: { args: { site: string; expected: number; scene: Screen }; result: Draft };
  jp_native_publish: { args: { site: string; screen_id: string; expected: number }; result: Draft };
  jp_native_versions: { args: { site: string; screen_id: string }; result: Release[] };
  jp_native_archived: { args: { site: string }; result: Draft[] };
  jp_native_set_archived: { args: { site: string; screen_id: string; expected_updated_at: string; target_archived: boolean }; result: Draft };
  jp_native_feed: { args: { site: string }; result: Feed };
  jp_native_player_seen: { args: { player: string; slug: string | null; revision: number }; result: null };
  jp_native_player: { args: { player: string; slug: string | null }; result: { release: Release; feed: Feed } | null };
  jp_native_named_player: { args: { casino: string; name: string }; result: { release: Release; feed: Feed } | null };
  jp_native_named_player_seen: { args: { casino: string; name: string; revision: number }; result: null };
};

// Migration-owned function signatures until CMS regenerates its full Database type.
type RpcReply = { data: unknown; error: { message: string } | null };
type RpcRequest = PromiseLike<RpcReply> & { abortSignal: (signal: AbortSignal) => PromiseLike<RpcReply> };
const call = supabase.rpc.bind(supabase) as unknown as (
  name: keyof StudioRpc, args: object,
) => RpcRequest;

export async function studioRpc<K extends keyof StudioRpc>(name: K, args: StudioRpc[K]["args"], signal?: AbortSignal) {
  const request = call(name, args);
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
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
  return jackpotScreenTvPath(row.player_key, row.tv_name, location.hostname);
}
