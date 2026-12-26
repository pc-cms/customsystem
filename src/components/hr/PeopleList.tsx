import {useListValue} from "@/components/hr/list-memory";

import {ArrowDown, ArrowUp, ArrowUpDown} from "lucide-react";
import {StaffPhoto} from "../people/StaffPhoto";
import {Button} from "@/components/ui/button";

export function PersonLabel({id,name,photo}:{id:string;name:string;photo?:string|null}){
 const parts=name.trim().split(/\s+/);
 return <span className="people-avatar">
  {photo?<span aria-hidden="true"><StaffPhoto compact person={{id,label:name,photo_url:photo}}/></span>
    :<span aria-hidden="true" className="people-letter">{(parts[0]?.[0]||"")+(parts.length>1?parts[parts.length-1][0]:"")}</span>}
  <span>{name||"—"}</span></span>;
}

type Value = string|number|null|undefined;
type Column<T> = [string, (row:T)=>Value];
type Filter<T> = [string, (row:T)=>string];
const compare=new Intl.Collator("en",{numeric:true,sensitivity:"base"});

export function usePeopleList<T>(items:T[], columns:Column<T>[], filters:Filter<T>[]=[], newest=false, searchText?:(row:T)=>string,memory?:string){
 const [query,search]=useListValue(memory ? memory+".query" : null, "");
 const [selected,set]=useListValue<Record<string,string>>(memory ? memory+".selected" : null, {});
 const [order,sort]=useListValue(memory ? memory+".order" : null, {index:0,desc:newest});
 const term=query.trim().toLowerCase();
 const rows=items.filter(r=>filters.every(([key,get])=>!selected[key]||selected[key]===get(r)) &&
   (!term||(searchText?searchText(r).toLowerCase().includes(term):columns.some(([,get])=>String(get(r)??"").toLowerCase().includes(term)))));
 const column=columns[order.index]||columns[0];
 rows.sort((a,b)=>{
   const x=column[1](a),y=column[1](b);
   if(x==null||x==="")return y==null||y===""?0:1;
   if(y==null||y==="")return -1;
   return (order.desc?-1:1)*(typeof x==="number"&&typeof y==="number"?x-y:compare.compare(String(x),String(y)));
 });
 const headers=columns.map(([name],i)=>{
   const active=i===order.index, Icon=active?(order.desc?ArrowDown:ArrowUp):ArrowUpDown;
   return <th scope="col" className="people-order" key={name} aria-sort={active?(order.desc?"descending":"ascending"):"none"}>
    <button type="button" onClick={()=>sort({index:i,desc:active&&!order.desc})}>{name}<Icon aria-hidden="true" size={13}/></button>
   </th>;
 });
 const controls=(hint:string,count=true)=><div className="people-controls">
  <input type="search" value={query} onChange={e=>search(e.target.value)} placeholder={hint} aria-label={hint}/>
  {filters.map(([key,get])=><select key={key} aria-label={key} value={selected[key]||""} onChange={e=>set({...selected,[key]:e.target.value})}>
   <option value="">{key}</option>
   {Array.from(new Set(items.map(get).filter(Boolean))).sort(compare.compare).map(v=><option key={v}>{v}</option>)}
   {selected[key]&&!items.some(r=>get(r)===selected[key])&&<option value={selected[key]}>{selected[key]}</option>}
  </select>)}
  <select className="lg:hidden" aria-label="Sort by" value={order.index*2+Number(order.desc)} onChange={e=>sort({index:Math.floor(+e.target.value/2),desc:+e.target.value%2===1})}>
    {columns.flatMap(([label],i)=>[0,1].map(d=><option key={2*i+d} value={2*i+d}>{label} {d?"↓":"↑"}</option>))}
  </select>
  {(query||Object.values(selected).some(Boolean))&&<Button type="button" size="sm" variant="ghost" onClick={()=>{search("");set({})}}>Reset</Button>}
  {count&&<small>{rows.length} of {items.length}</small>}
 </div>;
 return {headers,rows,controls};
}
