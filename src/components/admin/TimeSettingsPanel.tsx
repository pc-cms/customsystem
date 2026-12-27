import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Clock } from "lucide-react";
import { useCasinoInfo, useUpdateCasinoSchedule, useCancelPendingSchedule } from "@/hooks/use-table-lifecycle";

export const TimeSettingsPanel = () => {
  const { data: casino } = useCasinoInfo() as { data: any };
  const updateSchedule = useUpdateCasinoSchedule();
  const cancelPending = useCancelPendingSchedule();

  const [shiftStart, setShiftStart] = useState("");
  const [shiftEnd, setShiftEnd] = useState("");
  const [breaklistLock, setBreaklistLock] = useState("");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!casino || loaded) return;
    setShiftStart(casino.shift_start || "18:00");
    setShiftEnd(casino.shift_end || "06:00");
    setBreaklistLock(casino.breaklist_lock || "06:30");
    setLoaded(true);
  }, [casino, loaded]);

  const handleSaveClassic = () => {
    updateSchedule.mutate({
      shift_start: shiftStart,
      shift_end: shiftEnd,
      breaklist_lock: breaklistLock,
      current_shift_end: casino?.shift_end,
      current_breaklist_lock: casino?.breaklist_lock,
    });
  };

  const formatPendingDate = (d?: string | null) => {
    if (!d) return "";
    const [y, m, day] = d.split("-");
    return `${day}.${m}.${y}`;
  };

  type Field = { label: string; value: string; set: (v: string) => void; hint: string;
    pending?: { value?: string | null; from?: string | null; field: "shift_end" | "breaklist_lock" } };

  const classicFields: Field[] = [
    { label: "Shift Start (Dealers)", value: shiftStart, set: setShiftStart, hint: "When dealer breaklist starts" },
    { label: "Shift End", value: shiftEnd, set: setShiftEnd,
      hint: "Applied from next business day. Active: " + (casino?.shift_end || "—"),
      pending: { value: casino?.shift_end_pending, from: casino?.shift_end_pending_from, field: "shift_end" } },
    { label: "Breaklist Lock", value: breaklistLock, set: setBreaklistLock,
      hint: "Applied from next business day. Active: " + (casino?.breaklist_lock || "—"),
      pending: { value: casino?.breaklist_lock_pending, from: casino?.breaklist_lock_pending_from, field: "breaklist_lock" } },
  ];

  return (
    <div className="max-w-4xl">
      {/* LEFT: Classic working hours */}
      <div className="cms-panel p-6">
        <h3 className="text-sm font-semibold text-card-foreground mb-4">Working Hours</h3>
        <div className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-[11px] text-warning-foreground mb-4">
          Shift End and Breaklist Lock changes apply from the <strong>next business day</strong>. The current shift continues with old values.
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          {classicFields.map(f => (
            <div key={f.label}>
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1 block">{f.label}</label>
              <Input type="time" value={f.value} onChange={e => f.set(e.target.value)} className="w-32 font-mono" />
              <p className="text-[10px] text-muted-foreground mt-0.5">{f.hint}</p>
              {f.pending?.value && (
                <div className="mt-1.5 flex items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-2 py-1 flex-wrap text-xs">
                  <Clock className="w-3 h-3 text-primary" />
                  <span className="font-mono">Pending: {f.pending.value}</span>
                  <span className="text-muted-foreground">from {formatPendingDate(f.pending.from)}</span>
                  <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px] ml-auto"
                    onClick={() => cancelPending.mutate(f.pending!.field)} disabled={cancelPending.isPending}>Cancel</Button>
                </div>
              )}
            </div>
          ))}
        </div>
        <Button onClick={handleSaveClassic} className="mt-4" disabled={!loaded || !shiftStart || !shiftEnd || !breaklistLock || updateSchedule.isPending}>
          {updateSchedule.isPending ? "Saving…" : "Save working hours"}
        </Button>
      </div>
    </div>
  );
};
