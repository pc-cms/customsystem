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
  number:"CASE-1",matter:null,pending:false,actionable:false,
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
  fireEvent.click(screen.getByRole("button",{name:"New report"}));
  expect(await screen.findAllByRole("form",{name:"Inline incident editor"})).toHaveLength(1);
});

it.each(["Manager%20Inbox","HR"])("lets CCTV read the completed %s workflow without actions or case access",async(tab)=>{
  state.rpc.mockResolvedValue({rows:[{...incident,tasks:[task]}],canAct:false});
  mount("?cctv="+tab);
  fireEvent.change(await screen.findByLabelText("Incident status"),{target:{value:"all"}});
  expect(await screen.findByText("CASE-1 · No action")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Open"}));
  expect(screen.getByText("Closed · Closed timestamp")).toBeInTheDocument();
  expect(screen.queryByText("Case history and evidence")).toBeNull();
  expect(screen.queryByText("Review incident")).toBeNull();
  expect(screen.queryByText("Choose action for HR")).toBeNull();
});

it("shows the HR action on the original incident row",async()=>{
  state.roles=["hr"];
  state.rpc.mockResolvedValue({rows:[{...incident,tasks:[{...task,stage:"HR",state:null,outcome:null,pending:true,actionable:true}]}],canAct:true,pending:1});
  mount("?cctv=HR");
  expect(await screen.findByText("1 waiting for HR")).toBeInTheDocument();
  expect(screen.getByLabelText("Incident status")).toHaveValue("pending");
  expect(screen.queryByLabelText("Period")).toBeNull();
  expect(state.rpc).toHaveBeenCalledWith("cms_incident_lane",expect.objectContaining({p_pending_only:true}));
  expect(screen.getByRole("button",{name:"Review incident"})).toHaveAttribute("aria-expanded","false");
  expect(screen.queryByRole("button",{name:"New incident"})).toBeNull();
});

it.each([
  {role:"manager", tab:"Manager%20Inbox", stage:"Manager", step:"Make Action", open:"Choose action for HR", submit:"Send to HR"},
  {role:"hr", tab:"HR", stage:"HR", step:"Review", open:"Review incident", submit:"Confirm no action"},
])("records no action using the existing $role handoff", async ({role,tab,stage,step,open,submit})=>{
  state.roles=[role];
  const proposal=stage==="HR"?"No Action":null;
  state.rpc.mockImplementation(async (name)=>{
    if(name==="cms_incident_lane") return {rows:[{...incident,tasks:[{
      ...task,stage,proposal,state:null,outcome:null,pending:true,actionable:true,
    }]}],canAct:true,pending:1};
    if(name==="cms_report_board") return {rows:[{
      id:task.id,version:2,shared:true,stage,action:proposal,mine:role==="manager",history:[],
    }],managers:[]};
    return {version:3};
  });
  mount("?cctv="+tab);
  fireEvent.click(await screen.findByRole("button",{name:open}));
  const button=await screen.findByRole("button",{name:submit});
  if(role==="manager") fireEvent.change(screen.getByLabelText("Action"),{target:{value:"No Action"}});
  fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"Synthetic review"}});
  fireEvent.click(button);
  await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith("cms_report_step",expect.objectContaining({
    p_task:task.id,p_step:step,p_data:expect.objectContaining({
      reason:"Synthetic review",...(role==="manager"?{action:"No Action"}:{}),
    }),
  })));
});

it.each([["Keep as report","report_only"],["Create incident","incident"]])("Manager can choose %s or open a direct incident",async(label,choice)=>{
  state.roles=["manager"];
  state.rpc.mockImplementation(async name=>{
    if(name==="cms_observations")return [{id:"report-a",at:"2026-12-26T12:00",staff:"Test",facts:"Observed",canDecide:true}];
    if(name==="cms_observation_decide")return {incident:null};
    return {rows:[],canAct:true};
  });
  mount("?cctv=Manager%20Inbox");
  expect(screen.getByRole("button",{name:"New incident"})).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button",{name:/Awaiting Manager/}));
  fireEvent.click(screen.getByRole("button",{name:label}));
  expect(state.rpc.mock.calls.some(([name])=>name==="cms_observation_decide")).toBe(false);
  expect(screen.getByRole("form",{name:choice==="report_only"?"Keep as report":"Create linked incident"})).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:choice==="report_only"?"Confirm report only":"Create linked incident"}));
  await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith("cms_observation_decide",expect.objectContaining({
    p_report:"report-a",p_choice:choice,p_casino:"aru",p_request:expect.any(String)
  })));
});

it("separates manager counts and links a loaded incident to its source report",async()=>{
  state.roles=["manager"];
  const report={id:"r",at:incident.at,staff:"Sample",type:"Procedure",decision:"incident",incident:incident.id,canDecide:false};
  state.rpc.mockImplementation(async name=>name==="cms_observations"?
    [report,{...report,id:"waiting",incident:null,decision:null},{...report,id:"old",staff:"Outside period",incident:"other"}]:{rows:[incident],pending:2,canAct:true});
  mount("?cctv=Manager%20Inbox");
  fireEvent.change(screen.getByLabelText("Incident status"),{target:{value:"all"}});
  expect(await screen.findByText(/1 report awaiting Manager · 2 incidents awaiting Manager/)).toBeVisible();
  fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  fireEvent.click(screen.getByRole("button",{name:"Open source report"}));
  fireEvent.click(screen.getByRole("button",{name:/Open incident /}));
  expect(screen.getByRole("button",{name:"Open source report"})).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:/Outside period/}));
  expect(screen.queryByRole("button",{name:/Open incident /})).toBeNull();
  expect(screen.getByText("Linked incident is unavailable in this view.")).toBeVisible();
});

it.each([["surveillance","","New report","New incident"],["manager","?cctv=Manager%20Inbox","New incident","New report"],["super_admin","","New report","New incident"],["super_admin","?cctv=Manager%20Inbox","New incident","New report"]])(
  "keeps one stable create action for %s on %s",async(role,query,shown,hidden)=>{
    state.roles=[role];
    state.rpc.mockImplementation(async name=>name==="cms_observations"?[]:name==="cms_cctv_options"?{staff:[],types:[],tables:[],managers:[]}:{rows:[],canAct:true,pending:0});
    mount(query);
    const action=screen.getByRole("button",{name:shown});
    expect(screen.queryByRole("button",{name:hidden})).toBeNull();
    fireEvent.click(action);
    expect(await screen.findByRole("form",{name:"Inline incident editor"})).toBeVisible();
    expect(action).toBeDisabled();
  }
);

it("distinguishes an empty CCTV queue from an error and retries",async()=>{
  let fail=true;
  state.rpc.mockImplementation(async name=>{
    if(name==="cms_observations"){
      if(fail)throw new Error("Unavailable");
      return [];
    }
    return {rows:[],canAct:false,pending:0};
  });
  mount();
  expect(await screen.findByText("Could not load CCTV reports.")).toBeVisible();
  expect(screen.queryByText("No CCTV reports in this period.")).toBeNull();
  fail=false;
  fireEvent.click(screen.getByRole("button",{name:"Retry"}));
  expect(await screen.findByText("No CCTV reports in this period.")).toBeVisible();
});

it("keeps source reports read-only in HR history and out of the HR action queue",async()=>{
  state.roles=["hr"];
  state.rpc.mockImplementation(async name=>name==="cms_observations"?
    [{id:"source",at:incident.at,staff:"Synthetic",type:"Procedure",photo:false,decision:null,incident:null,canDecide:true}]
    :{rows:[],canAct:true,pending:0});
  mount("?cctv=HR");
  await screen.findByText("0 waiting for HR");
  expect(state.rpc).not.toHaveBeenCalledWith("cms_observations",expect.anything());
  fireEvent.change(screen.getByLabelText("Incident status"),{target:{value:"all"}});
  expect(await screen.findByRole("heading",{name:"CCTV reports"})).toBeVisible();
  fireEvent.click(await screen.findByRole("button",{name:/Awaiting Manager/}));
  expect(screen.queryByRole("button",{name:"Create incident"})).toBeNull();
});

it.each([["manager","Manager Inbox"],["hr","HR Inbox"],["surveillance","CCTV register"],["super_admin","CCTV register"]])(
  "uses the correct default for %s on the bare incidents route", async (role, heading) => {
    state.roles=[role];
    state.rpc.mockImplementation(async name => name==="cms_observations" ? [] : {rows:[],canAct:false,pending:0});
    mount();
    expect(screen.getByRole("heading",{name:heading})).toBeVisible();
    if(role!=="surveillance" && role!=="super_admin") expect(screen.queryByRole("button",{name:"New report"})).toBeNull();
  }
);
