import { afterEach, expect, it, vi } from "vitest";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {IncidentJournal} from "./Incidents";
import { JournalPhoto } from "../components/people/DraftPhoto";

const s = vi.hoisted(() => ({ site:"ARU", actor:"synthetic", upload:vi.fn(), read:vi.fn(), revoke:vi.fn() }));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:["surveillance"], user:{id:s.actor}, casinoId:s.site})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:s.site,code:s.site}})}));
vi.mock("@/components/people/PeopleFeatures",()=>({DisciplinaryCasesFeature:()=>null}));
const mode = vi.hoisted(()=>({shared:false, embedded:false, rpc:vi.fn()}));
vi.mock("@/components/people/ReportInbox",()=>({EvidenceAccess:()=>null}));
vi.mock("@/components/people/people-api",()=>({peopleRpc:mode.rpc}));
vi.mock("@/components/people/report-options",async original=>({
 ...await original<typeof import("@/components/people/report-options")>(),
 useReportOptions:()=>({data:{shared:mode.shared}})
}));
vi.mock("@/components/people/CctvWorkspace",()=>({CctvWorkspace:({legacy}:{legacy:React.ReactElement<{embedded:boolean}>})=>mode.embedded?legacy:<legacy.type {...legacy.props} embedded={false}/>}));
vi.mock("@/components/layout/PageShell",()=>({PageShell:({children}:any)=>children,PageSection:({children}:any)=>children}));
vi.mock("@/components/layout/PageHeader",()=>({PageHeader:()=>null}));
vi.mock("@/hooks/use-dealers",()=>({useDealers:()=>({}),usePitRota:()=>({})}));
vi.mock("@/hooks/use-staff",()=>({useStaffMembers:()=>({})}));
vi.mock("@/hooks/use-tables",()=>({useGamingTables:()=>({})}));
vi.mock("@/hooks/use-incidents",()=>({
  useIncidents:()=>({data:[{id:"test",casino_id:s.site,incident:"Synthetic",incident_date:"2026-12-16",incident_time:"12:00",department:"game"}]}),
  useCreateIncident:()=>({}),useUpdateIncidentFollowup:()=>({})
}));
vi.mock("@/lib/image-compress",()=>({compressImage:async(f:File)=>({thumbnail:f,thumbnailUrl:"blob:compressed"})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{storage:{from:(bucket:string)=>({
 upload:async (key:string)=>{s.upload(bucket,key);return {error:null}},
 getPublicUrl:(key:string)=>({data:{publicUrl:"https://example.test/storage/v1/object/public/"+bucket+"/"+key}})
})}}}));
vi.mock("@/components/SignedImage",()=>({SignedImage:({src,bucket,...attrs}:any)=>{
 s.read(bucket,src);return <img src="https://example.test/old" {...attrs}/>;
}}));

afterEach(()=>{cleanup();mode.shared=false;mode.embedded=false;mode.rpc.mockReset();vi.unstubAllGlobals();vi.clearAllMocks();s.actor="synthetic";s.site="ARU"});
function urls(){
 vi.stubGlobal("URL",class extends URL {
  static createObjectURL=()=>"blob:synthetic";
  static revokeObjectURL=s.revoke;
 });
}
for(const site of ["ARU","MWZ"]) for(const edit of [false,true]) {
 it(site+" journal "+(edit?"replace":"attach")+" and open preview",async()=>{
  urls();s.site=site;
  const {container}=render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><IncidentJournal embedded={mode.embedded}/></MemoryRouter></QueryClientProvider>);
  if(edit)fireEvent.click(screen.getByTitle(/Edit \(audit/));
  const files=container.querySelectorAll('input[type=file]');
  fireEvent.change(edit?files[0]:files[files.length-1],{target:{files:[new File(["test"],"same.jpg",{type:"image/jpeg"})]}});
  const img=await waitFor(()=>{const el=container.querySelector('img[alt=""]');expect(el).toBeTruthy();return el!});
  expect(s.upload).toHaveBeenCalledWith("incident-photos",expect.stringMatching(/^\d{4}-\d\d-\d\d\/\d+\.jpg$/));
  fireEvent.click(img);
  const preview=within(await screen.findByRole("dialog")).getByAltText("Incident photo");
  if(site==="ARU"){
   await waitFor(()=>expect(preview.getAttribute("src")).toBe("blob:synthetic"));
   expect(s.read).not.toHaveBeenCalled();
   cleanup();expect(s.revoke).toHaveBeenCalledWith("blob:synthetic");
  }else{
   expect(s.read).toHaveBeenCalledWith("incident-photos",expect.stringMatching(/^https:\/\/example.test\/storage\/v1\/object\/public\/incident-photos\//));
   expect(preview.getAttribute("src")).toBe("https://example.test/old");
  }
 });
}
it("drops the draft on user or site switch and keeps persisted refs on the original viewer",()=>{
 urls();
 const draft={ref:"a/same.jpg",image:new Blob(),actor:s.actor,site:s.site};
 const photo=<JournalPhoto draft={draft} src={draft.ref}/>;
 const r=render(photo);
 s.actor="different";r.rerender(<JournalPhoto draft={draft} src={draft.ref}/>);
 expect(r.container.querySelector("img")).toBeNull();
 s.actor=draft.actor;s.site="MWZ";r.rerender(<JournalPhoto draft={draft} src={draft.ref}/>);
 expect(r.container.querySelector("img")).toBeNull();
 expect(s.read).not.toHaveBeenCalled();
 s.site="ARU";r.rerender(<JournalPhoto draft={draft} src="b/same.jpg"/>);
 expect(s.read).toHaveBeenCalledWith("incident-photos","b/same.jpg");
});

it("blocks both legacy upload inputs in shared Arusha mode",()=>{
 mode.shared=true;
 const {container}=render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><IncidentJournal embedded={mode.embedded}/></MemoryRouter></QueryClientProvider>);
 fireEvent.click(screen.getByTitle(/Edit \(audit/));
 expect(container.querySelector('input[type=file]')).toBeNull();
 expect(s.upload).not.toHaveBeenCalled();
});
it("rechecks the server before a stale journal form can upload",async()=>{
 urls();
 mode.rpc.mockResolvedValueOnce({shared:true});
 const {container}=render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><IncidentJournal embedded={mode.embedded}/></MemoryRouter></QueryClientProvider>);
 const inputs=container.querySelectorAll('input[type=file]');
 fireEvent.change(inputs[inputs.length-1],{target:{files:[new File(["x"],"same.jpg",{type:"image/jpeg"})]}});
 await waitFor(()=>expect(mode.rpc).toHaveBeenCalledWith("cms_report_board",{p_casino:"ARU"}));
 expect(s.upload).not.toHaveBeenCalled();
});

it("uses a single journal toolbar and the staff report intake in Arusha",()=>{
 mode.embedded=true;
 const {container}=render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><IncidentJournal embedded={mode.embedded}/></MemoryRouter></QueryClientProvider>);
 expect(screen.queryByText("Incidents · All records")).toBeNull();
 expect(screen.getByRole("searchbox",{name:"Search journal"})).toBeTruthy();
 expect(container.querySelector('input[placeholder="describe…"]')).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"Synthetic"}));
 expect(screen.getByTitle(/Edit \(audit/)).toBeTruthy();
 fireEvent.change(screen.getByLabelText("Journal period"),{target:{value:"custom"}});
 expect(screen.getByLabelText("From")).toBeTruthy();
 expect(screen.getByLabelText("To")).toBeTruthy();
});
