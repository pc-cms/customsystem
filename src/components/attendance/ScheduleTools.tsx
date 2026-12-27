import { useSessionState } from "@/hooks/use-session-state";

export type ScheduleOrder = "default" | "asc" | "desc";

export function ordered<T>(list: T[], order: ScheduleOrder, name: (item: T) => string) {
  if (order === "default") return list;
  return [...list].sort((a,b) => {
    const x = name(a), y = name(b);
    if (!x || !y) return Number(!x) - Number(!y);
    return x.localeCompare(y) * (order === "asc" ? 1 : -1);
  });
}

export function useScheduleOrder() {
  const [order, setOrder] = useSessionState<ScheduleOrder>("scheduleOrder", "default", "schedules");
  const sort = (
    <select aria-label="Employee order" className="no-print h-8 rounded-md border border-input bg-background px-2 text-xs"
      value={order} onChange={e => setOrder(e.target.value as ScheduleOrder)}>
      <option value="default">Default order</option>
      <option value="asc">Name A–Z</option>
      <option value="desc">Name Z–A</option>
    </select>
  );
  return {order, sort};
}

export function TodayButton({ reset }: { reset: () => void }) {
  function jump() {
    reset();
    requestAnimationFrame(() => {
      for (const panel of document.querySelectorAll<HTMLElement>(".schedule-panel")) {
        const current = panel.querySelector<HTMLElement>("thead .schedule-today");
        if (!current) continue;
        panel.scrollLeft += current.getBoundingClientRect().left - panel.getBoundingClientRect().left
          - Math.max(276, panel.clientWidth / 2);
      }
    });
  }
  return <button type="button" className="no-print h-8 rounded-md border border-input px-2 text-xs hover:bg-muted" onClick={jump}>Today</button>;
}

export function ShiftSummaryToggle({ expanded, toggle }: { expanded: boolean; toggle: () => void }) {
  return <button type="button" aria-expanded={expanded} onClick={toggle}
    className="no-print ml-2 rounded px-2 py-1 font-sans text-xs font-medium text-primary hover:bg-muted">
    By shift {expanded ? "−" : "+"}
  </button>;
}
