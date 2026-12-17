export const JACKPOT_TV_ROUTE = "/api/jackpot-tv/:player/:slug";
export const LEGACY_JACKPOT_TV_ROUTE = "/jackpot-tv/:player/:slug";
export const SHORT_JACKPOT_TV_ROUTE = "/api/tv/:ticket";

export const isJackpotTvPath = (pathname: string) =>
  /^(?:(?:\/api)?\/jackpot-tv|\/api\/tv)(?:\/|$)/.test(pathname);
export const isPlayerKey = (value: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
export const isTvName = (value: string) => /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(value) && [...value].length <= 64;
const tvHostAliases = new Map([["aru", "arusha"], ["dod", "dodoma"], ["mbi", "mbeya"], ["mwz", "mwanza"]]);

export function tvCasinoFromHost(hostname: string) {
  const slug = /^([a-z0-9-]+)\.casinosystem\.app$/.exec(hostname.toLowerCase())?.[1];
  if (!slug || ["admin", "api", "club", "premier", "summary", "www"].includes(slug)) return null;
  return tvHostAliases.get(slug) ?? slug;
}

function encodeTicket(player: string) {
  const bytes = player.replace(/-/g, "").match(/../g)!;
  return btoa(bytes.map(byte => String.fromCharCode(parseInt(byte, 16))).join(""))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeJackpotTicket(ticket: string) {
  if (!/^[\w-]{22}$/.test(ticket)) return null;
  const bytes = atob(ticket.replace(/-/g, "+").replace(/_/g, "/") + "==");
  const hex = Array.from(bytes, byte => byte.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  const player = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  return encodeTicket(player) === ticket ? player : null;
}

export function jackpotTvPath(player: string) {
  return "/api/tv/" + encodeTicket(player);
}

export function namedJackpotTvPath(name: string) {
  return "/api/tv/" + encodeURIComponent(name);
}

export function jackpotScreenTvPath(player: string, name: string | null | undefined, hostname: string) {
  return name && tvCasinoFromHost(hostname) ? namedJackpotTvPath(name) : jackpotTvPath(player);
}
