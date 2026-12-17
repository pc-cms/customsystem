import { useEffect, useRef, useState } from "react";
import { ChevronDown, Copy, Layers3, Monitor, Plus, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { playerPath, studioRpc, uploadMedia } from "./api";
import { Canvas } from "./Canvas";
import { broadcastIdentity, broadcastScreen, displayFeed, validBroadcast } from "./broadcast";
import { useBroadcasts } from "./use-broadcasts";
import { Advertising, Inspector, ribbonFields, type InspectorSection } from "./Inspector";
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

type Panel = "preview" | "publish" | "monitor" | "versions" | "advertising" | "archive" | "screens" | "settings";
const ribbonTabs = [
  ["screen", "Screen"], ["layers", "Layers"], ["data", "Data"], ["style", "Style"], ["motion", "Motion"], ["tools", "Tools"],
] as const;
type RibbonTab = typeof ribbonTabs[number][0];
const detailTitles = {
  size: "Screen settings", background: "Background", sound: "Music and wins", layer: "Layer settings",
  safeguards: "Data safeguards", "style-details": "Style settings", motion: "Motion settings",
};
type Detail = keyof typeof detailTitles;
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
  const [tab, setTab] = useState<RibbonTab>("screen");
  const [detail, setDetail] = useState<Detail>("size");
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
    setTab(draft ? "screen" : "tools");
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
    if (actionLock.current) return false;
    if (dirty && !window.confirm("Discard unsaved changes to this screen?")) return false;
    loadScreen(row, draft);
    return true;
  }

  function showSettings(next: Detail) {
    setDetail(next);
    setPanel("settings");
  }

  function selectLayer(id: string | null) {
    setSelected(id);
    if (!id) return;
    const item = screen?.layers.find(candidate => candidate.id === id);
    if (tab === "screen" || tab === "tools" || (tab === "data" && item?.type !== "odometer")) {
      setTab(item?.type === "odometer" ? "data" : "layers");
    }
  }

  function addLayer(type: Layer["type"]) {
    if (!screen) return;
    const item = newLayer(type, screen.layers.length) as Layer;
    item.name = layerChoices.find(([value]) => value === type)?.[1] ?? item.name;
    item.width = Math.min(item.width, screen.width);
    item.height = Math.min(item.height, screen.height);
    item.x = Math.min(item.x, Math.max(0, screen.width - item.width));
    item.y = Math.min(item.y, Math.max(0, screen.height - item.height));
    edit({ layers: [...screen.layers, item] });
    setSelected(item.id);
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

  const locked = !writable || busy;
  const inspector = (section: InspectorSection) => screen && <Inspector screen={screen} layer={layer}
    section={section} feed={feed} change={edit} changeLayer={patch => changeLayer(layer?.id ?? null, patch)} upload={upload} />;

  return <PageShell className="flex min-w-0 flex-col gap-3 space-y-0 md:h-full">
    <PageHeader title="Jackpot Studio" subtitle={casino} icon={SlidersHorizontal} className="mb-0 shrink-0 [&_.cms-page-header-row]:flex-wrap">
      {screen && <>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setPanel("preview")}>Preview</Button>
        <Button variant="outline" size="sm" disabled={!dirty || locked}
          onClick={() => run(async () => { await save(); toast.success("Draft saved"); })}>Save</Button>
        <Button size="sm" disabled={locked} onClick={() => setPanel("publish")}>Publish</Button>
      </>}
    </PageHeader>
    {actionError && !panel && <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>}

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

    <Tabs value={tab} onValueChange={value => setTab(value as RibbonTab)} className="min-w-0 shrink-0 rounded-md border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy} aria-label="Choose screen"
            className="max-w-full justify-start gap-2" onClick={() => { setScreenQuery(""); setPanel("screens"); }}>
            <span className="max-w-[min(24rem,68vw)] truncate" title={screen?.name}>{screen?.name || "Choose screen"}</span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </Button>
          {screen && <>
            <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{screen.width} × {screen.height}</span>
            <span role="status" className="text-xs text-muted-foreground">{busy ? "Working…" : releaseStatus}</span>
          </>}
        </div>
        {screen && <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="ghost" disabled={!undo.length || busy} onClick={() => {
            setRedo([screen, ...redo]); setScreen(undo.at(-1)!); setUndo(undo.slice(0, -1));
          }}>Undo</Button>
          <Button size="sm" variant="ghost" disabled={!redo.length || busy} onClick={() => {
            setUndo([...undo, screen]); setScreen(redo[0]); setRedo(redo.slice(1));
          }}>Redo</Button>
          <label className="flex items-center gap-2 px-2 text-sm">
            <input type="checkbox" checked={grid} onChange={event => setGrid(event.target.checked)} className="accent-primary" /> Grid
          </label>
        </div>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-2 py-1">
        <TabsList aria-label="Editor tools" className="flex h-auto flex-wrap justify-start gap-1 bg-transparent p-0">
          {ribbonTabs.map(([value, label]) => <TabsTrigger key={value} value={value} disabled={!screen && value !== "tools"}
            className="h-9 min-w-16 rounded-none border-b-2 border-transparent px-3 data-[state=active]:border-primary data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none">
            {label}
          </TabsTrigger>)}
        </TabsList>
        {screen && tab !== "screen" && tab !== "tools" && <div className="flex min-w-0 max-w-full items-center gap-2 pr-1">
          <Layers3 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <select aria-label="Selected layer" value={layer?.id ?? ""} disabled={busy}
            onChange={event => selectLayer(event.target.value || null)}
            className="h-8 min-w-0 max-w-[min(72vw,18rem)] rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring">
            <option value="">Select a layer</option>
            {screen.layers.map(item => <option key={item.id} value={item.id}>{item.name}{item.hidden ? " · hidden" : ""}</option>)}
          </select>
        </div>}
      </div>

      {screen && <TabsContent value="screen" className="m-0"><div className="grid gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <fieldset disabled={locked} className={ribbonFields}>{inspector("screen")}</fieldset>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => showSettings("size")}>Screen settings</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => showSettings("background")}>Background</Button>
          {saved?.published_revision && <>
            <Button size="sm" variant="ghost" onClick={copyPlayer}>Copy TV link</Button>
            <Button size="sm" variant="ghost" asChild><a href={playerPath(saved)} target="_blank" rel="noreferrer">Open TV</a></Button>
          </>}
        </div>
      </div></TabsContent>}
      {screen && <TabsContent value="layers" className="m-0"><div className="flex min-h-[4.5rem] flex-wrap items-center gap-2 p-3">
        {writable && <select aria-label="Add layer" value="" disabled={busy}
          onChange={event => { if (event.target.value) addLayer(event.target.value as Layer["type"]); }}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <option value="">Add layer</option>
          {layerChoices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>}
        {layer ? <>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => showSettings("layer")}>Layer settings</Button>
          {writable && <>
            {[-1, 1].map(direction => {
              const index = screen.layers.indexOf(layer), target = index + direction;
              return <Button key={direction} size="sm" variant="ghost" disabled={busy || target < 0 || target >= screen.layers.length} onClick={() => {
                const next = [...screen.layers];
                [next[index], next[target]] = [next[target], next[index]];
                edit({ layers: next });
              }}>{direction < 0 ? "Send back" : "Bring forward"}</Button>;
            })}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { edit({ layers: screen.layers.filter(item => item.id !== selected) }); setSelected(null); }}>Remove layer</Button>
          </>}
        </> : <p className="text-sm text-muted-foreground">{screen.layers.length ? "Select a layer on the canvas or in the list above." : "Add a layer to start editing the canvas."}</p>}
      </div></TabsContent>}
      {screen && <TabsContent value="data" className="m-0"><div className="grid min-h-[4.5rem] gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        {layer?.type === "odometer" ? <>
          <fieldset disabled={locked} className={ribbonFields}>{inspector("data")}</fieldset>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => showSettings("safeguards")}>Data safeguards</Button>
        </> : <p className="self-center text-sm text-muted-foreground">Select a jackpot layer to edit its data source.</p>}
      </div></TabsContent>}
      {screen && <TabsContent value="style" className="m-0"><div className="grid min-h-[4.5rem] gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        {layer ? <>
          <fieldset disabled={locked} className={ribbonFields}>{inspector("style")}</fieldset>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => showSettings("style-details")}>Style settings</Button>
        </> : <p className="self-center text-sm text-muted-foreground">Select a layer to edit its appearance.</p>}
      </div></TabsContent>}
      {screen && <TabsContent value="motion" className="m-0"><div className="flex min-h-[4.5rem] flex-wrap items-center gap-2 p-3">
        <Button variant="outline" size="sm" onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play motion"}</Button>
        <Button variant="ghost" size="sm" onClick={() => { setPlaying(false); setTime(0); }}>Rewind</Button>
        <Input className="min-w-24 flex-1" aria-label="Timeline" type="range" step=".1" min="0" max={screen.duration}
          value={time} onChange={event => { setPlaying(false); setTime(event.target.valueAsNumber); }} />
        <label className="flex items-center gap-2 text-xs">Cycle (s)<Input aria-label="Cycle duration" type="number"
          className="w-16" value={screen.duration} min={1} max={3600} disabled={locked}
          onChange={event => { const n = event.target.valueAsNumber; if (n >= 1 && n <= 3600) edit({ duration: n }); }} /></label>
        {layer && <Button size="sm" variant="outline" disabled={busy} onClick={() => showSettings("motion")}>Motion settings</Button>}
      </div></TabsContent>}
      <TabsContent value="tools" className="m-0"><div className="flex min-h-[4.5rem] flex-wrap items-center gap-2 p-3">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setPanel("monitor")}><Monitor className="mr-1 size-4" /> Monitoring</Button>
        {screen && <>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setPanel("advertising")}>Advertising</Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => showSettings("sound")}>Music and wins</Button>
          {saved && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => {
            setVersions(await studioRpc("jp_native_versions", { site, screen_id: screen.id })); setPanel("versions");
          })}>Versions</Button>}
          <Button variant="ghost" size="sm" disabled={busy} onClick={exportCurrent}>Export</Button>
        </>}
        {writable && <Button variant="ghost" size="sm" disabled={busy} onClick={() => fileInput.current?.click()}>Import</Button>}
        {!!queue.length && <Button variant="outline" size="sm" disabled={busy || dirty} onClick={() => {
          loadScreen(null, queue[0]); setQueue(queue.slice(1));
        }}>Next imported screen ({queue.length})</Button>}
      </div></TabsContent>
    </Tabs>

    <section aria-label="Canvas workspace" className="flex min-h-56 flex-1 flex-col gap-2">
      {screen ? <>
        <div className="relative h-[45dvh] min-h-56 flex-1 rounded-md border bg-muted/30 md:h-auto">
          <div className="absolute inset-2">
            <Canvas screen={shownScreen!} feed={shownFeed} online={online} selected={selected} onSelect={busy ? undefined : selectLayer}
              onDrag={!locked ? drag : undefined} playing={playing} time={time} grid={grid} />
          </div>
        </div>
        {tvPending ? <p role="status" className="px-1 text-sm text-muted-foreground">Loading shared jackpot data…</p>
          : health.bad && <Alert><AlertDescription>
            <ul className="space-y-1">
              {health.issues.map(issue => <li key={issue.id}>
                <strong>{issue.name}</strong> · {jackpotWarnings[issue.reason] ?? "Data unavailable"}
              </li>)}
            </ul>
          </AlertDescription></Alert>}
      </> : <div className="grid min-h-72 place-items-center rounded-md border text-sm text-muted-foreground">Select a saved screen or add one.</div>}
    </section>
    <Dialog open={Boolean(panel)} onOpenChange={open => { if (!open && !busy) setPanel(null); }}>
      <DialogContent className={cn("max-h-[90dvh] overflow-auto", panel === "preview" ? "max-w-[90vw]" : "max-w-3xl")}>
        <DialogHeader>
          <DialogTitle>{{ preview: "Screen preview", publish: "Publish screen", advertising: "Advertising schedules",
            versions: "Published versions", monitor: "Jackpot monitoring", archive: "Archive draft",
            screens: "Screens", settings: detailTitles[detail] }[panel ?? "preview"]}</DialogTitle>
          <DialogDescription>{panel === "monitor" || panel === "screens" ? casino
            : panel === "settings" && ["layer", "safeguards", "style-details", "motion"].includes(detail) ? layer?.name
            : screen?.name}</DialogDescription>
        </DialogHeader>
        {actionError && <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>}
        {panel === "screens" && <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {!!rows.length && <Input type="search" className="min-w-32 flex-1" aria-label="Find a screen" placeholder="Find a screen"
              value={screenQuery} onChange={event => setScreenQuery(event.target.value)} />}
            {writable && <Button size="sm" variant="outline" disabled={busy} onClick={() => {
              if (open(null, newScreen("Untitled screen"))) setPanel(null);
            }}><Plus className="mr-1 size-4" /> Add screen</Button>}
          </div>
          {!visibleRows.length && <p role="status" className="text-sm text-muted-foreground">
            {query ? "No screens match." : "No saved screens."}
          </p>}
          <div className="grid gap-2 sm:grid-cols-2">
            {visibleRows.map(row => <Button key={row.draft.id} variant="outline" aria-pressed={screen?.id === row.draft.id}
              className={cn("h-auto min-w-0 justify-start whitespace-normal px-3 py-2 text-left", screen?.id === row.draft.id && "border-primary/40 bg-primary/10 text-primary")}
              disabled={busy} onClick={() => { if (screen?.id === row.draft.id || open(row)) setPanel(null); }}>
              <span className="min-w-0"><span className="block break-words">{row.draft.name}</span>
                <small className="block text-muted-foreground">{row.draft.width} × {row.draft.height} · {row.draft.layers.filter(l => l.type === "odometer").length} JP</small></span>
            </Button>)}
          </div>
          {screen && writable && <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => {
              if (open(null, { ...structuredClone(screen), id: crypto.randomUUID(), name: screen.name.slice(0, 112) + " copy" })) setPanel(null);
            }}><Copy className="mr-1 size-4" /> Duplicate current screen</Button>
            {saved && !saved.published_revision && <Button variant="ghost" size="sm" disabled={busy} onClick={() => setPanel("archive")}>Archive draft</Button>}
          </div>}
        </div>}
        {panel === "settings" && <fieldset disabled={locked} className="min-w-0">{inspector(detail)}</fieldset>}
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
