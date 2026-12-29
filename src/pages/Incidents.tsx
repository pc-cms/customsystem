import { EvidenceAccess } from "@/components/people/ReportInbox";
import { useReportOptions, checkJournalUpload } from "@/components/people/report-options";
import {CctvWorkspace} from "@/components/people/CctvWorkspace";
import { UnifiedIncidents } from "@/components/people/UnifiedIncidents";
import {staffUiAtSite} from "@/components/hr/aruDirectory";
import {useCasino} from "@/lib/casino-context";
import { DisciplinaryCasesFeature } from "@/components/people/PeopleFeatures";
/**
 * Incidents — CCTV/Manager violation journal.
 * Arusha uses New report for Staff Master IDs. The standalone journal retains legacy entry.
 * Roles: super_admin, manager, surveillance can post; pit/finance read-only.
 *
 * Columns:
 *  - Date + Time are sticky to the left.
 *  - Tables come from breaklist (open gaming tables).
 *  - Dealer & Inspector share the same list (rota dealers + inspectors).
 *  - Staff list (Employee) = floor + office + security + pit bosses (for non-game departments).
 *  - Employee column is enabled only when department != "game".
 *  - Min column widths so inputs are comfortable (~100px+); page scrolls horizontally.
 */
import { useMemo, useRef, useState } from "react";
import { NumberInput } from "@/components/ui/number-input";
import { useSessionState } from "@/hooks/use-session-state";
import { ArrowDown, ArrowUp, ArrowUpDown, Camera, Check, ChevronLeft, ChevronRight, ImageIcon, Loader2, RotateCcw, Search, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { PageShell, PageSection } from "@/components/layout/PageShell";
import "@/components/people/cctv.css";
import { shiftRange, type DatePreset, presetRange } from "@/components/ui/date-range-presets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useIncidents, useCreateIncident, useUpdateIncidentFollowup, type IncidentInput, type Incident } from "@/hooks/use-incidents";
import { usePitRota, useDealers } from "@/hooks/use-dealers";
import { useStaffMembers } from "@/hooks/use-staff";
import { useGamingTables } from "@/hooks/use-tables";
import { supabase } from "@/integrations/supabase/client";
import { compressImage } from "@/lib/image-compress";
import { JournalPhoto, type DraftPhoto } from "@/components/people/DraftPhoto";
import { toast } from "sonner";

const DEPARTMENTS = ["game", "cash", "reception", "floor", "bar", "security", "pit"];

// Map incident department → staff_members.department values to filter Employee list.
const DEPT_STAFF_FILTER: Record<string, string[]> = {
  cash: ["cashier"],
  reception: ["reception"],
  floor: ["bartender", "hostess", "waiter", "cleaner", "it", "hr", "driver"],
  bar: ["bartender"],
  security: ["security"],
  pit: [], // pit bosses only — handled separately
};
const VIOLATION_TYPES = ["procedural", "financial", "disciplinary", "technical", "other"];

import { STANDING_MANAGERS } from "@/components/people/standing-managers";

// Standing CCTV observers — always selectable, independent of rota.
const STANDING_CCTV = ["Andrew", "Alex", "Vladimir", "Vitalii"];

const todayDate = () => new Date().toISOString().slice(0, 10);
const nowTime = () => new Date().toTimeString().slice(0, 5);

const emptyForm = (): IncidentInput => ({
  incident_date: todayDate(),
  incident_time: nowTime(),
  cctv_observer: "",
  manager: "",
  department: "game",
  employees: "",
  table_name: "",
  dealer_name: "",
  inspector_name: "",
  violation_type: "procedural",
  incident: "",
  outcome: "",
  points: 0,
  comments: "",
  photo_url: null,
});

const cellInput =
  "h-8 px-2 text-sm font-mono border-0 bg-background focus-visible:bg-background focus-visible:ring-1 rounded-sm w-full";

// Column widths — generous so inputs are readable. (≈ +25% vs original)
const COLS = {
  date: 140,
  time: 110,
  cctv: 110,
  manager: 110,
  dept: 90,
  table: 70,
  dealer: 120,
  inspector: 120,
  employee: 130,
  type: 120,
  incident: 320,
  outcome: 230,
  points: 64,
  comments: 280,
  photo: 70,
  save: 80,
};

const Incidents = () => {
  const {roles,user,casinoId}=useAuth();
  const {activeCasino}=useCasino();
  if (user && activeCasino && activeCasino.id !== casinoId &&
      roles.some(r => ["manager", "surveillance"].includes(r)) && !roles.includes("super_admin")) {
    return <p role="alert">Select an assigned branch to open Incidents.</p>;
  }
  if (user && casinoId && activeCasino?.id === casinoId && activeCasino.code === "ARU" &&
    roles.some(role => ["surveillance", "manager", "hr", "super_admin"].includes(role))) {
    return <UnifiedIncidents key={casinoId+user.id+roles.join(",")} site={casinoId} />;
  }
  const original=(embedded=false)=><IncidentJournal embedded={embedded} key={activeCasino?.code === "ARU" ? JSON.stringify([casinoId,user?.id,roles]) : undefined}/>;
  return user&&casinoId&&staffUiAtSite(activeCasino,casinoId)&&roles.some(r=>["manager","surveillance","super_admin"].includes(r))
    ? <CctvWorkspace key={casinoId+user.id+roles.join(",")} site={casinoId} legacy={original(true)} fallback={original(activeCasino?.code === "ARU")}/>
    : <>{user&&casinoId&&<EvidenceAccess key={casinoId+user.id} site={casinoId}/>}{original()}</>;
};
export const IncidentJournal = ({embedded}: {embedded: boolean}) => {
  const { roles, casinoId, user } = useAuth();
  const { activeCasino } = useCasino();
  const [pending, setPending] = useState<DraftPhoto>();
  const routing = useReportOptions(casinoId || "");
  const privateOnly = activeCasino?.code === "ARU" && (routing.isError || routing.isLoading || !!routing.data?.shared);
  const compact = embedded && activeCasino?.code === "ARU";
  const canPost = roles.some((r) => ["super_admin", "manager", "surveillance"].includes(r));
  // Managers / Shift Managers / Super Admin / Surveillance see the full history by default.
  // Operational roles (pit etc.) default to the current business day.
  const isPrivileged = roles.some((r) =>
    ["super_admin", "manager", "shift_manager", "surveillance", "finance_manager"].includes(r),
  );

  const [search, setSearch] = useSessionState<string>("search", "");
  const [form, setForm] = useState<IncidentInput>(emptyForm());
  const [uploading, setUploading] = useState(false);
  const [viewPhoto, setViewPhoto] = useState<{ src: string; draft?: DraftPhoto } | null>(null);
  // Journal view mode — "day" uses business-day window (D 11:00 → D+1 11:00 EAT).
  // Other presets (week/month/year/custom) use a plain calendar-date range.
  const initialPreset: DatePreset = isPrivileged ? "month" : "day";
  const [datePreset, setDatePreset] = useSessionState<DatePreset>("preset", initialPreset);
  const initialRange = presetRange(initialPreset);
  const [rangeFrom, setRangeFrom] = useSessionState<string>("from", initialRange.from);
  const [rangeTo, setRangeTo] = useSessionState<string>("to", initialRange.to);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: incidents = [], isLoading } = useIncidents(
    null,
    datePreset === "day" ? form.incident_date : null,
    datePreset === "day" ? null : { from: rangeFrom, to: rangeTo },
  );
  const createMut = useCreateIncident();

  const { data: rota = [] } = usePitRota(form.incident_date);
  const { data: allDealers = [] } = useDealers();
  const { data: gamingTables = [] } = useGamingTables();
  const { data: staffMembers = [] } = useStaffMembers();
  

  // All non-archived gaming tables. We don't filter by status — incidents
  // can be logged any time of day, including when tables are closed.
  const tableOptions = useMemo(
    () =>
      (gamingTables as any[])
        .filter((t) => !t.is_archived)
        .map((t) => t.name)
        .sort(),
    [gamingTables],
  );

  // Dealer / Inspector / Pit Boss lists — from the FULL employees roster,
  // independent of the day's rota. Incidents can involve any staff member.
  const rotaNames = useMemo(() => {
    const dealers = new Set<string>();
    const inspectors = new Set<string>();
    const pitBosses = new Set<string>();
    for (const d of allDealers as any[]) {
      if (d.is_active === false) continue;
      const name = d.name;
      if (!name) continue;
      if (d.is_pit_boss) pitBosses.add(name);
      else if (d.category === "I" || d.category === "inspector") inspectors.add(name);
      else dealers.add(name);
    }
    const dealerInspector = [...new Set([...dealers, ...inspectors])].sort();
    return {
      dealerInspector,
      managers: [...STANDING_MANAGERS].sort(),
      pitBosses: [...pitBosses].sort(),
    };
  }, [allDealers]);

  // Full staff list for "Employee" column, filtered by selected department.
  // Always from the full roster (not rota-bound).
  const staffOptions = useMemo(() => {
    const dept = form.department || "";
    if (dept === "game" || !dept) return [];
    const names = new Set<string>();
    if (dept === "pit") {
      for (const pb of rotaNames.pitBosses) names.add(pb);
      return [...names].sort();
    }
    const allowed = new Set(DEPT_STAFF_FILTER[dept] || []);
    if (allowed.size > 0) {
      for (const s of staffMembers as any[]) {
        if (s.is_active !== false && allowed.has(s.department)) names.add(s.name);
      }
    }
    return [...names].sort();
  }, [form.department, staffMembers, rotaNames.pitBosses]);

  const filtered = useMemo(() => {
    if (!search.trim()) return incidents;
    const q = search.toLowerCase();
    return incidents.filter((i) =>
      [
        i.dealer_name,
        i.inspector_name,
        i.manager,
        i.cctv_observer,
        i.violation_type,
        i.incident,
        i.outcome,
        i.comments,
        i.table_name,
        i.department,
        i.employees,
        i.incident_date,
      ].some((v) => (v || "").toLowerCase().includes(q)),
    );
  }, [incidents, search]);

  // Sorting -----------------------------------------------------------------
  type SortKey =
    | "datetime"
    | "cctv_observer"
    | "manager"
    | "department"
    | "table_name"
    | "dealer_name"
    | "inspector_name"
    | "employees"
    | "violation_type"
    | "incident" | "outcome" | "people" | "place" | "photo_url"
    | "points";
  const [sortKey, setSortKey] = useSessionState<SortKey>("sortKey", "datetime");
  const [sortDir, setSortDir] = useSessionState<"asc" | "desc">("sortDir", "desc");
  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else {
      setSortKey(k);
      setSortDir(k === "points" || k === "datetime" ? "desc" : "asc");
    }
  };

  const sorted = useMemo(() => {
    const arr = [...filtered];
    const dir = sortDir === "asc" ? 1 : -1;
    arr.sort((a: any, b: any) => {
      if (sortKey === "datetime") {
        const av = `${a.incident_date || ""} ${a.incident_time || ""}`;
        const bv = `${b.incident_date || ""} ${b.incident_time || ""}`;
        return av < bv ? -dir : av > bv ? dir : 0;
      }
      if (sortKey === "points") {
        return ((a.points || 0) - (b.points || 0)) * dir;
      }
      const value = (row: Incident) => {
        if(sortKey==="people") return [row.dealer_name,row.inspector_name,row.employees].filter(Boolean).join(" ");
        if(sortKey==="place") return row.table_name || row.department || "";
        if(sortKey==="photo_url") return row.photo_url ? "1" : "0";
        return String(row[sortKey] || "");
      };
      const av = value(a).toLowerCase();
      const bv = value(b).toLowerCase();
      return av < bv ? -dir : av > bv ? dir : 0;
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

  const totalPts = useMemo(() => filtered.reduce((s, i) => s + (i.points || 0), 0), [filtered]);

  const setF = <K extends keyof IncidentInput>(k: K, v: IncidentInput[K]) =>
    setForm((prev) => ({ ...prev, [k]: v }));

  const isGame = (form.department || "game") === "game";

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || (activeCasino?.code === "ARU" && (!user || !casinoId || activeCasino.id !== casinoId))) return;
    setUploading(true);
    try {
      if (activeCasino?.code === "ARU" && casinoId) await checkJournalUpload(casinoId);
      const compressed = await compressImage(file);
      URL.revokeObjectURL(compressed.thumbnailUrl);
      const path = `${new Date().toISOString().slice(0, 10)}/${Date.now()}.jpg`;
      const { error } = await supabase.storage
        .from("incident-photos")
        .upload(path, compressed.thumbnail, { contentType: "image/jpeg", upsert: false });
      if (error) throw error;
      const { data: { publicUrl } } = supabase.storage.from("incident-photos").getPublicUrl(path);
      if (user && casinoId && activeCasino?.code === "ARU" && activeCasino.id === casinoId) {
        setPending({ ref: publicUrl, site: casinoId, actor: user.id, image: compressed.thumbnail });
      }
      setF("photo_url", publicUrl);
      toast.success("Photo attached");
    } catch (err: any) {
      toast.error(err.message || "Upload failed");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async () => {
    if (!form.incident.trim()) {
      toast.error("Incident description is required");
      return;
    }
    try {
      await createMut.mutateAsync(form);
      toast.success("Incident logged");
      setPending(undefined);
      setForm(emptyForm());
    } catch (e: any) {
      toast.error(e.message || "Failed to log");
    }
  };

  // Sticky helpers for Date/Time columns. Solid muted band + inset divider
  // so columns stay visually fixed and opaque during horizontal scroll.
  const stickyDivider = "shadow-[inset_-2px_0_0_hsl(var(--border))]";
  const stickyHead = "sticky top-0 z-50 bg-muted";
  const stickyDateHead = "sticky left-0 top-0 z-[60] bg-muted overflow-hidden";
  const stickyTimeHead = "sticky top-0 z-[60] bg-muted overflow-hidden";
  const stickyDate = "sticky left-0 z-40 bg-muted overflow-hidden";
  const stickyTime = "sticky z-40 bg-muted overflow-hidden";
  const stickyTimeLeft = { left: COLS.date };

  // Horizontal scroll: a slim proxy scrollbar above the table so the user can
  // scroll right without reaching the bottom of a long list.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const topBarRef = useRef<HTMLDivElement | null>(null);
  const syncing = useRef(false);
  const syncFrom = (src: "top" | "body") => {
    if (syncing.current) return;
    const body = scrollRef.current;
    const top = topBarRef.current;
    if (!body || !top) return;
    syncing.current = true;
    if (src === "top") body.scrollLeft = top.scrollLeft;
    else top.scrollLeft = body.scrollLeft;
    requestAnimationFrame(() => { syncing.current = false; });
  };
  const onWheelHoriz = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.shiftKey) return;
    const body = scrollRef.current;
    if (!body) return;
    body.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    syncFrom("body");
  };


  const from = datePreset === "day" ? form.incident_date : rangeFrom;
  const to = datePreset === "day" ? form.incident_date : rangeTo;
  const changePeriod = (preset: DatePreset, range: {from: string; to: string}) => {
    setDatePreset(preset);
    if (preset === "day") setF("incident_date", range.from);
    else { setRangeFrom(range.from); setRangeTo(range.to); }
  };
  const shift = (delta: -1 | 1) => changePeriod(datePreset, shiftRange(datePreset, from, to, delta));
  const caption = (date: string) => new Date(date + "T12:00:00").toLocaleDateString("en-GB", {
    year: "numeric", month: datePreset === "year" ? undefined : "short",
    day: datePreset === "year" || datePreset === "month" ? undefined : "numeric",
  });
  return (
    <PageShell className="space-y-2">
      {!embedded && <h1 className="font-semibold">Incident journal</h1>}
      <div className="ct-journal-tools">
        <label className="ct-find">
          <Search size={16} />
          <input type="search" aria-label="Search journal" placeholder="Search report, staff or table"
            value={search} onChange={e=>setSearch(e.target.value)} />
        </label>
        <div className="ct-dates" role="group" aria-label="Journal dates">
          <select aria-label="Journal period" value={datePreset} onChange={e=>{
            const preset=e.target.value as DatePreset;
            changePeriod(preset, preset === "custom" ? {from,to} : presetRange(preset));
          }}>
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
            <option value="year">Year</option>
            <option value="custom">Custom</option>
          </select>
          <button aria-label="Previous period" onClick={()=>shift(-1)}><ChevronLeft size={16}/></button>
          {datePreset!=="custom" && <strong aria-live="polite">{caption(from)}{datePreset==="week" && " – "+caption(to)}</strong>}
          <button aria-label="Next period" onClick={()=>shift(1)}><ChevronRight size={16}/></button>
          {datePreset === "day" && from !== todayDate() && <button onClick={()=>setF("incident_date",todayDate())}>Today</button>}
        </div>
        {datePreset === "custom" && <div className="ct-custom">
          <input type="date" aria-label="From" value={from} max={to} onChange={e=>{if(e.target.value)setRangeFrom(e.target.value)}}/>
          <input type="date" aria-label="To" value={to} min={from} onChange={e=>{if(e.target.value)setRangeTo(e.target.value)}}/>
        </div>}
        {compact && <div className="ct-journal-order">
          <select aria-label="Sort journal" value={sortKey} onChange={e=>setSortKey(e.target.value as SortKey)}>
            <option value="datetime">Date · EAT</option><option value="place">Area</option>
            <option value="people">Staff</option><option value="incident">Report</option>
            <option value="outcome">Outcome</option><option value="photo_url">Photo</option>
          </select>
          <button onClick={()=>toggleSort(sortKey)} aria-label={sortDir==="asc"?"Sort descending":"Sort ascending"}>
            {sortDir==="asc"?<ArrowUp size={16}/>:<ArrowDown size={16}/>}
          </button>
        </div>}
        <span className="ct-totals">{filtered.length} entries · {totalPts} pts</span>
        <DisciplinaryCasesFeature embedded incidents={incidents} />
      </div>
      <PageSection card={false}>
        {/* Proxy horizontal scrollbar — always reachable at the top of the table */}
        <div
          hidden={compact}
          ref={topBarRef}
          onScroll={() => syncFrom("top")}
          className="overflow-x-auto overflow-y-hidden rounded-t-md border border-b-0 border-border bg-card"
        >
          <div style={{ minWidth: "2250px", height: 1 }} />
        </div>
        <div
          ref={scrollRef}
          onScroll={() => syncFrom("body")}
          onWheel={onWheelHoriz}
          className={compact ? "ct-journal-table" : "rounded-b-md border border-border overflow-auto bg-card max-h-[calc(100dvh-195px)]"}
        >
          <table className={compact ? "ct-flat" : "text-sm font-mono border-collapse"} style={compact ? undefined : { minWidth:"2250px" }}>
            {compact ? <thead>
              <tr>
                <SortableTh label="Date · EAT" sortKey="datetime" current={sortKey} dir={sortDir} onClick={toggleSort}/>
                <SortableTh label="Table / area" sortKey="place" current={sortKey} dir={sortDir} onClick={toggleSort}/>
                <SortableTh label="Staff mentioned" sortKey="people" current={sortKey} dir={sortDir} onClick={toggleSort}/>
                <SortableTh label="Report" sortKey="incident" current={sortKey} dir={sortDir} onClick={toggleSort}/>
                <SortableTh label="Outcome" sortKey="outcome" current={sortKey} dir={sortDir} onClick={toggleSort}/>
                <SortableTh label="Photo" sortKey="photo_url" current={sortKey} dir={sortDir} onClick={toggleSort}/>
              </tr>
            </thead> : <>

            <colgroup>
              <col style={{ width: COLS.date }} />
              <col style={{ width: COLS.time }} />
              <col style={{ width: COLS.cctv }} />
              <col style={{ width: COLS.manager }} />
              <col style={{ width: COLS.dept }} />
              <col style={{ width: COLS.table }} />
              <col style={{ width: COLS.dealer }} />
              <col style={{ width: COLS.inspector }} />
              <col style={{ width: COLS.employee }} />
              <col style={{ width: COLS.type }} />
              <col style={{ width: COLS.incident }} />
              <col style={{ width: COLS.outcome }} />
              <col style={{ width: COLS.points }} />
              <col style={{ width: COLS.comments }} />
              <col style={{ width: COLS.photo }} />
              {canPost && <col style={{ width: COLS.save }} />}
            </colgroup>
            <thead className="text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <SortableTh label="Date" sortKey="datetime" current={sortKey} dir={sortDir} onClick={toggleSort} className={`${stickyDateHead} ${stickyDivider}`} />
                <SortableTh label="Time" sortKey="datetime" current={sortKey} dir={sortDir} onClick={toggleSort} className={`${stickyTimeHead} ${stickyDivider}`} style={stickyTimeLeft} />
                <SortableTh label="CCTV" sortKey="cctv_observer" current={sortKey} dir={sortDir} onClick={toggleSort} className={stickyHead} />
                <SortableTh label="Manager" sortKey="manager" current={sortKey} dir={sortDir} onClick={toggleSort} className={stickyHead} />
                <SortableTh label="Dept" sortKey="department" current={sortKey} dir={sortDir} onClick={toggleSort} className={stickyHead} />
                <SortableTh label="Table" sortKey="table_name" current={sortKey} dir={sortDir} onClick={toggleSort} className={stickyHead} />
                <SortableTh label="Dealer" sortKey="dealer_name" current={sortKey} dir={sortDir} onClick={toggleSort} className={stickyHead} />
                <SortableTh label="Inspector" sortKey="inspector_name" current={sortKey} dir={sortDir} onClick={toggleSort} className={stickyHead} />
                <SortableTh label="Employee" sortKey="employees" current={sortKey} dir={sortDir} onClick={toggleSort} className={stickyHead} />
                <SortableTh label="Type" sortKey="violation_type" current={sortKey} dir={sortDir} onClick={toggleSort} className={stickyHead} />
                <th className={`px-3 py-2.5 text-left ${stickyHead}`}>Incident *</th>
                <th className={`px-3 py-2.5 text-left ${stickyHead}`}>Outcome</th>
                <SortableTh label="Pts" sortKey="points" current={sortKey} dir={sortDir} onClick={toggleSort} align="right" className={stickyHead} />
                <th className={`px-3 py-2.5 text-left ${stickyHead}`}>Comments</th>
                <th className={`px-3 py-2.5 text-center ${stickyHead}`}>Photo</th>
                {canPost && <th className={`px-3 py-2.5 text-center ${stickyHead}`}>Save</th>}
              </tr>

            </thead></>}
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={compact ? 6 : canPost ? 16 : 15} className="text-center py-8 text-muted-foreground">
                    Loading…
                  </td>
                </tr>
              ) : sorted.length === 0 ? (
                <tr>
                  <td colSpan={compact ? 6 : canPost ? 16 : 15} className="text-center py-8 text-muted-foreground">
                    {incidents.length === 0 ? "No incidents yet." : "No matches for the search."}
                  </td>
                </tr>
              ) : (
                sorted.map((i) => (
                  <IncidentRow
                    key={i.id}
                    incident={i}
                    compact={compact}
                    canEdit={canPost}
                    privateOnly={privateOnly}
                    onView={(src, draft) => setViewPhoto({ src, draft })}
                    stickyDate={stickyDate}
                    stickyTime={stickyTime}
                    stickyDivider={stickyDivider}
                    stickyTimeLeft={stickyTimeLeft}
                    cellInput={cellInput}
                    tableOptions={tableOptions}
                    dealerOptions={rotaNames.dealerInspector}
                    managerOptions={rotaNames.managers}
                    pitBosses={rotaNames.pitBosses}
                    staffMembers={staffMembers as any[]}
                  />
                ))
              )}

              {/* Draft row — inline entry, always at the bottom */}
              {canPost && !privateOnly && !compact && (
                <tr className="border-t-2 border-primary bg-muted hover:bg-muted">
                  <td className={`px-1 py-1 ${stickyDate} ${stickyDivider}`}>
                    <Input
                      type="date"
                      value={form.incident_date}
                      onChange={(e) => setF("incident_date", e.target.value)}
                      className={cellInput}
                    />
                  </td>
                  <td className={`px-1 py-1 ${stickyTime} ${stickyDivider}`} style={stickyTimeLeft}>
                    <Input
                      type="time"
                      value={form.incident_time}
                      onChange={(e) => setF("incident_time", e.target.value)}
                      className={cellInput}
                    />
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      list="incident-cctv"
                      value={form.cctv_observer || ""}
                      onChange={(e) => setF("cctv_observer", e.target.value)}
                      placeholder="…"
                      className={cellInput}
                    />
                    <datalist id="incident-cctv">
                      {STANDING_CCTV.map((n) => <option key={n} value={n} />)}
                    </datalist>
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      list="incident-managers"
                      value={form.manager || ""}
                      onChange={(e) => setF("manager", e.target.value)}
                      placeholder="…"
                      className={cellInput}
                    />
                    <datalist id="incident-managers">
                      {rotaNames.managers.map((n) => <option key={n} value={n} />)}
                    </datalist>
                  </td>
                  <td className="px-1 py-1">
                    <select
                      value={form.department || ""}
                      onChange={(e) => setF("department", e.target.value)}
                      className={`${cellInput} bg-background`}
                    >
                      {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      list="incident-tables"
                      value={form.table_name || ""}
                      onChange={(e) => setF("table_name", e.target.value)}
                      placeholder={isGame ? "…" : "—"}
                      className={cellInput}
                      disabled={!isGame}
                    />
                    <datalist id="incident-tables">
                      {tableOptions.map((n) => <option key={n} value={n} />)}
                    </datalist>
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      list="incident-dealers"
                      value={form.dealer_name || ""}
                      onChange={(e) => setF("dealer_name", e.target.value)}
                      placeholder={isGame ? "…" : "—"}
                      className={cellInput}
                      disabled={!isGame}
                    />
                    <datalist id="incident-dealers">
                      {rotaNames.dealerInspector.map((n) => <option key={n} value={n} />)}
                    </datalist>
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      list="incident-dealers"
                      value={form.inspector_name || ""}
                      onChange={(e) => setF("inspector_name", e.target.value)}
                      placeholder={isGame ? "…" : "—"}
                      className={cellInput}
                      disabled={!isGame}
                    />
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      list="incident-staff"
                      value={form.employees || ""}
                      onChange={(e) => setF("employees", e.target.value)}
                      placeholder={isGame ? "—" : "…"}
                      className={cellInput}
                      disabled={isGame}
                    />
                    <datalist id="incident-staff">
                      {staffOptions.map((n) => <option key={n} value={n} />)}
                    </datalist>
                  </td>
                  <td className="px-1 py-1">
                    <select
                      value={form.violation_type || ""}
                      onChange={(e) => setF("violation_type", e.target.value)}
                      className={`${cellInput} bg-background`}
                    >
                      {VIOLATION_TYPES.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      value={form.incident}
                      onChange={(e) => setF("incident", e.target.value)}
                      placeholder="describe…"
                      className={cellInput}
                    />
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      value={form.outcome || ""}
                      onChange={(e) => setF("outcome", e.target.value)}
                      placeholder="…"
                      className={cellInput}
                    />
                  </td>
                  <td className="px-1 py-1">
                    <NumberInput
                      min={0}
                      allowNegative={false}
                      value={form.points || 0}
                      onValueChange={(v) => setF("points", v ?? 0)}
                      className={`${cellInput} text-right`}
                    />
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      value={form.comments || ""}
                      onChange={(e) => setF("comments", e.target.value)}
                      placeholder="…"
                      className={cellInput}
                    />
                  </td>
                  <td className="px-1 py-1 text-center">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handlePhotoUpload}
                    />
                    {form.photo_url ? (
                      <div className="relative inline-block">
                        <JournalPhoto
                          src={form.photo_url}
                          draft={pending}
                          alt=""
                          className="h-7 w-7 object-cover rounded cursor-pointer"
                          onClick={() => form.photo_url && setViewPhoto({ src: form.photo_url, draft: pending })}
                        />
                        <button
                          type="button"
                          onClick={() => { setPending(undefined); setF("photo_url", null); }}
                          className="absolute -top-1 -right-1 bg-destructive text-destructive-foreground rounded-full w-3.5 h-3.5 flex items-center justify-center"
                        >
                          <X className="w-2 h-2" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploading}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-muted hover:bg-secondary text-muted-foreground"
                        title="Attach photo"
                      >
                        {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                      </button>
                    )}
                  </td>
                  <td className="px-1 py-1">
                    <div className="flex items-center justify-center gap-1">
                      <Button
                        size="sm"
                        onClick={handleSubmit}
                        disabled={createMut.isPending || !form.incident.trim()}
                        className="h-7 w-7 p-0"
                        title="Save"
                      >
                        {createMut.isPending ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => { setPending(undefined); setForm(emptyForm()); }}
                        className="h-7 w-7 p-0"
                        title="Reset"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </PageSection>

      <Dialog open={!!viewPhoto} onOpenChange={(o) => !o && setViewPhoto(null)}>
        <DialogContent aria-describedby={undefined} className="max-w-5xl p-0 bg-background border-border overflow-hidden">
          <DialogTitle className="sr-only">Incident photo</DialogTitle>
          {viewPhoto && (
            <JournalPhoto
              src={viewPhoto.src}
              draft={viewPhoto.draft}
              alt="Incident photo"
              className="w-full h-auto max-h-[90vh] object-contain bg-muted"
            />
          )}
        </DialogContent>
      </Dialog>
    </PageShell>
  );
};

export default Incidents;

// ─────────────────────────────────────────────────────────────────────────────
// Row renderer with inline edit for outcome / points / comments.
// Other fields are read-only (DB trigger blocks any other change).
// ─────────────────────────────────────────────────────────────────────────────
interface IncidentRowProps {
  compact: boolean;
  incident: Incident;
  canEdit: boolean;
  privateOnly: boolean;
  onView: (url: string, draft?: DraftPhoto) => void;
  stickyDate: string;
  stickyTime: string;
  stickyDivider: string;
  stickyTimeLeft: React.CSSProperties;
  cellInput: string;
  tableOptions: string[];
  dealerOptions: string[];
  managerOptions: string[];
  pitBosses: string[];
  staffMembers: any[];
}

const IncidentRow = ({
  incident: i,
  compact,
  canEdit,
  privateOnly,
  onView,
  stickyDate,
  stickyTime,
  stickyDivider,
  stickyTimeLeft,
  cellInput,
  tableOptions,
  dealerOptions,
  managerOptions,
  pitBosses,
  staffMembers,
}: IncidentRowProps) => {
  const updateMut = useUpdateIncidentFollowup();
  const { user, casinoId } = useAuth();
  const { activeCasino } = useCasino();
  const [pending, setPending] = useState<DraftPhoto>();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<any>({});
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const editFileRef = useRef<HTMLInputElement>(null);

  const startEdit = () => {
    setDraft({
      incident_date: i.incident_date,
      incident_time: (i.incident_time || "").slice(0, 5),
      cctv_observer: i.cctv_observer || "",
      manager: i.manager || "",
      department: i.department || "game",
      employees: i.employees || "",
      table_name: i.table_name || "",
      dealer_name: i.dealer_name || "",
      inspector_name: i.inspector_name || "",
      violation_type: i.violation_type || "procedural",
      incident: i.incident || "",
      outcome: i.outcome || "",
      points: i.points || 0,
      comments: i.comments || "",
      photo_url: i.photo_url,
    });
    setEditing(true);
  };

  const setD = (k: string, v: any) => setDraft((p: any) => ({ ...p, [k]: v }));
  const isGameDraft = (draft.department || "game") === "game";

  const staffOptions = useMemo(() => {
    const dept = draft.department || "";
    if (dept === "game" || !dept) return [];
    if (dept === "pit") return [...pitBosses].sort();
    const allowed = new Set(DEPT_STAFF_FILTER[dept] || []);
    if (allowed.size === 0) return [];
    return [...new Set(
      (staffMembers as any[])
        .filter((s) => s.is_active !== false && allowed.has(s.department))
        .map((s) => s.name)
    )].sort();
  }, [draft.department, staffMembers, pitBosses]);

  const handleEditPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || (activeCasino?.code === "ARU" && (!user || !casinoId || activeCasino.id !== casinoId || i.casino_id !== casinoId))) return;
    setUploadingPhoto(true);
    try {
      if (activeCasino?.code === "ARU" && casinoId) await checkJournalUpload(casinoId);
      const compressed = await compressImage(file);
      URL.revokeObjectURL(compressed.thumbnailUrl);
      const path = `${new Date().toISOString().slice(0, 10)}/${Date.now()}.jpg`;
      const { error } = await supabase.storage
        .from("incident-photos")
        .upload(path, compressed.thumbnail, { contentType: "image/jpeg", upsert: false });
      if (error) throw error;
      const { data: { publicUrl } } = supabase.storage.from("incident-photos").getPublicUrl(path);
      if (user && casinoId && activeCasino?.code === "ARU" && activeCasino.id === casinoId) {
        setPending({ ref: publicUrl, site: casinoId, actor: user.id, image: compressed.thumbnail });
      }
      setD("photo_url", publicUrl);
      toast.success("Photo replaced");
    } catch (err: any) {
      toast.error(err.message || "Upload failed");
    } finally {
      setUploadingPhoto(false);
      if (editFileRef.current) editFileRef.current.value = "";
    }
  };

  const save = async () => {
    if (!String(draft.incident || "").trim()) {
      toast.error("Incident description is required");
      return;
    }
    try {
      await updateMut.mutateAsync({
        id: i.id,
        patch: {
          incident_date: draft.incident_date,
          incident_time: draft.incident_time || i.incident_time,
          cctv_observer: draft.cctv_observer || null,
          manager: draft.manager || null,
          department: draft.department || null,
          employees: draft.employees || null,
          table_name: draft.table_name || null,
          dealer_name: draft.dealer_name || null,
          inspector_name: draft.inspector_name || null,
          violation_type: draft.violation_type || null,
          incident: draft.incident,
          outcome: draft.outcome || null,
          points: Number(draft.points) || 0,
          comments: draft.comments || null,
          photo_url: draft.photo_url,
        },
      });
      toast.success("Updated · audit logged");
      setPending(undefined);
      setEditing(false);
    } catch (e: any) {
      toast.error(e.message || "Update failed");
    }
  };

  const [expanded,setExpanded]=useState(false);
  const ro = (v: any) => v || "·";

  return (
    <>
    {compact && <tr className="ct-summary" data-expanded={expanded}>
      <td>{i.incident_date} <span>{i.incident_time?.slice(0,5)}</span></td>
      <td>{i.table_name || i.department || "—"}</td>
      <td>{[i.dealer_name,i.inspector_name,i.employees].filter(Boolean).join(" · ") || "—"}</td>
      <td>
        <button type="button" className="ct-expand" aria-expanded={expanded}
          disabled={editing} onClick={()=>setExpanded(!expanded)}>
          <ChevronRight size={15} aria-hidden="true"/>
          <span>{i.incident || "View report"}</span>
        </button>
      </td>
      <td data-empty={!i.outcome}>{i.outcome || "—"}</td>
      <td>{i.photo_url && <button title="View photo" onClick={()=>onView(i.photo_url!)}><ImageIcon size={16}/></button>}</td>
    </tr>}
    {(!compact || expanded) && <tr className={compact ? "ct-detail" : "border-t border-border hover:bg-secondary"}>
      <td data-field="Date" className={`px-1 py-1 whitespace-nowrap ${stickyDate} ${stickyDivider}`}>
        {editing ? (
          <Input type="date" value={draft.incident_date} onChange={(e) => setD("incident_date", e.target.value)} className={cellInput} />
        ) : i.incident_date}
      </td>
      <td data-field="Time · EAT" className={`px-1 py-1 whitespace-nowrap ${stickyTime} ${stickyDivider}`} style={stickyTimeLeft}>
        {editing ? (
          <Input type="time" value={draft.incident_time} onChange={(e) => setD("incident_time", e.target.value)} className={cellInput} />
        ) : i.incident_time?.slice(0, 5)}
      </td>
      <td data-field="CCTV" className="px-1 py-1">
        {editing ? (
          <>
            <Input list={`row-cctv-${i.id}`} value={draft.cctv_observer} onChange={(e) => setD("cctv_observer", e.target.value)} className={cellInput} />
            <datalist id={`row-cctv-${i.id}`}>{STANDING_CCTV.map((n) => <option key={n} value={n} />)}</datalist>
          </>
        ) : ro(i.cctv_observer)}
      </td>
      <td data-field="Manager" className="px-1 py-1">
        {editing ? (
          <>
            <Input list={`row-mgr-${i.id}`} value={draft.manager} onChange={(e) => setD("manager", e.target.value)} className={cellInput} />
            <datalist id={`row-mgr-${i.id}`}>{managerOptions.map((n) => <option key={n} value={n} />)}</datalist>
          </>
        ) : ro(i.manager)}
      </td>
      <td data-field="Department" className="px-1 py-1">
        {editing ? (
          <select value={draft.department || ""} onChange={(e) => setD("department", e.target.value)} className={`${cellInput} bg-background`}>
            {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        ) : ro(i.department)}
      </td>
      <td data-field="Table" className="px-1 py-1">
        {editing ? (
          <>
            <Input list={`row-tab-${i.id}`} value={draft.table_name} onChange={(e) => setD("table_name", e.target.value)} className={cellInput} disabled={!isGameDraft} />
            <datalist id={`row-tab-${i.id}`}>{tableOptions.map((n) => <option key={n} value={n} />)}</datalist>
          </>
        ) : ro(i.table_name)}
      </td>
      <td data-field="Dealer" className="px-1 py-1">
        {editing ? (
          <>
            <Input list={`row-dl-${i.id}`} value={draft.dealer_name} onChange={(e) => setD("dealer_name", e.target.value)} className={cellInput} disabled={!isGameDraft} />
            <datalist id={`row-dl-${i.id}`}>{dealerOptions.map((n) => <option key={n} value={n} />)}</datalist>
          </>
        ) : ro(i.dealer_name)}
      </td>
      <td data-field="Inspector" className="px-1 py-1">
        {editing ? (
          <Input list={`row-dl-${i.id}`} value={draft.inspector_name} onChange={(e) => setD("inspector_name", e.target.value)} className={cellInput} disabled={!isGameDraft} />
        ) : ro(i.inspector_name)}
      </td>
      <td data-field="Staff" className="px-1 py-1">
        {editing ? (
          <>
            <Input list={`row-st-${i.id}`} value={draft.employees} onChange={(e) => setD("employees", e.target.value)} className={cellInput} disabled={isGameDraft} />
            <datalist id={`row-st-${i.id}`}>{staffOptions.map((n) => <option key={n} value={n} />)}</datalist>
          </>
        ) : ro(i.employees)}
      </td>
      <td data-field="Type" className="px-1 py-1">
        {editing ? (
          <select value={draft.violation_type || ""} onChange={(e) => setD("violation_type", e.target.value)} className={`${cellInput} bg-background`}>
            {VIOLATION_TYPES.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        ) : i.violation_type ? <Badge variant="outline" className="text-xs">{i.violation_type}</Badge> : "·"}
      </td>
      <td data-field="Report" className="px-1 py-1 whitespace-normal break-words">
        {editing ? (
          <Input value={draft.incident} onChange={(e) => setD("incident", e.target.value)} className={cellInput} />
        ) : i.incident}
      </td>
      <td data-field="Outcome" className="px-1 py-1 whitespace-normal break-words">
        {editing ? (
          <Input value={draft.outcome} onChange={(e) => setD("outcome", e.target.value)} className={cellInput} />
        ) : ro(i.outcome)}
      </td>
      <td data-field="Points" className="px-1 py-1 text-right font-semibold">
        {editing ? (
          <NumberInput min={0} allowNegative={false} value={draft.points} onValueChange={(v) => setD("points", v ?? 0)} className={`${cellInput} text-right`} />
        ) : (i.points || 0)}
      </td>
      <td data-field="Comments" className="px-1 py-1 whitespace-normal break-words text-muted-foreground">
        {editing ? (
          <Input value={draft.comments} onChange={(e) => setD("comments", e.target.value)} className={cellInput} />
        ) : ro(i.comments)}
      </td>
      <td data-field="Photo" className="px-1 py-1 text-center">
        {!privateOnly && <input ref={editFileRef} type="file" accept="image/*" className="hidden" onChange={handleEditPhoto} />}
        {editing && !privateOnly ? (
          draft.photo_url ? (
            <div className="relative inline-block">
              <JournalPhoto src={draft.photo_url} draft={pending} alt="" className="h-7 w-7 object-cover rounded cursor-pointer" onClick={() => onView(draft.photo_url, pending)} />
              <button type="button" onClick={() => { setPending(undefined); setD("photo_url", null); }} className="absolute -top-1 -right-1 bg-destructive text-destructive-foreground rounded-full w-3.5 h-3.5 flex items-center justify-center" title="Remove photo">
                <X className="w-2 h-2" />
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => editFileRef.current?.click()} disabled={uploadingPhoto} className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-muted hover:bg-secondary text-muted-foreground" title="Attach photo">
              {uploadingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
            </button>
          )
        ) : i.photo_url ? (
          <button type="button" onClick={() => onView(i.photo_url!)} className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-primary text-primary-foreground hover:bg-primary" title="View photo">
            <ImageIcon className="w-3.5 h-3.5" />
          </button>
        ) : (
          <span className="text-muted-foreground">·</span>
        )}
      </td>

      {canEdit && (
        <td data-field="Action" className="px-1 py-1">
          <div className="flex items-center justify-center gap-1">
            {editing ? (
              <>
                <Button size="sm" onClick={save} disabled={updateMut.isPending} className="h-7 w-7 p-0" title="Save">
                  {updateMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => { setPending(undefined); setEditing(false); }} className="h-7 w-7 p-0" title="Cancel">
                  <X className="w-3.5 h-3.5" />
                </Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" onClick={startEdit} className="h-9 px-3 text-xs" title="Edit (audit-logged)">
                Edit
              </Button>
            )}
          </div>
        </td>
      )}
    </tr>}
    </>
  );
};


// ─────────────────────────────────────────────────────────────────────────────
// Sortable column header
// ─────────────────────────────────────────────────────────────────────────────
interface SortableThProps<K extends string> {
  label: string;
  sortKey: K;
  current: K;
  dir: "asc" | "desc";
  onClick: (k: K) => void;
  className?: string;
  style?: React.CSSProperties;
  align?: "left" | "right" | "center";
}
function SortableTh<K extends string>({
  label,
  sortKey,
  current,
  dir,
  onClick,
  className = "",
  style,
  align = "left",
}: SortableThProps<K>) {
  const active = current === sortKey;
  const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  const justify =
    align === "right" ? "justify-end" : align === "center" ? "justify-center" : "justify-start";
  return (
    <th aria-sort={active ? dir==="asc" ? "ascending" : "descending" : undefined} className={`px-3 py-2.5 text-${align} ${className}`} style={style}>
      <button
        type="button"
        onClick={() => onClick(sortKey)}
        className={`group inline-flex items-center gap-1 w-full ${justify} uppercase tracking-wide text-xs font-semibold ${active ? "text-foreground" : "text-muted-foreground hover:text-foreground"}`}
        title={`Sort by ${label}`}
      >
        <span>{label}</span>
        <Icon className={`w-3 h-3 ${active ? "opacity-100" : "opacity-40 group-hover:opacity-80"}`} />
      </button>
    </th>
  );
}
