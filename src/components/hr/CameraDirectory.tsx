import {useState} from "react";
import {Link,useSearchParams} from "react-router-dom";
import {CctvHistory} from "../people/CctvHistory";
import {localNow} from "../people/cctv-model";
import {useQuery} from "@tanstack/react-query";
import {useAuth} from "@/lib/auth-context";
import {peopleRpc} from "../people/people-api";
import {StaffPhoto} from "../people/StaffPhoto";
import {useListValue} from "./list-memory";

type Person={id:string;name:string;department:string;position:string;photo:string|null};
export function CameraDirectory({site}:{site:string}){
 const {user,roles}=useAuth();
 const [params]=useSearchParams();
 const [period,setPeriod]=useState(()=>localNow().slice(0,7));
 const [search,find]=useListValue("camera.query","");
 const [dept,choose]=useListValue("camera.dept","");
 const [sort,order]=useListValue<"name"|"department"|"position">("camera.order","name");
 const [desc,flip]=useListValue("camera.desc",false);
 const list=useQuery({queryKey:["camera-directory",site,user?.id,roles],enabled:!!user,gcTime:0,meta:{persist:false},retry:false,
   queryFn:()=>peopleRpc<Person[]>("cms_hr_cctv_directory",{p_casino:site})});
 if(list.isError)return <p role="alert">Directory unavailable. <button onClick={()=>void list.refetch()}>Retry</button></p>;
 if(!list.data)return <p role="status">Loading directory…</p>;
 if(params.has("profile")){
  const r=list.data.find(e=>e.id===params.get("profile"));
  if(!r||!user)return <p role="alert">Employee unavailable at this location.</p>;
  return <div className="hr-work">
    <div className="hr-tools"><StaffPhoto person={{id:r.id,label:r.name,photo_url:r.photo}}/>
    <h2>{r.name}</h2><span>{r.department} · {r.position}</span>
    <input className="ml-auto" type="month" aria-label="Reporting month" value={period}
      onChange={e=>{if(/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value))setPeriod(e.target.value)}}/></div>
    <h2>CCTV reports</h2>
    <CctvHistory key={r.id+period} actor={user.id} site={site} id={r.id} month={period}/>
  </div>;
 }
 const rows=list.data.filter(r=>(!dept||r.department===dept)&&(r.name+" "+r.position).toLowerCase().includes(search.trim().toLowerCase()))
  .sort((a,b)=>(desc?-1:1)*a[sort].localeCompare(b[sort]));
 return <div className="hr-work"><div className="hr-tools">
  <input type="search" aria-label="Search staff" placeholder="Search employee or position" value={search} onChange={e=>find(e.target.value)}/>
  <select aria-label="Department" value={dept} onChange={e=>choose(e.target.value)}>
    <option value="">All departments</option>{Array.from(new Set(list.data.map(r=>r.department))).sort().map(d=><option key={d}>{d}</option>)}
  </select><span className="ml-auto">{rows.length} employees</span></div>
  <div className="hr-scroll"><table aria-label="Employee directory"><thead><tr>
   {(["name","department","position"] as const).map(k=><th key={k} aria-sort={sort===k?desc?"descending":"ascending":"none"}>
    <button onClick={()=>{flip(sort===k&&!desc);order(k)}}>{k[0].toUpperCase()+k.slice(1)} {sort===k?desc?"↓":"↑":"↕"}</button></th>)}
  </tr></thead><tbody>{rows.map(r=><tr key={r.id}><td><div className="flex items-center gap-2"><StaffPhoto compact person={{id:r.id,label:r.name,photo_url:r.photo}}/><Link to={"/staff/playlist?profile="+r.id}>{r.name}</Link></div></td><td>{r.department}</td><td>{r.position}</td></tr>)}</tbody></table></div></div>
}
