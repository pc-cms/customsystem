export {eat} from "../../src/components/people/people-time-format";
export const PEOPLE_BUILD_ENABLED=true;
const foreign=window.actor.startsWith("foreign");
const site=foreign?"other-site":"synthetic-casino";
const actor={casinoId:site,roles:[window.actor],user:{id:window.actor}};
export const useAuth=()=>actor,useCasino=()=>({activeCasino:{name:"Synthetic",code:foreign?"SYN-OTHER":"ARU",id:site}}),
 useLicense=()=>({}),hasModule=()=>true,useMyModulePermissions=()=>({}),useMyEffectivePerms=()=>({data:["incidents","disciplinary_cases"].map(module_key=>({module_key,can_view:true,can_write:true,day_horizon:"all"}))}),useModuleWrite=()=>true;
const db={from:()=>db,select:()=>db,eq:()=>db,lte:()=>db,gte:(k:string,v:string)=>{if(k!=="business_date"||v!=="2026-12-01")throw Error("Unexpected start");return db},lt:(k:string,v:string)=>{if(k!=="business_date"||v!=="2027-01-01")throw Error("Unexpected end");return db},order:()=>db,
 range:async(a:number,b:number)=>({data:await window.labRows(a,b,null)}),
 in:async(_:string,ids:string[])=>({data:await window.labRows(0,24,ids)}),
 storage:{from:(bucket:string)=>({
  download:async(path:string)=>{
   const bytes=await window.labPhoto(bucket,path);
   if(!bytes)return {error:"Forbidden"};
   return {data:new Blob([Uint8Array.from(atob(bytes),v=>v.charCodeAt(0))],{type:"image/png"})};
  },
  createSignedUrl:async(path:string)=>{
   const bytes=await window.labPhoto(bucket,path);
   return bytes?{data:{signedUrl:"data:image/png;base64,"+bytes}}:{error:"Forbidden"};
  }
 })}};
export const supabase=db;
export async function peopleRpc(name:string,args:unknown) {
 if(/^(cms_report_|cms_cctv_|cms_case_|cms_people_capabilities)/.test(name))return window.labRPC(name,args);
 return [];
}
declare global { interface Window {
 actor:string; labRPC:(name:string,args:unknown)=>Promise<unknown>;
 labPhoto:(bucket:string,path:string)=>Promise<string|null>;
 labRows:(start:number,end:number,ids:string[]|null)=>Promise<unknown[]>;
} }
