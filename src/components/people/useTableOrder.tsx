import {useState} from "react";
import {ArrowDown,ArrowUp,ArrowUpDown} from "lucide-react";

export function useTableOrder<K extends string>(labels:Record<K,string>,initial:K) {
 const [key,setKey]=useState<K>(initial);
 const [reverse,setReverse]=useState(false);
 function heading(column:K,css:string,short?:string) {
  const active=column===key;
  const Icon=active?(reverse?ArrowDown:ArrowUp):ArrowUpDown;
  return <th scope="col" aria-label={short?labels[column]:undefined} className={css} aria-sort={!active?"none":reverse?"descending":"ascending"}>
   <button type="button" aria-label={short?labels[column]:undefined} className={"flex items-center gap-1 text-left py-2 min-h-9 hover:text-foreground"+(column==="action"?" ml-auto":"")}
    onClick={()=>{setKey(column);setReverse(active&&!reverse);}}>
    <span className={short?"hidden sm:inline":""}>{labels[column]}</span>
    {short&&<span className="sm:hidden">{short}</span>}
    <Icon aria-hidden="true" className={"hidden sm:inline w-3.5 h-3.5 shrink-0 "+(active?"text-primary":"")}/>
   </button>
  </th>;
 }
 function mobile(name:string,omit?:K) {
  return <select aria-label={name} className="lg:hidden h-9 min-w-0 rounded-md border bg-background text-xs px-2"
   value={key+(reverse?"-desc":"")} onChange={e=>{
    const [field,dir]=e.target.value.split("-");
    setKey(field as K);setReverse(dir==="desc");
   }}>
   {(Object.keys(labels) as K[]).filter(k=>k!==omit).flatMap(k=>[false,true].map(desc=>{
    const value=k+(desc?"-desc":"");
    const short:Record<string,string>={start:"Start",status:"Status",department:"Dept",number:"No."};
    return <option key={value} value={value}>Sort by {short[k]??labels[k]} {desc?"↓":"↑"}</option>;
   }))}
  </select>;
 }
 return {key,reverse,heading,mobile,reset:()=>{setKey(initial);setReverse(false);}};
}
