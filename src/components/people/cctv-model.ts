export const areas = { game: "Live Game", floor: "Floor", other: "Other" } as const;
export type Area = keyof typeof areas;
export type Person = {
  id: string;
  name: string;
  position: string;
  department: string;
  payrollStatus?: "active" | "inactive";
  breakTable?: string | null;
  breakRole?: string | null;
  present: boolean | null;
  number?: string | null;
  plans: { key: string; code: string; start?: string }[];
};
export type List = {
  staff: Person[];
  tables: string[];
  observer: string;
  managers: { id: string; label: string }[];
  types: { id: string; area: Area; label: string; active: boolean }[];
};
export type Report = {
  id: string;
  employee: string;
  name: string;
  department: string;
  duty: string;
  kind: string;
  type: string;
  area: Area;
  at: string;
  place: string | null;
  shift: string | null;
  state: string;
  manager: string | null;
  managerName: string | null;
  canReview: boolean;
  mine: boolean;
  author: boolean;
  version: string;
  facts: string | null;
  photo: string | null;
  matter: string | null;
  history: { at: string; action: string; reason: string | null }[] | null;
};
export const localNow = () => new Date(Date.now() + 10800000).toISOString().slice(0, 16);
export function business(at: string) {
  const stamp = Date.parse(at + "Z");
  return Number.isFinite(stamp) ? new Date(stamp - 7 * 3600000).toISOString().slice(0, 10) : "";
}
export const addDays = (date: string, n: number) =>
  new Date(Date.parse(date + "T00:00Z") + n * 86400000).toISOString().slice(0, 10);
export const canAct = (r: Report) => r.canReview && ["Logged", "To review", "Clarified"].includes(r.state);
export const needsReview = (r: Report) =>
  r.state === "To review" || r.state === "Clarified" || r.state === "Clarification requested";
export const ref = (id: string) => "#" + id.slice(0, 8).toUpperCase();
export const compare = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
export function tableCandidates(list:Person[],table:string,role:string) {
  if(!table)return list;
  return list.filter(p=>p.breakTable===table && !!p.breakRole && !p.breakRole.endsWith("c") &&
    (role==="Inspector" ? p.breakRole.endsWith("i") : !p.breakRole.endsWith("i")));
}
export function candidates(list: Person[], area: Area, allReportStaff = false) {
  return list
    .filter((p) => allReportStaff ||
      (p.payrollStatus !== "inactive" && (area === "other" || p.department === (area === "game" ? "Pit" : "Floor"))))
    .sort(
      (a, b) =>
        Number(!!b.present) - Number(!!a.present) ||
        Number(!!b.breakRole) - Number(!!a.breakRole) ||
        Number(!!b.plans.length) - Number(!!a.plans.length) ||
        compare(a.name, b.name) ||
        compare(a.id, b.id),
    );
}
export const staffLabel = (p: Person) =>
  [
    p.name,
    p.number,
    p.position,
    p.department,
    p.payrollStatus === "inactive" ? "Inactive" : p.payrollStatus === "active" ? "Active" : "",
    p.present ? "IN" : "",
    p.breakRole ? ["Break List",p.breakTable,p.breakRole].filter(Boolean).join(" ") : "",
    p.plans.map((x) => ["Rota", x.code, x.start].filter(Boolean).join(" ")).join(" / "),
  ]
    .filter(Boolean)
    .join(" · ");
export const category = (r: Report) => (r.area === "game" ? r.place || "Unknown table" : r.department);
export const metrics = ["Incident type", "Table / area", "Shift", "Department", "Repeat by employee"] as const;
export function summary(rows: Report[], metric: (typeof metrics)[number]) {
  const stats = new Map<
    string,
    { title: string; ids: Set<string>; cases: Set<string>; observations: Set<string>; pending: Set<string> }
  >();
  for (const r of rows) {
    const repeated = metric === "Repeat by employee";
    const title = repeated
      ? r.name + " · " + r.type
      : metric === "Shift"
        ? r.shift || "Unscheduled / unknown"
        : metric === "Department"
          ? r.department
          : metric === "Table / area"
            ? category(r)
            : r.type;
    const key = repeated ? JSON.stringify([r.employee, r.type]) : title;
    const item = stats.get(key) ?? {
      title,
      ids: new Set<string>(),
      cases: new Set<string>(),
      observations: new Set<string>(),
      pending: new Set<string>(),
    };
    item.ids.add(r.id);
    if (r.kind === "Observation") item.observations.add(r.id);
    if (needsReview(r)) item.pending.add(r.id);
    if (r.state === "Case linked") item.cases.add(r.id);
    stats.set(key, item);
  }
  return Array.from(stats, ([key, s]) => ({
    key,
    title: s.title,
    total: s.ids.size,
    observations: s.observations.size,
    pending: s.pending.size,
    linked: s.cases.size,
  }))
    .filter((s) => metric !== "Repeat by employee" || s.total > 1)
    .sort((a, b) => b.total - a.total || compare(a.title, b.title));
}
