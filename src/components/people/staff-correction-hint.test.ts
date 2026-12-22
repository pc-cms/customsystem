import {describe,expect,it} from "vitest";
import {correctionHint,duplicateCorrection} from "./staff-correction-hint";
import type {ManualChange,StaffEvent,StaffProposal} from "./staff-desk";

const checkIn={event_id:"first",kind:"start",occurred_at:"2026-12-21T19:45:00Z",
 recorded_at:"2026-12-21T19:45:03Z",method:"hikvision",corrected:false} as const;
const checkout={event_id:"last",kind:"end",occurred_at:"2026-12-22T03:00:00Z",
 recorded_at:"2026-12-22T03:00:02Z",method:"hikvision",corrected:false} as const;
const event=(changes:ManualChange[],session_id:string|null="session"):StaffProposal=>({
 id:"correction",actor_id:"actor",employee_id:"synthetic",session_id,recorded_at:"2026-12-22T09:00:00Z",
 reason:"Verified record",source_reference:"Synthetic evidence",changes,review:null,
});
const addEnd=(time:string|null):ManualChange=>({operation:"append_manual",event_kind:"end",occurred_at:time});

describe("attendance correction evidence",()=>{
 it("shows the recorded overnight check-in and blocks a check-out with no verified time",()=>{
  const hint=correctionHint(event([addEnd(null)]),{state:"inside",events:[checkIn]});
  expect(hint).toMatchObject({label:"Missing check-out",blockApproval:true});
  expect(hint.evidence).toMatch(/21 Dec.*22:45 EAT.*Hikvision/);
  expect(hint.next).toContain("No check-out recorded");
  expect(hint.next).toContain("Verify exit time");
 });
 it("lets a reviewer inspect and save a valid next-day check-out",()=>{
  expect(correctionHint(event([addEnd(checkout.occurred_at)]),{state:"inside",events:[checkIn]}).blockApproval).toBeUndefined();
 });
 it("identifies a proposed missing check-in without claiming a time was actually recorded",()=>{
  const hint=correctionHint(event([{operation:"append_manual",event_kind:"start",occurred_at:checkIn.occurred_at}],null));
  expect(hint).toMatchObject({label:"Missing check-in",evidence:"Check-in was reported missing"});
 });
 it("shows recorded versus scheduled time for a late arrival",()=>{
  const hint=correctionHint(event([{operation:"change_time",target_event_id:"first",occurred_at:checkIn.occurred_at}]),{
   state:"ended",events:[checkIn,checkout],scheduledStart:"2026-12-21T19:00:00Z",
  });
  expect(hint.label).toBe("Late check-in");
  expect(hint.evidence).toMatch(/22:45 EAT.*Hikvision.*Scheduled.*22:00 EAT/);
 });
 it("distinguishes a recorded extra shift from a confirmed scheduled-time discrepancy",()=>{
  const proposal=event([{operation:"change_time",target_event_id:"last",occurred_at:checkout.occurred_at}]);
  expect(correctionHint(proposal,{state:"ended",events:[checkIn,checkout],extra:true}).label).toBe("Extra shift");
  expect(correctionHint(proposal,{state:"ended",events:[checkIn,checkout],scheduledEnd:"2026-12-22T02:30:00Z"}).label).toBe("Check-out differs from plan");
 });
 it("does not allow wrong event order or a duplicate mark",()=>{
  expect(correctionHint(event([addEnd("2026-12-21T18:30:00Z")]),{events:[checkIn]}))
   .toMatchObject({label:"Events out of order",blockApproval:true});
  expect(correctionHint(event([addEnd(checkout.occurred_at)]),{events:[checkIn,checkout]}))
   .toMatchObject({label:"Duplicate attendance",blockApproval:true});
 });
 it("only blocks the later identical request for the same employee and shift",()=>{
  const older={...event([addEnd(checkout.occurred_at)]),id:"older",recorded_at:"2026-12-22T08:59:00Z"};
  const proposal=event([addEnd("2026-12-22T06:00:00+03:00")]);
  expect(duplicateCorrection(proposal,[older,proposal])).toBe(true);
  expect(duplicateCorrection(older,[older,proposal])).toBe(false);
  expect(duplicateCorrection(proposal,[{...older,session_id:"another"}])).toBe(false);
 });
 it("does not infer an exit from a return or a temporary exit",()=>{
  const temporary:StaffEvent={...checkout,kind:"temporary_exit"};
  expect(correctionHint(event([addEnd(null)]),{state:"away",events:[checkIn,temporary]}))
   .toMatchObject({label:"Missing check-out",blockApproval:true});
 });
});
