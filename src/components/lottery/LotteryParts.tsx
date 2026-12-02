/**
 * Small shared pieces for the Live and Slot Lottery reports.
 */
import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, Info, Printer, RefreshCw, SlidersHorizontal } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { FormField } from "@/components/ui/form-grid";
import { PageSection } from "@/components/layout/PageShell";
import { cn } from "@/lib/utils";
import { formatNumberSpaces } from "@/lib/currency";
import { fmtDateOnly } from "@/lib/format-date";
import { weekdayOfIso } from "@/lib/lottery-period";

/** "3000000" → "3 000 000" while typing; anything else is left as typed so it shows as invalid. */
export const formatAmountInput = (text: string): string => {
  const digits = text.replace(/[\s\u00a0\u202f]/g, "");
  if (digits === "" || !/^\d+$/.test(digits)) return text;
  return formatNumberSpaces(Number(digits));
};

export const LotteryRuleField = ({
  id, label, value, onChange, error, disabled = false, span = 4,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  disabled?: boolean;
  span?: 4 | 6 | 12;
}) => (
  <FormField span={span} className="space-y-1">
    <Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>
    <Input
      id={id}
      inputMode="numeric"
      autoComplete="off"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(formatAmountInput(e.target.value))}
      aria-invalid={!!error}
      aria-describedby={error ? `${id}-error` : undefined}
      className={cn("min-w-0 font-mono text-right", error && "border-destructive focus-visible:ring-destructive")}
    />
    <p id={`${id}-error`} className={cn("text-[11px] min-h-[14px]", error ? "text-destructive" : "text-transparent")}>
      {error ?? "."}
    </p>
  </FormField>
);

export type RuleState = "invalid" | "draft" | "saved" | "default";

export const RuleStatus = ({ state, savedAt }: { state: RuleState; savedAt?: string }) => {
  const map: Record<RuleState, { text: string; cls: string }> = {
    invalid: { text: "Not valid — cannot be saved", cls: "bg-destructive/10 text-destructive border-destructive/30" },
    draft: { text: "Unsaved changes — reports are not affected", cls: "bg-warning/10 text-warning border-warning/30" },
    saved: { text: savedAt ? `Saved ${savedAt}` : "Saved", cls: "bg-success/10 text-success border-success/30" },
    default: { text: "Standard amounts", cls: "bg-muted text-muted-foreground border-border" },
  };
  const s = map[state];
  return (
    <span data-testid="lottery-rule-status" aria-live="polite" className={cn("inline-flex min-w-0 max-w-full items-center rounded-md border px-2 py-1 text-[11px] font-medium leading-snug whitespace-normal break-words", s.cls)}>
      {s.text}
    </span>
  );
};

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Wed 03/12/2026" — weekday from the date itself, never from the browser timezone. */
export const lotteryDayLabel = (iso: string): string => `${WD[weekdayOfIso(iso)]} ${fmtDateOnly(iso)}`;

/** Compact one-line message above a report (the large LotteryNotice is for empty and error states). */
export const LotteryBanner = ({
  tone = "info", children, action,
}: {
  tone?: "info" | "warning" | "error";
  children: ReactNode;
  action?: ReactNode;
}) => (
  <div
    role={tone === "info" ? "status" : "alert"}
    className={cn(
      "flex min-w-0 flex-col gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed sm:flex-row sm:items-center",
      tone === "info" && "bg-card text-muted-foreground",
      tone === "warning" && "border-warning/40 bg-warning/5 text-foreground",
      tone === "error" && "border-destructive/40 bg-destructive/5 text-foreground",
    )}
  >
    {tone === "info"
      ? <Info className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      : <AlertTriangle className={cn("h-4 w-4 shrink-0", tone === "warning" ? "text-warning" : "text-destructive")} aria-hidden="true" />}
    <div className="min-w-0 flex-1 break-words">{children}</div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

const STATE_CLS: Record<string, string> = {
  closed: "bg-success/10 text-success border-success/30",
  open: "bg-primary/10 text-primary border-primary/30",
  historical: "bg-muted text-muted-foreground border-border",
  future: "bg-transparent text-muted-foreground border-dashed border-border",
  pending: "bg-warning/10 text-warning border-warning/30",
  incomplete: "bg-destructive/10 text-destructive border-destructive/30",
  changed: "bg-warning/10 text-warning border-warning/30",
};

export const LotteryStateBadge = ({ state, children }: { state: keyof typeof STATE_CLS; children: ReactNode }) => (
  <span className={cn("inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-none whitespace-nowrap", STATE_CLS[state])}>
    {children}
  </span>
);

/** The same compact period navigation and report actions in both lottery tabs. */
export const LotteryPeriodToolbar = ({
  periodTestId, periodLabel, periodHint, onPrevious, onNext,
  previousDisabled = false, nextDisabled = false, shortcuts, dateControls,
  onRefresh, refreshing, refreshDisabled, onPrint, printDisabled, printTitle,
}: {
  periodTestId: string;
  periodLabel: ReactNode;
  periodHint: ReactNode;
  onPrevious: () => void;
  onNext: () => void;
  previousDisabled?: boolean;
  nextDisabled?: boolean;
  shortcuts: ReactNode;
  dateControls?: ReactNode;
  onRefresh: () => void;
  refreshing: boolean;
  refreshDisabled: boolean;
  onPrint: () => void;
  printDisabled: boolean;
  printTitle?: string;
}) => (
  <PageSection bodyClassName="min-w-0 p-3">
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <Button type="button" variant="ghost" size="icon-sm" className="shrink-0" aria-label="Previous week" onClick={onPrevious} disabled={previousDisabled}>
            <ChevronLeft aria-hidden="true" />
          </Button>
          <div className="min-w-0 flex-1 px-1 text-center" data-testid={periodTestId}>
            <div className="break-words font-mono text-sm font-semibold leading-snug">{periodLabel}</div>
            <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{periodHint}</div>
          </div>
          <Button type="button" variant="ghost" size="icon-sm" className="shrink-0" aria-label="Next week" onClick={onNext} disabled={nextDisabled}>
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
        <div className="flex min-w-0 flex-wrap justify-end gap-2 lg:shrink-0">
          <Button type="button" variant="outline" size="compact" onClick={onRefresh} disabled={refreshDisabled}>
            <RefreshCw className={cn(refreshing && "animate-spin")} aria-hidden="true" /> Refresh
          </Button>
          <Button type="button" size="compact" onClick={onPrint} disabled={printDisabled} title={printTitle}>
            <Printer aria-hidden="true" /> Print full report
          </Button>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-3 xl:flex-row xl:items-end">
        <div className="flex min-w-0 flex-1 flex-wrap gap-2">{shortcuts}</div>
        {dateControls && <div className="w-full min-w-0 xl:w-[360px] xl:shrink-0">{dateControls}</div>}
      </div>
    </div>
  </PageSection>
);

/** Rules stay readable when collapsed; invalid fields and new edits open the form. */
export const LotteryRulesPanel = ({
  state, savedAt, summary, children,
}: {
  state: RuleState;
  savedAt?: string;
  summary: ReactNode;
  children: ReactNode;
}) => {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (state === "invalid" || state === "draft") setExpanded(true);
  }, [state]);
  const open = state === "invalid" || expanded;
  return (
    <PageSection bodyClassName="min-w-0 p-3">
      <Collapsible open={open} onOpenChange={setExpanded}>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" size="compact" className="self-start" aria-label="Rules">
              <SlidersHorizontal aria-hidden="true" /> Rules
              <ChevronDown className={cn("transition-transform", open && "rotate-180")} aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="break-words text-xs leading-relaxed text-foreground">{summary}</div>
            <RuleStatus state={state} savedAt={savedAt} />
          </div>
        </div>
        <CollapsibleContent forceMount hidden={!open} className="mt-3 border-t border-border pt-3">
          {children}
        </CollapsibleContent>
      </Collapsible>
    </PageSection>
  );
};

export const LotteryStat = ({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) => (
  <div className="rounded-lg border bg-card px-3 py-2 min-w-0">
    <div className="text-[11px] uppercase tracking-wide text-muted-foreground truncate">{label}</div>
    <div className="font-mono text-lg font-bold leading-tight">{value}</div>
    {hint && <div className="text-[11px] text-muted-foreground truncate">{hint}</div>}
  </div>
);

export const LotteryNotice = ({
  tone = "info", title, children, onRetry,
}: {
  tone?: "info" | "error";
  title: string;
  children?: ReactNode;
  onRetry?: () => void;
}) => (
  <div
    role={tone === "error" ? "alert" : "status"}
    className={cn(
      "rounded-lg border px-4 py-8 text-center space-y-2",
      tone === "error" ? "border-destructive/40 bg-destructive/5" : "bg-card",
    )}
  >
    <div className={cn("flex items-center justify-center gap-2 text-sm font-medium", tone === "error" && "text-destructive")}>
      {tone === "error" ? <AlertTriangle className="w-4 h-4" /> : <Info className="w-4 h-4 text-muted-foreground" />}
      {title}
    </div>
    {children && <div className="text-xs text-muted-foreground max-w-xl mx-auto">{children}</div>}
    {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}
  </div>
);

export const LotteryLoading = ({ label = "Loading…" }: { label?: string }) => (
  <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
    <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
    {label}
  </div>
);
