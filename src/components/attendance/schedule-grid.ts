import type { SyntheticEvent } from "react";
import { UNIFIED_ATT_COLORS } from "@/lib/shift-colors";

// Keep the schedule palette local. L has different meanings in different departments.
export const scheduleStatusColors: Record<string, string> = {
  ...UNIFIED_ATT_COLORS,
  A: "bg-red-100 text-red-900 dark:bg-red-800 dark:text-red-50 font-bold",
  S: "bg-orange-100 text-orange-900 dark:bg-orange-800 dark:text-orange-50 font-bold",
  L: "bg-blue-100 text-blue-900 dark:bg-blue-800 dark:text-blue-50 font-bold",
};

export function dayProps(month: string, day: number) {
  const weekday = new Date(month + "-" + String(day).padStart(2, "0") + "T12:00Z").getUTCDay();
  return { "data-day": day, "data-week": weekday === 1 ? "start" : weekday === 0 || weekday === 6 ? "weekend" : undefined };
}

// Delegate to the table so moving the pointer never re-renders the employee grid.
function highlight(event: SyntheticEvent<HTMLTableElement>, reset = false) {
  const table = event.currentTarget;
  const cell = !reset && event.target instanceof Element ? event.target.closest<HTMLElement>("[data-day]") : null;
  const day = cell && table.contains(cell) ? cell.dataset.day : undefined;
  if (table.dataset.highlight === day) return;
  table.querySelectorAll("[data-lit]").forEach(el => el.removeAttribute("data-lit"));
  if (!day) { delete table.dataset.highlight; return; }
  table.dataset.highlight = day;
  table.querySelectorAll('[data-day="' + day + '"]').forEach(el => el.setAttribute("data-lit", ""));
}

export const gridEvents = {
  onPointerOver: (event: SyntheticEvent<HTMLTableElement>) => highlight(event),
  onPointerLeave: (event: SyntheticEvent<HTMLTableElement>) => highlight(event, true),
  onFocus: (event: SyntheticEvent<HTMLTableElement>) => highlight(event),
  onBlur: (event: SyntheticEvent<HTMLTableElement>) => highlight(event, true),
};

export function markScroll(event: SyntheticEvent<HTMLDivElement>) {
  event.currentTarget.toggleAttribute("data-scrolled", event.currentTarget.scrollLeft > 0);
}
