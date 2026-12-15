import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { isLocalMode } from "@/lib/runtime-config";
import { useCasino } from "@/lib/casino-context";
import { useMyModulePermissions } from "@/hooks/use-module-permissions";
import { useSearchParams } from "react-router-dom";

type Bridge = HTMLIFrameElement & {
  studioRequest?: (path: string, init: RequestInit) => Promise<Response>;
};

export default function JackpotStudio() {
  const { roles, casinoId, primaryCasinoId, session, user } = useAuth();
  const { activeCasino } = useCasino();
  const permissions = useMyModulePermissions();
  const [params] = useSearchParams();
  const preview = params.get("preview");
  const allowed = !!user && !!casinoId && !!session?.access_token && casinoId === primaryCasinoId && activeCasino?.id === casinoId &&
    (roles.includes("super_admin") || (roles.includes("finance_manager") && !permissions.isError && permissions.data?.has("finance_review") === true));
  const credential = useRef<string | undefined>(undefined);
  credential.current = allowed ? session?.access_token : undefined;
  const prefix = "/api/node/jackpots/" + casinoId;
  const attach = useCallback((frame: Bridge | null) => {
    if (!frame) return;
    frame.studioRequest = async (path, init) => {
      if (!frame.isConnected || !credential.current ||
          !/^\/api\/(project|session|links|sources|feeds|monitor|validate|restore|publish|media|versions\/[a-zA-Z0-9_-]+)$/.test(path))
        throw new Error("CMS access denied");
      const headers = new Headers(init.headers);
      headers.set("Authorization", "Bearer " + credential.current);
      return fetch(prefix + path, {method:init.method, body:init.body, signal:init.signal, headers,
        redirect:"error", mode:"same-origin", cache:"no-store"});
    };
  }, [prefix]);
  const local = isLocalMode();
  const [checked, setChecked] = useState<{prefix:string, ready:boolean} | null>(null);
  useEffect(() => {
    if (!local || !allowed) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let disposed = false;
    fetch(prefix + "/healthz", {cache:"no-store", mode:"same-origin", redirect:"error", signal:controller.signal})
      .then(async r => r.ok && r.headers.get("content-type")?.includes("application/json") && (await r.json()).status === "ok")
      .catch(() => false)
      .then(ready => { if (!disposed) setChecked({prefix, ready:!!ready}); })
      .finally(() => clearTimeout(timeout));
    return () => { disposed = true; clearTimeout(timeout); controller.abort(); };
  }, [local, allowed, prefix]);
  if (!allowed) return <p role="alert">Jackpot Studio is available to the super admin and finance manager of their own casino.</p>;
  if (local && checked?.prefix !== prefix) return <p role="status">Connecting to Jackpot Studio…</p>;
  // Never send a CMS credential to a different origin. The standalone Studio
  // keeps its own sign-in until this site's same-origin module is provisioned.
  if (!local || !checked?.ready) {
    const site = activeCasino?.slug?.toLowerCase();
    const aru = site === "arusha" || activeCasino?.code === "ARU";
    const mwz = site === "mwanza" || activeCasino?.code === "MWZ";
    if (!aru && !mwz) return <p role="status">No verified TV screens for this casino yet.</p>;
    const origin = "https://aru-cms.tailc36ad9.ts.net";
    const screens = aru ? ["1920x1080-1","1920x1080-3","1080x1920-5","2000x500-1","2500x500-3"] : ["1920x1080-3"];
    return <section className="mx-auto max-w-3xl space-y-5 p-6">
      <h1 className="text-2xl font-semibold">Jackpot Studio · {aru ? "Arusha" : "Mwanza"}</h1>
      <p className="text-sm text-muted-foreground">Connect to Tailscale to open a TV screen. Editing in the standalone Studio requires a separate sign-in.</p>
      {aru && <a href={origin + "/"} target="_blank" rel="noopener noreferrer" className="inline-block rounded-md bg-primary px-4 py-2 text-primary-foreground">Open editor</a>}
      <h2 className="font-semibold">TV screens</h2>
      <ul className="divide-y rounded-md border">{screens.map(key => {
        const [size, count] = key.split("-");
        return <li key={key}><a className="flex flex-wrap items-center justify-between gap-2 p-4 hover:bg-muted" target="_blank" rel="noopener noreferrer"
          href={origin + "/player/tv-" + (aru ? "arusha-" : "mwanza-") + key}>
          <span className="font-mono">{size.replace("x"," × ")}</span>
          <span>{count} {count === "1" ? "jackpot" : "jackpots"} ↗</span>
        </a></li>;
      })}</ul>
    </section>;
  }
  if (preview && !/^[a-zA-Z0-9_-]{1,80}$/.test(preview)) return <p role="alert">РќРµРёР·РІРµСЃС‚РЅС‹Р№ СЌРєСЂР°РЅ</p>;
  return <iframe key={prefix + user?.id} ref={attach} title="Jackpot Studio"
    src={prefix + (preview ? "/preview/" + preview : "/")}
    allow="fullscreen; autoplay; clipboard-write" referrerPolicy="no-referrer"
    style={{ display:"block", width:"100%", height:"calc(100dvh - 5rem)", minHeight:620, border:0 }} />;
}
