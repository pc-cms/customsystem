export function isArushaDirectoryEnabled(site: {id:string;code?:string|null}|null|undefined, activeId:string|null|undefined, assigned:string|null|undefined, roles:readonly string[], userId?:string) {
  return !!userId && !!assigned && site?.code === "ARU" && site.id === activeId && activeId === assigned &&
    roles.some(role => ["hr","super_admin"].includes(role));
}
