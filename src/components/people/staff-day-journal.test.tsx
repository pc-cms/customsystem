import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {StaffDayJournal} from "./StaffDayJournal";
import {journalToday,moveStaffDay,type JournalRow} from "./staff-day-journal";
const mock=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock("./people-api",()=>({peopleRpc:mock.rpc,eat:(v:string)=>v}));
vi.mock("@/components/SignedImage",()=>({SignedImage:()=>null}));
const row:JournalRow={session_id:"session-a",employee_id:"avery",full_name:"Avery Example",department:"Floor",photo_url:null,business_date:"2026-12-28",date_basis:"actual",shift:"N",check_in_at:"2026-12-28T22:00:00+03:00",check_out_at:null,last_kind:"start",state:"incomplete",events:[{event_id:"native-a",kind:"start",occurred_at:"2026-12-28T22:00:00+03:00",recorded_at:"2026-12-28T22:00:03+03:00",method:"hikvision",corrected:false}],fingerprint:"old-fingerprint",missing_out:true,can_correct:true,audit:[]};
beforeEach(()=>{mock.rpc.mockReset();mock.rpc.mockImplementation(async(name,args)=>name==="cms_staff_day_journal"?{today:"2026-12-29",day:args.p_day||"2026-12-29",observed_at:"2026-12-29T10:00:00+03:00",can_previous:true,has_more:false,rows:[row]}:{status:"saved"});});
afterEach(cleanup);
it("uses the 07:00 EAT boundary, including midnight and year rollover",()=>{
 expect(journalToday("2027-01-01T06:59:59+03:00")).toBe("2026-12-31");
 expect(journalToday("2027-01-01T07:00:00+03:00")).toBe("2027-01-01");
 expect(journalToday("2026-12-29T00:00:00+03:00")).toBe("2026-12-28");
 expect(moveStaffDay("2027-01-01",-1)).toBe("2026-12-31");
});
it("moves backward and forward by workday and returns to server Today",async()=>{
 render(<StaffDayJournal casinoId="aru" close={()=>{}}/>);
 await screen.findByText("2026-12-29");expect(screen.getByRole("button",{name:"Next business day"})).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:"Previous business day"}));await screen.findByText("2026-12-28");
 fireEvent.click(screen.getByRole("button",{name:"Previous business day"}));await screen.findByText("2026-12-27");
 fireEvent.click(screen.getByRole("button",{name:"Next business day"}));await screen.findByText("2026-12-28");
 fireEvent.click(screen.getByRole("button",{name:"Today"}));await screen.findByText("2026-12-29");
});
it("keeps multiple intervals for the same person and explicit missing-out",async()=>{
 mock.rpc.mockResolvedValueOnce({today:"2026-12-29",day:"2026-12-28",can_previous:true,has_more:false,rows:[row,{...row,session_id:"session-b",check_in_at:"2026-12-28T12:00:00+03:00",check_out_at:"2026-12-28T15:00:00+03:00",missing_out:false,state:"ended"}]});
 render(<StaffDayJournal casinoId="aru" close={()=>{}}/>);
 expect(await screen.findByText("Missing check-out")).toBeInTheDocument();expect(screen.getAllByText("Avery Example")).toHaveLength(2);expect(screen.getByText("Checked out")).toBeInTheDocument();
});
it("submits actual historical date and time with one reason and one Save",async()=>{
 render(<StaffDayJournal casinoId="aru" close={()=>{}}/>);await screen.findByText("Avery Example");
 fireEvent.click(screen.getByRole("button",{name:"Previous business day"}));await screen.findByText("2026-12-28");
 fireEvent.click(screen.getByRole("button",{name:"Correct checkout for Avery Example"}));
 expect(screen.getAllByLabelText("Reason")).toHaveLength(1);expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
 fireEvent.change(screen.getByLabelText("Actual check-out (EAT)"),{target:{value:"2026-12-29T06:00"}});
 fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"Confirmed from the actual departure record"}});
 fireEvent.click(screen.getByRole("button",{name:"Save"}));
 await waitFor(()=>expect(mock.rpc.mock.calls.filter(([n])=>n==="cms_staff_day_checkout")).toHaveLength(1));
 expect(mock.rpc.mock.calls.find(([n])=>n==="cms_staff_day_checkout")?.[1]).toMatchObject({p_day:"2026-12-28",p_at:"2026-12-29T06:00:00+03:00",p_session:"session-a",p_fingerprint:"old-fingerprint"});
});
it("does not offer a correction the server denied",async()=>{
 mock.rpc.mockResolvedValueOnce({today:"2026-12-29",day:"2026-12-26",can_previous:true,has_more:false,rows:[{...row,can_correct:false}]});
 render(<StaffDayJournal casinoId="aru" close={()=>{}}/>);await screen.findByText("Avery Example");expect(screen.getByText("Read only")).toBeInTheDocument();expect(screen.queryByRole("button",{name:/Correct checkout/})).not.toBeInTheDocument();
});
it("shows denied/stale server errors without a second approval",async()=>{
 mock.rpc.mockImplementation(async(name)=>{if(name==="cms_staff_day_checkout")throw Error("Attendance changed");return {today:"2026-12-29",day:"2026-12-28",can_previous:true,has_more:false,rows:[row]};});
 render(<StaffDayJournal casinoId="aru" close={()=>{}}/>);await screen.findByText("Avery Example");fireEvent.click(screen.getByRole("button",{name:/Correct checkout/}));
 fireEvent.change(screen.getByLabelText("Actual check-out (EAT)"),{target:{value:"2026-12-29T06:00"}});fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"Confirmed source"}});fireEvent.click(screen.getByRole("button",{name:"Save"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("Attendance changed");expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
it("offers a next page without discarding earlier intervals",async()=>{
 mock.rpc.mockImplementation(async(_name,args)=>({today:"2026-12-29",day:"2026-12-29",can_previous:true,has_more:args.p_offset===0,rows:[{...row,session_id:args.p_offset?"second":"first"}]}));
 render(<StaffDayJournal casinoId="aru" close={()=>{}}/>);fireEvent.click(await screen.findByRole("button",{name:"Load more intervals"}));await waitFor(()=>expect(screen.getAllByText("Avery Example")).toHaveLength(2));
});
