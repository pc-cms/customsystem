import { useEffect, useRef, useState } from "react";
import { Copy, Monitor, Plus, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageSection, PageShell } from "@/components/layout/PageShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { playerPath, studioRpc, uploadMedia } from "./api";
import { Canvas } from "./Canvas";
import { broadcastIdentity, broadcastScreen, displayFeed, validBroadcast } from "./broadcast";
import { useBroadcasts } from "./use-broadcasts";
import { Advertising, Inspector } from "./Inspector";
import { newLayer, newScreen } from "./renderer/model.mjs";
import { screenDataHealth } from "./renderer/stage.mjs";
import { importScreens, validateScreen } from "./screen";
import { emptyFeed, type Draft, type Layer, type Release, type Screen } from "./types";

const jackpotWarnings: Record<string, string> = {
  unassigned: "Choose a jackpot source",
  offline: "Source unavailable",
  missing: "Jackpot record missing",
  stale: "Source data is out of date",
  invalid: "Invalid amount received",
  "invalid-time": "Source timestamp is invalid",
  "out-of-order": "Source sent an older record",
  zero: "Zero amount needs review",
  disabled: "Source disabled",
};

type Panel = "preview" | "publish" | "monitor" | "versions" | "advertising" | "archive";
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Jackpot Studio request failed.";
const layerChoices: [Layer["type"], string][] = [
  ["odometer", "Odometer"], ["text", "Text"], ["media", "Media"], ["clock", "Clock"], ["ticker", "Ticker"],
];

export function StudioEditor({ site, casino }: { site: string; casino: string }) {
  const [rows, setRows] = useState<Draft[]>([]);
  const [saved, setSaved] = useState<Draft | null>(null);
  const [screen, setScreen] = useState<Screen | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [writable, setWritable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [versions, setVersions] = useState<Release[]>([]);
  const [feed, setFeed] = useState(emptyFeed);
  const [monitorRows, setMonitorRows] = useState<Draft[] | null>(null);
  const [monitorError, setMonitorError] = useState(false);
  const [screenQuery, setScreenQuery] = useState("");
  const [feedStatus, setFeedStatus] = useState<"loading" | "online" | "offline">("loading");
  const online = feedStatus === "online";
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [grid, setGrid] = useState(true);
  const [undo, setUndo] = useState<Screen[]>([]);
  const [redo, setRedo] = useState<Screen[]>([]);
  const [queue, setQueue] = useState<Screen[]>([]);
  const pendingDrag = useRef<Screen | null>(null);
  const actionLock = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty = Boolean(screen && JSON.stringify(saved?.draft) !== JSON.stringify(screen));
  const layer = screen?.layers.find(item => item.id === selected);
  const { grants: tvGrants, pending: tvPending } = useBroadcasts(screen);
  const shownScreen = screen ? broadcastScreen(screen, tvGrants) : null;
  const shownFeed = displayFeed(feed, tvGrants);
  const health = screenDataHealth(shownScreen, shownFeed, shownFeed.now || Date.now());
  const aspect = screen ? screen.width / screen.height : 16 / 9;
  const query = screenQuery.trim().toLocaleLowerCase();
  const visibleRows = rows.filter(({ draft }) => draft.name.toLocaleLowerCase().includes(query));
  const publishedRevision = saved?.published_revision;
  const releaseStatus = publishedRevision
    ? dirty ? `Unsaved changes · TV v${publishedRevision}`
      : publishedRevision === saved.revision ? "Published" : `Saved draft · TV v${publishedRevision}`
    : dirty ? "Unsaved changes" : "Draft";

  function loadScreen(row: Draft | null, draft: Screen | null = row?.draft ?? null) {
    setActionError("");
    setSaved(row);
    setScreen(draft);
    setSelected(null);
    setPlaying(false);
    setTime(0);
    setUndo([]);
    setRedo([]);
    pendingDrag.current = null;
  }

  useEffect(() => {
    let active = true;
    studioRpc("jp_native_list", { site }, AbortSignal.timeout(6500)).then(data => {
      if (!active) return;
      setRows(data.screens);
      setWritable(data.writable);
      loadScreen(data.screens.find(row => row.published_revision) ?? data.screens[0] ?? null);
    }).catch(reason => { if (active) setError(errorMessage(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [site]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function readFeed() {
      try {
        const data = await studioRpc("jp_native_feed", { site }, AbortSignal.timeout(6500));
        if (active) { setFeed(data); setFeedStatus("online"); }
      } catch {
        if (active) setFeedStatus("offline");
      } finally {
        if (active) timer = setTimeout(readFeed, 3000);
      }
    }
    void readFeed();
    return () => { active = false; clearTimeout(timer); };
  }, [site]);

  useEffect(() => {
    if (panel !== "monitor") return;
    setMonitorRows(null);
    setMonitorError(false);
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const result = await studioRpc("jp_native_list", { site }, AbortSignal.timeout(6500));
        if (active) {
          setMonitorRows(result.screens.filter(row => row.published_revision));
          setMonitorError(false);
        }
      } catch {
        if (active) {
          setMonitorRows(null);
          setMonitorError(true);
        }
      } finally {
        if (active) timer = setTimeout(refresh, 10000);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [panel, site]);

  useEffect(() => {
    if (!dirty) return;
    const confirm = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", confirm);
    return () => window.removeEventListener("beforeunload", confirm);
  }, [dirty]);

  function open(row: Draft | null, draft?: Screen) {
    if (actionLock.current) return;
    if (dirty && !window.confirm("Discard unsaved changes to this screen?")) return;
    loadScreen(row, draft);
  }

  function edit(patch: Partial<Screen>) {
    if (!screen || !writable || busy) return;
    setUndo(previous => [...previous.slice(-49), screen]);
    setRedo([]);
    setScreen({ ...screen, ...patch });
  }

  function changeLayer(id: string | null, patch: Partial<Layer>) {
    if (screen && id) edit({ layers: screen.layers.map(item => item.id === id ? { ...item, ...patch } : item) });
  }

  function drag(id: string, patch: Partial<Layer>, ended: boolean) {
    if (!screen || !writable || busy) return;
    if (Object.keys(patch).length) {
      pendingDrag.current ??= screen;
      setScreen(current => current ? { ...current, layers: current.layers.map(item => item.id === id ? { ...item, ...patch } : item) } : current);
    }
    if (ended && pendingDrag.current) {
      const previous = pendingDrag.current;
      pendingDrag.current = null;
      setUndo(items => [...items.slice(-49), previous]);
      setRedo([]);
    }
  }

  async function save() {
    if (!screen) throw new Error("Choose a screen.");
    if (!dirty && saved) return saved;
    validateScreen(screen);
    const row = await studioRpc("jp_native_save", { site, expected: saved?.revision ?? 0, scene: screen });
    accept(row);
    return row;
  }

  function accept(row: Draft) {
    setSaved(row);
    setScreen(row.draft);
    setRows(items => [row, ...items.filter(item => item.draft.id !== row.draft.id)]);
  }

  async function run(action: () => Promise<unknown>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setActionError("");
    try { await action(); }
    catch (reason) { const message = errorMessage(reason); setActionError(message); toast.error(message); }
    finally { actionLock.current = false; setBusy(false); }
  }

  async function upload(file: File, apply: (url: string) => void) {
    if (!writable) return;
    await run(async () => { apply(await uploadMedia(site, file)); });
  }

  function exportCurrent() {
    if (!screen) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(screen, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "jackpot-screen.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyPlayer() {
    if (!saved?.published_revision) return;
    try { await navigator.clipboard.writeText(location.origin + playerPath(saved)); toast.success("TV link copied"); }
    catch { toast.error("Copy the address from the TV screen."); }
  }

  if (loading) return <PageShell><PageHeader icon={SlidersHorizontal} title="Jackpot Studio" /><p role="status">Loading screens…</p></PageShell>;
  if (error) return <PageShell><PageHeader icon={SlidersHorizontal} title="Jackpot Studio" />
    <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert></PageShell>;

  return <PageShell>
    <PageHeader title="Jackpot Studio" subtitle={casino} icon={SlidersHorizontal}
      belowHeader={<>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setPanel("monitor")}><Monitor className="mr-1 size-4" /> Monitoring</Button>
        {!!screen && <Button variant="outline" size="sm" onClick={exportCurrent}>Export</Button>}
        {writable && <Button variant="outline" size="sm" disabled={busy} onClick={() => fileInput.current?.click()}>Import</Button>}
        <input hidden ref={fileInput} type="file" accept=".json,application/json" onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file || (dirty && !window.confirm("Replace the unsaved screen with the import?"))) return;
          await run(async () => {
            if (file.size > 5 * 1024 * 1024) throw new Error("Choose a JSON file smaller than 5 MB.");
            const [first, ...rest] = importScreens(await file.text());
            setQueue(rest);
            loadScreen(null, first);
          });
        }} />
        {!!queue.length && <Button variant="outline" size="sm" disabled={busy || dirty} onClick={() => {
          loadScreen(null, queue[0]); setQueue(queue.slice(1));
        }}>Next imported screen ({queue.length})</Button>}
      </>}>
      {screen && <>
        <Badge variant="outline" role="status">{busy ? "Working…" : releaseStatus}</Badge>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setPanel("preview")}>Preview</Button>
        <Button variant="outline" size="sm" disabled={!dirty || busy || !writable}
          onClick={() => run(async () => { await save(); toast.success("Draft saved"); })}>Save</Button>
        <Button size="sm" disabled={busy || !writable} onClick={() => setPanel("publish")}>Publish</Button>
      </>}
    </PageHeader>
    {actionError && !panel && <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>}

    <div className="grid gap-4 xl:grid-cols-[13rem_minmax(0,1fr)_19rem]">
      <div className="space-y-4">
        <PageSection title="Screens" bodyClassName="space-y-2 p-2" titleRight={writable && <Button size="icon" variant="ghost"
          aria-label="Add screen" disabled={busy} onClick={() => open(null, newScreen("Untitled screen"))}><Plus className="size-4" /></Button>}>
          {!rows.length && !screen && <p className="p-2 text-sm text-muted-foreground">No saved screens.</p>}
          {rows.length > 4 && <Input type="search" aria-label="Find a screen" placeholder="Find a screen"
            value={screenQuery} onChange={event => setScreenQuery(event.target.value)} />}
          {query && !visibleRows.length &&
            <p role="status" className="px-2 text-sm text-muted-foreground">No screens match.</p>}
          <div className="max-h-[min(42dvh,25rem)] space-y-1 overflow-y-auto overscroll-contain pr-1">
            {visibleRows.map(row => <Button key={row.draft.id} variant="ghost" aria-pressed={screen?.id === row.draft.id}
              className={cn("h-auto w-full justify-start whitespace-normal p-2 text-left", screen?.id === row.draft.id && "bg-primary/10 text-primary")}
              disabled={busy} onClick={() => { if (screen?.id !== row.draft.id) open(row); }}>
              <span className="min-w-0"><span className="block break-words">{row.draft.name}</span>
                <small className="block text-muted-foreground">{row.draft.width} × {row.draft.height} · {row.draft.layers.filter(l => l.type === "odometer").length} JP</small></span>
            </Button>)}
            {screen && !saved && <p className="rounded-md bg-primary/10 p-2 text-sm text-primary">{screen.name || "Untitled screen"}</p>}
          </div>
          {screen && writable && <Button variant="ghost" size="sm" disabled={busy} onClick={() => open(null, {
            ...structuredClone(screen), id: crypto.randomUUID(), name: (screen.name.slice(0, 112) + " copy"),
          })}><Copy className="mr-1 size-4" /> Duplicate</Button>}
          {saved && writable && !saved.published_revision && <Button variant="ghost" size="sm" disabled={busy} onClick={() => setPanel("archive")}>Archive draft</Button>}
          {saved?.published_revision && <div className="flex flex-wrap gap-1 border-t pt-2">
            <Button size="sm" variant="outline" onClick={copyPlayer}>Copy TV link</Button>
            <Button size="sm" variant="ghost" asChild><a href={playerPath(saved)} target="_blank" rel="noreferrer">Open TV</a></Button>
          </div>}
        </PageSection>
        {screen && <PageSection title="Layers" bodyClassName="space-y-2 p-2">
          <Button size="sm" variant={!selected ? "secondary" : "ghost"} className="w-full justify-start" disabled={busy} onClick={() => setSelected(null)}>Screen and background</Button>
          {screen.layers.map(item => <Button key={item.id} variant={selected === item.id ? "secondary" : "ghost"}
            className="h-auto w-full justify-start whitespace-normal text-left" disabled={busy} onClick={() => setSelected(item.id)}>
            {item.name}{item.hidden ? " · hidden" : ""}
          </Button>)}
          <div className="flex flex-wrap gap-1">
            {writable && layerChoices.map(([type, label]) => <Button key={type} variant="outline" size="sm" disabled={busy} onClick={() => {
              const item = newLayer(type, screen.layers.length) as Layer;
              item.name = label;
              item.width = Math.min(item.width, screen.width);
              item.height = Math.min(item.height, screen.height);
              item.x = Math.min(item.x, Math.max(0, screen.width - item.width));
              item.y = Math.min(item.y, Math.max(0, screen.height - item.height));
              edit({ layers: [...screen.layers, item] }); setSelected(item.id);
            }}>+ {label}</Button>)}
            {layer && writable && <>
              {[-1, 1].map(direction => <Button key={direction} variant="ghost" size="sm" disabled={busy} onClick={() => {
                const index = screen.layers.indexOf(layer), target = index + direction;
                if (target < 0 || target >= screen.layers.length) return;
                const next = [...screen.layers]; [next[index], next[target]] = [next[target], next[index]]; edit({ layers: next });
              }}>{direction < 0 ? "Send back" : "Bring forward"}</Button>)}
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => { edit({ layers: screen.layers.filter(item => item.id !== selected) }); setSelected(null); }}>Remove layer</Button>
            </>}
          </div>
        </PageSection>}
      </div>

      <PageSection title={screen ? screen.name || "Untitled screen" : "Canvas"} bodyClassName="space-y-3 p-3">
        {screen ? <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{screen.width} × {screen.height}</Badge>
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={grid} onChange={e => setGrid(e.target.checked)} /> Grid</label>
            <Button size="sm" variant="ghost" disabled={!undo.length || busy} onClick={() => {
              setRedo([screen, ...redo]); setScreen(undo.at(-1)!); setUndo(undo.slice(0, -1));
            }}>Undo</Button>
            <Button size="sm" variant="ghost" disabled={!redo.length || busy} onClick={() => {
              setUndo([...undo, screen]); setScreen(redo[0]); setRedo(redo.slice(1));
            }}>Redo</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setPanel("advertising")}>Advertising</Button>
            {saved && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(async () => {
              setVersions(await studioRpc("jp_native_versions", { site, screen_id: screen.id })); setPanel("versions");
            })}>Versions</Button>}
          </div>
          <div className="grid place-items-center rounded-md border bg-muted/40 p-2">
            <div className="w-full overflow-hidden border border-border" style={{
              aspectRatio: aspect,
              maxWidth: `min(100%, ${aspect * 55}dvh, ${aspect * 48}rem)`,
            }}>
              <Canvas screen={shownScreen!} feed={shownFeed} online={online} selected={selected} onSelect={busy ? undefined : setSelected}
                onDrag={writable && !busy ? drag : undefined} playing={playing} time={time} grid={grid} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => { setPlaying(!playing); }}> {playing ? "Pause" : "Play motion"} </Button>
            <Button variant="ghost" size="sm" onClick={() => { setPlaying(false); setTime(0); }}>Rewind</Button>
            <Input className="min-w-24 flex-1" aria-label="Timeline" type="range" step=".1" min="0" max={screen.duration}
              value={time} onChange={e => { setPlaying(false); setTime(e.target.valueAsNumber); }} />
            <label className="flex items-center gap-1 text-xs">Cycle (s)<Input aria-label="Cycle duration" type="number"
              className="w-16" value={screen.duration} min={1} max={3600} disabled={!writable || busy}
              onChange={e => { const n = e.target.valueAsNumber; if (n >= 1 && n <= 3600) edit({ duration: n }); }} /></label>
          </div>
          {tvPending ? <p role="status" className="text-sm text-muted-foreground">Loading shared jackpot data…</p>
            : health.bad && <Alert><AlertDescription>
              <ul className="space-y-1">
                {health.issues.map(issue => <li key={issue.id}>
                  <strong>{issue.name}</strong> · {jackpotWarnings[issue.reason] ?? "Data unavailable"}
                </li>)}
              </ul>
            </AlertDescription></Alert>}
        </> : <div className="grid min-h-72 place-items-center text-sm text-muted-foreground">Select a saved screen or add one.</div>}
      </PageSection>

      {screen && <aside className="min-w-0 xl:max-h-[78dvh] xl:overflow-auto xl:pr-1">
        <fieldset disabled={!writable || busy} className="min-w-0">
          <Inspector screen={screen} layer={layer} feed={feed} change={edit} changeLayer={patch => changeLayer(selected, patch)} upload={upload} />
        </fieldset>
      </aside>}
    </div>

    <Dialog open={Boolean(panel)} onOpenChange={open => { if (!open && !busy) setPanel(null); }}>
      <DialogContent className={cn("max-h-[90dvh] overflow-auto", panel === "preview" ? "max-w-[90vw]" : "max-w-3xl")}>
        <DialogHeader>
          <DialogTitle>{{ preview: "Screen preview", publish: "Publish screen", advertising: "Advertising schedules",
            versions: "Published versions", monitor: "Jackpot monitoring", archive: "Archive draft" }[panel ?? "preview"]}</DialogTitle>
          <DialogDescription>{panel === "monitor" ? casino : screen?.name}</DialogDescription>
        </DialogHeader>
        {actionError && <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>}
        {panel === "preview" && screen && <div className="h-[68vh]">
          {tvPending ? <p role="status" className="grid h-full place-items-center text-sm text-muted-foreground">Loading shared jackpot data…</p>
            : <Canvas screen={shownScreen!} feed={shownFeed} online={online} playing clean />}
        </div>}
        {panel === "advertising" && screen && <fieldset disabled={!writable || busy}><Advertising screen={screen} change={edit} upload={upload} /></fieldset>}
        {panel === "monitor" && <div className="space-y-2">
          <h3 className="text-sm font-semibold">Sources</h3>
          {!shownFeed.sources.length && <p role="status" className="text-sm text-muted-foreground">
            {feedStatus === "offline" ? "Jackpot sources could not be refreshed. Retrying…"
              : online ? "No live jackpot sources are configured for this casino." : "Loading jackpot sources…"}
          </p>}
          {shownFeed.sources.map(source => {
            const records = source.records.filter(record => record.updatedAt > 0);
            const connected = online && source.status === "connected";
            const now = shownFeed.now || Date.now();
            const fresh = connected ? records.filter(record => !record.problem &&
              now - record.updatedAt <= source.staleMs).length : 0;
            const latest = records.reduce((time, record) => Math.max(time, record.updatedAt), 0);
            const age = latest ? Math.max(0, Math.round((now - latest) / 1000)) : null;
            const status = !source.enabled ? "Feed disabled" : !connected ? "Feed offline"
              : fresh < source.records.length || !fresh ? "Feed delayed" : "Feed connected";
            return <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 rounded-md border p-3 text-sm" key={source.id + source.namespace}>
              <strong className="break-words">{source.name}</strong>
              <span className="text-muted-foreground tabular-nums">{status} · {fresh}/{source.records.length} fresh
                {age !== null && " · latest source update " + age + " s ago"}</span>
            </div>;
          })}
          <h3 className="pt-2 text-sm font-semibold">Published screens</h3>
          {monitorError ? <p role="alert" className="text-sm text-destructive">Published screens could not be refreshed. Retrying…</p>
            : monitorRows === null ? <p role="status" className="text-sm text-muted-foreground">Loading published screens…</p>
            : !monitorRows.length && <p className="text-sm text-muted-foreground">No published screens.</p>}
          {monitorRows?.map(row => <div key={row.draft.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 rounded-md border p-3 text-sm">
            <a className="min-w-0 break-words text-primary underline-offset-4 hover:underline" href={playerPath(row)} target="_blank" rel="noreferrer">{row.draft.name}</a>
            <span className="text-muted-foreground tabular-nums">Version {row.published_revision} · {row.last_player_seen ? "Last seen " + new Date(row.last_player_seen).toLocaleString() : "No TV heartbeat"}</span>
          </div>)}
        </div>}
        {panel === "versions" && <div className="space-y-2">
          {!versions.length && <p className="text-sm text-muted-foreground">No published versions.</p>}
          {versions.map(version => <div key={version.revision} className="flex items-center justify-between rounded-md border p-2 text-sm">
            <span>Version {version.revision} · {new Date(version.published_at).toLocaleString()}</span>
            <Button variant="outline" size="sm" disabled={!writable} onClick={() => {
              edit(structuredClone(version.screen)); setSelected(null); setPanel(null);
            }}>Restore to draft</Button>
          </div>)}
        </div>}
        {panel === "publish" && <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Save the draft and update the screen at its permanent TV link.</p>
          {tvPending && <p role="status" className="text-sm text-muted-foreground">Checking shared jackpot data…</p>}
          <Button disabled={busy || !writable || tvPending} onClick={() => run(async () => {
            const unavailable = screen?.layers.find(item => {
              if (item.type !== "odometer" || item.hidden) return false;
              if (validBroadcast(item.broadcast) && !item.binding)
                return !tvGrants.some(grant => broadcastIdentity(grant.ref) === broadcastIdentity(item.broadcast!));
              const binding = item.binding;
              return !binding || !feed.sources.some(source => source.id === binding.sourceId &&
                source.namespace === binding.namespace && source.records.some(record => record.jackpotId === binding.jackpotId));
            });
            if (unavailable) throw new Error("Select a jackpot for " + unavailable.name + " or check its shared TV publication before publishing.");
            const row = await save();
            const published = await studioRpc("jp_native_publish", { site, expected: row.revision, screen_id: row.draft.id });
            accept(published); setPanel(null); toast.success("Screen published");
          })}>Publish screen</Button>
        </div>}
        {panel === "archive" && saved && <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Remove this unpublished draft from the screen list.</p>
          <Button variant="destructive" disabled={busy} onClick={() => run(async () => {
            await studioRpc("jp_native_archive", { site, screen_id: saved.draft.id, expected: saved.revision });
            const remaining = rows.filter(row => row.draft.id !== saved.draft.id);
            setRows(remaining); loadScreen(remaining[0] ?? null); setPanel(null);
          })}>Archive draft</Button>
        </div>}
      </DialogContent>
    </Dialog>
  </PageShell>;
}
