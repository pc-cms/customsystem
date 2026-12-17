import { formatShiftCodeLegend, type ShiftCode } from "@/hooks/use-shift-codes";

function startMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(value);
  if (time) return Number(time[1]) * 60 + Number(time[2]);
  const wholeHourRange = /^(\d{1,2})\s*[–-]\s*\d{1,2}\b/.exec(value);
  if (wholeHourRange && Number(wholeHourRange[1]) < 24) return Number(wholeHourRange[1]) * 60;
  return null;
}

function compareStarts(a: number | null, b: number | null) {
  return (a ?? 24 * 60) - (b ?? 24 * 60);
}

export function sortShiftCodeRows(codes: readonly ShiftCode[]) {
  const start = (code: ShiftCode) => code.is_working ? startMinutes(code.start_time) : null;
  return [...codes].sort((a, b) => compareStarts(start(a), start(b)));
}

export function groupShiftLegend(
  codes: readonly string[],
  configured: readonly ShiftCode[],
  labels: Readonly<Record<string, string>>,
) {
  const groups = { Morning: [], Middle: [], Night: [], Other: [] } as Record<
    "Morning" | "Middle" | "Night" | "Other", { code: string; label: string }[]
  >;
  const byCode = new Map(configured.map(row => [row.code.toUpperCase(), row]));
  const entries = [...new Set(codes.map(code => code.toUpperCase()))].map(code => {
    const row = byCode.get(code);
    const fallback = labels[code];
    const label = row && !row.is_working
      ? fallback && startMinutes(fallback) == null ? fallback : "Non-working · 0h"
      : formatShiftCodeLegend(row) ?? (row ? row.start_time?.slice(0, 5) : fallback) ?? "Start time unavailable";
    const start = row ? (row.is_working ? startMinutes(row.start_time) : null) : startMinutes(fallback);
    return { code, label, start };
  });
  entries.sort((a, b) => compareStarts(a.start, b.start));
  for (const { code, label, start } of entries) {
    const group = start == null ? "Other" : start < 5 * 60 || start >= 18 * 60 ? "Night" : start < 12 * 60 ? "Morning" : "Middle";
    groups[group].push({ code, label });
  }
  return groups;
}
