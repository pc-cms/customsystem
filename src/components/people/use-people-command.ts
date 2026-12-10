import {useRef,useState} from "react";
import {peopleRpc} from "./people-api";
export function usePeopleCommand(){
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const pending=useRef<{key:string;id:string}|null>(null),active=useRef(false);
 async function command<T>(name:string,args:Record<string,unknown>,after?:()=>Promise<void>):Promise<T|undefined>{
  if(active.current)return;
  active.current=true;setBusy(true);setError("");setNotice("");
  const key=JSON.stringify([name,args]);
  if(pending.current?.key!==key)pending.current={key,id:crypto.randomUUID()};
  let saved=false;
  try{
   const result=await peopleRpc<T>(name,{...args,p_request:pending.current.id});
   saved=true;pending.current=null;setNotice("Saved in the audit history.");
   if(after)await after();return result;
  }catch(e){setError(saved?"Saved; refresh failed. Reload before recording another action.":(e as Error).message+" The same unchanged request may be retried.");}
  finally{active.current=false;setBusy(false);}
 }
 return{busy,error,notice,command,setError};
}
