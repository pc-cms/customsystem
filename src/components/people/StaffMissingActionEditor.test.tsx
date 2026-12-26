import {afterEach,describe,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {StaffMissingActionEditor} from "./StaffMissingActionEditor";
const state=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock("./people-api",()=>({peopleRpc:state.rpc}));
const shift={plan_key:"staff:synthetic",employee_id:"a",full_name:"Avery Example",department:"Floor",plan_date:"2026-12-26",shift_code:"D",starts_at:"2026-12-26T09:00:00+03:00",ends_at:"2026-12-26T18:00:00+03:00"};
const people=[{id:"a",full_name:"Avery Example",label:"Avery Example",department:"Floor",active:true},{id:"b",full_name:"Bailey Example",label:"Bailey Example",department:"Floor",active:true},{id:"other",full_name:"Other Example",label:"Other Example",department:"Security",active:true}];
afterEach(()=>{cleanup();state.rpc.mockReset();});
describe("one-save missing shift action",()=>{
 it("saves a verified actual arrival once, with one reason and no approval dialog",async()=>{
  state.rpc.mockResolvedValue({session_id:"synthetic"});const saved=vi.fn(async()=>{});
  render(<StaffMissingActionEditor casinoId="site" shift={shift} action="manual" people={people} close={()=>{}} saved={saved}/>);
  expect(screen.getAllByLabelText("Reason")).toHaveLength(1);
  expect(screen.getAllByRole("button",{name:"Save"})).toHaveLength(1);
  expect(screen.getByRole("button",{name:"Save"})).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Actual arrival (EAT)"),{target:{value:"2026-12-26T11:35"}});
  fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"Actual arrival verified"}});
  const save=screen.getByRole("button",{name:"Save"});fireEvent.click(save);fireEvent.click(save);
  await waitFor(()=>expect(saved).toHaveBeenCalledOnce());
  expect(state.rpc).toHaveBeenCalledOnce();
  expect(state.rpc.mock.calls[0]).toEqual(["cms_staff_missing_action",expect.objectContaining({p_time:"2026-12-26T11:35:00+03:00",p_action:"manual",p_reason:"Actual arrival verified",p_request:expect.any(String)})]);
  expect(screen.queryByRole("dialog")).toBeNull();expect(screen.queryByRole("button",{name:/approve/i})).toBeNull();
 });
 it("uses only eligible employees and configured shift hours for replacement",async()=>{
  state.rpc.mockImplementation(async(name)=>name==="cms_staff_plan_options"?{can_change:true,shifts:[{code:"D",start:"09:00",end:"18:00"},{code:"N",start:"22:00",end:"06:00"}]}:{id:"change"});
  render(<StaffMissingActionEditor casinoId="site" shift={shift} action="change" people={people} close={()=>{}} saved={async()=>{}}/>);
  await screen.findByRole("option",{name:"N · 22:00–06:00 EAT"});
  expect(screen.queryByRole("option",{name:"Other Example"})).toBeNull();
  fireEvent.change(screen.getByLabelText("Employee"),{target:{value:"b"}});
  await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith("cms_staff_plan_options",expect.objectContaining({p_employee:"b"})));
  await waitFor(()=>expect(screen.getByLabelText("Shift")).not.toBeDisabled());
  fireEvent.change(screen.getByLabelText("Shift"),{target:{value:"N"}});
  fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"Confirmed cover"}});
  fireEvent.click(screen.getByRole("button",{name:"Save"}));
  await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith("cms_staff_missing_action",expect.objectContaining({p_action:"change",p_replacement:"b",p_shift:"N",p_reason:"Confirmed cover"})));
 });
 it("does not allow a shift change when the server denies write access",async()=>{
  state.rpc.mockResolvedValue({can_change:false,shifts:[]});
  render(<StaffMissingActionEditor casinoId="site" shift={shift} action="change" people={people} close={()=>{}} saved={async()=>{}}/>);
  await screen.findByText("Rota write permission is required to change this shift.");
  fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"A reason is not a permission"}});
  expect(screen.getByRole("button",{name:"Save"})).toBeDisabled();
  expect(state.rpc.mock.calls.filter(([method])=>method==="cms_staff_missing_action")).toHaveLength(0);
 });
 it("preserves the same request identity for an unchanged failed save",async()=>{
  state.rpc.mockRejectedValueOnce(Error("Synthetic conflict")).mockResolvedValue({session_id:"ok"});
  render(<StaffMissingActionEditor casinoId="site" shift={shift} action="manual" people={people} close={()=>{}} saved={async()=>{}}/>);
  fireEvent.change(screen.getByLabelText("Actual arrival (EAT)"),{target:{value:"2026-12-26T11:35"}});
  fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"Actual arrival verified"}});
  fireEvent.click(screen.getByRole("button",{name:"Save"}));await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button",{name:"Save"}));
  await waitFor(()=>expect(state.rpc).toHaveBeenCalledTimes(2));
  expect(state.rpc.mock.calls[1][1].p_request).toBe(state.rpc.mock.calls[0][1].p_request);
 });
});
