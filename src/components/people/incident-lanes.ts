export const incidentPaths = {
  cctv: "/incidents?cctv=CCTV",
  manager: "/incidents?cctv=Manager%20Inbox",
  hr: "/incidents?cctv=HR",
} as const;

export function defaultIncidentLane(roles: readonly string[]) {
  if (roles.includes("super_admin")) return "cctv";
  if (roles.includes("manager")) return "manager";
  if (roles.includes("hr")) return "hr";
  return "cctv";
}

export function incidentLane(params: URLSearchParams, roles: readonly string[]) {
  switch (params.get("cctv")) {
    case "CCTV": return "cctv";
    case "Manager Inbox":
    case "Queue": return "manager";
    case "HR": return "hr";
    case "Attendance": return "cctv";
    default:
      if (params.has("cctv")) return "cctv";
      if (params.has("report") || params.has("incident") || params.get("create") === "report") return "cctv";
      if (params.get("create") === "incident") return "manager";
      return defaultIncidentLane(roles);
  }
}
