// UI rollout only. RPCs, RLS, module permissions and feature flags stay authoritative.
type Site = {id:string;code?:string|null}|null|undefined;
const enabledSites = new Set(["ARU","MWZ","DOD","MBY"]);

export function staffUiAtSite(site:Site, assigned:string|null|undefined) {
  return !!assigned && site?.id===assigned && enabledSites.has(site.code??"");
}

export function isStaffDirectoryEnabled(site:Site, activeId:string|null|undefined, assigned:string|null|undefined, roles:readonly string[], userId?:string) {
  return !!userId && activeId===assigned && staffUiAtSite(site,assigned) &&
    roles.some(role => ["hr","super_admin","finance_manager"].includes(role));
}
