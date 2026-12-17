export {eat} from "../../src/components/people/people-time-format";
export const PEOPLE_BUILD_ENABLED=true;
const foreign=window.actor.startsWith("foreign");
const site=foreign?"other-site":(window as Window & {fixtureSite:string}).fixtureSite;
const actor={casinoId:site,roles:[window.actor],user:{id:window.actor==="manager" ? (window as Window & {fixtureManager:string}).fixtureManager : window.actor}};
export const useAuth=()=>actor,useCasino=()=>({activeCasinoId:site,activeCasino:{name:"Synthetic",code:foreign?"SYN-OTHER":"ARU",id:site}}),
 useLicense=()=>({}),hasModule=()=>true,useMyModulePermissions=()=>({data:new Set(["incidents","disciplinary_cases","hr_warnings"])}),useMyEffectivePerms=()=>({data:["incidents","disciplinary_cases","hr_warnings"].map(module_key=>({module_key,can_view:true,can_write:true,day_horizon:"all"}))}),useModuleWrite=()=>true;
// Paged fixture for historical identifiers. This adapter never contacts a hosted database.
const historical=Array.from({length:292},(_,i)=>({
 id:i===291?(window as Window & {fixtureArchived:string}).fixtureArchived:"history-"+i,incident:"Archive observation "+(i+1),department:"game",dealer_name:"QA Dealer 1",
 inspector_name:"Sample",comments:"Demo note",photo_url:i===291?"2026-09-12/other.jpg":null,incident_date:"2026-12-14",incident_time:"17:00",
 created_at:i<289?"2026-12-14T19:00:00Z":"2026-12-16T19:00:00Z"
}));
const db={from:()=>db,select:()=>db,eq:()=>db,lte:(_col:string,end:string)=>({
 order(){return this;},range:async(a:number,b:number)=>({data:historical.filter(r=>r.created_at<=end).slice(a,b+1)})
}),order:()=>db,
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
let candidateStage="New", candidateRevision=1;
export async function peopleRpc(name:string,args:unknown) {
 if(name==="cms_candidates") {
  const payload=args as {p_action:string;p_data:{application?:string;stage?:string;revision?:number}};
  const source={id:"cv-1",position:"Dealer",stage:candidateStage,received:"2026-12-16T07:00:00Z"};
  const candidate={id:"candidate-1",name:"Synthetic Candidate",review:true,ref:1,phone:"",jobs:[source]};
  if(payload.p_action==="enabled")return true;
  if(payload.p_action==="List")return {rows:[candidate],write:true,connected:true};
  if(payload.p_action==="Profile")return {...candidate,applications:[source],revision:candidateRevision};
  if(payload.p_action==="Application"&&payload.p_data.application===source.id&&payload.p_data.revision===candidateRevision) {
    candidateStage=payload.p_data.stage!;candidateRevision++;return {};
  }
  throw Error("Unexpected fixture candidate action");
 }
 if(/^(cms_attendance_review|cms_people_warning_register|cms_report_|cms_archive_|cms_cctv_|cms_case_|cms_people_capabilities)/.test(name))return window.labRPC(name,args);
 return [];
}
declare global { interface Window {
 actor:string; labRPC:(name:string,args:unknown)=>Promise<unknown>;
 labPhoto:(bucket:string,path:string)=>Promise<string|null>;
 labRows:(start:number,end:number,ids:string[]|null)=>Promise<unknown[]>;
} }

const journal=Array.from({length:9},(_,i)=>({
 id:"synthetic-"+i,casino_id:site,incident_date:"2026-12-16",incident_time:"1"+i+":30:00",
 cctv_observer:"Operator A",manager:"Manager B",department:"game",employees:null,
 table_name:"T"+(i+1),dealer_name:"Dealer "+(i+1),inspector_name:"Inspector "+(i+1),
 violation_type:"procedural",incident:"Table check "+(i+1),points:0,comments:"",outcome:""
}));
export const useIncidents=()=>({data:journal}),useCreateIncident=()=>({}),useUpdateIncidentFollowup=()=>({}),
 usePitRota=()=>({}),useDealers=()=>({}),useStaffMembers=()=>({}),useGamingTables=()=>({});

export const useStaffWarnings=(start:string,end:string)=>({
 data:(window as any).myIssues?.filter((r:any)=>r.business_date>=start&&r.business_date<=end)
  .map((r:any,i:number)=>({...r,comment:r.comment||"",employees:{full_name:"Test person "+(i+1),department:"Floor"}})),
 refetch:async()=>{}
});
export const useUpdateWarningComment=()=>({mutateAsync:async()=>{throw Error("Use the database-backed action")}})
