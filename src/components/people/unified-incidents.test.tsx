import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UnifiedIncidents } from "./UnifiedIncidents";

const state = vi.hoisted(() => ({roles:["surveillance"], rpc:vi.fn()}));
vi.mock("@/lib/auth-context", ()=>({useAuth:()=>({roles:state.roles,user:{id:"operator"},casinoId:"aru"})}));
vi.mock("@/hooks/use-module-permissions",()=>({useModuleWrite:()=>true}));
vi.mock("@/hooks/use-incidents",()=>({useUpdateIncidentFollowup:()=>({isPending:false})}));
vi.mock("./people-api",()=>({peopleRpc:state.rpc,eat:(time:string)=>time}));
vi.mock("./report-options",()=>({useReportOptions:()=>({data:{shared:true,codes:[]}})}));
vi.mock("./CctvEntry",()=>({CctvEntry:()=> <form aria-label="Inline incident editor"/>}));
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
  number:"CASE-1",matter:null,actionable:false,
};

function mount(query="") {
  render(<MemoryRouter initialEntries={["/incidents"+query]}>
    <QueryClientProvider client={new QueryClient()}><UnifiedIncidents site="aru"/></QueryClientProvider>
  </MemoryRouter>);
}
beforeEach(()=>{state.roles=["surveillance"];state.rpc.mockReset();});
afterEach(cleanup);

it("puts pre-existing and new incidents in the same journal and opens exactly one inline editor",async()=>{
  state.rpc.mockImplementation(async name=>name==="cms_incident_lane"?
    {rows:[incident,{...incident,id:"two",type:"New observation",structured:true,tasks:[task]}],canAct:false}: {staff:[],types:[],managers:[],tables:[]});
  mount();
  expect(await screen.findByText("Procedure")).toBeInTheDocument();
  expect(screen.getByText("New observation")).toBeInTheDocument();
  expect(screen.queryByText(/Old|Journal/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"New incident"}));
  expect(await screen.findAllByRole("form",{name:"Inline incident editor"})).toHaveLength(1);
});

it.each(["Manager%20Inbox","HR"])("lets CCTV read the completed %s workflow without actions or case access",async(tab)=>{
  state.rpc.mockResolvedValue({rows:[{...incident,tasks:[task]}],canAct:false});
  mount("?cctv="+tab);
  expect(await screen.findByText("CASE-1 · No action")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Open"}));
  expect(screen.getByText("Closed · Closed timestamp")).toBeInTheDocument();
  expect(screen.queryByText("Case history and evidence")).toBeNull();
  expect(screen.queryByText("Review incident")).toBeNull();
  expect(screen.queryByText("Choose action for HR")).toBeNull();
});

it("shows the HR action on the original incident row",async()=>{
  state.roles=["hr"];
  state.rpc.mockResolvedValue({rows:[{...incident,tasks:[{...task,stage:"HR",state:null,outcome:null,actionable:true}]}],canAct:true});
  mount("?cctv=HR");
  expect(await screen.findByText("1 waiting for HR")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Open"}));
  expect(screen.getByRole("button",{name:"Review incident"})).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"New incident"})).toBeNull();
});
