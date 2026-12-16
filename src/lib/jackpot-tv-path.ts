export const JACKPOT_TV_ROUTE = "/api/jackpot-tv/:player/:slug";
export const LEGACY_JACKPOT_TV_ROUTE = "/jackpot-tv/:player/:slug";

export const isJackpotTvPath = (pathname: string) => /^(?:\/api)?\/jackpot-tv(?:\/|$)/.test(pathname);

export function jackpotTvPath(player: string, slug: string) {
  return "/api/jackpot-tv/" + encodeURIComponent(player) + "/" + encodeURIComponent(slug);
}
