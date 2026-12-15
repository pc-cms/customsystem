import {inspectRota,slot,readSlots} from "./rota";
import {available,timing} from "./month";
import {payrollCheck} from "./payrollCheck";
import type {PayrollEntry,Employee,BankExportRow} from "@/hooks/use-payroll";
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

it("checks the exact slot for late and early, with no guess on an unlinked session",()=>{
 const t={...s,plan_key:"k",start_at:at("02T22:13"),end_at:at("03T05:41")};
 expect(timing(t,sample.plans)).toEqual({late:780,early:1140});
 expect(timing({...t,plan_key:null},sample.plans)).toEqual({late:null,early:null});
 expect(monthly([row],{...sample,actual:[{...t,plan_key:"other"}]})[0]).toMatchObject({diff:null,check:1});
});
it("tracks committed annual leave independently from the master",()=>{
 expect(available({earned:15,used:2,sold:1,approved:3.5})).toBe(8.5);
});
it("can draft two shifts, reject unknown times and flag overnight overlap",()=>{
 const work=(date:string,value:string,leave=false)=>({date,list:readSlots(value,new Map([["N",slot("N","22:00","06:00")]])),leave});
 const d=work("2026-12-01","08:00-12:00 / 14:00-18:00");
 expect(inspectRota([d]).total).toBe(28800);
 expect(inspectRota([work(d.date,"N"),work("2026-12-02","05:00-09:00")]).issues[d.date]).toBe("Overlap");
 expect(inspectRota([work(d.date,"N",true)]).issues[d.date]).toBe("Leave conflict");
 expect(inspectRota([work(d.date,"?")]).total).toBeNull();
});
it("checks a mid-month contract, holiday, off-day, banking, raw bonus source and loan",()=>{
 const entry={id:"e",employee_id:"a",casino_id:"c",period_id:"p",prorata_days:15,prorata_factor:.5,worked_days:2,worked_hours:20,public_holiday_worked:1,off_days:1,off_days_hours:10,overtime_hours:2,loan_installment:45,net_salary:1250,night_allowance_hours:10,missing_days:0} as PayrollEntry;
 const data={entry,month:"2026-11-01",person:{casino_id:"c",employment_date:"2026-11-03",termination_date:"2026-11-17"} as Employee,
 bank:[{period_id:"p",employee_id:"a",bank_code:"SYN",account_number:"demo",amount:1250} as BankExportRow],
 settings:{working_days:1,hours_per_month:16,overtime_enabled:true},payment:45,
 actual:[{...s,seconds:72000,shift:"N"}],
 sheet:Array.from({length:30},(_,i)=>({...row,d:"2026-11-"+String(i+1).padStart(2,"0"),raw_value:i===2||i===3?"10":"",effective_hours:i===2||i===3?10:0,is_holiday:i===2}))};
 expect(payrollCheck(data)).toEqual([]);
 const warnings=payrollCheck({...data,bank:[],payment:100,entry:{...entry,overtime_hours:9},sheet:data.sheet.map(x=>({...x,raw_value:""}))}).map(x=>x.issue).join("/");
 for(const match of ["Loan payments","Overtime","Tips / bonus","bank export"])expect(warnings).toContain(match);
});
