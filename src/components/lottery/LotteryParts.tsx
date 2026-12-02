/**
 * Small shared pieces for the Live and Slot Lottery reports.
 */
import type { ReactNode } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatNumberSpaces } from "@/lib/currency";

/** "3000000" → "3 000 000" while typing; anything else is left as typed so it shows as invalid. */
export const formatAmountInput = (text: string): string => {
  const digits = text.replace(/[\s\u00a0\u202f]/g, "");
  if (digits === "" || !/^\d+$/.test(digits)) return text;
  return formatNumberSpaces(Number(digits));
};

export const LotteryRuleField = ({
  id, label, value, onChange, error, disabled = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  disabled?: boolean;
}) => (
  <div className="space-y-1 min-w-[180px] flex-1 sm:max-w-[240px]">
    <Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>
    <Input
      id={id}
      inputMode="numeric"
      autoComplete="off"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(formatAmountInput(e.target.value))}
      aria-invalid={!!error}
      className={cn("h-9 font-mono text-right", error && "border-destructive focus-visible:ring-destructive")}
    />
    <p className={cn("text-[11px] min-h-[14px]", error ? "text-destructive" : "text-transparent")}>
      {error ?? "."}
    </p>
  </div>
);

export type RuleState = "invalid" | "draft" | "saved" | "default";

export const RuleStatus = ({ state, savedAt }: { state: RuleState; savedAt?: string }) => {
  const map: Record<RuleState, { text: string; cls: string }> = {
    invalid: { text: "Not valid — no results shown", cls: "bg-destructive/10 text-destructive border-destructive/30" },
    draft: { text: "Unsaved draft — results below use it", cls: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30" },
    saved: { text: savedAt ? `Saved ${savedAt}` : "Saved", cls: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30" },
    default: { text: "Default rules — not saved yet", cls: "bg-muted text-muted-foreground border-border" },
  };
  const s = map[state];
  return (
    <span data-testid="lottery-rule-status" className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium", s.cls)}>
      {s.text}
    </span>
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
