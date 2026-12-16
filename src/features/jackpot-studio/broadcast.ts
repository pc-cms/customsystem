import type { Binding, Feed, PublishedBroadcast, Release, Screen } from "./types";

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const slug = /^[a-z0-9-]{1,64}$/;

export function validBroadcast(ref: PublishedBroadcast | null | undefined): ref is PublishedBroadcast {
  return Boolean(ref && typeof ref.label === "string" && ref.label.length > 0 && ref.label.length <= 120 &&
    uuid.test(ref.player) && slug.test(ref.slug) && ref.binding &&
    /^[a-zA-Z0-9_-]{1,80}$/.test(ref.binding.sourceId) &&
    ["ace.raw.v1", "collector.normalized.v1"].includes(ref.binding.namespace) &&
    typeof ref.binding.jackpotId === "string" && ref.binding.jackpotId.length > 0 && ref.binding.jackpotId.length <= 120);
}

export const bindingIdentity = (binding: Binding) => JSON.stringify([binding.sourceId, binding.namespace, binding.jackpotId]);
export const broadcastIdentity = (ref: PublishedBroadcast) => JSON.stringify([ref.player, ref.slug, bindingIdentity(ref.binding)]);

export function subscriptions(screen: Screen | null | undefined): PublishedBroadcast[] {
  const refs = screen?.layers.flatMap(layer => layer.type === "odometer" && !layer.hidden &&
    !layer.binding && validBroadcast(layer.broadcast) ? [layer.broadcast] : []) ?? [];
  return [...new Map(refs.map(ref => [broadcastIdentity(ref), ref])).values()].slice(0, 8);
}

type TvData = { release: Release; feed: Feed } | null;
export type BroadcastData = { ref: PublishedBroadcast; feed: Feed };

/** A published, single-jackpot TV screen is the authority for this capability.
 * No request here reads the other casino's editor or collector catalogue. */
export function projectBroadcast(ref: PublishedBroadcast, data: TvData): BroadcastData | null {
  if (!validBroadcast(ref) || !data) return null;
  const layers = data.release.screen.layers.filter(layer => layer.type === "odometer" && !layer.hidden);
  if (layers.length !== 1 || layers[0].broadcast || !layers[0].binding) return null;
  const key = bindingIdentity(ref.binding);
  if (bindingIdentity(layers[0].binding) !== key) return null;
  const source = data.feed.sources.find(item => item.id === ref.binding.sourceId && item.namespace === ref.binding.namespace);
  return { ref, feed: {
    now: data.feed.now,
    sources: source ? [{ ...source, name: ref.label, records: source.records.filter(record =>
      record.key === key && record.jackpotId === ref.binding.jackpotId) }] : [],
    wins: data.feed.wins.filter(win => bindingIdentity(win) === key),
  } };
}

export function broadcastScreen(screen: Screen, grants: BroadcastData[]): Screen {
  if (!grants.length) return screen;
  const permitted = new Set(grants.map(grant => broadcastIdentity(grant.ref)));
  return { ...screen, layers: screen.layers.map(layer => !layer.binding && validBroadcast(layer.broadcast) &&
    permitted.has(broadcastIdentity(layer.broadcast)) ? { ...layer, binding: layer.broadcast.binding } : layer) };
}

export function displayFeed(home: Feed, grants: BroadcastData[]): Feed {
  if (!grants.length) return home;
  const sources = new Map(home.sources.map(source => [JSON.stringify([source.id, source.namespace]), source]));
  const wins = new Map(home.wins.map(win => [win.id, win]));
  for (const grant of grants) {
    for (const source of grant.feed.sources) {
      const key = JSON.stringify([source.id, source.namespace]);
      const current = sources.get(key);
      if (!current) sources.set(key, source);
      else {
        const ids = new Set(current.records.map(record => record.key));
        sources.set(key, { ...current, records: [...current.records, ...source.records.filter(record => !ids.has(record.key))] });
      }
    }
    for (const win of grant.feed.wins) if (!wins.has(win.id)) wins.set(win.id, win);
  }
  return { now: home.now || grants[0].feed.now, sources: [...sources.values()], wins: [...wins.values()] };
}
