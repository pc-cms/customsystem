// Only secondary sites with existing HR access may be used in the HR-only shell.
export function siteMode(operational: boolean, hr: boolean) {
  return operational ? "regular" : hr ? "hr" : "denied";
}

const hrModules = new Set(["staff_master", "employee_playlist", "staff_employees", "hr_warnings",
  "incidents", "disciplinary_cases"]);

export function hrSitePermissions<T extends {module_key:string; can_write:boolean}>(rows: T[]) {
  return rows.filter(row=>hrModules.has(row.module_key)).map(row=>
    ["incidents","employee_playlist"].includes(row.module_key) ? {...row, can_write:false} : row);
}
