import React from "react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {render,screen,fireEvent,cleanup,waitFor} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import AttendanceMonthly from "@/pages/AttendanceMonthly";
import {TerminalLink} from "@/components/staff-master/TerminalLink";

const api=vi.hoisted(()=>({rpc:vi.fn(),roles:["manager"]}));
vi.mock("./people-api",()=>({PEOPLE_BUILD_ENABLED:true,peopleRpc:api.rpc}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:api.roles,user:{id:"synthetic"}})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:"location",activeCasino:{id:"location",name:"Synthetic"}})}));
vi.mock("@/hooks/use-module-permissions",()=>({useModuleWrite:()=>true}));
vi.mock("@/hooks/use-attendance-monthly",()=>({
 useMonthlyAttendance:()=>({data:[]}),useHolidays:()=>({data:[]}),useSetAttendanceHours:()=>({}),useSetAttendanceCode:()=>({}),
 useUpsertHoliday:()=>({}),useDeleteHoliday:()=>({})
}));
vi.mock("@/components/layout/PageShell",()=>({PageShell:({children}:{children:React.ReactNode})=><main>{children}</main>,PageSection:({children}:{children:React.ReactNode})=><section>{children}</section>}));
vi.mock("@/components/layout/PageHeader",()=>({PageHeader:({children}:{children:React.ReactNode})=><header>{children}</header>}));
beforeEach(()=>{api.rpc.mockReset();api.roles=["manager"];});
afterEach(cleanup);

it("opens actual shifts on Monthly Attendance and excludes open or disputed hours",async()=>{
 const shift={employee_id:"one",name:"Synthetic Shift",day:"2026-01-31",department:"Pit",shift:"N",
  start_at:"2026-01-31T21:00:00+03:00",end_at:"2026-02-01T05:30:00+03:00",seconds:30600,
  events:[{kind:"start",method:"manual_observation",time:"2026-01-31T21:00:00+03:00"},
   {kind:"temporary_exit",method:"rfid_unverified",time:"2026-01-31T23:30:00+03:00"},
   {kind:"return",method:"hikvision",time:"2026-01-31T23:40:00+03:00"},
   {kind:"end",method:"manual_confirmed_record",time:"2026-02-01T05:30:00+03:00",corrected:true}]};
 api.rpc.mockResolvedValueOnce({presence:true,staff_actual:true}).mockResolvedValue([{...shift,id:"closed",status:"closed"},{...shift,id:"open",end_at:null,status:"open"},{...shift,id:"bad",status:"review"}]);
 render(<MemoryRouter><AttendanceMonthly/></MemoryRouter>);
 expect(await screen.findByText(/1 closed · 8h 30m · 1 open · 1 to review/)).toBeTruthy();
 expect(screen.getAllByText(/05:30 · 2026-02-01/).length).toBeGreaterThan(0);
 expect(screen.getAllByText(/Return · 23:40 · Hikvision/).length).toBeGreaterThan(0);
 expect(screen.queryByText("Import from Excel")).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"Timesheet"}));
 expect(screen.getByText("Import from Excel")).toBeTruthy();
 expect(api.rpc).toHaveBeenCalledTimes(2);
});
it("keeps the original timesheet when attendance is disabled here",async()=>{
 api.rpc.mockResolvedValueOnce({presence:true,staff_actual:false});
 render(<MemoryRouter><AttendanceMonthly/></MemoryRouter>);
 expect(await screen.findByText("Import from Excel")).toBeTruthy();
 expect(screen.queryByText("Actual shifts")).toBeNull();
 expect(api.rpc).toHaveBeenCalledTimes(1);
});
it("does not request actual history as Reception",()=>{
 api.roles=["reception"];
 render(<MemoryRouter><AttendanceMonthly/></MemoryRouter>);
 expect(api.rpc).not.toHaveBeenCalled();
 expect(screen.queryByText("Actual shifts")).toBeNull();
});
it("links only an explicitly selected terminal to the existing employee and keeps leading zeroes",async()=>{
 api.rpc.mockResolvedValueOnce([{id:"one",label:"First"},{id:"two",label:"Second"}]).mockResolvedValueOnce("existing");
 render(<TerminalLink casinoId="location" employees={[{id:"staff",department:"Pit",full_name:"Synthetic",payroll_status:"active"}]}/>);
 fireEvent.click(screen.getByText("Terminal ID"));
 const terminal=await screen.findByLabelText("Terminal");
 expect(terminal).toHaveValue("");
 fireEvent.change(terminal,{target:{value:"two"}});
 fireEvent.change(screen.getByLabelText("Staff member"),{target:{value:"staff"}});
 fireEvent.change(screen.getByLabelText("Terminal employee ID"),{target:{value:"0007"}});
 fireEvent.click(screen.getByText("Link ID"));
 await waitFor(()=>expect(api.rpc).toHaveBeenLastCalledWith("cms_hik_link",{p_casino:"location",p_source:"two",p_employee:"staff",p_number:"0007"}));
 expect(await screen.findByText(/Already linked/)).toBeTruthy();
});
