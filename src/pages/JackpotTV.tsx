import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { decodeJackpotTicket, isPlayerKey, isTvName, tvCasinoFromHost } from "@/lib/jackpot-tv-path";
import { studioRpc } from "@/features/jackpot-studio/api";
import { withTvTimeout } from "@/features/jackpot-studio/tv-timeout";
import { broadcastScreen, displayFeed } from "@/features/jackpot-studio/broadcast";
import { useBroadcasts } from "@/features/jackpot-studio/use-broadcasts";
import { Canvas } from "@/features/jackpot-studio/Canvas";
import { urlFor } from "@/features/jackpot-studio/renderer/media-url.mjs";
import { emptyFeed, type Feed, type Release } from "@/features/jackpot-studio/types";

type Lookup = { player: string; slug: string | null } | { casino: string; name: string };

export default function JackpotTV() {
  const { player: legacyKey, slug: legacySlug, ticket } = useParams();
  const player = ticket ? decodeJackpotTicket(ticket) : legacyKey;
  const slug = ticket ? null : legacySlug;
  if (player && isPlayerKey(player) && (slug === null || (slug && /^[a-z0-9-]{1,64}$/.test(slug)))) {
    return <JackpotTVPlayer key={player + "/" + (slug ?? "")} lookup={{ player, slug }} />;
  }
  const casino = tvCasinoFromHost(location.hostname);
  if (ticket && casino && isTvName(ticket)) {
    return <JackpotTVPlayer key={casino + "/" + ticket} lookup={{ casino, name: ticket }} />;
  }
  return <main className="fixed inset-0 grid place-items-center bg-black text-white/60"><p role="status">Screen unavailable</p></main>;
}

function JackpotTVPlayer({ lookup }: { lookup: Lookup }) {
  const [release, setRelease] = useState<Release | null>(null);
  const [feed, setFeed] = useState<Feed>(emptyFeed);
  const [online, setOnline] = useState(false);
  const { grants: broadcasts, pending: broadcastsPending } = useBroadcasts(release?.screen);
  const [message, setMessage] = useState("Loading screen…");
  const [audioAllowed, setAudioAllowed] = useState(false);

  useEffect(() => {
    let active = true;
    let warned = false;
    let timer: ReturnType<typeof setTimeout>;
    (async function poll() {
      try {
        const data = await withTvTimeout(6500, signal => "casino" in lookup
          ? studioRpc("jp_native_named_player", lookup, signal)
          : studioRpc("jp_native_player", lookup, signal));
        if (!active) return;
        warned = false;
        if (!data) { setRelease(null); setOnline(false); setMessage("Screen unavailable"); return; }
        setRelease(previous => previous?.revision === data.release.revision ? previous : data.release);
        setFeed(data.feed);
        setOnline(true);
      } catch {
        if (active) {
          if (!warned) console.warn("[JackpotTV] Screen request failed. Retrying.");
          warned = true;
          setOnline(false);
          setMessage("Connecting to screen…");
        }
      } finally {
        if (active) timer = setTimeout(poll, 3000);
      }
    })();
    return () => { active = false; clearTimeout(timer); };
  }, [lookup]);

  useEffect(() => {
    const allowAudio = () => setAudioAllowed(true);
    window.addEventListener("keydown", allowAudio, { once: true });
    window.addEventListener("pointerdown", allowAudio, { once: true });
    return () => {
      window.removeEventListener("keydown", allowAudio);
      window.removeEventListener("pointerdown", allowAudio);
    };
  }, []);

  const revision = broadcastsPending ? undefined : release?.revision;
  useEffect(() => {
    if (!revision || !online) return;
    const ping = () => {
      void withTvTimeout(6500, signal => "casino" in lookup
        ? studioRpc("jp_native_named_player_seen", { ...lookup, revision }, signal)
        : studioRpc("jp_native_player_seen", { ...lookup, revision }, signal)).catch(() => undefined);
    };
    const frame = requestAnimationFrame(ping);
    const interval = setInterval(ping, 15000);
    return () => { cancelAnimationFrame(frame); clearInterval(interval); };
  }, [lookup, revision, online]);

  const music = broadcastsPending ? null : urlFor(release?.screen.music.url);
  const volume = release?.screen.music.volume ?? 0.3;
  useEffect(() => {
    if (!music || !audioAllowed) return;
    const audio = new Audio(music);
    audio.loop = true;
    audio.volume = volume;
    void audio.play().catch(() => setAudioAllowed(false));
    return () => audio.pause();
  }, [music, volume, audioAllowed]);

  return <main className="fixed inset-0 bg-black text-white">
    {release && !broadcastsPending
      ? <Canvas screen={broadcastScreen(release.screen, broadcasts)} feed={displayFeed(feed, broadcasts)} online={online} playing clean />
      : <p role="status" className="grid size-full place-items-center text-white/60">{broadcastsPending ? "Loading jackpots…" : message}</p>}
  </main>;
}
