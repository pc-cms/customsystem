export {eat} from "../../src/components/people/people-time-format";
export const PEOPLE_BUILD_ENABLED=true;
const site="synthetic-casino";
const actor={casinoId:site,roles:[window.actor],user:{id:window.actor}};
export const useAuth=()=>actor,useCasino=()=>({activeCasino:{name:"Synthetic",code:"ARU",id:site}}),
 useLicense=()=>({}),hasModule=()=>true,useMyModulePermissions=()=>({}),useMyEffectivePerms=()=>({data:[]}),useModuleWrite=()=>true;
const db={from:()=>db,select:()=>db,eq:()=>db,lte:()=>db,order:()=>db,range:()=>({data:[]})};
export const supabase=db;
export async function peopleRpc(name:string,args:unknown) {
 if(/^(cms_report_|cms_cctv_|cms_case_|cms_people_capabilities)/.test(name))return window.labRPC(name,args);
 return [];
}
declare global { interface Window { actor:string; labRPC:(name:string,args:unknown)=>Promise<unknown> } }
