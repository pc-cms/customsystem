import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UnifiedIncidents } from "./UnifiedIncidents";

const state = vi.hoisted(() => ({roles:["surveillance"], rpc:vi.fn()}));
vi.mock("@/lib/auth-context", ()=>({useAuth:()=>({roles:state.roles,user:{id:"operator"},casinoId:"aru"})}));
vi.mock("@/hooks/use-module-permissions",()=>({useModuleWrite:()=>true}));
vi.mock("@/hooks/use-incidents",()=>({useUpdateIncidentFollowup:()=>({isPending:false})}));
vi.mock("./people-api",()=>({peopleRpc:state.rpc,eat:(time:string)=>time}));
vi.mock("./report-options",()=>({checkJournalUpload:()=>null,useReportOptions:()=>({data:{shared:true,codes:[]}})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{code:"ARU",id:"aru"}})}));
vi.mock("./use-people-command",()=>({usePeopleCommand:()=>({busy:false,setError:vi.fn()})}));
vi.mock("@/lib/image-compress",()=>({compressImage:async()=>({thumbnailUrl:"blob:sample",thumbnail:{arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer}})}));
vi.mock("./CctvNotes",()=>({CctvNotes:()=>null}));
vi.mock("./IncidentRegister",()=>({IncidentPhotoButton:()=>null}));
vi.mock("@/pages/hr/Warnings",()=>({default:()=>null}));

const incident = {
  id:"one", at:"2026-12-21T03:46:00", facts:"Synthetic original facts", staff:"Sample Employee",
  manager:"Duty manager", area:"Live Game", table:"T1", type:"Procedure", comment:null,
  photo:null, privatePhoto:false, structured:false, editable:false, tasks:[], outcome:null,
};
const task = {
  id:"task",employee:"employee",name:"Sample Employee",stage:"Case",proposal:"Schedule Hearing",
  sentToManager:"Manager timestamp",sentToHr:"HR timestamp",hrReviewed:"Reviewed timestamp",
  decidedAt:"Decision timestamp",closedAt:"Closed timestamp",state:"closed",outcome:"no_action",
  number:"CASE-1",matter:null,pending:false,actionable:false,
};

function mount(query="") {
  render(<MemoryRouter initialEntries={["/incidents"+query]}>
    <QueryClientProvider client={new QueryClient()}><UnifiedIncidents site="aru"/></QueryClientProvider>
  </MemoryRouter>);
}
beforeEach(()=>{state.roles=["surveillance"];state.rpc.mockReset();});
afterEach(cleanup);


import {tableCandidates, type Person} from "./cctv-model";
const staff = ["P","Pi","Pc","P"].map((breakRole,i)=>({
  id:String(i),name:"Synthetic "+i,position:"Dealer",department:"Pit",plans:[],present:null,
  breakRole,breakTable:i===3?"P2":"P1"
})) as Person[];
it("selects the event table and slot role without mixing other tables or chippers",()=>{
 expect(tableCandidates(staff,"P1","Dealer")).toEqual([staff[0]]);
 expect(tableCandidates(staff,"P1","Inspector")).toEqual([staff[1]]);
 expect(tableCandidates(staff,"P3","Inspector")).toEqual([]);
});
it("keeps the same draft and file input while a revised time is loading or fails",async()=>{
 let fail:()=>void=()=>{};
 let first=true;
 state.rpc.mockImplementation(async name=>{
   if(name==="cms_cctv_options"){
     if(!first)return new Promise((_,reject)=>{fail=()=>reject(new Error("temporary"))});
     first=false;
     return {staff,types:[],tables:["P1","P2"],managers:[],observer:"Synthetic"};
   }
   return name==="cms_observations"?[]:{rows:[],canAct:true};
 });
 mount();
 fireEvent.click(await screen.findByRole("button",{name:"New report"}));
 const facts=await screen.findByLabelText("Observed facts and evidence reference");
 fireEvent.change(facts,{target:{value:"Synthetic draft"}});
 const file=document.querySelector('input[type="file"]')!;
 expect(file).toBeTruthy();
 vi.stubGlobal("URL",class extends URL {static revokeObjectURL(){}});
 fireEvent.change(file,{target:{files:[new File(["synthetic"],"test.jpg",{type:"image/jpeg"})]}});
 expect(await screen.findByText("Remove photo")).toBeVisible();
 vi.unstubAllGlobals();
 const time=document.querySelector('input[type="datetime-local"]')!;
 fireEvent.change(time,{target:{value:"2026-01-02T06:59"}});
 await waitFor(()=>expect(state.rpc.mock.calls.filter(c=>c[0]==="cms_cctv_options").length).toBe(2));
 expect(facts).toHaveValue("Synthetic draft");
 expect(document.querySelector('input[type="file"]')).toBe(file);
 fail();
 expect(await screen.findByText(/Draft retained/)).toBeVisible();
 expect(screen.getByLabelText("Observed facts and evidence reference")).toBe(facts);
 expect(facts).toHaveValue("Synthetic draft");
 expect(document.querySelector('input[type="file"]')).toBe(file);
 expect(screen.getByText("Remove photo")).toBeVisible();
 expect(screen.getByLabelText("Dealer")).toBeDisabled();
});