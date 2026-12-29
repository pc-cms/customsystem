import { breaklistNames } from "./breaklist-names";
import {EmployeePhotoPreview,employeePhotoSource} from "@/components/EmployeePhotoPreview";
import {SignedImage} from "@/components/SignedImage";
import { useState, useMemo, useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useCasino } from "@/lib/casino-context";
import { useShiftCodes, sortShiftsByTime } from "@/hooks/use-shift-codes";
import { useDealers, useBreaklistData, useSetBreaklistCell, useLockBreaklistCell, useClearBreaklistCell, useGamingTables, usePitRotaRange, useSetDealerAttendance, useDealerAttendance } from "@/hooks/use-casino-data";
import { useCasinoInfo } from "@/hooks/use-table-lifecycle";
import { useAuth } from "@/lib/auth-context";
import { Lock, Unlock, LockKeyhole } from "lucide-react";
import { toast } from "sonner";
import { ALL_ROLES, ROLE_COLORS, getRolesForTable, getBreaklistTableName } from "@/lib/currency";
import { getTableCellClasses } from "@/lib/table-colors";
import { isAfterBreaklistLock, nowEAT } from "@/lib/business-day";
import { breaklistSlots, isInLiveHours } from "@/lib/live-hours";
import { useLiveStart } from "@/hooks/use-live-start";
import { useEffectiveBusinessDate } from "@/hooks/use-business-day-closure";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { useUpsertWarningCommentByKey } from "@/hooks/use-staff-warnings";
import { isExtraShift } from "@/lib/shift-colors";
import { useScrollMemory } from "@/hooks/use-scroll-memory";
import { unitKeyOf } from "@/lib/staff-units";
import { deriveCategory } from "@/lib/staff-dictionaries";


const CATEGORY_LABELS: Record<string, string> = {
  trainee: "T",
  dealer: "D",
  inspector: "I",
  expert: "E",
  pit_boss: "P",
};

const CATEGORY_COLORS: Record<string, string> = {
  trainee: "bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300",
  dealer: "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300",
  inspector: "bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300",
  expert: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
  pit_boss: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

interface BreaklistGridProps {
  date: string;
  zoom?: number;
  reportView?: boolean;
}

export interface BreaklistGridRef {
  /** Scroll the grid horizontally by N slots (direction: -1 left, 1 right). */
  scrollBy: (direction: -1 | 1) => void;
}

// Time slots are generated from the casino/business-day effective LIVE START
// (see src/lib/live-hours.ts) through 05:40 next day.

// Get current active slot
const getCurrentSlot = () => {
  const now = nowEAT();
  const h = now.getHours();
  const m = Math.floor(now.getMinutes() / 20) * 20;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};



// Map a stored role to the per-table exclusivity slot.
// Three independent slots per table: Dealer (D), Inspector (I, ends with 'i'), Chipper (C, ends with 'c').
const roleSlot = (r: string): "D" | "I" | "C" | null => {
  if (!r || r === "BR" || r === "TR" || r === "S" || r === "LT" || r === "SRT" || r === "CLS" || r === "CLR") return null;
  if (/c$/i.test(r)) return "C";
  if (/i$/.test(r)) return "I";
  return "D";
};

const isClearedBreaklistCell = (cell: any) => cell?.role === "CLR";

const BreaklistGrid = forwardRef<BreaklistGridRef, BreaklistGridProps>(({ date, zoom = 100, reportView = false }, ref) => {
  const { data: dealers = [] } = useDealers();
  const { data: effectiveBusinessDate } = useEffectiveBusinessDate();
  const isToday = !!effectiveBusinessDate && date === effectiveBusinessDate;
  const { data: breaklist = [], isSuccess: breaklistReady } = useBreaklistData(date, isToday);
  const { ref: scrollRef, onScroll: onScrollMemory, hasSaved } = useScrollMemory<HTMLDivElement>(`breaklist:v3:${date}`, dealers.length > 0, { persist: "local" });
  const didAnchorRef = useRef(false);
  const userScrollIntentRef = useRef(false);
  const userHasScrolledRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
    dragged: boolean;
  } | null>(null);
  const { data: tables = [] } = useGamingTables();
  const { data: rota = [] } = usePitRotaRange(date, date);
  const { data: attendance = [] } = useDealerAttendance(date);
  const { data: casino } = useCasinoInfo();
  const { activeCasinoId: breakCasinoId, activeCasino } = useCasino();
  const applyArushaRosterRules = !reportView && activeCasino?.code === "ARU";
  const { data: breakDealerCodes = [] } = useShiftCodes(breakCasinoId, "pit", "dealers");
  const { data: breakLegacyCodes = [] } = useShiftCodes(breakCasinoId, "pit");
  const breakShiftCodes = breakDealerCodes.length ? breakDealerCodes : breakLegacyCodes;
  const isMwanza = (casino?.name ?? "").toLowerCase().includes("mwanza");
  const fmtTableName = (name: string | null | undefined) => {
    if (!name) return name;
    if (isMwanza && name.toLowerCase() === "baccarat") return "BCR";
    return getBreaklistTableName(name);
  };
  const setCell = useSetBreaklistCell();
  const clearCell = useClearBreaklistCell();
  const setAttendance = useSetDealerAttendance();
  const lockCell = useLockBreaklistCell();
  const { isManager, roles } = useAuth();
  const isPit = roles.includes("pit");

  // The legacy mapper defaults a missing category to dealer; retain the saved HR position in live Arusha.
  const activeDealers = useMemo(() => dealers.filter(d => d.is_active).map(d => applyArushaRosterRules
    ? { ...d, category: deriveCategory("Pit", d.position ?? null).dealer_category ?? d.category }
    : d), [dealers, applyArushaRosterRules]);
  const openTables = tables.filter(t => t.status === "open");
  // For displaying existing breaklist assignments — include closed tables too,
  // so per-table assignments (P1, R1, etc.) remain visible after a table is closed mid-day.
  const assignableTables = tables;

  // Stable color index per table — based on alphabetical order of all tables (open + closed).
  const tableColorIndex = useMemo(() => {
    const sorted = [...assignableTables].sort((a, b) => a.name.localeCompare(b.name));
    const map = new Map<string, number>();
    sorted.forEach((t, i) => map.set(t.id, i));
    return map;
  }, [assignableTables]);

  // Dealers scheduled in rota for this date (M / SW / N + Extra variants)
  const rotaDealers = useMemo(() => {
    return rota
      // Any working code (incl. custom per-casino codes like "D"); exclude off/leave/absence codes.
      .filter((r: any) => {
        const s = String(r.shift || "").trim().toUpperCase();
        return !!s && !(applyArushaRosterRules && s === "T")
          && !["O", "OFF", "L", "V", "H", "A", "S", "SP", "X"].includes(s);
      })
      .map((r: any) => ({ dealerId: r.dealer_id, shift: r.shift as string }));
  }, [rota, applyArushaRosterRules]);

  // Absent / Sick / Suspend dealer set — attendance value "A", "S" or "SP"
  // hides them from the grid entirely.
  // ("{n}S" — worked n hours then went sick mid-shift — does NOT hide; they were physically present.)
  const absentDealerIds = useMemo(() => {
    const s = new Set<string>();
    (attendance as any[]).forEach((a: any) => {
      const v = (a.value ?? "").toString().trim().toUpperCase();
      if (v === "A" || v === "S" || v === "SP") s.add(a.dealer_id);
    });
    return s;
  }, [attendance]);

  // Sort options: # (insertion order) is meaningless without a base sort,
  // so sort cycles between Shift / Category / Name. Numbering is then derived from current sort.
  const [sortBy, setSortByRaw] = useState<"name" | "shift" | "category">("shift");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const setSortBy = (k: "name" | "shift" | "category") => {
    if (k === sortBy) setSortDir(d => (d === "asc" ? "desc" : "asc"));
    else { setSortByRaw(k); setSortDir("asc"); }
  };
  const sortArrow = (k: string, cls: string) => sortBy === k ? <span className={cls}>{sortDir === "asc" ? "↑" : "↓"}</span> : null;

  const breaklistDealers = useMemo(() => {
    const rotaDealerIds = new Set(rotaDealers.map(r => r.dealerId));
    // Use scheduled working shifts. Arusha also excludes Training and matches
    // the HR Pit Boss unit when the operational flag is out of sync.
    const filtered = activeDealers.filter(
      d => rotaDealerIds.has(d.id) && !d.is_pit_boss && !absentDealerIds.has(d.id)
        && !(applyArushaRosterRules && unitKeyOf("Pit", d.position) === "pit_bosses"),
    );
    const rows = filtered;

    const allShiftKeys = Array.from(new Set(rotaDealers.map(r => r.shift || "Z")));
    const ordered = sortShiftsByTime(allShiftKeys, breakShiftCodes);
    const shiftRank = (k: string) => { const i = ordered.indexOf(k); return i < 0 ? 999 : i; };
    const categoryOrder: Record<string, number> = { trainee: 0, dealer: 1, inspector: 2, expert: 3, pit_boss: 4 };
    const dir = sortDir === "asc" ? 1 : -1;
    if (sortBy === "name") {
      return [...rows].sort((a, b) => dir * a.name.localeCompare(b.name));
    }
    if (sortBy === "category") {
      return [...rows].sort((a, b) => {
        const ca = categoryOrder[a.category] ?? 99;
        const cb = categoryOrder[b.category] ?? 99;
        return dir * (ca !== cb ? ca - cb : a.name.localeCompare(b.name));
      });
    }
    // shift
    return [...rows].sort((a, b) => {
      const sa = rotaDealers.find(r => r.dealerId === a.id)?.shift || "Z";
      const sb = rotaDealers.find(r => r.dealerId === b.id)?.shift || "Z";
      const diff = shiftRank(sa) - shiftRank(sb);
      return dir * (diff !== 0 ? diff : a.name.localeCompare(b.name));
    });
  }, [activeDealers, rotaDealers, sortBy, sortDir, absentDealerIds, breakShiftCodes, applyArushaRosterRules]);

  const visibleNames = useMemo(() => breaklistNames(breaklistDealers), [breaklistDealers]);
  const getDealerShift = (dealerId: string) => {
    return rotaDealers.find(r => r.dealerId === dealerId)?.shift || null;
  };

  const [currentSlot, setCurrentSlot] = useState(getCurrentSlot);
  const { startHour: liveStartHour } = useLiveStart(date);
  const TIME_SLOTS = useMemo(() => breaklistSlots(liveStartHour), [liveStartHour]);
  const isInWorkingHours = useCallback((slot: string) => isInLiveHours(slot, liveStartHour), [liveStartHour]);
  const shiftEndHour = casino?.shift_end ? parseInt(casino.shift_end.split(":")[0]) : 6;
  const pastLock = isToday && isAfterBreaklistLock(casino?.breaklist_lock || "06:30", liveStartHour);
  // Editable if it's today AND not past lock time (or if manager / pit operator).
  // Pit role is the on-duty operator and must be able to prepare the breaklist
  // ahead of the 18:00 shift start, so they bypass the morning-lock window.
  const isEditable = !(roles.includes("surveillance") && !isManager && !isPit) && breaklistReady && isToday && (!pastLock || isManager || isPit);

  // Show ALL time slots — never hide leading empties. Auto-anchor handles
  // initial scroll so the visible window matches "5 left + current".
  const visibleSlots = TIME_SLOTS;

  // Earliest filled slot index in TIME_SLOTS, or -1 if grid is empty.
  const firstFilledIdx = useMemo(() => {
    const filled = new Set<string>();
    (breaklist as any[]).forEach((b: any) => { if (b?.time_slot) filled.add(b.time_slot); });
    for (let i = 0; i < TIME_SLOTS.length; i++) {
      if (filled.has(TIME_SLOTS[i])) return i;
    }
    return -1;
  }, [breaklist]);

  // Reset anchor flag when the date changes — re-anchor on next layout.
  useEffect(() => { didAnchorRef.current = false; }, [date]);

  // Horizontal auto-anchor:
  //  • Goal: current 20-min slot is the 6th visible time column AFTER the sticky SHIFT column.
  //  • Today always wins over stale saved scroll unless the user has manually scrolled this session.
  //  • If the current slot is before the first 5 shift slots, scroll to start.
  //  • Other days: scroll to the first filled slot (or start).
  useEffect(() => {
    const wrap = scrollRef.current;
    if (!wrap || dealers.length === 0) return;
    if (userHasScrolledRef.current) { didAnchorRef.current = true; return; }
    if (!isToday && hasSaved) { didAnchorRef.current = true; return; }
    if (didAnchorRef.current && !isToday) return;

    const OFFSET_COLS = 5;
    const currentIdx = TIME_SLOTS.indexOf(currentSlot);

    let target: string | null = null;
    let placeAtCol = 0;

    if (isToday && currentIdx >= 0) {
      target = currentSlot;
      placeAtCol = Math.min(OFFSET_COLS, currentIdx);
    } else if (firstFilledIdx >= 0) {
      target = TIME_SLOTS[firstFilledIdx];
      placeAtCol = 0;
    }

    let cancelled = false;
    let attempts = 0;
    const tryAnchor = () => {
      if (cancelled) return;
      const w = scrollRef.current;
      if (!w) return;
      if (!target) {
        w.scrollLeft = 0;
        didAnchorRef.current = true;
        return;
      }
      const el = w.querySelector<HTMLElement>(`[data-slot="${target}"]`);
      const maxX = w.scrollWidth - w.clientWidth;
      if (!el || maxX <= 0) {
        if (attempts++ > 60) { didAnchorRef.current = true; return; }
        requestAnimationFrame(tryAnchor);
        return;
      }
      const firstSlotEl = w.querySelector<HTMLElement>(`[data-slot="${TIME_SLOTS[0]}"]`);
      const stickyWidth = firstSlotEl?.offsetLeft ?? 0;
      const slotLeft = el.offsetLeft;
      const colW = el.offsetWidth || 1;
      const desired = Math.round(slotLeft - stickyWidth - placeAtCol * colW);
      w.scrollLeft = Math.max(0, Math.min(maxX, desired));
      didAnchorRef.current = true;
    };
    requestAnimationFrame(tryAnchor);
    return () => { cancelled = true; };
  }, [date, isToday, currentSlot, dealers.length, scrollRef, hasSaved, firstFilledIdx]);

  const handleGridScroll = () => {
    if (!userScrollIntentRef.current) return;
    userHasScrolledRef.current = true;
    onScrollMemory();
  };

  const markUserScrollIntent = () => {
    userScrollIntentRef.current = true;
  };

  const scrollGridBy = useCallback((direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    userScrollIntentRef.current = true;
    userHasScrolledRef.current = true;
    // Each time slot is min-w-[52px]. Scroll 3 slots per click, adjusted by zoom.
    const slotWidth = 52;
    const scrollAmount = Math.round(3 * slotWidth * (zoom / 100));
    el.scrollBy({ left: direction * scrollAmount, behavior: "smooth" });
    window.setTimeout(onScrollMemory, 260);
  }, [zoom, onScrollMemory, scrollRef]);

  useImperativeHandle(ref, () => ({ scrollBy: scrollGridBy }), [scrollGridBy]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    // NOTE: do NOT call setPointerCapture here — capturing the pointer on the
    // outer wrapper steals click events from the inner cell buttons, so Pit
    // users can't pick a position. Capture is requested only after we detect a
    // real drag (movement > threshold) inside handlePointerMove.
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      dragged: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    const el = scrollRef.current;
    if (!state || !el || state.pointerId !== e.pointerId) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (!state.dragged && Math.hypot(dx, dy) < 7) return;
    if (!state.dragged) {
      // First frame of a real drag — now safe to capture so we keep receiving
      // pointermove even if the cursor leaves the wrapper.
      try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch {}
    }
    state.dragged = true;
    suppressNextClickRef.current = true;
    userScrollIntentRef.current = true;
    userHasScrolledRef.current = true;
    el.scrollLeft = state.scrollLeft - dx;
    el.scrollTop = state.scrollTop - dy;
    e.preventDefault();
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (state && e.currentTarget.hasPointerCapture?.(state.pointerId)) {
      try { e.currentTarget.releasePointerCapture(state.pointerId); } catch {}
    }
    dragStateRef.current = null;
  };

  const suppressClickAfterDrag = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // Re-anchor today's view when the active slot ticks over.
  useEffect(() => {
    if (!isToday) return;
    const t = window.setInterval(() => {
      const nextSlot = getCurrentSlot();
      setCurrentSlot((prev) => {
        if (prev === nextSlot) return prev;
        didAnchorRef.current = false;
        return nextSlot;
      });
    }, 30_000);
    return () => window.clearInterval(t);
  }, [isToday]);

  // Inline role picker state
  const [activeCell, setActiveCell] = useState<{ dealerId: string; timeSlot: string; dropUp: boolean; dropLeft: boolean; rect: { top: number; left: number; bottom: number; right: number; width: number; height: number } } | null>(null);
  useEffect(() => { setActiveCell(null); }, [date, breakCasinoId, isToday]);
  // HR comment dialog state (opens after A/S/SP/LT to capture a short note)
  const [commentFor, setCommentFor] = useState<{ dealerId: string; dealerName: string; kind: "Absent" | "Sick" | "Suspend" | "Late"; label: string } | null>(null);
  const [commentText, setCommentText] = useState("");
  // For Suspend: number of consecutive days (incl. today) to apply SP forward.
  const [suspendDays, setSuspendDays] = useState<number>(1);
  const upsertWarningComment = useUpsertWarningCommentByKey();
  const qc = useQueryClient();
  const { activeCasinoId } = useCasino();


  // Preserve first-match semantics during optimistic updates.
  const cells = useMemo(() => {
    const index = new Map<string, (typeof breaklist)[number]>();
    for (const row of breaklist) {
      const key = row.dealer_id + "/" + row.time_slot;
      if (!index.has(key)) index.set(key, row);
    }
    return index;
  }, [breaklist]);
  const getCellData = (dealerId: string, timeSlot: string) =>
    breaklist.find(b => b.dealer_id === dealerId && b.time_slot === timeSlot);

  const handleCellClick = (dealerId: string, timeSlot: string, e: React.MouseEvent<HTMLDivElement>) => {
    if (!isEditable) return;
    const cell = getCellData(dealerId, timeSlot);
    if (cell?.is_locked && !isManager) {
      toast.error("Locked — manager access required");
      return;
    }
    // Open dropdown upward when there is not enough space below; leftward when not enough on the right
    const rect = e.currentTarget.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceRight = window.innerWidth - rect.right;
    const dropUp = spaceBelow < 240;
    const dropLeft = spaceRight < 240;
    setActiveCell({
      dealerId,
      timeSlot,
      dropUp,
      dropLeft,
      rect: { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right, width: rect.width, height: rect.height },
    });
    // Force-refresh breaklist for this casino so the popup's "available tables"
    // list reflects rows added by other operators since the page last refetched.
    // Without this, off-screen assignments (e.g. Wilfred on AR1 at 20:00) may not
    // be in cache, the popup would falsely offer AR1, and the DB trigger would
    // then reject the click with a "slot already taken" error.
    if (activeCasinoId) {
      qc.invalidateQueries({ queryKey: ["breaklist", activeCasinoId] });
    }
  };

  const openCommentDialog = (dealerId: string, kind: "Absent" | "Sick" | "Suspend" | "Late", label: string) => {
    const dealerName = activeDealers.find(d => d.id === dealerId)?.name || "Dealer";
    setCommentText("");
    setSuspendDays(1);
    setCommentFor({ dealerId, dealerName, kind, label });
  };

  // Add N days to an ISO yyyy-mm-dd, returning the same shape.
  const addDays = (iso: string, n: number) => {
    const d = new Date(iso + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  // Save HR comment for the current dialog and, when Suspend with N>1 days,
  // propagate SP attendance forward to the next (N-1) days.
  const handleCommentSave = () => {
    if (!commentFor) return;
    if (commentFor.kind === "Suspend" && suspendDays > 1) {
      for (let i = 1; i < suspendDays; i++) {
        const d = addDays(date, i);
        setAttendance.mutate({ dealer_id: commentFor.dealerId, date: d, value: "SP" });
        // Also persist the same HR note on each forward day so warnings stay aligned.
        if (commentText.trim()) {
          upsertWarningComment.mutate({ employee_id: commentFor.dealerId, business_date: d, comment: commentText });
        }
      }
      if (suspendDays > 1) {
        toast.success(`Suspend applied for ${suspendDays} days`);
      }
    }
    upsertWarningComment.mutate(
      { employee_id: commentFor.dealerId, business_date: date, comment: commentText },
      { onSuccess: () => setCommentFor(null) },
    );
  };

  const handleRoleSelect = (role: string, tableId?: string) => {
    if (!activeCell) return;

    // SP = Suspend: no breaklist cell, just sets attendance to "SP".
    // The dealer is then hidden from the grid (see absentDealerIds memo).
    // Triggers HR comment dialog so the operator can leave a short note.
    if (role === "SP") {
      const dealerId = activeCell.dealerId;
      setAttendance.mutate({ dealer_id: dealerId, date, value: "SP" });
      toast.success("Marked Suspend — dealer hidden from grid");
      setActiveCell(null);
      openCommentDialog(dealerId, "Suspend", "SP");
      return;
    }

    // LT = Late: marks a single slot as Late and recomputes attendance.
    // Each LT slot = 20 min late. Worked hours = max(0, 9 - ceil(LTcount * 20 / 60)).
    if (role === "LT") {
      const dealerId = activeCell.dealerId;
      setCell.mutate({
        date,
        dealer_id: dealerId,
        time_slot: activeCell.timeSlot,
        role: "LT",
        table_id: null,
      });
      // Recompute LT count INCLUDING this new cell (in case it didn't exist before)
      const existingLT = breaklist.filter(
        (b: any) => b.dealer_id === dealerId && b.role === "LT"
      );
      const alreadyHadThisSlot = existingLT.some((b: any) => b.time_slot === activeCell.timeSlot);
      const ltCount = existingLT.length + (alreadyHadThisSlot ? 0 : 1);
      const lateMinutes = ltCount * 20;
      const lateHours = Math.ceil(lateMinutes / 60);
      const workedH = Math.max(0, 9 - lateHours);
      const attValue = workedH > 0 ? `${workedH}L` : "L";
      setAttendance.mutate({ dealer_id: dealerId, date, value: attValue });
      toast.success(`Late: ${ltCount} slot${ltCount === 1 ? "" : "s"} (~${lateHours}h), shift = ${workedH}h`);
      setActiveCell(null);
      // Open comment dialog only on the FIRST LT mark of the day (no prior LT cells).
      if (existingLT.length === 0) openCommentDialog(dealerId, "Late", "LT");
      return;
    }


    // S = Sick: fill all slots from current one until end of shift with S.
    // No table assignment, no per-table conflict checks (S overrides everything for this dealer).
    if (role === "S") {
      const startIdx = TIME_SLOTS.indexOf(activeCell.timeSlot);
      if (startIdx === -1) {
        setActiveCell(null);
        return;
      }
      // Only fill EMPTY slots from current onwards; existing assignments are preserved.
      const occupied = new Set(
        breaklist
          .filter((b: any) => b.dealer_id === activeCell.dealerId && !isClearedBreaklistCell(b))
          .map((b: any) => b.time_slot as string)
      );
      const slotsToFill = TIME_SLOTS.slice(startIdx).filter(s => !occupied.has(s));
      if (slotsToFill.length === 0) {
        toast.info("No empty slots ahead to mark Sick");
        setActiveCell(null);
        return;
      }
      slotsToFill.forEach(slot => {
        setCell.mutate({
          date,
          dealer_id: activeCell.dealerId,
          time_slot: slot,
          role: "S",
          table_id: null,
        });
      });
      // Hours worked BEFORE this Sick click = from the START OF SHIFT to the
      // click slot, rounded UP to whole hours. Each slot = 20 minutes.
      //   M (Morning/Mid) — shift starts at 18:00 (first slot, index 0).
      //   N (Night)        — shift starts at 21:00.
      //   E (Extra)        — falls back to the dealer's first occupied slot.
      const dealerShift = rotaDealers.find(rd => rd.dealerId === activeCell.dealerId)?.shift;
      let shiftStartIdx = 0; // default = 18:00 (first slot)
      if (dealerShift === "N") {
        const nIdx = TIME_SLOTS.indexOf("21:00");
        shiftStartIdx = nIdx >= 0 ? nIdx : 0;
      } else if (dealerShift === "SW") {
        const swIdx = TIME_SLOTS.indexOf("19:00");
        shiftStartIdx = swIdx >= 0 ? swIdx : 0;
      } else if (isExtraShift(dealerShift)) {
        const occupiedIdx = breaklist
          .filter((b: any) => b.dealer_id === activeCell.dealerId && b.role !== "S")
          .map((b: any) => TIME_SLOTS.indexOf(b.time_slot as string))
          .filter((i: number) => i >= 0);
        shiftStartIdx = occupiedIdx.length > 0 ? Math.min(...occupiedIdx) : 0;
      }
      let hoursWorked = 0;
      const slotsWorked = startIdx - shiftStartIdx;
      if (slotsWorked > 0) hoursWorked = Math.ceil((slotsWorked * 20) / 60);
      // Store as "{H}S" to encode "worked H hours, then went sick".
      // If 0 hours, store plain "S".
      const attValue = hoursWorked > 0 ? `${hoursWorked}S` : "S";
      setAttendance.mutate({ dealer_id: activeCell.dealerId, date, value: attValue });
      toast.success(`Marked Sick: ${hoursWorked}h worked (shift ${dealerShift || "?"}), ${slotsToFill.length} slots ahead`);

      const sickDealerId = activeCell.dealerId;
      setActiveCell(null);
      openCommentDialog(sickDealerId, "Sick", "S");
      return;
    }


    // Per-table role exclusivity:
    //   - Dealer slot   (P / BJ / AR)
    //   - Inspector slot (Pi / BJi / ARi)
    //   - Croupier slot  (ARc, roulette only)
    // BR is manual — never auto-filled. Block conflicts with an error.
    const slot = roleSlot(role);
    if (tableId && slot) {
      const conflict = breaklist.find((b: any) => {
        if (b.time_slot !== activeCell.timeSlot) return false;
        if (b.table_id !== tableId) return false;
        if (b.dealer_id === activeCell.dealerId) return false;
        return roleSlot(b.role) === slot;
      });
      if (conflict) {
        const occupant = activeDealers.find(d => d.id === conflict.dealer_id)?.name || "another dealer";
        const table = openTables.find(t => t.id === tableId);
        const tableName = fmtTableName(table?.name) || "this table";
        toast.error(`${tableName} ${slot} already taken by ${occupant} at ${activeCell.timeSlot}`);
        return;
      }
    }

    setCell.mutate({
      date,
      dealer_id: activeCell.dealerId,
      time_slot: activeCell.timeSlot,
      role,
      table_id: tableId || null,
    });
    setActiveCell(null);
  };

  const handleClearCell = () => {
    if (!activeCell) return;
    const cell = getCellData(activeCell.dealerId, activeCell.timeSlot);
    if (!cell) {
      setActiveCell(null);
      return;
    }
    if (cell.is_locked && !isManager) {
      toast.error("Locked — manager access required");
      setActiveCell(null);
      return;
    }
    clearCell.mutate({
      id: cell.id,
      dealer_id: activeCell.dealerId,
      time_slot: activeCell.timeSlot,
      date,
    });
    setActiveCell(null);
  };

  const handleToggleCellLock = (dealerId: string, timeSlot: string) => {
    const cell = getCellData(dealerId, timeSlot);
    if (!cell) return;
    lockCell.mutate({ id: cell.id, lock: !cell.is_locked });
  };

  const getLockedCount = (dealerId: string) =>
    breaklist.filter(b => b.dealer_id === dealerId && b.is_locked && !isClearedBreaklistCell(b)).length;

  const roleSuffix: Record<string, string> = {
    ARi: "i", ARc: "c", AR1i: "i", AR1c: "c",
    Pi: "i", BJi: "i",
  };

  // Manual entry only — no bulk auto-fill. BR/SRT/CLS/TR are entered per cell via the role picker.

  return (
    <>
      <div className="relative">
        <div
          ref={scrollRef}
          onScroll={handleGridScroll}
          onWheelCapture={markUserScrollIntent}
          onTouchStartCapture={markUserScrollIntent}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onClickCapture={suppressClickAfterDrag}
          className="cms-panel overflow-auto select-none touch-none overscroll-contain"
          style={{ zoom: `${zoom}%`, WebkitOverflowScrolling: "touch" } as React.CSSProperties}
        >
        <div className="min-w-[1400px]">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className="text-center text-[9px] font-medium text-muted-foreground uppercase px-1 py-2 min-w-[26px] sticky left-0 bg-card z-10">
                  #
                </th>
                <th
                  onClick={() => setSortBy("category")}
                  className={`text-center text-[9px] font-medium uppercase px-1 py-2 min-w-[34px] whitespace-nowrap sticky left-[26px] bg-card z-10 cursor-pointer hover:text-foreground select-none ${sortBy === "category" ? "text-foreground" : "text-muted-foreground"}`}
                  title="Sort by Category"
                >
                  <span className="inline-flex items-center justify-center gap-0.5">C{sortArrow("category", "text-[8px]")}</span>
                </th>
                <th
                  onClick={() => setSortBy("name")}
                  className={`text-left text-xs font-medium uppercase px-3 py-2 sticky left-[60px] bg-card z-10 min-w-[120px] whitespace-nowrap cursor-pointer hover:text-foreground select-none ${sortBy === "name" ? "text-foreground" : "text-muted-foreground"}`}
                  title="Sort by Name"
                >
                  Name {sortArrow("name", "text-[10px]")}
                </th>
                <th
                  onClick={() => setSortBy("shift")}
                  className={`text-center text-[9px] font-medium uppercase px-1 py-2 min-w-[34px] whitespace-nowrap sticky left-[180px] bg-card z-10 cursor-pointer hover:text-foreground select-none shadow-[inset_-1px_0_0_hsl(var(--border))] ${sortBy === "shift" ? "text-foreground" : "text-muted-foreground"}`}
                  title="Sort by Shift"
                >
                  <span className="inline-flex items-center justify-center gap-0.5">S{sortArrow("shift", "text-[8px]")}</span>
                </th>
                {visibleSlots.map(slot => {
                  const isActive = isToday && slot === currentSlot;
                  const isHourStart = slot.endsWith(":00");
                  return (
                    <th
                      key={slot}
                      data-slot={slot}
                      className={`text-center text-[9px] font-mono px-0.5 py-2 min-w-[52px] ${
                        isActive ? "bg-primary text-primary-foreground font-bold border-x-2 border-primary" : "text-muted-foreground"
                      } ${isHourStart && !isActive ? "border-l-2 border-foreground/25" : ""}`}
                    >
                      {slot}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {breaklistDealers.map((dealer, idx) => {
                const lockedCount = getLockedCount(dealer.id);
                const shift = getDealerShift(dealer.id);
                return (
                  <tr key={dealer.id} className={`border-b border-border last:border-0 ${idx % 2 === 1 ? "bg-muted/10" : ""}`}>
                    {(() => { const stickyBg = idx % 2 === 1 ? "bg-muted" : "bg-card"; return (<>
                    <td className={`text-center py-1 sticky left-0 z-10 text-[10px] font-mono font-bold text-muted-foreground ${stickyBg}`}>
                      {idx + 1}
                    </td>
                    <td className={`text-center py-1 sticky left-[26px] z-10 ${stickyBg}`}>
                      <span className={`inline-flex items-center justify-center w-5 h-5 rounded text-[9px] font-mono font-bold ${CATEGORY_COLORS[dealer.category] || "text-muted-foreground"}`}>
                        {CATEGORY_LABELS[dealer.category] || "?"}
                      </span>
                    </td>
                    <td className={`px-3 py-1 text-xs font-medium text-card-foreground sticky left-[60px] z-10 ${stickyBg}`}>
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5">
                          {employeePhotoSource(dealer.id,dealer.photo_url) && <span className="inline-flex shrink-0 print:hidden">
                            <EmployeePhotoPreview employeeId={dealer.id} name={dealer.name} photoUrl={dealer.photo_url}>
                              <SignedImage src={dealer.photo_url} bucket="employee-photos" alt={dealer.name}
                                className="w-5 h-5 rounded-full object-cover"/>
                            </EmployeePhotoPreview>
                          </span>}
                          <span title={dealer.name} aria-label={dealer.name} className="whitespace-nowrap">{visibleNames.get(dealer.id)}</span>
                        </span>
                        {lockedCount > 0 && (
                          <span className="text-[9px] text-yellow-600 dark:text-yellow-400 flex items-center gap-0.5">
                            <LockKeyhole className="w-2.5 h-2.5" />{lockedCount}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className={`text-center py-1 sticky left-[180px] z-10 shadow-[inset_-1px_0_0_hsl(var(--border))] ${stickyBg}`}>
                      {shift && (
                         <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold ${
                          shift === "M" ? "bg-teal-100 text-teal-800 dark:bg-teal-500/25 dark:text-teal-300" : shift === "SW" ? "bg-violet-100 text-violet-700 dark:bg-violet-500/25 dark:text-violet-200" : shift === "N" ? "bg-sky-100 text-sky-700 dark:bg-sky-500/25 dark:text-sky-300" : "bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-500/25 dark:text-fuchsia-200"
                        }`}>{shift}</span>

                      )}
                    </td>
                    </>); })()}
                    {visibleSlots.map(slot => {
                      const cell = cells.get(dealer.id + "/" + slot);
                      const isCleared = cell?.role === "CLR";
                      const table = cell?.table_id ? assignableTables.find(t => t.id === cell.table_id) : null;
                      const tableName = fmtTableName(table?.name) ?? null;
                      const displayLabel = cell && !isCleared
                        ? tableName
                          ? `${tableName}${roleSuffix[cell.role] || ""}`
                          : cell.role
                        : "·";
                      const isActiveCell = activeCell?.dealerId === dealer.id && activeCell?.timeSlot === slot;
                      const isCurrentCol = isToday && slot === currentSlot;
                      const isHourStart = slot.endsWith(":00");
                      return (
                        <td key={slot} className={`px-0.5 py-0.5 text-center relative group ${isCurrentCol ? "bg-primary/15 border-x-2 border-primary" : isHourStart ? "border-l-2 border-foreground/25" : ""}`}>
                          <div
                            onClick={(e) => isEditable && handleCellClick(dealer.id, slot, e)}
                            className={`w-full h-7 rounded text-[13px] font-mono font-extrabold relative transition-colors cursor-pointer flex items-center justify-center ${
                              cell && !isCleared
                                ? cell.table_id && tableColorIndex.has(cell.table_id)
                                  ? getTableCellClasses(cell.table_id, tableColorIndex.get(cell.table_id)!, cell.role)
                                  : ROLE_COLORS[cell.role] || "bg-muted text-muted-foreground"
                                : isEditable ? "bg-transparent hover:bg-muted/50 text-transparent hover:text-muted-foreground" : "bg-transparent text-transparent"
                            } ${cell?.is_locked ? "ring-1 ring-yellow-500/40" : ""} ${isActiveCell ? "ring-2 ring-primary" : ""} ${!isEditable ? "cursor-default" : ""}`}
                            title={tableName ? `${cell?.role} @ ${tableName}` : cell?.role}
                          >
                            {displayLabel}
                            {cell?.is_locked && !isCleared && <Lock className="w-2 h-2 absolute top-0.5 right-0.5 text-yellow-600 dark:text-yellow-400" />}
                          </div>
                          {/* Per-cell lock toggle for managers */}
                          {isEditable && isManager && cell && !isActiveCell && (
                            <button
                              onClick={(e) => { e.stopPropagation(); handleToggleCellLock(dealer.id, slot); }}
                              className="absolute bottom-0.5 right-0.5 p-0.5 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-yellow-600 dark:hover:text-yellow-400 transition-opacity z-10"
                              title={cell.is_locked ? "Unlock cell" : "Lock cell"}
                            >
                              {cell.is_locked ? <Unlock className="w-2.5 h-2.5" /> : <Lock className="w-2.5 h-2.5" />}
                            </button>
                          )}
                          {/* Inline role picker is rendered via portal below to
                              escape the table's overflow:auto clipping. */}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      </div>

      {/* Role picker — portal-rendered so it overflows the scrollable table.
          Positioned with `fixed` against the clicked cell's viewport rect. */}
      {isEditable && activeCell && createPortal(
        (() => {
          const { rect, dropUp, dropLeft } = activeCell;
          // The grid is wrapped in a `zoom: N%` container, but the portal renders
          // at document.body so it loses that scaling. Mirror the zoom factor with
          // a CSS transform so the picker visually matches the grid cells.
          const z = (zoom || 100) / 100;
          const style: React.CSSProperties = dropUp
            ? { position: "fixed", bottom: window.innerHeight - rect.top + 4, zIndex: 60 }
            : { position: "fixed", top: rect.bottom + 4, zIndex: 60 };
          if (dropLeft) style.right = window.innerWidth - rect.right;
          else style.left = rect.left;
          if (z !== 1) {
            style.transform = `scale(${z})`;
            style.transformOrigin = `${dropLeft ? "right" : "left"} ${dropUp ? "bottom" : "top"}`;
          }
          return (
            <div
              style={style}
              className="bg-popover border border-border rounded-md shadow-lg p-1 min-w-[100px]"
              onMouseLeave={() => setActiveCell(null)}
            >
              <div className="flex flex-wrap gap-0.5 mb-1">
                <button onClick={() => handleRoleSelect("BR")}
                  title="Break"
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${ROLE_COLORS["BR"] || "bg-muted text-muted-foreground"} hover:opacity-80`}>
                  BR
                </button>
                <button onClick={() => handleRoleSelect("TR")}
                  title="Training"
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${ROLE_COLORS["TR"] || "bg-muted text-muted-foreground"} hover:opacity-80`}>
                  TR
                </button>
                <button onClick={() => handleRoleSelect("SRT")}
                  title="Sorting"
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${ROLE_COLORS["SRT"] || "bg-muted text-muted-foreground"} hover:opacity-80`}>
                  SRT
                </button>
                <button onClick={() => handleRoleSelect("CLS")}
                  title="Closing"
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${ROLE_COLORS["CLS"] || "bg-muted text-muted-foreground"} hover:opacity-80`}>
                  CLS
                </button>
                <button onClick={() => handleRoleSelect("S")}
                  title="Sick — fills all remaining slots until shift end"
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${ROLE_COLORS["S"] || "bg-muted text-muted-foreground"} hover:opacity-80`}>
                  S
                </button>
                <button onClick={() => handleRoleSelect("SP")}
                  title="Suspend — hides dealer from grid for the day"
                  className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors bg-red-500/20 text-red-600 dark:text-red-300 ring-1 ring-red-500/40 hover:opacity-80">
                  SP
                </button>
                <button onClick={() => handleRoleSelect("LT")}
                  title="Late — each slot deducts 20 min from shift"
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${ROLE_COLORS["LT"] || "bg-muted text-muted-foreground"} hover:opacity-80`}>
                  LT
                </button>
                <button onClick={() => handleClearCell()}
                  title="Clear cell"
                  className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors bg-destructive/20 text-destructive ring-1 ring-destructive/40 hover:opacity-80">
                  Clear
                </button>
              </div>
              {openTables.length > 0 && (
                <div className="border-t border-border pt-1 space-y-0.5">
                  <p className="text-[8px] text-muted-foreground uppercase px-1">Assign to table</p>
                  {openTables.map(t => {
                    const configuredRoles = getRolesForTable(t.name, t.game);
                    const roles = configuredRoles.length ? configuredRoles : ["P", "Pi"];
                    const rSuffix: Record<string, string> = {
                      ARi: "i", ARc: "c", AR1i: "i", AR1c: "c",
                      Pi: "i", BJi: "i",
                    };
                    const takenSlots = new Set(
                      breaklist
                        .filter((b: any) =>
                          b.table_id === t.id &&
                          b.time_slot === activeCell!.timeSlot &&
                          b.dealer_id !== activeCell!.dealerId,
                        )
                        .map((b: any) => roleSlot(b.role))
                        .filter(Boolean),
                    );
                    const availableRoles = roles.filter(r => {
                      const s = roleSlot(r);
                      return !s || !takenSlots.has(s);
                    });
                    if (availableRoles.length === 0) return null;
                    return (
                      <div key={t.id} className="flex items-center gap-0.5 px-1">
                        <span className="text-[9px] font-mono text-card-foreground min-w-[28px]">{fmtTableName(t.name)}</span>
                        {availableRoles.map(r => (
                          <button key={r} onClick={() => handleRoleSelect(r, t.id)}
                            className={`px-1 py-0.5 rounded text-[8px] font-mono font-bold ${getTableCellClasses(t.id, tableColorIndex.get(t.id) ?? 0, r)} hover:opacity-80`}>
                            {fmtTableName(t.name)}{rSuffix[r] || ""}
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })(),
        document.body,
      )}

      {/* HR comment dialog — opens after marking A / S / SP / LT so the
          operator can attach a short note that lands in staff_warnings. */}
      <Dialog open={!!commentFor} onOpenChange={(o) => { if (!o) setCommentFor(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center min-w-[24px] h-5 px-1 rounded text-[10px] font-mono font-bold bg-muted">{commentFor?.label}</span>
              <span>{commentFor?.dealerName}</span>
              <span className="text-muted-foreground text-sm font-normal">· {commentFor?.kind}</span>
            </DialogTitle>
          </DialogHeader>
          {commentFor?.kind === "Suspend" && (
            <div className="flex items-center gap-2 px-1">
              <label className="text-xs text-muted-foreground">Apply Suspend for</label>
              <input
                type="number"
                min={1}
                max={60}
                value={suspendDays}
                onChange={(e) => setSuspendDays(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                className="w-16 h-7 px-2 text-sm font-mono rounded border border-border bg-background"
              />
              <span className="text-xs text-muted-foreground">consecutive day(s), starting today</span>
            </div>
          )}
          <Textarea
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder="Short note for HR (optional)…"
            rows={4}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (!commentFor) return;
                handleCommentSave();
              }
            }}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCommentFor(null)}>Skip</Button>
            <Button
              disabled={upsertWarningComment.isPending}
              onClick={handleCommentSave}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>

  );
});

BreaklistGrid.displayName = "BreaklistGrid";

export default BreaklistGrid;
