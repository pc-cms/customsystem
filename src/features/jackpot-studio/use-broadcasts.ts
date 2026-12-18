import { useEffect, useState } from "react";
import { studioRpc } from "./api";
import { withTvTimeout } from "./tv-timeout";
import { projectBroadcast, subscriptions, type BroadcastData } from "./broadcast";
import type { PublishedBroadcast, Screen } from "./types";

export function useBroadcasts(screen: Screen | null | undefined) {
  const subscriptionsForScreen = subscriptions(screen);
  const key = JSON.stringify(subscriptionsForScreen);
  const [current, setCurrent] = useState<{ key: string; grants: BroadcastData[] }>({ key: "", grants: [] });

  useEffect(() => {
    const refs = JSON.parse(key) as PublishedBroadcast[];
    if (!refs.length) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const grants = await Promise.all(refs.map(async ref => {
        try {
          const data = await withTvTimeout(4500, signal =>
            studioRpc("jp_native_player", { player: ref.player, slug: ref.slug }, signal));
          return projectBroadcast(ref, data);
        } catch {
          return null;
        }
      }));
      if (!active) return;
      setCurrent({ key, grants: grants.filter((grant): grant is BroadcastData => grant !== null) });
      timer = setTimeout(poll, 4000);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [key]);

  return {
    grants: current.key === key ? current.grants : [],
    pending: subscriptionsForScreen.length > 0 && current.key !== key,
  };
}
