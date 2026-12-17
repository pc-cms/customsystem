import {useState} from "react";
import {StaffToolbar} from "./StaffToolbar";
import {Button} from "@/components/ui/button";
import {StaffPhoto} from "./StaffPhoto";
import {personName,staffDepartment,type StaffPerson} from "./staff-desk";
import {byText} from "./staff-list-model";
import {useTableOrder} from "./useTableOrder";

const labels={name:"Employee",number:"Employee No.",department:"Department",status:"Card status",position:"Position",action:"Action"};

// Only a dedicated display number may be shown. The current desk provides none.
function publicNumber(p:StaffPerson) {
 const n=p.employee_no?.trim();
 return n&&n!==p.id&&!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(n)?n:"";
}

export function StaffCardTable({people,choose}:{people:StaffPerson[];choose:(p:StaffPerson)=>void}) {
 const [query,setQuery]=useState(""),[dept,setDept]=useState(""),[status,setStatus]=useState("");
 const term=query.trim().toLowerCase();
 const rows=people.map(person=>({person,name:personName(person.label),number:publicNumber(person),
  department:staffDepartment(person),position:person.position?.trim()||"",action:person.has_card?"Replace":"Register",status:person.has_card?"Registered":"Not registered"}));
 const hasNumbers=rows.some(r=>r.number);
 const sort=useTableOrder<keyof typeof labels>(labels,"name");
 const visible=rows.filter(r=>(!dept||dept===r.department)&&(!status||status===r.status)
  &&[r.name,r.number,r.department,r.position].some(s=>s.toLowerCase().includes(term)))
  .sort((a,b)=>{
   const x=a[sort.key],y=b[sort.key];
   if(Boolean(x)!==Boolean(y))return !x?1:-1;
   return byText(x,y)*(sort.reverse?-1:1)||byText(a.name,b.name)||byText(a.person.id,b.person.id);
  });
 return <div className="space-y-2">
  <StaffToolbar query={query} setQuery={setQuery} department={dept} setDepartment={setDept}
   departments={rows.map(r=>r.department)} extraFilters={!!status} resetExtra={()=>setStatus("")}>
   <select aria-label="Card status" value={status} onChange={e=>setStatus(e.target.value)}>
    <option value="">All card statuses</option><option>Registered</option><option>Not registered</option>
   </select>
   {sort.mobile("Sort staff cards",hasNumbers?undefined:"number")}
   <span role="status" className="hidden sm:block ml-auto self-center text-xs text-muted-foreground">{visible.length} of {rows.length}</span>
  </StaffToolbar>
  <div className="cms-panel">
   <table aria-label="Staff cards" className="w-full table-fixed text-sm text-left">
    <thead className="bg-muted/30 text-xs text-muted-foreground border-b"><tr>
     {sort.heading("name","px-2 sm:px-3")}
     {hasNumbers&&sort.heading("number","hidden sm:table-cell sm:w-[15%]")}
     {sort.heading("position","hidden lg:table-cell w-[18%]")}
     {sort.heading("department","hidden sm:table-cell sm:w-[18%] lg:w-[15%]")}
     {sort.heading("status","w-[27%] sm:w-[19%] lg:w-[16%]")}
     {sort.heading("action","pr-2 text-right w-[27%] sm:w-28")}
    </tr></thead>
    <tbody className="divide-y">{visible.map(({person,name,number,department,status:label,action})=>
     <tr key={person.id} className="hover:bg-muted/30">
      <td className="p-2 sm:px-3 lg:h-9 lg:py-0.5"><div className="flex items-center gap-2">
       <div className="hidden sm:block shrink-0"><StaffPhoto compact person={person}/></div>
       <div className="min-w-0 break-words"><div className="font-medium">{name}</div>
        {person.position&&<div className="lg:hidden text-xs text-muted-foreground">{person.position}</div>}
        <div className="sm:hidden text-xs text-muted-foreground">{number&&number+" · "}{department}</div>
       </div>
      </div></td>
      {hasNumbers&&<td className="hidden sm:table-cell break-all pr-2 tabular-nums">{number||"—"}</td>}
      <td className="hidden lg:table-cell pr-2 text-[13px] break-words">{person.position||"—"}</td>
      <td className="hidden sm:table-cell break-words pr-2">{department}</td>
      <td className={"text-xs pr-1 "+(person.has_card?"text-emerald-700 dark:text-emerald-400":"text-muted-foreground")}>{label}</td>
      <td className="pr-2 text-right"><Button variant="outline" size="sm" className="px-2 text-xs lg:h-8"
       aria-label={name+(person.has_card?" Replace or revoke card":" Register card")} onClick={()=>choose(person)}>
       {action}</Button></td>
     </tr>)}</tbody>
   </table>
   {!visible.length&&<p className="text-sm p-3 text-muted-foreground">No matching employees.</p>}
  </div>
 </div>;
}
