import {STAFF_ACTIONS,primaryStaffAction,personName, staffDepartment, type StaffBoard, type StaffPlan, type StaffRow, type StaffStatus} from "./staff-desk";

const eatDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Dar_es_Salaam", day: "numeric", month: "short", year: "numeric",
});
export const displayDay = (iso: string) => eatDate.format(new Date(iso + "T12:00:00+03:00"));
const collator = new Intl.Collator("en", {numeric: true, sensitivity: "base"});
export const byText = (a: string, b: string) => collator.compare(a, b) || a.localeCompare(b);
export const choices = (values: string[]) => Array.from(new Set(values.filter(Boolean))).sort(byText);
export const byStart = (a: StaffPlan, b: StaffPlan) =>
  (a.starts_at ? Date.parse(a.starts_at) : Infinity) - (b.starts_at ? Date.parse(b.starts_at) : Infinity)
  || byText(a.full_name, b.full_name) || byText(a.plan_key,b.plan_key);

export type SortKey = "status" | "in" | "out" | "shift" | "name" | "position" | "department" | "action";
export type Sort = {key: SortKey; reverse: boolean};
const rank: Record<StaffStatus, number> = {inside:0, away:1, expected:2, out:3, not_checked_in:4};

export function deskEntries(board: StaffBoard, rows: StaffRow[]) {
  const byPerson = new Map<string,StaffPlan[]>();
  for (const plan of board.plans) {
    const plans = byPerson.get(plan.employee_id) ?? [];
    plans.push(plan);
    byPerson.set(plan.employee_id, plans);
  }
  return rows.map(row => {
    const plans = (byPerson.get(row.person.id) ?? []).sort(byStart);
    const current = plans.find(p => p.plan_key === row.latest?.plan_key);
    const next = !row.presence ? row.plans[0] : undefined;
    // An unplanned attendance session must never inherit a rota slot on a time match.
    const plan = current ?? next ?? (!row.latest && !row.presence ? plans[0] : undefined);
    const entry = row.presence ? row.presence.effective_opened_at : row.latest?.check_in_at;
    const exit = row.latest?.state === "ended" ? row.latest.check_out_at : null;
    const name = personName(row.person.label);
    return {row, name, department:staffDepartment(row.person), plans, plan, next, entry, exit};
  });
}

export type DeskEntry = ReturnType<typeof deskEntries>[number];
export const deskCompare = ({key,reverse}: Sort) => (a:DeskEntry,b:DeskEntry) => {
  const value = (e:DeskEntry) => {
    if (key === "name") return e.name;
    if (key === "position") return e.row.person.position?.trim() || null;
    if (key === "department") return e.department.trim() || null;
    if (key === "action") return STAFF_ACTIONS[primaryStaffAction(e.row.presence?.state)];
    if (key === "status") return rank[e.row.status];
    if (key === "shift") return e.plan?.shift_code || null;
    const time = key === "in" ? e.entry : e.exit;
    return time ? Date.parse(time) : null;
  };
  const x = value(a), y = value(b);
  // Missing marks stay last, even in descending order.
  if ((x == null) !== (y == null)) return x == null ? 1 : -1;
  const result = typeof x === "number" && typeof y === "number" ? x-y : byText(String(x),String(y));
  return (reverse ? -result : result)
    || (key==="shift" && a.plan && b.plan ? byStart(a.plan,b.plan) : 0)
    || byText(a.department,b.department) || byText(a.name,b.name) || byText(a.row.person.id,b.row.person.id);
};

export function rotaGroups(plans:StaffPlan[],order:string,staff:Map<string,StaffRow>,
 key:"name"|"shift"|"start"|"status"|"position"|"department",reverse:boolean) {
 function value(p:StaffPlan) {
  if(key==="name")return p.full_name;
  if(key==="position")return staff.get(p.employee_id)?.person.position?.trim()||null;
  if(key==="department")return p.department.trim()||null;
  if(key==="shift")return p.shift_code||null;
  if(key==="start")return p.starts_at?Date.parse(p.starts_at):null;
  const row=staff.get(p.employee_id);
  return row?rank[row.status]:null;
 }
 function compare(a:StaffPlan,b:StaffPlan) {
  const x=value(a),y=value(b);
  if((x==null)!==(y==null))return x==null?1:-1;
  const delta=typeof x==="number"&&typeof y==="number"?x-y:byText(String(x),String(y));
  return delta*(reverse?-1:1)||byStart(a,b);
 }
  const grouped = order==="az" || order==="za";
  const groups = new Map<string,StaffPlan[]>();
  for (const plan of plans) {
    const key = grouped ? plan.department : "";
    const items = groups.get(key) ?? [];
    items.push(plan);
    groups.set(key,items);
  }
  return [...groups].sort(([a],[b])=>Number(!a)-Number(!b)||byText(a,b)*(order==="za"?-1:1)).map(([department,items])=>({
    department, items:items.sort(compare)
  }));
}
