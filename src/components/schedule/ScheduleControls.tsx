import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const actionColors = {
  print: "border-sky-300 bg-sky-50 text-sky-800 hover:border-sky-400 hover:bg-sky-100 hover:text-sky-900 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-200 dark:hover:bg-sky-500/20 dark:hover:text-sky-100",
  lock: "border-amber-300 bg-amber-50 text-amber-800 hover:border-amber-400 hover:bg-amber-100 hover:text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20 dark:hover:text-amber-100",
  template: "border-teal-300 bg-teal-50 text-teal-800 hover:border-teal-400 hover:bg-teal-100 hover:text-teal-900 dark:border-teal-500/40 dark:bg-teal-500/10 dark:text-teal-200 dark:hover:bg-teal-500/20 dark:hover:text-teal-100",
  import: "border-emerald-300 bg-emerald-50 text-emerald-800 hover:border-emerald-400 hover:bg-emerald-100 hover:text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200 dark:hover:bg-emerald-500/20 dark:hover:text-emerald-100",
  codes: "border-violet-300 bg-violet-50 text-violet-800 hover:border-violet-400 hover:bg-violet-100 hover:text-violet-900 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-200 dark:hover:bg-violet-500/20 dark:hover:text-violet-100",
};

export function scheduleAction(action: keyof typeof actionColors) {
  return {
    variant: "outline",
    size: "xs",
    className: cn("gap-1 px-1.5 text-[11px] font-semibold sm:gap-1.5 sm:px-2.5 sm:text-xs", actionColors[action]),
  } as const;
}

export const scheduleUnitDots: Readonly<Record<string, string>> = {
  dealers: "bg-cyan-400",
  pit_bosses: "bg-violet-400",
  manager: "bg-indigo-400",
  security: "bg-red-400",
  cashier: "bg-blue-400",
  bartender: "bg-amber-400",
  hostess: "bg-pink-400",
  waiter: "bg-cyan-400",
  cleaner: "bg-emerald-400",
  it: "bg-violet-400",
  hr: "bg-orange-400",
  driver: "bg-teal-400",
  reception: "bg-rose-400",
};

export type ScheduleFilterOption<T extends string> = {
  key: T;
  label: string;
  count?: number;
  dot?: string;
  title?: string;
  disabled?: boolean;
};

export function ScheduleFilters<T extends string>({ label, options, value, onChange, className }: {
  label: string;
  options: readonly ScheduleFilterOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap items-center gap-1", className)}>
      {options.map(({ key, label, count, dot, title, disabled }) => {
        const active = key === value;
        return (
          <Button key={key} type="button" variant="outline" size="xs"
            aria-pressed={active} disabled={disabled} title={title} onClick={() => onChange(key)}
            className={cn("gap-1.5 font-medium", active
              ? "border-primary bg-primary/15 font-semibold text-primary hover:bg-primary/20 hover:text-primary"
              : "border-border bg-muted/40 text-foreground hover:bg-muted")}>
            {dot && <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", dot)} />}
            <span>{label}</span>
            {count != null && (
              <span className={cn("min-w-4 rounded px-1 py-0.5 text-[10px] leading-none tabular-nums",
                active ? "bg-primary/20" : "bg-muted text-muted-foreground")}>{count}</span>
            )}
          </Button>
        );
      })}
    </div>
  );
}
