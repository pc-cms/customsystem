import {afterEach, expect, it, vi} from "vitest";
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {StaffAttendanceManagement} from "./StaffAttendanceManagement";
import {StaffCheckInProfile} from "./StaffActionDialogs";
import type {StaffContext, StaffRow} from "./staff-desk";
const state=vi.hoisted(()=>({roles:["manager"],rpc:vi.fn()}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:state.roles})}));
vi.mock("./people-api",()=>({peopleRpc:state.rpc,eat:(value:string)=>value}));
vi.mock("./StaffPhoto",()=>({StaffPhoto:()=>null}));
const context:StaffContext={actor_id:"operator",can_review:true,can_review_own:true,can_save_direct:true,fingerprint:"version-one",employees:[{id:"employee",label:"Synthetic Employee · Office"}],sessions:[{id:"session",employee_id:"employee",full_name:"Synthetic Employee",state:"inside"}],proposals:[],events:[{event_id:"start",kind:"start",occurred_at:"2026-12-24T06:00:00Z",recorded_at:"2026-12-24T06:00:00Z",method:"hikvision",corrected:false}]};
const row:StaffRow={person:context.employees[0],plans:[],status:"inside",presence:{session_id:"session",employee_id:"employee",full_name:"Synthetic Employee",department:"Office",state:"inside",effective_last_event_at:"2026-12-24T06:00:00Z",last_recorded_at:"2026-12-24T06:00:00Z",has_unknown_times:false,review_required:false,planned:false},sessions:[]};
function mock(){state.rpc.mockImplementation(async(name:string)=>{if(name==="cms_staff_correction_context")return structuredClone(context);if(name==="cms_staff_session_notes")return [];return {status:"saved"};});}
afterEach(()=>{cleanup();state.roles=["manager"];state.rpc.mockReset()});
it("marks an existing session as a visit with one save and no separate approval",async()=>{
 mock();const saved=vi.fn().mockResolvedValue(undefined);
 render(<StaffAttendanceManagement casinoId="site" row={row} saved={saved}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Visit"}));
 fireEvent.change(screen.getByLabelText("Attendance purpose"),{target:{value:"visit"}});
 fireEvent.change(screen.getByLabelText("Reason for this change"),{target:{value:"Synthetic visit to HR"}});
 fireEvent.click(screen.getByRole("button",{name:"Save"}));
 await waitFor(()=>expect(saved).toHaveBeenCalledOnce());
 expect(state.rpc).toHaveBeenCalledWith("cms_staff_session_note",expect.objectContaining({p_casino:"site",p_session:"session",p_category:"visit",p_reason:"Synthetic visit to HR",p_request:expect.any(String)}));
 expect(state.rpc.mock.calls.some(([name])=>name==="cms_staff_correction_review")).toBe(false);
});
it.each(["manager","shift_manager","finance_manager","general_manager","boss","super_admin","hr"])("lets %s save an earlier checkout and illness in one operation",async role=>{
 state.roles=[role];mock();const saved=vi.fn().mockResolvedValue(undefined);
 render(<StaffCheckInProfile casinoId="site" station="Synthetic desk" row={row} now="2026-12-24T12:00:00Z" initialAction="end" onClose={vi.fn()} onSaved={saved}/>);
 await screen.findByRole("button",{name:"Edit attendance time"});
 fireEvent.change(screen.getByLabelText("Actual time (EAT)"),{target:{value:"2026-12-24T10:30"}});
 fireEvent.change(screen.getByLabelText("Departure reason"),{target:{value:"illness"}});
 fireEvent.change(screen.getByLabelText("Reason and source"),{target:{value:"Synthetic employee reported illness"}});
 const button=screen.getByRole("button",{name:"Confirm Check-out"});
 await waitFor(()=>expect(button).not.toBeDisabled());fireEvent.click(button);
 await waitFor(()=>expect(saved).toHaveBeenCalledOnce());
 expect(state.rpc).toHaveBeenCalledWith("cms_staff_departure_save",expect.objectContaining({p_time:"2026-12-24T10:30:00+03:00",p_departure_reason:"illness",p_fingerprint:"version-one",p_session:"session",p_employee:"employee"}));
 expect(state.rpc.mock.calls.filter(([name])=>/save$/.test(name))).toHaveLength(1);
});

it("records a new observed visit without reclassifying a completed working shift",async()=>{
 mock();const saved=vi.fn().mockResolvedValue(undefined);
 const completed={...row,presence:undefined,latest:{session_id:"old-work",employee_id:"employee",state:"ended",events:[],check_in_at:"2026-12-23T06:00:00Z",check_out_at:"2026-12-23T12:00:00Z",last_event_at:null,last_recorded_at:"2026-12-23T12:00:00Z",recorded_opened_at:"2026-12-23T06:00:00Z",has_unknown_times:false,planned:true}};
 render(<StaffAttendanceManagement casinoId="site" row={completed} saved={saved}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Visit"}));
 expect(screen.getByText("Record an observed visit now.")).toBeVisible();
 fireEvent.change(screen.getByLabelText("Reason for this change"),{target:{value:"Synthetic observed visit"}});
 fireEvent.click(screen.getByRole("button",{name:"Save"}));
 await waitFor(()=>expect(saved).toHaveBeenCalledOnce());
 expect(state.rpc).toHaveBeenCalledWith("cms_staff_visit_save",expect.objectContaining({p_employee:"employee",p_casino:"site"}));
 expect(state.rpc.mock.calls.some(([name])=>name==="cms_staff_session_note")).toBe(false);
});

it("confirms one unplanned arrival without closing the previous shift",async()=>{
 mock();
 const saved=vi.fn();
 render(<StaffCheckInProfile casinoId="site" station="Synthetic desk" row={row} now="2026-12-25T04:00:00Z"
  initialAction="start" restartId="session" canRestart onClose={vi.fn()} onSaved={saved}/>);
 const confirm=screen.getByRole("button",{name:"Confirm Check-in"});
 expect(confirm).toBeDisabled();
 fireEvent.change(screen.getByLabelText("Reason for unplanned arrival"),{target:{value:"Extra cover"}});
 fireEvent.click(confirm);
 await waitFor(()=>expect(saved).toHaveBeenCalledOnce());
 expect(state.rpc.mock.calls.filter(([name])=>name.endsWith("_record"))).toEqual([
  ["cms_staff_manual_record",expect.objectContaining({p_kind:"start",p_employee:"employee",p_plan_key:null,p_unplanned_reason:"Extra cover"})]
 ]);
});
