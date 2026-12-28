/**
 * BossPhoneDashboard — compact phone-first view of the Dashboard TV.
 *
 * Shows ONLY the Live block: per-casino Tables / Slots / Total figures for
 * Today or the current Month (MTD), plus the Company Total.
 * Metric sources are the shared `deriveDisplayedToday` / `deriveDisplayedMonthly`
 * helpers — no separate formulas here.
 */

import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useCasino } from "@/lib/casino-context";
import { useIsMobile } from "@/hooks/use-mobile";
import { useBossCasinoDays } from "@/hooks/use-boss-dashboard";
import {useDutyManagers} from "@/hooks/use-duty-managers";
import { useAceLiveSlotsResultMany } from "@/hooks/use-ace-finance";
import {
  deriveDisplayedToday,
  deriveDisplayedMonthly,
  sumDisplayedToday,
} from "@/lib/boss-display-metrics";
import { PREMIER, STAGE_BACKGROUND, tvAccentFor } from "@/components/boss/tv/tokens";
import {
  Num,
  fmtMoney,
  fmtSigned,
  fmtPct,
  resultColor,
  resultGlow,
  IVORY,
  DASH,
} from "@/components/boss/tv/primitives";
import premierClubLogo from "/premier-club-logo.svg";

import { useTheme } from "@/lib/theme";

function displayTone(value: number | null, light: boolean) {
  if (!light) return resultColor(value);
  if (value == null || Math.round(value) === 0) return "hsl(var(--foreground))";
  return value > 0 ? "#08603e" : "#a81c2f";
}

type PeriodView = "today" | "monthly";

const LS_PERIOD = "boss-phone:period-view";

const COLS = "minmax(0, 1fr) minmax(0, 1.15fr) minmax(0, .52fr)";

function Metric({ label, drop, result, hold, muted }: {
  label: string;
  drop: number | null;
  result: number | null;
  hold: number | null;
  muted?: boolean;
}) {
  const light = useTheme().theme === "light";
  return (
    <div className="rounded-md px-1.5 py-1" style={{ background: "rgba(255,255,255,0.04)" }}>
      <div
        className="text-[10px] font-semibold uppercase tracking-wider mb-1"
        style={{ color: light ? "#764811" : PREMIER.darkGold }}
      >
        {label}
      </div>
      <div className="grid items-end gap-x-2" style={{ gridTemplateColumns: COLS }}>
        <div className="min-w-0 overflow-hidden">
          <div className="text-[10px] uppercase mb-0.5 text-center" style={{ color: light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.45)" }}>Drop</div>
          <Num
            text={drop == null || muted ? DASH : fmtMoney(drop)}
            color={muted ? light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.35)" : light ? "hsl(var(--foreground))" : IVORY}
            size="sm"
            className="w-full"
          />
        </div>
        <div className="min-w-0 overflow-hidden">
          <div className="text-[10px] uppercase mb-0.5 text-center" style={{ color: light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.45)" }}>Result</div>
          <Num
            text={result == null || muted ? DASH : fmtSigned(result)}
            color={muted ? light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.35)" : displayTone(result, light)}
            glow={light || muted ? undefined : resultGlow(result)}
            size="sm"
            className="w-full"
          />
        </div>
        <div className="min-w-0 overflow-hidden">
          <div className="text-[10px] uppercase mb-0.5 text-center" style={{ color: light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.45)" }}>Hold</div>
          <Num
            text={hold == null || muted ? DASH : fmtPct(hold)}
            color={muted ? light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.35)" : light ? "#16577a" : PREMIER.lightBlue}
            size="sm"
            className="w-full"
          />
        </div>
      </div>
    </div>
  );
}

export default function BossPhoneDashboard() {
  const light = useTheme().theme === "light";
  const { accessibleCasinos: ctxCasinos } = useCasino();
  const isMobile = useIsMobile();

  const { data: allCasinos = [] } = useQuery({
    queryKey: ["boss-dashboard-casinos"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("casinos")
        .select("id, name, slug, code")
        .order("name");
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; slug: string | null; code: string }[];
    },
    staleTime: 60_000,
  });

  const casinos = allCasinos.length > 0 ? allCasinos : ctxCasinos;

  const [searchParams, setSearchParams] = useSearchParams();
  const rawView = searchParams.get("view") as PeriodView | null;
  const periodView: PeriodView = rawView === "monthly" ? "monthly" : "today";

  useEffect(() => {
    // On first load without a query param, restore the last chosen period from storage.
    if (!rawView) {
      const saved = localStorage.getItem(LS_PERIOD) as PeriodView | null;
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("view", saved === "monthly" ? "monthly" : "today");
        return next;
      }, { replace: true });
    }
  }, [rawView, setSearchParams]);

  useEffect(() => {
    // Persist the current period choice for future direct visits without a query param.
    localStorage.setItem(LS_PERIOD, periodView);
  }, [periodView]);

  const setPeriodView = (p: PeriodView) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("view", p);
      return next;
    }, { replace: true });
  };

  const activeIds = useMemo(() => casinos.map((c) => c.id), [casinos]);
  const { data: days } = useBossCasinoDays(activeIds);
  const dayMap = useMemo(() => Object.fromEntries((days ?? []).map((d) => [d.casinoId, d])), [days]);

  const duty = useDutyManagers(periodView === "today");
  const aceMap = useAceLiveSlotsResultMany(casinos.map((c) => c.slug));

  const displayed = useMemo(() => {
    const m: Record<string, ReturnType<typeof deriveDisplayedToday>> = {};
    for (const c of casinos) {
      m[c.id] = periodView === "today"
        ? deriveDisplayedToday(dayMap[c.id], c.slug ? aceMap[c.slug] : null)
        : deriveDisplayedMonthly(dayMap[c.id]);
    }
    return m;
  }, [casinos, dayMap, aceMap, periodView]);

  const company = useMemo(
    () => sumDisplayedToday(casinos.map((c) => displayed[c.id])),
    [casinos, displayed],
  );

  return (
    <div
      className="boss-paper boss-phone min-h-[100dvh] w-full text-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      style={{ background: light ? "hsl(var(--background))" : STAGE_BACKGROUND["black-gold"] }}
    >
      <div className="w-full max-w-xl mx-auto px-2 py-2 space-y-2">
        {/* Desktop fallback: logo + period toggle (mobile uses MobileHeader) */}
        {!isMobile && (
          <div className="flex items-center gap-2">
            <img src={premierClubLogo} alt="Premier Club" className="h-6 w-auto shrink-0" />
            <div className="flex-1" />
            <div className="inline-flex rounded-md border border-white/10 bg-black/40 p-0.5 shrink-0">
              {(["today", "monthly"] as PeriodView[]).map((p) => (
                <button
                  key={p}
                  onClick={() => setPeriodView(p)}
                  className="px-2.5 py-1 text-[11px] rounded-sm font-semibold"
                  style={
                    periodView === p
                      ? { background: "rgba(232,198,136,0.18)", color: light ? "#764811" : PREMIER.softGold }
                      : { color: light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.55)" }
                  }
                >
                  {p === "today" ? "Today" : "Month"}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Company total */}
        <div
          className="rounded-lg border p-2.5"
          style={{ borderColor: "rgba(232,198,136,0.25)", background: "rgba(255,255,255,0.03)" }}
        >
          <div
            className="text-[10px] font-semibold uppercase tracking-widest mb-2"
            style={{ color: light ? "#764811" : PREMIER.softGold }}
          >
            Company Total
          </div>
          <div className="grid items-end gap-x-2" style={{ gridTemplateColumns: COLS }}>
            <div className="min-w-0 overflow-hidden">
              <div className="text-[10px] uppercase mb-0.5 text-center" style={{ color: light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.45)" }}>Drop</div>
              <Num text={fmtMoney(company.drop)} color={light ? "hsl(var(--foreground))" : IVORY} size="md" className="w-full" />
            </div>
            <div className="min-w-0 overflow-hidden">
              <div className="text-[10px] uppercase mb-0.5 text-center" style={{ color: light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.45)" }}>Result</div>
              <Num
                text={fmtSigned(company.result)}
                color={displayTone(company.result, light)}
                glow={light?undefined:resultGlow(company.result)}
                size="md"
                className="w-full"
              />
            </div>
            <div className="min-w-0 overflow-hidden">
              <div className="text-[10px] uppercase mb-0.5 text-center" style={{ color: light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.45)" }}>Hold</div>
              <Num text={fmtPct(company.hold)} color={light ? "#16577a" : PREMIER.lightBlue} size="md" className="w-full" />
            </div>
          </div>
        </div>

        {/* Casino cards */}
        {casinos.map((c, i) => {
          const dm = displayed[c.id];
          const prior=c.slug?aceMap[c.slug]?.pendingPrevious:null;
          const accent = tvAccentFor(c.slug, i);
          return (
            <div
              key={c.id}
              className="rounded-lg border p-2.5 space-y-1.5"
              style={{ borderColor: `${accent}55`, background: "rgba(255,255,255,0.03)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-bold uppercase leading-tight break-words" style={{ color: light ? "hsl(var(--foreground))" : accent }}>
                  {c.name}
                </div>
                <div className="text-[10px] font-mono shrink-0" style={{ color: light ? "hsl(var(--muted-foreground))" : "rgba(255,255,255,0.5)" }}>
                  {dm ? `${dm.total.headCount} heads` : "—"}
                </div>
              </div>

              {periodView === "today" && <div className="flex flex-wrap items-baseline justify-between gap-x-2 border-b pb-1 text-xs">
                <span className="text-muted-foreground">On duty</span>
                <span className="font-semibold break-words min-w-0">{duty[c.id] || "—"}</span>
                {prior&&<span className="w-full text-amber-700 dark:text-amber-300">Last ACE · {prior.date} · {fmtSigned(prior.result)} · excluded</span>}
                {dm?.aceHint?.startsWith("Last") && <span role="status" className="w-full text-amber-700 dark:text-amber-300">{dm.aceHint}</span>}
              </div>}
              <Metric
                label="Tables"
                drop={dm ? dm.tables.drop : null}
                result={dm ? dm.tables.result : null}
                hold={dm && dm.tables.drop > 0 ? dm.tables.hold : null}
              />
              <Metric
                label="Slots"
                drop={dm && dm.slotsDropAvailable ? dm.slots.drop : null}
                result={dm && dm.slotsResultAvailable ? dm.slots.result : null}
                hold={dm && dm.slotsResultAvailable && dm.slots.drop > 0 ? dm.slots.hold : null}
                muted={!dm?.slotsAvailable}
              />
              <Metric
                label="Total"
                drop={dm ? dm.total.drop : null}
                result={dm ? dm.total.result : null}
                hold={dm && dm.total.drop > 0 ? dm.total.hold : null}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
