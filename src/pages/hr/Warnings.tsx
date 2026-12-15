import {PersonLabel, usePeopleList} from "@/components/hr/PeopleList";
import {MonthCarousel,useMonthFromUrl} from "@/components/payroll/MonthCarousel";
import {useStaffWarnings,useUpdateWarningComment} from "@/hooks/use-staff-warnings";
import {useAuth} from "@/lib/auth-context";
import {PageShell} from "@/components/layout/PageShell";
import {Input} from "@/components/ui/input";
import {fmtDate} from "@/lib/format-date";

const kinds = {
  absent:["Absent","bg-rose-500/15 text-rose-600 dark:text-rose-300"],
  suspend:["Suspended","bg-violet-500/15 text-violet-600 dark:text-violet-300"],
  sick:["Sick","bg-sky-500/15 text-sky-600 dark:text-sky-300"],
  late:["Late","bg-amber-500/15 text-amber-600 dark:text-amber-300"]
};
export default function HrWarnings(){
 const {year,month,setYM}=useMonthFromUrl();
 const start=year+"-"+String(month).padStart(2,"0")+"-";
 const {data:items=[],isLoading,isError}=useStaffWarnings(start+"01",start+new Date(year,month,0).getDate());
 const {roles}=useAuth();
 const canEdit=roles.some(r=>["super_admin","manager","hr"].includes(r));
 const update=useUpdateWarningComment();
 const list=usePeopleList(items,[
  ["Date",r=>r.business_date],["Employee",r=>r.employees?.full_name],["Department",r=>r.employees?.department],
  ["Issue",r=>kinds[r.kind][0]],["Comment",r=>r.comment]
 ],[["All departments",r=>r.employees?.department||""],["All issues",r=>kinds[r.kind][0]]],true);
 return <PageShell>
  <h1 className="issue-title text-lg font-semibold">Attendance issues</h1>
  <div className="people-controls">
   <MonthCarousel year={year} month={month} onChange={setYM}/>
   <span className="text-xs text-muted-foreground">Attendance only · No disciplinary decision</span>
   {!isError&&!isLoading&&<div className="flex flex-wrap items-center gap-2 text-xs md:ml-auto" aria-label="Issues in current results">
    {Object.entries(kinds).map(([kind,[label,colors]])=>{
     const count=list.rows.filter(row=>row.kind===kind).length;
     return count>0?<span key={kind} className={"rounded px-2 py-1 "+colors}>{label} <b>{count}</b></span>:null;
    })}
   </div>}
  </div>
  {list.controls("Search staff, department or comment")}
  {isError?<p role="alert">Could not load attendance issues.</p>:isLoading?<p role="status">Loading…</p>:
   !list.rows.length?<p role="status">{items.length?"No matching attendance issues":"No attendance issues this month"}</p>:
   <div className="overflow-x-auto border rounded-md">
    <table className="w-full text-sm people-issues"><thead><tr>{list.headers}</tr></thead>
     <tbody>{list.rows.map(w=><tr key={w.id} className="border-t hover:bg-muted/40">
      <td>{fmtDate(w.business_date)}</td>
      <td><PersonLabel id={w.employee_id} name={w.employees?.full_name||"—"}/></td>
      <td>{w.employees?.department||"—"}</td>
      <td><span className={"px-2 py-1 text-xs rounded "+kinds[w.kind][1]}>{kinds[w.kind][0]}</span></td>
      <td>{canEdit?<Input key={w.updated_at} aria-label={"Comment for "+(w.employees?.full_name||"employee")} className="h-8" defaultValue={w.comment||""} placeholder="Add comment…"
       onBlur={e=>{const comment=e.currentTarget.value;if(comment!==(w.comment||""))update.mutate({id:w.id,comment})}}/>:w.comment||"—"}</td>
     </tr>)}</tbody>
    </table>
   </div>}
 </PageShell>;
}
