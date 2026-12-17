export {eat} from "../../src/components/people/people-time-format";
export const PEOPLE_BUILD_ENABLED=true;
const site="synthetic-casino";
const actor={casinoId:site,roles:[window.actor],user:{id:window.actor}};
export const useAuth=()=>actor,useCasino=()=>({activeCasino:{name:"Synthetic",code:"ARU",id:site}}),
 useLicense=()=>({}),hasModule=()=>true,useMyModulePermissions=()=>({}),useMyEffectivePerms=()=>({data:["incidents","disciplinary_cases"].map(module_key=>({module_key,can_view:true,can_write:true,day_horizon:"all"}))}),useModuleWrite=()=>true;
const reports=Array.from({length:292},(_,i)=>({id:"archive-"+(i+1),incident:"Archive "+(i+1),
 incident_date:i>=289?"2026-12-16":"2026-12-14",incident_time:"01:05",department:"Pit",
 outcome:i>=289?"Outcome retained":null,photo_url:i===291?"synthetic.jpg":null}));
const db={from:()=>db,select:()=>db,eq:()=>db,lte:()=>db,order:()=>db,
 range:(a:number,b:number)=>({data:reports.slice(0,289).slice(a,b+1)}),
 in:(_:string,ids:string[])=>({data:reports.filter(r=>ids.includes(r.id))}),
 storage:{from:()=>({download:async()=>({data:new Blob([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),v=>v.charCodeAt(0))],{type:"image/png"})})})}};
export const supabase=db;
export async function peopleRpc(name:string,args:unknown) {
 if(name==="cms_report_archive_extras")return ["archive-290","archive-291","archive-292","archive-292"];
 if(/^(cms_report_|cms_cctv_|cms_case_|cms_people_capabilities)/.test(name))return window.labRPC(name,args);
 return [];
}
declare global { interface Window { actor:string; labRPC:(name:string,args:unknown)=>Promise<unknown> } }
