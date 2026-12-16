import { useEffect, useLayoutEffect, useRef } from "react";
import { Stage } from "./renderer/stage.mjs";
import type { Feed, Layer, Screen } from "./types";
import "./renderer/canvas.css";

type Props = {
  screen: Screen; feed: Feed; online: boolean; selected?: string | null;
  onSelect?: (id: string | null) => void;
  onDrag?: (id: string, patch: Partial<Layer>, ended: boolean) => void;
  playing?: boolean; time?: number; clean?: boolean; grid?: boolean;
};

export function Canvas({ screen, feed, online, selected, onSelect, onDrag, playing, time, clean, grid }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const engine = useRef<InstanceType<typeof Stage> | null>(null);
  const callbacks = useRef({ onSelect, onDrag });
  const timeline = useRef({ playing, time, changedAt: performance.now() });
  const interactive = Boolean(onDrag);
  useLayoutEffect(() => { callbacks.current = { onSelect, onDrag }; }, [onSelect, onDrag]);
  useLayoutEffect(() => {
    const container = viewport.current!;
    const surface = document.createElement("div");
    container.append(surface);
    const stage = new Stage(surface, {
      interactive,
      onDrag: (id: string, patch: Partial<Layer>, ended: boolean) => callbacks.current.onDrag?.(id, patch, ended),
      onSelect: (id: string | null) => callbacks.current.onSelect?.(id),
    });
    engine.current = stage;
    function resize() {
      if (!stage.screen) return;
      const scale = Math.min(container.clientWidth / stage.screen.width, container.clientHeight / stage.screen.height);
      surface.style.transform = "translate(-50%,-50%) scale(" + scale + ")";
    }
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    let frame: number;
    function draw(now: number) {
      const clock = timeline.current;
      if (stage.screen) stage.tick((clock.time ?? 0) + (clock.playing ? (now - clock.changedAt) / 1000 : 0));
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      stage.dispose();
      surface.remove();
      engine.current = null;
    };
  }, [interactive]);

  useLayoutEffect(() => {
    engine.current?.setScreen(screen);
    const container = viewport.current!;
    const surface = engine.current?.host;
    const scale = Math.min(container.clientWidth / screen.width, container.clientHeight / screen.height);
    if (surface) surface.style.transform = "translate(-50%,-50%) scale(" + scale + ")";
  }, [screen, interactive]);
  useLayoutEffect(() => { engine.current?.select(selected); }, [screen, selected, interactive]);
  useEffect(() => { engine.current?.setFeeds(feed, online); }, [feed, online, interactive]);
  useEffect(() => { timeline.current = { time, playing, changedAt: performance.now() }; }, [time, playing, screen.id]);

  return <div ref={viewport} aria-label="Screen canvas" className="jp-canvas relative size-full overflow-hidden bg-black"
    data-clean={clean || undefined} data-grid={grid || undefined} />;
}
