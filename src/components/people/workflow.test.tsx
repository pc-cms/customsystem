import React from "react";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
const m=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock("./people-api",()=>({peopleRpc:(...args:unknown[])=>m.rpc(...args),eat:(v:string|null)=>v||"Unknown"}));
// These cases have no CCTV report. The report integration runs in tests/report-inbox.
vi.mock("./ReportInbox",()=>({CaseReport:()=>null}));
import {CaseWorkspace} from "./CaseWorkspace";
import {MonthlyDashboard} from "./PeopleReports";
import {StaffCorrectionPanel} from "./StaffCorrectionPanel";
import {WorkflowForm} from "./WorkflowForm";
import {workflowActions} from "./workflow-fields";
import type {CaseDetail} from "./people-types";
const options={employees:[],managers:[],hr:[]};
function fixture():CaseDetail{return{actor_id:"manager",can_hr:false,server_now:"2027-01-30T09:00:00Z",matter:{id:"matter",casino_id:"aru",employee_id:"employee",manager_id:"manager",hr_id:"hr",subject_snapshot:{full_name:"Synthetic Employee",department:"Floor",position:"Bartender"},state:"explanation_requested",version:7,hearing_required:true,response_due:"2027-02-01T09:00:00Z",action_due_at:null,current_hearing_id:null,accepted_decision_id:null,proposed_decision_id:null},incidents:[{id:"INC-SYNTHETIC-01",snapshot:{}}],events:[],files:[{id:"scan",category:"service_scan",filename:"synthetic.pdf",mime:"application/pdf",sha256:"abc",recorded_at:"2027-01-30T09:00:00Z"}],documents:[{id:"request",kind:"explanation_request",version:1,issued_at:"2027-01-30T09:00:00Z",sha256:"abc"}],services:[],explanations:[],hearings:[],decisions:[],decision_reviews:[],warnings:[],referrals:[]};}
beforeEach(()=>{m.rpc.mockReset();m.rpc.mockImplementation(async(name:string)=>{if(name==="cms_case_detail_v2")return fixture();if(name==="cms_case_workflow")return{version:8};throw Error("Unexpected RPC "+name);});});
afterEach(cleanup);
describe("full workflow UI with synthetic data",()=>{
 it("records actual refusal service with witness, private scan and explicit EAT time",async()=>{
  render(<CaseWorkspace matterId="matter" options={options} onChanged={async()=>{}}/>);
  await screen.findByRole("heading",{name:"Record actual delivery"});
  fireEvent.change(screen.getByLabelText(/Exact document and version/),{target:{value:"request"}});
  fireEvent.change(screen.getByLabelText(/Actual service time/),{target:{value:"2027-01-30T12:00"}});
  fireEvent.change(screen.getByLabelText(/Person who actually served/),{target:{value:"Synthetic manager"}});
  fireEvent.change(screen.getByLabelText(/Receipt method/),{target:{value:"refused"}});
  fireEvent.change(screen.getByLabelText(/Witness name/),{target:{value:"Synthetic witness"}});
  fireEvent.change(screen.getByLabelText(/Private service scan/),{target:{value:"scan"}});
  fireEvent.click(screen.getByRole("button",{name:"Record actual delivery"}));
  await waitFor(()=>expect(m.rpc.mock.calls.some(c=>c[0]==="cms_case_workflow")).toBe(true));
  expect(m.rpc.mock.calls.find(c=>c[0]==="cms_case_workflow")?.[1]).toMatchObject({p_action:"service_record",p_expected_version:7,p_data:{occurred_at:"2027-01-30T12:00:00+03:00",method:"refused",witness_name:"Synthetic witness",scan_id:"scan"}});
 });
 it("keeps request identity across a lost workflow response",async()=>{
  let attempt=0;const base=m.rpc.getMockImplementation()!;
  m.rpc.mockImplementation(async(n:string,a:unknown)=>{if(n==="cms_case_workflow"&&attempt++===0)throw Error("Lost reply");return base(n,a);});
  render(<CaseWorkspace matterId="matter" options={options} onChanged={async()=>{}}/>);
  await screen.findByRole("heading",{name:"Record actual delivery"});
  fireEvent.click(screen.getByRole("button",{name:"Other case actions"}));
  fireEvent.click(screen.getByRole("button",{name:"Add a case note"}));
  fireEvent.change(screen.getByLabelText(/Historical note/),{target:{value:"Synthetic note"}});
  fireEvent.click(screen.getByRole("button",{name:"Save case note"}));await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button",{name:"Save case note"}));await screen.findByText("Saved in the audit history.");
  const calls=m.rpc.mock.calls.filter(c=>c[0]==="cms_case_workflow");expect(calls).toHaveLength(2);expect(calls[0][1].p_request).toEqual(calls[1][1].p_request);
 });
 it("audits print without recording service or advancing workflow",async()=>{
  const print=vi.spyOn(window,"print").mockImplementation(()=>{});
  const base=m.rpc.getMockImplementation()!;m.rpc.mockImplementation(async(n:string,a:unknown)=>n==="cms_case_document_access"?{id:"request",sha256:"abc",payload:{matter_id:"matter",kind:"explanation_request",version:1,issued_at:"2027-01-30",employee:fixture().matter.subject_snapshot,branding:{name:"Synthetic Arusha",logo_url:"/arusha-premier-logo.svg"},incidents:fixture().incidents,content:{allegations:"Synthetic allegation"},receipt_notice:"Printing does not record service."}}:base(n,a));
  render(<CaseWorkspace matterId="matter" options={options} onChanged={async()=>{}}/>);
  fireEvent.mouseDown(await screen.findByRole("tab",{name:/^Documents/}),{button:0,ctrlKey:false});
  fireEvent.click(await screen.findByRole("button",{name:"Preview / print"}));
  await screen.findByLabelText("Printable disciplinary document");
  fireEvent.click(screen.getByText("Print / save PDF"));await waitFor(()=>expect(print).toHaveBeenCalled());
  expect(m.rpc.mock.calls.filter(c=>c[0]==="cms_case_workflow")).toHaveLength(0);
  expect(m.rpc.mock.calls.filter(c=>c[0]==="cms_case_document_access").map(c=>c[1].p_action)).toEqual(["view","print_requested"]);
  fireEvent.click(screen.getByText("Close document preview"));expect(document.querySelector(".cms-print-root")).toBeNull();print.mockRestore();
 });
 it("does not expose continuation actions for a referred matter",()=>{
  const d=fixture();d.referrals=[{forum:"CMA",reference:"Synthetic",referred_at:"2027-01-30"}];expect(workflowActions(d).map(a=>a.id)).toEqual(["archive_note","refer_external"]);
 });
 it("lets an independent chair revise a rejected proposal through HR review again",()=>{const d=fixture();d.actor_id="chair";d.matter.state="decision_review";d.matter.current_hearing_id="hearing";d.hearings=[{id:"hearing",chair_id:"chair",hearing_at:"2027-01-30",notice_id:"notice"}];expect(workflowActions(d).map(a=>a.id)).toContain("decision_propose");});
 it("submits explicit false human choice without interpreting it as missing",async()=>{
  const save=vi.fn().mockResolvedValue(true);render(<WorkflowForm fields={[{name:"hearing_required",label:"Formal hearing required",type:"boolean",required:true}]} busy={false} onSubmit={save}/>);
  fireEvent.change(screen.getByLabelText(/Formal hearing required/),{target:{value:"false"}});fireEvent.click(screen.getByRole("button"));await waitFor(()=>expect(save).toHaveBeenCalledWith({hearing_required:false}));
 });
 it("shows independent monthly measures and sends month / as-of EAT scope",async()=>{
  // Start after the fixture month. Future monthly reports are unavailable.
  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse("2027-02-02T06:00Z"));
  try {
  m.rpc.mockResolvedValue({month:"2027-01-01",as_of:"2027-01-31T09:00:00Z",registered_distinct_source_episodes:2,unlinked_source_episodes:0,rows:[{employee_id:"employee",full_name:"Synthetic Employee",department:"Floor",counts:{registered_episodes:2,confirmed_findings:0,warnings_active:0}}],definitions:{registered_episodes:"Allegations, not findings"}});
  render(<MonthlyDashboard casinoId="aru"/>);
  fireEvent.change(screen.getByLabelText("Month"),{target:{value:"2027-01"}});fireEvent.change(screen.getByLabelText("As-of EAT (optional)"),{target:{value:"2027-01-31T12:00"}});
  await screen.findByText("Synthetic Employee");
  expect(m.rpc).toHaveBeenCalledWith("cms_people_month_dashboard",expect.objectContaining({p_month:"2027-01-01",p_as_of:"2027-01-31T12:00:00+03:00",p_casino:"aru"}));
  expect(screen.getAllByText("Confirmed human findings").length).toBeGreaterThan(0);expect(screen.getByText("Allegations, not findings")).toBeInTheDocument();
  } finally {clock.mockRestore();}
 });
 it("proposes unknown manual time as null; proposal leaves facts pending",async()=>{
  m.rpc.mockImplementation(async(n:string)=>n==="cms_staff_correction_context"?{actor_id:"reception",can_review:false,employees:[{id:"employee",label:"Synthetic Employee"}],sessions:[],events:[],proposals:[]}:{proposal_id:"proposal"});
  render(<StaffCorrectionPanel casinoId="aru"/>);
  await screen.findByLabelText(/Employee for manual fallback/);
  fireEvent.change(screen.getByLabelText(/Employee for manual fallback/),{target:{value:"employee"}});
  fireEvent.click(screen.getByLabelText(/Actual time unknown/));fireEvent.click(screen.getByRole("button",{name:"Add to proposed batch"}));
  fireEvent.change(screen.getByLabelText(/Reason for correction/),{target:{value:"Synthetic reader offline"}});
  fireEvent.change(screen.getByLabelText(/Actual supporting source/),{target:{value:"Synthetic signed log"}});
  fireEvent.click(screen.getByRole("button",{name:"Submit batch for independent confirmation"}));
  await waitFor(()=>expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_correction_propose")).toBe(true));
  expect(m.rpc.mock.calls.find(c=>c[0]==="cms_staff_correction_propose")?.[1]).toMatchObject({p_changes:[{operation:"append_manual",event_kind:"start",occurred_at:null}]});
  expect(m.rpc.mock.calls.some(c=>c[0]==="cms_staff_correction_review"||c[0]==="cms_staff_presence_record")).toBe(false);
 });
});

describe("monthly report uses current CMS choices",()=>{
 it("filters by existing employee and department without requiring a typed UUID",async()=>{
  m.rpc.mockResolvedValue({month:"2026-12-01",as_of:"2026-12-10T12:00:00Z",registered_distinct_source_episodes:1,unlinked_source_episodes:0,rows:[],definitions:{}});
  render(<MonthlyDashboard casinoId="aru" employees={[{id:"known-employee",label:"Synthetic Known Person · Floor"}]}/>);
  fireEvent.change(screen.getByLabelText("Employee"),{target:{value:"known-employee"}});fireEvent.change(screen.getByLabelText("Department"),{target:{value:"Floor"}});
  await waitFor(()=>expect(m.rpc).toHaveBeenCalledWith("cms_people_month_dashboard",expect.objectContaining({p_casino:"aru",p_employee:"known-employee",p_department:"Floor"})));
  expect(screen.queryByLabelText(/Employee ID/)).toBeNull();
 });
 it("does not replace a newly scoped report with a late prior-location response",async()=>{
  let oldReply:(v:unknown)=>void=()=>{};
  const report={month:"2026-12-01",as_of:"2026-12-10T12:00:00Z",registered_distinct_source_episodes:0,unlinked_source_episodes:0,rows:[],definitions:{}};
  m.rpc.mockImplementation(async(_n:string,a:Record<string,unknown>)=>a.p_casino==="aru"?new Promise(resolve=>{oldReply=resolve;}):report);
  const mounted=render(<MonthlyDashboard casinoId="aru"/>);await waitFor(()=>expect(m.rpc).toHaveBeenCalled());
  mounted.rerender(<MonthlyDashboard casinoId="mwanza"/>);await screen.findByText("No visible matters in this reporting scope.");
  oldReply({...report,rows:[{employee_id:"old",full_name:"Stale Other Location Person",department:"Floor",counts:{}}]});
  await waitFor(()=>expect(screen.queryByText("Stale Other Location Person")).toBeNull());
 });
});
