import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { peopleRpc } from "./people-api";
import { usePeopleCommand } from "./use-people-command";
import { ref } from "./cctv-model";

export type Observation = {
  id:string; at:string; facts:string|null; staff:string; type:string; area:string; table?:string;
  photo:boolean; author:string; manager:string; decision:null|"report_only"|"incident";
  incident:string|null; canDecide:boolean;
};

export function ReportQueue({rows,site,from,until,changed,expanded,show,incidentIds,openIncident,canReview}:{
  rows:Observation[];site:string;from:string;until:string;canReview:boolean;
  changed:(incident:string|null)=>void|Promise<void>;
  incidentIds:ReadonlySet<string>; expanded:string; show:(id:string)=>void; openIncident:(id:string)=>void;
}) {
  const cmd=usePeopleCommand();
  const [choice,setChoice]=useState<"report_only"|"incident"|null>(null);
  const [photo,preview]=useState("");
  const image=useQuery({
    queryKey:["report-image",site,photo], enabled:!!photo, staleTime:0,gcTime:0,meta:{persist:false},retry:false,
    queryFn:()=>peopleRpc<string>("cms_observations",{p_casino:site,p_from:from,p_until:until,p_pending:false,p_image:photo}),
  });
  async function decide(id:string,choice:"report_only"|"incident") {
    const result=await cmd.command<{incident:string|null}>("cms_observation_decide",{
      p_casino:site,p_report:id,p_choice:choice,
    });
    if(result){show("");preview("");setChoice(null);await changed(result.incident);}
  }
  return <section aria-label="Reports">
    {rows.map(r=><article id={"report-"+r.id} key={r.id} className="ui-incidents-report">
      <button type="button" className="ui-incidents-report-summary" aria-expanded={expanded===r.id}
        disabled={cmd.busy} onClick={()=>{show(expanded===r.id?"":r.id);preview("");setChoice(null);cmd.setError("");}}>
        <strong><time dateTime={r.at+"+03:00"}>{r.at.slice(0,16).replace("T"," ")} EAT</time></strong>
        <span>{[r.staff,r.type].filter(Boolean).join(" · ")}<small>{["CCTV",r.area,r.table,r.author].filter(Boolean).join(" · ")}</small></span>
        <span className={canReview && r.canDecide ? "ct-pending" : "ct-status"}>
          {r.incident?"Incident "+ref(r.incident):r.decision==="report_only"?"Report only":"Awaiting Manager"}
        </span>
        <span className="ui-incidents-report-open">{expanded===r.id?"Close":canReview && r.canDecide?"Review report":"Open"}</span>
      </button>
      {expanded===r.id&&<div className="space-y-2 p-3">
        {r.incident&&(incidentIds.has(r.incident)
          ? <button type="button" onClick={()=>openIncident(r.incident!)}>Open incident {ref(r.incident)}</button>
          : <p>Linked incident is unavailable in this view.</p>)}
        <p>{r.author} · {r.area} {r.table} · Manager on duty: {r.manager}</p>
        {r.facts && <p className="whitespace-pre-wrap break-words">{r.facts}</p>}
        {r.photo&&<button onClick={()=>preview(photo?"":r.id)}>{photo?"Hide photo":"Photo"}</button>}
        {photo===r.id&&(image.data?<img className="max-h-72" alt="Report evidence" src={"data:image/jpeg;base64,"+image.data}/>:<p>{image.isError?"Photo unavailable":"Loading photo…"}</p>)}
        {canReview && r.canDecide && (choice ? <form className="ui-incidents-report-action" aria-label={choice==="incident"?"Create linked incident":"Keep as report"}
          onSubmit={event=>{event.preventDefault();if(!cmd.busy)void decide(r.id,choice);}}>
          <p>{choice==="incident" ? "Use the report’s time, staff, facts and photo in the linked incident. Then choose an action for HR."
            : "Close the review and keep the original report in the journal."}</p>
          <button type="submit" className="ct-main" disabled={cmd.busy}>{choice==="incident"?"Create linked incident":"Confirm report only"}</button>
          <button type="button" disabled={cmd.busy} onClick={()=>{setChoice(null);cmd.setError("");}}>Cancel</button>
        </form> : <div className="ui-incidents-report-action">
          <button type="button" onClick={()=>setChoice("report_only")}>Keep as report</button>
          <button type="button" className="ct-main" onClick={()=>setChoice("incident")}>Create incident</button>
        </div>)}
        {cmd.error&&<p role="alert">{cmd.error}</p>}
      </div>}
    </article>)}
  </section>;
}
