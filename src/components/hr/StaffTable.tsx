import {ArrowDown,ArrowUp,ArrowUpDown,Search} from "lucide-react";
import type {ReactNode} from "react";
import {Button} from "@/components/ui/button";
import "./directory.css";
import "./staff-table.css";

export function StaffSearch({value,change,label="Search staff",hint=label}:{value:string;change:(s:string)=>void;label?:string;hint?:string}){
  return <label className="relative"><Search aria-hidden className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/>
    <input type="search" aria-label={label} placeholder={hint} value={value} onChange={e=>change(e.target.value)}
      className="h-9 rounded-md border pl-9 pr-2 bg-background w-full"/>
  </label>;
}

export function StaffTable<K extends string>({label,columns,sort,desc,order,action,children,empty,extraSort}:{
  label:string;columns:Partial<Record<K,string>>;sort:K;desc:boolean;order:(key:K,desc:boolean)=>void;
  action?:boolean;children:ReactNode;empty?:string;extraSort?:{key:K;label:string};
}){
  const keys=Object.keys(columns) as K[];
  return <>
    <div className="hr-mobile-sort">
      <select aria-label={"Sort "+label} className="border rounded-md px-2 bg-background" value={sort}
        onChange={e=>order(e.target.value as K,false)}>
        {extraSort&&<option value={extraSort.key}>{extraSort.label}</option>}
        {keys.map(k=><option key={k} value={k}>{columns[k]}</option>)}
      </select>
      <Button variant="outline" size="compact" onClick={()=>order(sort,!desc)}>
        {desc?<ArrowDown/>:<ArrowUp/>}{desc?"Descending":"Ascending"}
      </Button>
    </div>
    <div className="hr-table">
      <table aria-label={label}>
        <thead><tr>{keys.map(k=>{
          const Icon=sort!==k?ArrowUpDown:desc?ArrowDown:ArrowUp;
          return <th key={k} scope="col" aria-sort={sort===k?desc?"descending":"ascending":"none"}>
            <button type="button" onClick={()=>order(k,k===sort&&!desc)}>{columns[k]}<Icon aria-hidden/></button>
          </th>;
        })}{action&&<th scope="col" className="px-3">Action</th>}</tr></thead>
        <tbody>{children}</tbody>
      </table>
      {empty&&<p className="text-center text-sm py-6" role="status">{empty}</p>}
    </div>
  </>;
}
