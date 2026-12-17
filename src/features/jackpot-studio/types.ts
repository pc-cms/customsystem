export type Binding = { sourceId: string; namespace: string; jackpotId: string };
export type PublishedBroadcast = { player: string; slug: string; label: string; binding: Binding };
export type Point = { t: number; x: number; y: number; scale: number; rotation: number; opacity: number };
export type Schedule = {
  mode: "interval" | "slots"; every: number; slots: string[]; days: number[];
  startDate: string; endDate: string; startTime: string; endTime: string;
};
export type Ad = {
  id: string; name: string; enabled: boolean; url: string; mediaType: "image" | "video";
  fit: string; duration: number; priority: number; keepOdometers: boolean;
  pauseBackground: boolean; pauseMotion: boolean;
  zone: { x: number; y: number; width: number; height: number }; schedule: Schedule;
};
export type Layer = {
  id: string; type: "odometer" | "text" | "ticker" | "clock" | "media"; name: string;
  title: string; text: string; x: number; y: number; width: number; height: number;
  opacity: number; rotation: number; hidden: boolean; locked: boolean; binding: Binding | null; broadcast?: PublishedBroadcast | null;
  color: string; accent: string; fill: string; border: number; radius: number; fontSize: number;
  font: string; titleFont: string; numberAnimation: string; animationMs: number;
  fallback: string; replacement: string; guardZero: boolean;
  badges: { min: string; max: string; warm: string; hot: string; effect: string };
  frame: { url: string; fit: string; above: boolean; x: number; y: number; width: number; height: number };
  motion: {
    type: string; dx: number; dy: number; duration: number; delay: number;
    loop: boolean; easing: string; curve: string; alternate: boolean; points: Point[];
  };
  mediaType: string; url: string;
};
export type Screen = {
  id: string; name: string; width: number; height: number; duration: number; layers: Layer[];
  amountDecimals?: 0 | 2;
  amountAlignment?: "left" | "center";
  background: { type: string; color: string; url: string; fit: string };
  ads: { enabled: boolean; timeZone: string; items: Ad[] };
  music: { url: string; volume: number };
  winner: { enabled: boolean; duration: number };
};
export type Draft = {
  draft: Screen; slug: string; revision: number; published_revision: number | null;
  player_key: string; tv_name?: string | null; last_player_seen?: string | null; updated_at: string;
};
export type Release = { revision: number; screen: Screen; published_at: string };
export type FeedRecord = {
  key: string; jackpotId: string; name: string; amount: string | null;
  currency: string; updatedAt: number; problem: string | null; lastGood: string | null; lastNonZero: string | null;
};
export type Feed = {
  now: number;
  sources: {
    id: string; name: string; namespace: string; currency: string; adapter: string;
    status: string; enabled: boolean; staleMs: number; receivedAt: string;
    records: FeedRecord[];
  }[];
  wins: { id: string; sourceId: string; namespace: string; jackpotId: string; name: string; amount: string; at: number; terminal: string }[];
};
export const emptyFeed: Feed = { now: 0, sources: [], wins: [] };
