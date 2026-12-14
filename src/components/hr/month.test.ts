import {describe,it,expect} from "vitest";
import {checkSheetImport,monthly,breaks,type Session,type Month} from "./month";
import type {MonthlyAttendanceRow} from "@/hooks/use-attendance-monthly";
const row={employee_id:"a",full_name:"Synthetic",department:"Floor",d:"2026-12-02",effective_hours:11,raw_value:"8L"} as MonthlyAttendanceRow;
const at=(dt:string)=>"2026-12-"+dt+":00+03:00";
const s:Session={id:"1",employee_id:"a",day:row.d,shift:"N",start_at:at("02T21:55"),end_at:at("03T06:05"),status:"closed",seconds:29400,
 events:(["start","temporary_exit","return","end"] as const).map((kind,i)=>({kind,time:at(["02T21:55","03T01:00","03T01:20","03T06:05"][i]),method:"manual_observation",corrected:false}))};
const sample:Month={from_day:row.d,actual:[s],plans:[{employee_id:"a",plan_key:"k",plan_date:row.d,shift_code:"N",starts_at:at("02T22:00"),ends_at:at("03T06:00"),department:"Floor",full_name:"Synthetic"}],leave:[]};
describe("HR month",()=>{
 it("separates time, breaks, plan, and payroll",()=>{
  expect(monthly([row],sample)[0]).toMatchObject({actual:29400,plan:28800,diff:600,pause:1200,sheet:39600,leave:0,late:1});
 });
 it("does not finalize open shifts or replace them with the plan",()=>{
  expect(monthly([row],{...sample,actual:[{...s,status:"open",seconds:null}]})[0]).toMatchObject({actual:null,diff:null,check:1});
 });
 it("ignores repeated ids, keeps a second shift",()=>{
  expect(monthly([row],{...sample,actual:[s,s,{...s,id:"2",seconds:5400}]})[0].actual).toBe(34800);
 });
 it("does not count decimal sick or suspension as annual leave",()=>{
  expect(monthly([{...row,raw_value:"7.5S"},{...row,d:"2026-12-03",raw_value:"SP"}],sample)[0]).toMatchObject({sick:1,suspended:1,leave:0});
 });
 it("flags approved leave with a punch",()=>{
  const l={employee_id:"a",first_day:row.d,last_day:row.d,kind:"Annual",log:[{action:"Approved"}]} as Month["leave"][number];
  expect(monthly([row],{...sample,leave:[l]})[0].days[0].label).toBe("Leave conflict");
 });
 it("does not infer a break length without a return",()=>expect(breaks({...s,events:s.events.slice(0,2)})).toBeNull());
 it("keeps missing plans and review durations unknown",()=>{
  expect(monthly([row],{...sample,plans:[{...sample.plans[0],starts_at:null}],actual:[{...s,status:"review",seconds:null}]})[0]).toMatchObject({actual:null,diff:null,plan:null});
 });
});

it("checks imported cells before overwriting any day",()=>{
 const v={id:"a",date:row.d,value:"8L"};
 expect(checkSheetImport([row],[v])).toBe("");
 expect(checkSheetImport([row],[v,v])).toMatch(/Duplicate/);
 expect(checkSheetImport([{...row,manual_hours:0}],[v])).toMatch(/manual/);
 expect(checkSheetImport([row],[{...v,value:"25"}])).toMatch(/Invalid/);
 expect(checkSheetImport([row],[{...v,id:"other"}])).toMatch(/outside/);
});
