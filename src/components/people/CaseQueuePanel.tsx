import { archiveEnd, staffMentions } from "./incident-routing";
import {HrReports} from "./ReportInbox";
import {StaffView} from "../hr/staff-view";
import {useContext} from "react";
import {staffUiAtSite} from "@/components/hr/aruDirectory";
import {caseLinkTarget} from "../hr/profile-model";
import {useCasino} from "@/lib/casino-context";
import {useEffect,useState} from "react";
import {Search,ClipboardList,Link2,ChevronRight,ArrowLeft} from "lucide-react";
import {HistoricalInbox,type Source} from "./IncidentRegister";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Badge} from "@/components/ui/badge";
import {Tabs,TabsContent,TabsList,TabsTrigger} from "@/components/ui/tabs";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {peopleRpc,eat} from "./people-api";
import {CONTROL,HUMAN_STATES,type LinkOptions,type MatterSummary} from "./people-types";
import {usePeopleCommand} from "./use-people-command";
import {CaseWorkspace} from "./CaseWorkspace";
import {MonthlyDashboard,PolicyPanel} from "./PeopleReports";
import {useAuth} from "@/lib/auth-context";
const nextSteps:Record<string,string>={
 queued:"Check facts",fact_review:"Review facts and decide next step",explanation_requested:"Record actual service",awaiting_explanation:"Record response or refusal",
 explanation_received:"Review response",refusal_recorded:"Review evidence",no_response_recorded:"Review evidence",hearing_scheduled:"Check notice and record hearing",
 hearing_held:"Record reasoned decision",decision_review:"HR decision review",decided:"Record actual outcome service",decision_served:"Check service and close"
};
function CaseAction({item}:{item:MatterSummary&{action_due_at?:string|null}}){
 if(item.referred||!nextSteps[item.state])return null;
 const due=item.action_due_at;
 return <p className="text-xs mt-1">{nextSteps[item.state]} · <span className={due&&Date.parse(due)<Date.now()?"text-amber-500":""}>{due?"Due "+eat(due):"Check deadline in case"}</span></p>;
}
type Incident={created_at?: string;id:string;incident_date:string;incident_time:string;incident?:string;employees?:string};
export function CaseQueuePanel({casinoId,incidents,canRead,embedded=false,selection,onLinked}:{selection?:{id:string;employee:string;manager:string|null};onLinked?:(linked?:boolean)=>void;casinoId:string;incidents:Incident[];canRead:boolean;embedded?:boolean}){
 const {roles,user}=useAuth();
 const actorId=user?.id;
 const {activeCasino}=useCasino();
 const profileLinks=staffUiAtSite(activeCasino,casinoId);
 const aru=activeCasino?.id===casinoId && activeCasino.code==="ARU";
 const [options,setOptions]=useState<LinkOptions>({employees:[],managers:[],hr:[]}),[cases,setCases]=useState<MatterSummary[]>([]),[loading,setLoading]=useState(true);
 const [incident,setIncident]=useState(""),[employee,setEmployee]=useState(""),[manager,setManager]=useState(""),[hr,setHr]=useState(""),[related,setRelated]=useState(""),[reason,setReason]=useState(""),[selected,setSelected]=useState(""),[query,setQuery]=useState(""),[filter,setFilter]=useState("open"),[tab,setTab]=useState(()=>!embedded&&canRead&&new URLSearchParams(location.search).get("view")==="reports"?"reports":"cases"),[linkOpen,setLinkOpen]=useState(false);
 const route=useContext(StaffView);
 const [source,setSource]=useState<Source>();
 const [filtersOpen,expandFilters]=useState(false);
 const compact=aru && !!route && !embedded;
 const reviewAllowed=!!route&&!embedded&&profileLinks&&canRead&&roles.some(r=>["hr","super_admin"].includes(r));
 function review(r:Source){
  setSource(r);setIncident(r.id);setRelated("");setEmployee("");setReason("");setError("");setLinkOpen(true);
 }
 useEffect(()=>{if(selection&&!loading&&options.employees.length){
  setIncident(selection.id);setEmployee(selection.employee);setRelated("");setReason("");
  if(selection.manager)setManager(selection.manager);
  setLinkOpen(true);
 }},[selection?.id,selection?.manager,selection?.employee,loading,options]);
 const cmd=usePeopleCommand(),setError=cmd.setError;
 const refresh=async()=>{if(canRead)setCases(await peopleRpc("cms_case_inbox_v2",{p_casino:casinoId}));};
 useEffect(()=>{let live=true;Promise.all([peopleRpc<LinkOptions>("cms_case_link_options",{p_casino:casinoId}),canRead?peopleRpc<MatterSummary[]>("cms_case_inbox_v2",{p_casino:casinoId}):Promise.resolve([])]).then(([o,c])=>{if(live){setOptions(o);setCases(c);
 if(profileLinks && !embedded && canRead){
   const target=caseLinkTarget(c,location.search);
   if(target)setSelected(target);
 }
 setManager(o.managers.some(p=>p.id===actorId)?actorId!:o.managers.length===1?o.managers[0].id:"");const independent=o.hr.filter(p=>p.id!==actorId);setHr(selection ? (independent.length===1?independent[0].id:"") : o.hr.length===1?o.hr[0].id:"");setLoading(false);}}).catch(e=>{if(live){setError(e.message);setLoading(false);}});return()=>{live=false;};},[casinoId,canRead,setError,actorId,profileLinks,embedded]);
 function chooseIncident(id:string){
  setIncident(id);setEmployee("");setRelated("");
 }
 const [subject,setSubject]=useState(()=>embedded||!profileLinks?"":new URLSearchParams(location.search).get("employee")||"");
 const term=query.trim().toLocaleLowerCase();
 const [caseOrder,orderCases]=useState("date:desc");
 const [department,pickDept]=useState("");
 const visible=cases.filter(c=>{const completed=["closed","cancelled"].includes(c.state);const inView=filter==="all"||(filter==="closed"?completed:filter==="hold"?c.referred:!completed&&!c.referred);return (!department||department===c.department)&&(subject?c.employee_id===subject:inView)&&(c.full_name+" "+c.department).toLocaleLowerCase().includes(term);}).sort((a,b)=>{const [field,dir]=caseOrder.split(":");const value=(r:MatterSummary)=>field==="name"?r.full_name:field==="department"?r.department:field==="status"?r.referred?"CMA / Court hold":HUMAN_STATES[r.state]:field==="count"?r.incident_ids.length:Date.parse(r.created_at);const x=value(a),y=value(b);return (dir==="desc"?-1:1)*(typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y)))||a.id.localeCompare(b.id);});
 const linkable = embedded && aru && !selection ? incidents.filter(i=>i.created_at && Date.parse(i.created_at)<=Date.parse(archiveEnd(true)) && !cases.some(c=>c.incident_ids.includes(i.id))) : incidents;
 const mentions = source ? staffMentions(source,options.employees) : [];
 const form=<form className="grid gap-3 sm:grid-cols-2" onSubmit={async e=>{e.preventDefault();if(!hr||hr===manager)return;const r=await cmd.command("cms_case_open_v2",{p_casino:casinoId,p_incident:incident,p_employee:employee,p_manager:manager,p_hr:hr,p_matter:related||null,p_unrelated_rationale:reason||null});if(r){setLinkOpen(false);onLinked?.(true);try{await refresh();}catch{cmd.setError("Linked. Refresh the case queue to see the updated record.");}}}}>
  <label className="grid gap-1 text-sm sm:col-span-2">Existing CCTV incident<select required disabled={!!selection||!!source} className={CONTROL} value={incident} onChange={e=>chooseIncident(e.target.value)}><option value="">Select the incident already recorded</option>{(source?[source]:linkable).map(i=><option key={i.id} value={i.id}>{i.incident_date+" "+i.incident_time+" · "+(i.incident?.slice(0,65)||"Incident "+i.id.slice(0,8))}</option>)}</select></label>
  {source && <div className="sm:col-span-2 space-y-2 rounded border p-3 text-sm">
    <p className="break-words">{source.incident}</p>
    {source.outcome && <p className="break-words">Existing outcome · {source.outcome}</p>}
    <strong>Verify the employee in Staff Master</strong>
    {mentions.map(({duty,name,match})=><div key={duty} className="flex items-center gap-2 flex-wrap">
      <span className="break-words">{duty} · {name}</span>
      {match ? <Button type="button" variant="outline" size="sm" aria-pressed={employee===match.id}
        onClick={()=>{setEmployee(match.id);setRelated("");}}>
        {employee===match.id?"Selected":"Select"} {match.label}
      </Button> : <span className="text-muted-foreground">Verify manually</span>}
    </div>)}
    <p className="text-xs text-muted-foreground">Confirm the person involved from the original facts. A name in the journal may refer to a witness.</p>
  </div>}
  {([["Employee",employee,setEmployee,options.employees],["Responsible manager",manager,setManager,options.managers],["HR controller",hr,setHr,options.hr]] as const).map(([label,value,setter,list])=><label key={label} className="grid gap-1 text-sm">{label}<select aria-label={label} required disabled={!!selection&&(label==="Employee"||label==="Responsible manager"&&!!selection.manager)} className={CONTROL} value={value} onChange={e=>{setter(e.target.value);if(label==="Employee")setRelated("");}}><option value="">Select {label.toLowerCase()}</option>{list.map(o=><option key={o.id} value={o.id} disabled={label==="HR controller" && o.id===manager}>{o.label}</option>)}</select></label>)}
  {canRead&&cases.some(c=>c.employee_id===employee)&&<label className="grid gap-1 text-sm">Existing related matter<select className={CONTROL} value={related} onChange={e=>setRelated(e.target.value)}><option value="">New matter (checked by the server)</option>{cases.filter(c=>c.employee_id===employee && !["closed","cancelled"].includes(c.state) && !c.referred).map(c=><option key={c.id} value={c.id}>{c.full_name+" · "+HUMAN_STATES[c.state]}</option>)}</select></label>}
  {roles.some(r=>["hr","super_admin"].includes(r))&&!related&&cases.some(c=>c.employee_id===employee)&&<label className="grid gap-1 text-sm sm:col-span-2">If unrelated to the existing matter, explain why<textarea className={CONTROL} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
  <Button type="submit" disabled={cmd.busy||manager===hr||!options.employees.some(o=>o.id===employee)||!options.managers.some(o=>o.id===manager)||!options.hr.some(o=>o.id===hr)} className="sm:col-span-2 h-11">{cmd.busy?"Linking…":related?"Link to selected case":selection?"Create case & send to HR":"Create case for selected employee"}</Button>
 </form>;
 return <section aria-label="Disciplinary case queue" className="space-y-2">
  {cmd.error&&<p role="alert" className="text-sm text-destructive">{cmd.error}</p>}{cmd.notice&&!cmd.error&&<p role="status" className="text-sm text-primary">{cmd.notice}</p>}
  {selection&&!loading&&options.employees.length===0&&<button onClick={()=>onLinked?.()}>Employee options unavailable · Back</button>}
  {embedded?selection?null:<Button variant="outline" size="sm" disabled={loading||!linkable.length} title={aru?"Only historical reports can be linked manually":undefined}
    onClick={()=>setLinkOpen(true)}><Link2 className="w-4 h-4 mr-1"/>Link to case</Button>:canRead&&<Tabs value={route?(route.view==="reports"||route.view==="inbox"&&reviewAllowed||route.view==="policy"&&roles.some(r=>["super_admin","hr"].includes(r))?route.view:"cases"):tab} onValueChange={route?.change??setTab}>
   {!compact && (!route || reviewAllowed || roles.some(r=>["super_admin","hr"].includes(r))) && <TabsList className="w-full justify-start flex-wrap h-auto"><TabsTrigger value="cases">{aru && reviewAllowed ? "HR Inbox" : "Case inbox"}</TabsTrigger>{reviewAllowed&&<TabsTrigger value="inbox">{aru ? "CCTV review" : "CCTV inbox"}</TabsTrigger>}{!route&&<TabsTrigger value="reports">Warnings & reports</TabsTrigger>}{roles.some(r=>["hr","super_admin"].includes(r))&&<TabsTrigger value="policy">HR policy</TabsTrigger>}</TabsList>}
   {reviewAllowed&&<TabsContent value="inbox"><HrReports site={casinoId}><HistoricalInbox key={casinoId+actorId} site={casinoId} linked={new Set(cases.flatMap(x=>x.incident_ids||[]))} review={review} disabled={loading||cmd.busy}/></HrReports></TabsContent>}
   <TabsContent value="cases" className="space-y-2">{subject&&<Button variant="outline" onClick={()=>setSubject("")}>Show all employees</Button>}
    {selected?<><Button variant="outline" size="sm" onClick={()=>setSelected("")}><ArrowLeft className="w-4 h-4 mr-2"/>Back to case inbox</Button><CaseWorkspace key={selected} matterId={selected} options={options} onChanged={refresh}/></>:<>
     {!compact && <><div className="flex flex-wrap gap-2">{[["open","Open cases",cases.filter(c=>!["closed","cancelled"].includes(c.state)&&!c.referred).length],["hold","CMA / Court hold",cases.filter(c=>c.referred).length],["closed","Completed",cases.filter(c=>["closed","cancelled"].includes(c.state)).length],["all","All matters",cases.length]].map(([key,label,n])=><button key={key} onClick={()=>{setSubject("");setFilter(String(key))}} aria-pressed={filter===key} className={"flex gap-2 h-9 px-3 items-center rounded-md border "+(filter===key?"border-primary text-primary bg-primary/10":"border-border")}><p className="text-sm font-semibold tabular-nums">{n}</p><p className="text-xs text-muted-foreground">{label}</p></button>)}</div></>}
     <div className="people-controls">
       <input type="search" aria-label="Search disciplinary cases" placeholder="Search staff or department" value={query} onChange={e=>setQuery(e.target.value)}/>
       {compact && <>
         <select aria-label="Case status" value={filter} onChange={e=>{setSubject("");setFilter(e.target.value)}}>
           <option value="open">Open incidents</option><option value="hold">CMA / Court hold</option>
           <option value="closed">Completed</option><option value="all">All incidents</option>
         </select>
         <button type="button" aria-expanded={filtersOpen} onClick={()=>expandFilters(!filtersOpen)}>Filters{department?" · 1":""}</button>
       </>}
       {(!compact || filtersOpen) && <select aria-label="Case department" value={department} onChange={e=>pickDept(e.target.value)}><option value="">All departments</option>{Array.from(new Set(cases.map(c=>c.department).filter(Boolean))).sort().map(d=><option key={d}>{d}</option>)}</select>}
       <select aria-label="Sort cases" value={caseOrder} onChange={e=>orderCases(e.target.value)}>{Object.entries({date:"Opened",name:"Employee",department:"Department",count:"Incident count",status:"Status"}).flatMap(([k,l])=>["asc","desc"].map(d=><option key={k+d} value={k+":"+d}>{l} {d==="asc"?"↑":"↓"}</option>))}</select>
       {(query||department)&&<Button size="sm" variant="ghost" onClick={()=>{setQuery("");pickDept("")}}>Reset</Button>}
      </div>
     {loading&&<p className="text-sm text-muted-foreground">Loading case inbox…</p>}
     {!loading&&!visible.length&&<div className="cms-panel p-8 text-center text-muted-foreground"><ClipboardList className="w-8 h-8 mx-auto mb-2"/><p>No cases in this view.</p><p className="text-xs mt-1">Cases appear here after a manager confirms the employee and sends an incident to HR.</p></div>}
     <div className="space-y-2">{visible.map(c=><button key={c.id} className={(aru?"px-3 py-2":"p-4")+" cms-panel w-full flex gap-3 items-center text-left hover:bg-muted/40"} onClick={()=>setSelected(c.id)}><div className="flex-1 min-w-0"><p className="font-semibold break-words">{c.full_name}</p><p className="text-xs text-muted-foreground mt-1">{c.department+" · "+c.incident_ids.length+" incident(s) · opened "+eat(c.created_at)}</p>{aru&&<CaseAction item={c}/>}</div><Badge variant={c.referred?"destructive":"secondary"}>{c.referred?"CMA / Court hold":HUMAN_STATES[c.state]}</Badge><ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground"/></button>)}</div>
    </>}
   </TabsContent>
   <TabsContent value="reports"><div className="cms-panel p-4"><h2 className="text-lg font-semibold mb-3">Warnings and monthly measures</h2><MonthlyDashboard casinoId={casinoId} employees={options.employees}/></div></TabsContent>
   <TabsContent value="policy"><div className="cms-panel p-4"><h2 className="text-lg font-semibold mb-3">Approved HR policy</h2><PolicyPanel key={casinoId} aru={aru} casinoId={casinoId} canReview={roles.some(r=>["hr","super_admin"].includes(r))}/></div></TabsContent>
  </Tabs>}
  <Dialog open={linkOpen} onOpenChange={v=>{setLinkOpen(v);if(!v)onLinked?.()}}><DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{selection ? "Send incident to HR" : "Link an existing incident"}</DialogTitle><DialogDescription>Verify who is involved before linking. A report alone does not establish a violation. {canRead&&<a className="underline" href="/people/cases">Open case inbox</a>}</DialogDescription></DialogHeader>{cmd.error&&<p role="alert" className="text-sm text-destructive">{cmd.error}</p>}{form}</DialogContent></Dialog>
 </section>;
}
