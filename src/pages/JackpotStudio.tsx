import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { isLocalMode } from "@/lib/runtime-config";
import { useCasino } from "@/lib/casino-context";
import { useMyModulePermissions } from "@/hooks/use-module-permissions";

type Bridge = HTMLIFrameElement & {
  studioRequest?: (path: string, init: RequestInit) => Promise<Response>;
};

function StudioFrame({casino,token,origin}:{casino:string,token:string,origin:string}) {
  const local = isLocalMode();
  const preview = local ? new URLSearchParams(window.location.search).get("preview") : null;
  const prefix = "/api/node/jackpots/" + casino;
  const current = useRef(token);
  current.current = token;
  const port = useRef<MessagePort | null>(null);
  const [status, setStatus] = useState(local ? "ready" : "loading");
  useEffect(() => {
    if (status!=="loading") return;
    const timer = setTimeout(() => setStatus(s => s === "loading" ? "offline" : s), 25000);
    return () => clearTimeout(timer);
  }, [status]);
  useEffect(() => () => {
    port.current?.close(); port.current = null;
  }, []);
  function attach(frame:Bridge|null) {
    if (!frame || !local) return;
    frame.studioRequest = (path, init) => {
      if (!frame.isConnected || !/^\/api\/(project|session|links|sources|feeds|monitor|validate|restore|publish|media|versions\/[a-zA-Z0-9_-]+)$/.test(path))
        throw new Error("CMS access denied");
      const headers = new Headers(init.headers);
      headers.set("Authorization", "Bearer " + current.current);
      return fetch(prefix + path, {method:init.method, body:init.body, signal:init.signal, headers,
        redirect:"error", mode:"same-origin", cache:"no-store"});
    };
  }
  function connect(frame: HTMLIFrameElement) {
    if (local || !frame.contentWindow) return;
    port.current?.close();
    const {port1, port2} = new MessageChannel();
    port.current = port1;
    port1.onmessage = async ({data}) => {
      if (!frame.isConnected || port.current !== port1) return;
      if (data.ready) { setStatus("ready"); return; }
      if (data.error) { setStatus("denied"); return; }
      const {id,action} = data;
      if (typeof id !== "string" || !["read","project","media","publish","restore","validate"].includes(action)) return;
      try {
        // Only the existing CMS auth server gets the CMS token. The private
        // frame receives a bounded Studio grant, never the original session.
        const response = await fetch(import.meta.env.VITE_SUPABASE_URL + "/rest/v1/rpc/jp_studio_ticket", {
          method:"POST", cache:"no-store", credentials:"omit", redirect:"error", signal:AbortSignal.timeout(9500),
          headers:{Authorization:"Bearer " + current.current, apikey:import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, "Content-Type":"application/json"},
          body:JSON.stringify({site:casino,action})
        });
        if (!frame.isConnected || port.current !== port1) return;
        if (!response.ok) {
          setStatus([401,403].includes(response.status) ? "denied" : "offline");
          return;
        }
        const {ticket} = await response.json();
        if (frame.isConnected && port.current === port1) port1.postMessage({id,ticket,apikey:import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY});
      } catch { if (frame.isConnected && port.current === port1) setStatus("offline"); }
    };
    frame.contentWindow.postMessage("studio:connect",origin,[port2]);
  }
  if (status==="offline" || status==="denied") return <div role="alert" className="m-6 space-y-4">
    <p>{status==="denied" ? "Access denied. Check your CMS session, casino and permissions." : "Studio unavailable. Check your Tailscale connection and retry."}</p>
    <button className="rounded-md border px-4 py-2" onClick={()=>setStatus(local ? "ready" : "loading")}>Retry</button>
  </div>;
  return <section aria-label="Jackpot Studio" className="min-w-0">
    {status==="loading" && <p role="status" className="p-3">Connecting to Jackpot Studio…</p>}
    <iframe title="Jackpot Studio" ref={attach} onLoad={e=>connect(e.currentTarget)}
      src={local ? prefix + (preview && /^[a-zA-Z0-9_-]{1,80}$/.test(preview) ? "/preview/"+preview : "/") : origin + "/cms-frame"} referrerPolicy="no-referrer"
      allow="fullscreen; autoplay; clipboard-write" sandbox="allow-same-origin allow-scripts allow-downloads allow-modals"
      style={{display:"block",width:"100%",height:"calc(100dvh - 5rem)",minHeight:620,border:0}} />
  </section>;
}

export default function JackpotStudio() {
  const {roles,casinoId,primaryCasinoId,session,user} = useAuth();
  const {activeCasino} = useCasino();
  const permissions = useMyModulePermissions();

  const allowed = !!user && !!casinoId && !!session?.access_token && casinoId === primaryCasinoId &&
    activeCasino?.id === casinoId && (roles.includes("super_admin") ||
    (roles.includes("finance_manager") && !permissions.isError && permissions.data?.has("finance_review") === true));
  if (!allowed) return <p role="alert">Jackpot Studio is available to authorized staff in their own casino.</p>;
  const aru=activeCasino.code==="ARU" || activeCasino.slug?.toLowerCase()==="arusha";
  const mwz=activeCasino.code==="MWZ" || activeCasino.slug?.toLowerCase()==="mwanza";
  const origin=aru ? (import.meta.env.VITE_JP_STUDIO_ARUSHA || "https://aru-cms.tailc36ad9.ts.net") :
    mwz ? import.meta.env.VITE_JP_STUDIO_MWANZA : undefined;
  if (!isLocalMode() && !origin) return <section className="p-6">
    <p role="status">Editor unavailable for this casino.</p>
    {mwz && <a href="https://aru-cms.tailc36ad9.ts.net/player/tv-mwanza-1920x1080-3" rel="noopener noreferrer" target="_blank">TV · Mwanza · 1920 × 1080</a>}
  </section>;
  return <StudioFrame key={casinoId+user.id} casino={casinoId} token={session.access_token} origin={origin || ""} />;
}
