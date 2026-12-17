import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PageSection } from "@/components/layout/PageShell";
import { validBroadcast } from "./broadcast";
import { arrange, badgeError, emptyBadges, fonts, palette } from "./renderer/design.mjs";
import { newAd, newFrame } from "./renderer/model.mjs";
import { adFromPreset, adPresets, framePresets, motionFromPreset, motionPresets } from "./renderer/presets.mjs";
import type { Ad, Feed, Layer, Screen } from "./types";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">{label}{children}</label>;
}
function Text({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return <Field label={label}><Input value={value} maxLength={2000} onChange={e => change(e.target.value)} /></Field>;
}
function NumberField({ label, value, change, min, max, step = 1 }: {
  label: string; value: number; change: (value: number) => void; min: number; max: number; step?: number;
}) {
  return <Field label={label}><Input type="number" step={step} min={min} max={max} value={value}
    onChange={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n)) change(n); }}
    onBlur={() => { if (value < min || value > max) change(Math.min(max, Math.max(min, value))); }} /></Field>;
}
function Choice({ label, value, options, change }: {
  label: string; value: string; options: [string, string][]; change: (value: string) => void;
}) {
  return <Field label={label}><select value={value} onChange={e => change(e.target.value)}
    className="h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring">
    {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
  </select></Field>;
}
const choices = (...names: string[]): [string, string][] => names.map(name => [name, name[0].toUpperCase() + name.slice(1)]);
function Toggle({ label, value, change }: { label: string; value: boolean; change: (value: boolean) => void }) {
  return <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={value}
    onChange={e => change(e.target.checked)} className="accent-primary" />{label}</label>;
}
function Color({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return <Choice label={label} value={value} change={change}
    options={[...new Set([value, ...palette, "transparent"])].map(color => [color, color === "transparent" ? "Transparent" : color || "Default"])} />;
}
type MediaUpload = (file: File, apply: (url: string) => void) => Promise<void>;

function Media({ label, url, change, upload }: {
  label: string; url: string; change: (value: string) => void; upload: MediaUpload;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="space-y-2">
    <Text label={label} value={url} change={change} />
    <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>Upload file</Button>
    <input hidden ref={input} type="file" aria-label={`Upload ${label}`}
      accept="image/png,image/jpeg,image/gif,image/webp,image/avif,video/mp4,video/webm,audio/mpeg,audio/mp4,audio/ogg,audio/wav"
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void upload(file, change);
      }} />
  </div>;
}

type Props = {
  screen: Screen; layer?: Layer; feed: Feed; change: (patch: Partial<Screen>) => void;
  changeLayer: (patch: Partial<Layer>) => void; upload: MediaUpload;
};
const fontOptions = Object.entries(fonts as Record<string, [string, string]>).map(([id, [name]]) => [id, name] as [string, string]);
const fitOptions = choices("cover", "contain", "fill");
const resolutions = ["1920x1080", "1080x1920", "2000x500", "2500x500"];
export const ribbonFields = "grid min-w-0 items-end gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]";
export type InspectorSection = "screen" | "size" | "background" | "sound" | "layer" | "data" | "safeguards" | "style" | "style-details" | "motion";

export function Inspector({ screen, layer, feed, change, changeLayer, upload, section }: Props & { section: InspectorSection }) {
  if (section === "screen") {
    const resolution = screen.width + "x" + screen.height;
    return <>
      <Choice label="Resolution preset" value={resolutions.includes(resolution) ? resolution : ""}
        options={[["", "Custom"], ...choices(...resolutions)]}
        change={value => { if (value) { const [width, height] = value.split("x").map(Number); change({ width, height }); } }} />
      <Choice label="Decimal places" value={String(screen.amountDecimals ?? 2)} options={[["0", "None"], ["2", "Two"]]}
        change={value => change({ amountDecimals: value === "0" ? 0 : 2 })} />
      <Choice label="Amount alignment" value={screen.amountAlignment ?? "left"} options={choices("left", "center")}
        change={value => change({ amountAlignment: value === "center" ? "center" : "left" })} />
    </>;
  }
  if (section === "size") {
    return <div className="space-y-4">
      <Field label="Screen name">
        <Textarea aria-label="Screen name" rows={2} maxLength={120} className="max-h-40 min-h-14 resize-y [field-sizing:content]" value={screen.name}
          onChange={event => change({ name: event.target.value.replace(/[\r\n]+/g, " ") })} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Width" value={screen.width} change={width => change({ width })} min={64} max={8192} />
        <NumberField label="Height" value={screen.height} change={height => change({ height })} min={64} max={8192} />
      </div>
      <Button variant="outline" size="sm" onClick={() => { const copy = structuredClone(screen); if (arrange(copy)) change({ layers: copy.layers }); }}>
        Arrange odometers
      </Button>
    </div>;
  }
  if (section === "background") {
    const background = (patch: Partial<Screen["background"]>) => change({ background: { ...screen.background, ...patch } });
    return <div className="space-y-4">
        <Choice label="Background type" value={screen.background.type} options={choices("color", "image", "video", "html", "web")} change={type => background({ type })} />
        <Color label="Background color" value={screen.background.color} change={color => background({ color })} />
        {screen.background.type !== "color" && <>
          {["html", "web"].includes(screen.background.type)
            ? <Text label="HTTPS page URL" value={screen.background.url} change={url => background({ url })} />
            : <Media label="Background URL" url={screen.background.url} change={url => background({ url })} upload={upload} />}
          <Choice label="Fit" value={screen.background.fit} options={fitOptions} change={fit => background({ fit })} />
        </>}
    </div>;
  }
  if (section === "sound") {
    return <div className="space-y-4">
        <Media label="Music URL" url={screen.music.url} change={url => change({ music: { ...screen.music, url } })} upload={upload} />
        <NumberField label="Volume" value={screen.music.volume} min={0} max={1} step={.05} change={volume => change({ music: { ...screen.music, volume } })} />
        <Toggle label="Show jackpot wins" value={screen.winner.enabled} change={enabled => change({ winner: { ...screen.winner, enabled } })} />
        <NumberField label="Win notice, seconds" value={screen.winner.duration} min={1} max={60} change={duration => change({ winner: { ...screen.winner, duration } })} />
    </div>;
  }

  if (!layer) return null;
  const binding = layer.binding;
  const broadcast = !binding && validBroadcast(layer.broadcast) ? layer.broadcast : null;
  const sourceKey = (id: string, namespace: string) => JSON.stringify([id, namespace]);
  const target = broadcast ? "shared-tv" : binding ? sourceKey(binding.sourceId, binding.namespace) : "";
  const source = feed.sources.find(value => sourceKey(value.id, value.namespace) === target);
  const move = (patch: Partial<Layer["motion"]>) => changeLayer({ motion: { ...layer.motion, ...patch } });
  const badges = layer.badges ?? emptyBadges();
  const frame = layer.frame ?? newFrame();
  const badge = (patch: Partial<Layer["badges"]>) => changeLayer({ badges: { ...badges, ...patch } });
  if (section === "data" && layer.type === "odometer") {
    return <>
        <Choice label="Data source" value={target} options={[
          ["", "Choose source"],
          ...(broadcast ? [["shared-tv", broadcast.label + " · published TV"] as [string, string]] : []),
          ...(target && !source && !broadcast ? [[target, binding!.sourceId + " · unavailable"] as [string, string]] : []),
          ...feed.sources.map(item => [sourceKey(item.id, item.namespace), item.name + " · " + item.namespace] as [string, string]),
        ]} change={value => {
          if (value === "shared-tv") return;
          const choice = feed.sources.find(item => sourceKey(item.id, item.namespace) === value);
          changeLayer({ broadcast: null, binding: choice ? { sourceId: choice.id, namespace: choice.namespace, jackpotId: "" } : null });
        }} />
        {broadcast ? <p className="self-center text-sm text-muted-foreground">Shared TV jackpot {broadcast.binding.jackpotId}</p> : <Choice label="Jackpot" value={binding?.jackpotId || ""} options={[
          ["", "Choose jackpot"],
          ...(binding?.jackpotId && !source?.records.some(record => record.jackpotId === binding.jackpotId)
            ? [[binding.jackpotId, binding.jackpotId + " · unavailable"] as [string, string]] : []),
          ...(source?.records.map(record => [record.jackpotId, record.name + " · " + record.jackpotId] as [string, string]) ?? []),
        ]} change={jackpotId => { if (binding) changeLayer({ binding: { ...binding, jackpotId } }); }} /> }
        <Text label="Display title" value={layer.title} change={title => changeLayer({ title })} />
    </>;
  }
  if (section === "safeguards" && layer.type === "odometer") {
    return <div className="space-y-4">
        <Toggle label="Protect against zero" value={layer.guardZero} change={guardZero => changeLayer({ guardZero })} />
        <Choice label="When data is unavailable" value={layer.fallback} options={[
          ["last", "Keep last valid amount"], ["hide", "Hide amount"], ["replace", "Show message"],
        ]} change={fallback => changeLayer({ fallback })} />
        {layer.fallback === "replace" && <Text label="Replacement message" value={layer.replacement} change={replacement => changeLayer({ replacement })} />}
    </div>;
  }
  if (section === "layer") {
    return <div className="space-y-4">
      <Text label="Layer name" value={layer.name} change={name => changeLayer({ name })} />
      {(layer.type === "text" || layer.type === "ticker") && <Text label="Text" value={layer.text} change={text => changeLayer({ text })} />}
      {layer.type === "media" && <>
        <Choice label="Media type" value={layer.mediaType} options={choices("image", "video", "html", "web")} change={mediaType => changeLayer({ mediaType })} />
        <Media label="Media URL" url={layer.url} change={url => changeLayer({ url })} upload={upload} />
      </>}
      <div className="grid grid-cols-2 gap-2">
        {(["x", "y", "width", "height"] as const).map(k => <NumberField key={k} label={k.toUpperCase()} value={layer[k]}
          min={k === "x" || k === "y" ? -8192 : 1} max={16384} change={n => changeLayer({ [k]: n })} />)}
        <NumberField label="Rotation" value={layer.rotation} min={-360} max={360} change={rotation => changeLayer({ rotation })} />
        <NumberField label="Opacity" value={layer.opacity} min={0} max={1} step={.05} change={opacity => changeLayer({ opacity })} />
      </div>
      <Toggle label="Hide layer" value={layer.hidden} change={hidden => changeLayer({ hidden })} />
      <Toggle label="Lock position" value={layer.locked} change={locked => changeLayer({ locked })} />
    </div>;
  }
  if (section === "style") {
    return <>
      <Choice label={layer.type === "odometer" ? "Number font" : "Font"} value={layer.font} options={fontOptions} change={font => changeLayer({ font })} />
      <NumberField label="Font size" value={layer.fontSize} min={10} max={800} change={fontSize => changeLayer({ fontSize })} />
      <Color label="Text color" value={layer.color} change={color => changeLayer({ color })} />
      {layer.type === "odometer" && <Choice label="Frame preset" value="" options={[["", "Choose a preset"], ...framePresets.map(p => [p.id, p.name] as [string, string])]}
        change={id => { const preset = framePresets.find(p => p.id === id); if (preset) changeLayer(structuredClone(preset.style)); }} />}
    </>;
  }
  if (section === "style-details") {
    return <div className="space-y-4">
      {layer.type === "odometer" && <Choice label="Title font" value={layer.titleFont ?? layer.font} options={fontOptions} change={titleFont => changeLayer({ titleFont })} />}
      <Color label="Frame color" value={layer.accent} change={accent => changeLayer({ accent })} />
      <Color label="Fill color" value={layer.fill} change={fill => changeLayer({ fill })} />
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Border width" value={layer.border} min={0} max={20} change={border => changeLayer({ border })} />
        <NumberField label="Corner radius" value={layer.radius} min={0} max={200} change={radius => changeLayer({ radius })} />
      </div>
      {layer.type === "odometer" && <>
        <Media label="Custom frame URL" url={frame.url} upload={upload} change={url => changeLayer({ frame: { ...frame, url } })} />
        <Toggle label="Draw frame above numbers" value={frame.above} change={above => changeLayer({ frame: { ...frame, above } })} />
        <div className="grid grid-cols-2 gap-2">
          {(["min", "max", "warm", "hot"] as const).map(k => <Text key={k} label={k.toUpperCase()} value={badges[k]} change={v => badge({ [k]: v })} />)}
        </div>
        <Choice label="Temperature effect" value={badges.effect} options={choices("badge", "outline", "glow")} change={effect => badge({ effect })} />
        {badgeError(badges) && <p role="alert" className="text-sm text-destructive">{badgeError(badges)}</p>}
      </>}
    </div>;
  }
  if (section !== "motion") return null;
  return <div className="space-y-4">
      {layer.type === "odometer" && <div className="grid grid-cols-2 gap-2">
        <Choice label="Digit animation" value={layer.numberAnimation} options={choices("none", "roll", "smooth")} change={numberAnimation => changeLayer({ numberAnimation })} />
        <NumberField label="Digit animation, ms" value={layer.animationMs} min={0} max={10000} step={50} change={animationMs => changeLayer({ animationMs })} />
      </div>}
      <Choice label="Motion type" value={layer.motion.type} options={choices("none", "path", "float", "pulse", "fade", "keyframes")} change={type => move({ type })} />
      <Choice label="Motion preset" value="" options={[["", "Choose a preset"], ...motionPresets.map(p => [p.id, p.name] as [string, string])]}
        change={id => { if (id) changeLayer({ motion: motionFromPreset(id, layer.motion) }); }} />
      <Choice label="Easing" value={layer.motion.easing} options={choices("linear", "ease-in-out", "step")} change={easing => move({ easing })} />
      <Choice label="Curve" value={layer.motion.curve} options={choices("linear", "smooth")} change={curve => move({ curve })} />
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Duration, seconds" value={layer.motion.duration} min={.2} max={3600} step={.1} change={duration => move({ duration })} />
        <NumberField label="Delay, seconds" value={layer.motion.delay} min={0} max={3600} step={.1} change={delay => move({ delay })} />
        {(["dx", "dy"] as const).map(k => <NumberField key={k} label={k.toUpperCase()} value={layer.motion[k]} min={-8192} max={8192} change={n => move({ [k]: n })} />)}
      </div>
      <Toggle label="Loop" value={layer.motion.loop} change={loop => move({ loop })} />
      <Toggle label="Alternate direction" value={layer.motion.alternate} change={alternate => move({ alternate })} />
      {layer.motion.type === "keyframes" && <>
        {layer.motion.points.map((p, index) => <div key={index} className="grid grid-cols-2 gap-2 rounded-md border p-2">
          {(["t", "x", "y", "scale", "rotation", "opacity"] as const).map(k => <NumberField key={k}
            label={k === "t" ? "Time 0–1" : k} value={p[k]} min={["t", "opacity", "scale"].includes(k) ? 0 : -8192}
            max={k === "t" || k === "opacity" ? 1 : k === "scale" ? 10 : 8192}
            step={["t", "scale", "opacity"].includes(k) ? .01 : 1}
            change={n => move({ points: layer.motion.points.map((point, i) => i === index ? { ...point, [k]: n } : point) })} />)}
          <Button variant="ghost" size="sm" disabled={layer.motion.points.length < 3}
            onClick={() => move({ points: layer.motion.points.filter((_, i) => i !== index) })}>Remove point</Button>
        </div>)}
        <Button variant="outline" size="sm" disabled={layer.motion.points.length >= 60}
          onClick={() => move({ points: [...layer.motion.points, { t: (layer.motion.points[1].t + layer.motion.points[0].t) / 2, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }].sort((a, b) => a.t - b.t) })}>Add point</Button>
      </>}
  </div>;
}

export function Advertising({ screen, change, upload }: Pick<Props, "screen" | "change" | "upload">) {
  const update = (items: Ad[]) => change({ ads: { ...screen.ads, items } });
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={() => update([...screen.ads.items, newAd()])}>Add campaign</Button>
      <Choice label="Optional schedule preset" value="" options={[["", "Choose a preset"], ...adPresets.map(p => [p.id, p.name] as [string, string])]}
        change={id => { if (id) update([...screen.ads.items, adFromPreset(id)]); }} />
      <Choice label="Time zone" value={screen.ads.timeZone} options={[...new Set(["Africa/Nairobi", "UTC", screen.ads.timeZone])].map(zone => [zone, zone])} change={timeZone => change({ ads: { ...screen.ads, timeZone } })} />
    </div>
    <Toggle label="Enable advertising on this screen" value={screen.ads.enabled} change={enabled => change({ ads: { ...screen.ads, enabled } })} />
    {screen.ads.items.map(ad => {
      const set = (patch: Partial<Ad>) => update(screen.ads.items.map(item => item.id === ad.id ? { ...item, ...patch } : item));
      const schedule = (patch: Partial<Ad["schedule"]>) => set({ schedule: { ...ad.schedule, ...patch } });
      return <PageSection key={ad.id} title={ad.name} bodyClassName="space-y-3">
        <Text label="Campaign name" value={ad.name} change={name => set({ name })} />
        <Toggle label="Enable campaign" value={ad.enabled} change={enabled => set({ enabled })} />
        <Media label="Campaign URL" url={ad.url} change={url => set({ url })} upload={upload} />
        <div className="grid gap-2 sm:grid-cols-3">
          <Choice label="Media type" value={ad.mediaType} options={choices("image", "video")} change={mediaType => set({ mediaType: mediaType as Ad["mediaType"] })} />
          <Choice label="Fit" value={ad.fit} options={fitOptions} change={fit => set({ fit })} />
          <Choice label="Schedule" value={ad.schedule.mode} options={choices("interval", "slots")} change={mode => schedule({ mode: mode as Ad["schedule"]["mode"] })} />
          <NumberField label="Seconds on screen" min={1} max={3600} value={ad.duration} change={duration => set({ duration })} />
          <NumberField label="Priority" min={-100} max={100} value={ad.priority} change={priority => set({ priority })} />
          {ad.schedule.mode === "interval" ? <NumberField label="Repeat every, seconds" min={10} max={86400} value={ad.schedule.every} change={every => schedule({ every })} />
            : <Text label="Times (HH:MM, separated by commas)" value={ad.schedule.slots.join(",")} change={s => schedule({ slots: s.split(",").map(v => v.trim()) })} />}
          <Text label="From date (YYYY-MM-DD)" value={ad.schedule.startDate} change={startDate => schedule({ startDate })} />
          <Text label="Through date (YYYY-MM-DD)" value={ad.schedule.endDate} change={endDate => schedule({ endDate })} />
          <Text label="Start time" value={ad.schedule.startTime} change={startTime => schedule({ startTime })} />
          <Text label="End time" value={ad.schedule.endTime} change={endTime => schedule({ endTime })} />
        </div>
        <fieldset className="flex flex-wrap gap-3"><legend className="text-xs text-muted-foreground">Days</legend>
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, i) => <Toggle key={day} label={day}
            value={ad.schedule.days.includes(i + 1)} change={yes => schedule({ days: yes ? [...ad.schedule.days, i + 1] : ad.schedule.days.filter(d => d !== i + 1) })} />)}
        </fieldset>
        <div className="grid grid-cols-4 gap-2">
          {(["x", "y", "width", "height"] as const).map(k => <NumberField key={k} label={k + " %"} min={0} max={100} value={ad.zone[k]}
            change={n => set({ zone: { ...ad.zone, [k]: n } })} />)}
        </div>
        <Toggle label="Keep odometers visible" value={ad.keepOdometers} change={keepOdometers => set({ keepOdometers })} />
        <Toggle label="Pause background video" value={ad.pauseBackground} change={pauseBackground => set({ pauseBackground })} />
        <Toggle label="Pause object motion" value={ad.pauseMotion} change={pauseMotion => set({ pauseMotion })} />
        <Button size="sm" variant="ghost" onClick={() => update(screen.ads.items.filter(item => item.id !== ad.id))}>Remove campaign</Button>
      </PageSection>;
    })}
  </div>;
}
