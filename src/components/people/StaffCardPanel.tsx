import {StaffCardTable} from "./StaffCardTable";
import {StaffPhoto} from "./StaffPhoto";
import {useEffect,useState} from "react";
import {Search,CheckCircle2} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Badge} from "@/components/ui/badge";
import {useAuth} from "@/lib/auth-context";
import {peopleRpc} from "./people-api";
import {usePeopleCommand} from "./use-people-command";
import {personName,type StaffPerson} from "./staff-desk";
type CardPerson=StaffPerson&{has_card?:boolean};
export function StaffCardPanel({employees:provided,onSaved,initialUid="",tableView=false}:{tableView?:boolean;employees?:CardPerson[];onSaved?:()=>Promise<void>;initialUid?:string}={}){
 const {casinoId}=useAuth(),cmd=usePeopleCommand();
 const [employees,setEmployees]=useState<CardPerson[]>([]),[query,setQuery]=useState(""),[selected,setSelected]=useState<CardPerson|null>(null),[mode,setMode]=useState("issue"),[uid,setUid]=useState(""),[reason,setReason]=useState(""),[done,setDone]=useState("");
 const list=provided||employees;
 useEffect(()=>{if(provided||!casinoId)return;let live=true;peopleRpc<{employees:CardPerson[]}>("cms_staff_correction_context",{p_casino:casinoId,p_session:null}).then(c=>{if(live)setEmployees(c.employees);}).catch(e=>{if(live)cmd.setError(e.message);});return()=>{live=false;};
 // The command error setter is stable.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[casinoId,provided]);
 async function save(e:React.FormEvent){
  e.preventDefault();if(!selected||!casinoId)return;
  const r=await cmd.command("cms_staff_card_manage_v2",{p_casino:casinoId,p_employee:selected.id,p_action:mode,p_uid:mode==="issue"?uid.trim():null,p_reason:mode==="issue"?"Personal staff card registration":reason.trim()});
  if(r){setDone(mode==="issue"?"Personal staff card registered.":"Staff card revoked.");setUid("");setSelected(null);setQuery("");setReason("");if(onSaved)await onSaved();}
 }
 function choose(e:CardPerson){setSelected(e);setUid(initialUid);setReason("");setMode(e.has_card?"revoke":"issue");setDone("");}
 return <section className="space-y-4" aria-label="Staff card registration">
  {!tableView&&<div><h3 className="font-semibold">Staff cards</h3><p className="text-sm text-muted-foreground">Choose an existing employee and scan their personal staff card. Guest cards are kept separate.</p></div>}
  {cmd.error&&<p role="alert" className="text-sm text-destructive">{cmd.error}</p>}{done&&<p role="status" className="text-sm text-primary flex gap-2 items-center"><CheckCircle2 className="w-4 h-4"/>{done}</p>}
  {!selected&&tableView?<StaffCardTable people={list} choose={choose}/>:!selected?<><div className="relative"><Search className="absolute left-3 top-3.5 w-4 h-4 text-muted-foreground"/><Input aria-label="Find employee for staff card" placeholder="Find employee by name or department…" value={query} onChange={e=>setQuery(e.target.value)} className="pl-10 h-12"/></div>
   <div className="cms-panel divide-y max-h-[48vh] overflow-y-auto">{list.filter(e=>e.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).slice(0,30).map(e=><button key={e.id} onClick={()=>choose(e)} className="w-full text-left p-3 flex items-center gap-3 hover:bg-muted/50"><StaffPhoto person={e}/><div className="flex-1 min-w-0"><p className="font-medium truncate">{personName(e.label)}</p><p className="text-xs text-muted-foreground truncate">{e.label.split(" · ").slice(1).join(" · ")}</p></div><Badge variant="outline">{e.has_card?"Card linked":"Register card"}</Badge></button>)}</div>
  </>:<><div className="cms-panel p-4 flex items-center gap-3"><StaffPhoto person={selected}/><div className="flex-1 min-w-0"><p className="font-semibold truncate">{personName(selected.label)}</p><p className="text-xs text-muted-foreground">{selected.label.split(" · ").slice(1).join(" · ")}</p></div><Button variant="outline" size="sm" onClick={()=>setSelected(null)}>Change employee</Button></div>
   <h4 className="font-medium">{mode==="issue"?"Register a personal staff card":"Revoke the current staff card"}</h4>
   {tableView&&mode==="issue"&&<p className="text-sm text-muted-foreground">Use a personal staff card. Guest cards are kept separate.</p>}
   <form className="cms-panel p-4 space-y-3 max-w-lg" onSubmit={save}>{mode==="issue"?<label className="grid gap-1 text-sm">Scan personal staff card<Input autoFocus aria-label="New personal staff card" type="password" autoComplete="off" maxLength={128} required value={uid} onChange={e=>setUid(e.target.value)} className="h-12 text-base"/></label>:<label className="grid gap-1 text-sm">Reason for revocation<Input autoFocus required value={reason} onChange={e=>setReason(e.target.value)} placeholder="Lost card, damaged card or other reason"/></label>}
    {selected.has_card&&<p className="text-sm text-muted-foreground">Revoke the current card before issuing a replacement.</p>}
    <Button type="submit" className="h-12 w-full" disabled={cmd.busy||(mode==="issue"?!uid.trim():!reason.trim())}>{cmd.busy?"Saving…":mode==="issue"?"Register personal staff card":"Revoke current card"}</Button>
   </form>
  </>}
 </section>;
}
