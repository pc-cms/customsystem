import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {CalendarDays,ChevronLeft,ChevronRight} from "lucide-react";
import {useAuth} from "@/lib/auth-context";
import {peopleRpc} from "./people-api";
import "./review.css";

export const nowMonth=()=>new Date(Date.now()+10800000).toISOString().slice(0,7);
export const actions={
 verbal:"Verbal warning",explanation:"Request written explanation",written:"Written warning (notification)",
 hearing:"Schedule hearing",suspend:"Suspend",excused:"Valid reason · excused"
};
export type Action=keyof typeof actions;
export function ReviewMonth({value,change,max}:{value:string;max?:string;change:(v:string)=>void}){
 const shift=(delta:number)=>{
   const date=new Date(value+"-01T00:00Z");
   date.setUTCMonth(date.getUTCMonth()+delta);
   change(date.toISOString().slice(0,7));
 };
 return <div className="review-month">
   <button aria-label="Previous month" onClick={()=>shift(-1)}><ChevronLeft size={15}/></button>
   <label><CalendarDays size={14}/>{new Date(value+"-01T00:00Z").toLocaleString("en-GB",{month:"short",year:"numeric",timeZone:"UTC"})}
   <input type="month" max={max} onClick={e=>{try{if(e.currentTarget.showPicker){e.currentTarget.showPicker();e.preventDefault()}}catch{/* Allow the native picker inside an embedded preview. */}}} lang="en" aria-label="Month" value={value} onChange={e=>{if(e.target.value&&e.target.validity.valid)change(e.target.value)}}/></label>
   <button disabled={!!max&&value>=max} aria-label="Next month" onClick={()=>shift(1)}><ChevronRight size={15}/></button>
 </div>;
}

type Task={id:string;employee:string;name?:string;kind:string;date:string;action:Action;note:string;changed:boolean};
export function AttendanceTasks({site}:{site:string}){
 const {user}=useAuth();
 const [busy,wait]=useState(false),[error,fail]=useState("");
 const tasks=useQuery({
   queryKey:["attendance-pending",site,user?.id],retry:false,refetchInterval:60000,meta:{persist:false},gcTime:0,
   queryFn:()=>peopleRpc<Task[]>("cms_attendance_review",{p_casino:site,p_mode:"pending"})
 });
 if(tasks.isError)return <p role="alert">Attendance reviews unavailable. <button onClick={()=>void tasks.refetch()}>Retry</button></p>;
 if(!tasks.data?.length)return null;
 return <details className="review-tasks" open>
   <summary>Attendance for HR review ({tasks.data.length})</summary>
   {error&&<p role="alert">{error}</p>}
   {tasks.data.map(t=><details key={t.id}>
    <summary>{t.date} · {t.name||"Employee unavailable"} · {t.kind} · {actions[t.action]}</summary>
    <p>{t.note}</p>
    {t.changed&&<p role="alert">Source changed. Check attendance before proceeding.</p>}
    <p className="text-muted-foreground">Record your review here. Any formal decision requires a separate case.</p>
    <form className="review-note" onSubmit={async e=>{
     e.preventDefault();
     const note=String(new FormData(e.currentTarget).get("note")||"").trim();
     if(!note||busy)return;
     wait(true);fail("");
     try{
       const r=await peopleRpc<{id:string}>("cms_attendance_review",{p_casino:site,p_mode:"review",p_data:{id:t.id,note}});
       if(r?.id!==t.id)throw Error();
       await tasks.refetch();
     }catch{fail("Could not confirm review. Refresh to check the record.")}
     finally{wait(false)}
    }}>
     <input name="note" aria-label="HR review note" placeholder="HR review note" required maxLength={2000}/>
     <button disabled={busy}>Mark reviewed</button>
    </form>
   </details>)}
 </details>;
}
