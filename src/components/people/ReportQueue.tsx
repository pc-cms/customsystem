import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { peopleRpc } from "./people-api";
import { usePeopleCommand } from "./use-people-command";
import { ref } from "./cctv-model";

export type Observation = {
  id:string; at:string; facts:string; staff:string; type:string; area:string; table?:string;
  photo:boolean; author:string; manager:string; decision:null|"report_only"|"incident";
  incident:string|null; canDecide:boolean;
};

export function ReportQueue({rows,site,from,until,changed,expanded,show,incidentIds,openIncident}:{
  rows:Observation[];site:string;from:string;until:string;
  changed:(incident:string|null)=>void;
  incidentIds:ReadonlySet<string>; expanded:string; show:(id:string)=>void; openIncident:(id:string)=>void;
}) {
  const cmd=usePeopleCommand();
  const [confirm,setConfirm]=useState("");
  const [photo,preview]=useState("");
  const image=useQuery({
    queryKey:["report-image",site,photo], enabled:!!photo, staleTime:0,gcTime:0,meta:{persist:false},retry:false,
    queryFn:()=>peopleRpc<string>("cms_observations",{p_casino:site,p_from:from,p_until:until,p_pending:false,p_image:photo}),
  });
  async function decide(id:string,choice:"report_only"|"incident") {
    const result=await cmd.command<{incident:string|null}>("cms_observation_decide",{
      p_casino:site,p_report:id,p_choice:choice,
    });
    if(result){show("");preview("");setConfirm("");changed(result.incident);}
  }
  return <section aria-label="Reports">
    {rows.length>0 && <strong>Reports · {rows.length}</strong>}
    {cmd.error&&<p role="alert">{cmd.error}</p>}
    {rows.map(r=><article id={"report-"+r.id} key={r.id} className="border-b py-1">
      <button type="button" className="w-full text-left" aria-expanded={expanded===r.id}
        onClick={()=>{show(expanded===r.id?"":r.id);preview("");setConfirm("");}}>
        <strong>Report · {r.at.slice(0,16).replace("T"," ")} EAT</strong>
        <span>{r.staff} · {r.type}</span>
        <span className="ml-auto">{r.incident?"Incident "+ref(r.incident):r.decision==="report_only"?"Report only":"Awaiting Manager"}</span>
      </button>
      {expanded===r.id&&<div className="space-y-2 p-3">
        {r.incident&&(incidentIds.has(r.incident)
          ? <button type="button" onClick={()=>openIncident(r.incident!)}>Open incident {ref(r.incident)}</button>
          : <p>Linked incident is unavailable in this view.</p>)}
        <p>{r.author} · {r.area} {r.table} · Manager on duty: {r.manager}</p>
        <p className="whitespace-pre-wrap break-words">{r.facts}</p>
        {r.photo&&<button onClick={()=>preview(photo?"":r.id)}>{photo?"Hide photo":"Photo"}</button>}
        {photo===r.id&&(image.data?<img className="max-h-72" alt="Report evidence" src={"data:image/jpeg;base64,"+image.data}/>:<p>{image.isError?"Photo unavailable":"Loading photo…"}</p>)}
        {r.canDecide&&<div className="flex flex-wrap gap-2">
          {confirm===r.id ? <>
            <span role="status">This report will close without an incident. This decision is final.</span>
            <button type="button" disabled={cmd.busy} onClick={()=>setConfirm("")}>Cancel</button>
            <button type="button" disabled={cmd.busy} onClick={()=>void decide(r.id,"report_only")}>Confirm report only</button>
          </> : <button type="button" disabled={cmd.busy} onClick={()=>setConfirm(r.id)}>Keep as report</button>}
          {confirm!==r.id&&<button type="button" disabled={cmd.busy} className="ct-main" onClick={()=>void decide(r.id,"incident")}>Create incident</button>}
        </div>}
      </div>}
    </article>)}
  </section>;
}
