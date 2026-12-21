import {Search,X} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {choices} from "./staff-list-model";

type Props={
 query:string;setQuery:(value:string)=>void;
 department:string;setDepartment:(value:string)=>void;departments:string[];
 extraFilters?:boolean;resetExtra?:()=>void;compact?:boolean;
 children?:React.ReactNode;
};

export function StaffToolbar({query,setQuery,department,setDepartment,departments,extraFilters,resetExtra,compact,children}:Props){
 return <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap items-center [&_select]:min-w-0 [&_select]:h-9 [&_select]:rounded-md [&_select]:border [&_select]:border-input [&_select]:bg-background [&_select]:px-2 [&_select]:text-xs">
  <div className={"relative min-w-0 "+(compact?"sm:w-36":"sm:w-60 lg:w-64")}>
   <Search aria-hidden className="absolute left-2.5 top-2.5 w-4 h-4 text-muted-foreground"/>
   <Input aria-label="Search staff" placeholder="Search staff" className="pl-9 h-9 text-sm placeholder:text-xs" value={query} onChange={e=>setQuery(e.target.value)}/>
  </div>
  <select aria-label="Department" className={compact?"sm:w-32":"sm:w-36"} value={department} onChange={e=>setDepartment(e.target.value)}>
   <option value="">All departments</option>
   {choices(departments).map(d=><option key={d}>{d}</option>)}
  </select>
  {children}
  {(query||department||extraFilters)&&<Button type="button" size="sm" variant="ghost" className="px-2 gap-1 text-xs"
   onClick={()=>{setQuery("");setDepartment("");resetExtra?.();}}><X aria-hidden className="w-3.5 h-3.5"/>Reset filters</Button>}
 </div>;
}
