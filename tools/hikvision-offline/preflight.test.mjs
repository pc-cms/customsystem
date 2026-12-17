import assert from "node:assert/strict";
import {preflight,personId,syntheticSession,staffMasterIdentity,TARGET} from "./preflight.mjs";
const scope={casino_code:"ARU",casino_id:"synthetic-aru",terminal_id:"synthetic-terminal"};
// This profile is ONLY a fixture, not the device's capabilities.
const profile={...TARGET,verified:true,evidence:"SYNTHETIC FIXTURE ONLY",idMaxLength:24,
 allowedCharacters:[..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"],leadingZeroAllowed:true};
const employee=(id="synthetic-assignment",employee_id="0007")=>({assignment_id:id,employee_id,casino_id:scope.casino_id,
 payroll_status:"active",deleted_at:null,moved_out_at:null,termination_date:null});
const map=(changes={})=>({...scope,person_id:"synthetic-assignment",assignment_id:"synthetic-assignment",
 employee_id:"0007",reviewed:true,...changes});
const input=(changes={})=>({scope,asOf:"2026-12-17",roster:[employee()],moves:[],mappings:[],
 inventory:{complete:true,ids:[]},profile,...changes});
let checks=0;
function test(name,f){ f(); checks++; console.log("PASS "+name); }
test("keeps leading zeros byte for byte without approving import",()=>{
 const r=preflight(input()); assert.equal(r.rows[0].employee_id,"0007");
 assert.equal(r.rows[0].status,"candidate_create_only");assert.equal(r.import_authorized,false);
});
test("zero and hyphen variants do not collide through normalization",()=>{
 const r=preflight(input({roster:[employee("one","0007"),employee("two","7"),employee("three","ARU-7"),employee("four","ARU7")]}));
 assert.equal(r.summary.statuses.candidate_create_only,4);
});
test("profile must match exact model and build",()=>{
 for(const p of [null,{...profile,firmware:"other"},{...profile,model:"other"},{...profile,verified:false}])
 assert.equal(preflight(input({profile:p})).rows[0].status,"profile_unverified");
});
test("firmware rejecting zeros holds the ID without inventing another number",()=>{
 assert.equal(preflight(input({profile:{...profile,leadingZeroAllowed:false}})).rows[0].status,"unsupported_employee_id");
});
test("missing employee number never falls back to UUID",()=>{
 assert.equal(preflight(input({roster:[employee("567890ab-1234-4321-9012-0123456789ab",null)]})).rows[0].status,"missing_employee_id");
});
test("numbers are not silently cast to strings",()=>{
 assert.throws(()=>preflight(input({roster:[employee("one",7)]})),/text/);
 assert.throws(()=>preflight(input({inventory:{complete:true,ids:[7]}})),/text/);
});
test("reviewed mapping reuses existing identity",()=>{
 const r=preflight(input({mappings:[map()],inventory:{complete:true,ids:["0007"]}}));
 assert.equal(r.rows[0].status,"keep_existing");
});
test("missing mapped record is held instead of recreated",()=>{
 assert.equal(preflight(input({mappings:[map()]})).rows[0].status,"missing_mapped_terminal_record");
});
test("existing unlinked terminal ID is never overwritten",()=>{
 assert.equal(preflight(input({inventory:{complete:true,ids:["0007"]}})).rows[0].status,"unmapped_existing_terminal_id");
});
test("an alternate terminal number is rejected instead of becoming a second identity",()=>{
 assert.throws(()=>preflight(input({mappings:[map({terminal_employee_id:"7001"})]})),/invalid_mapping/);
 assert.equal(preflight(input({roster:[employee("synthetic-assignment","ARU-0007")],
 profile:{...profile,allowedCharacters:[..."0123456789"]}})).rows[0].status,"unsupported_employee_id");
});
test("Staff Master projection preserves the one stored Employee ID exactly",()=>{
 const p=staffMasterIdentity({...employee(),"id":"internal-uuid",full_name:"private name",bank:"private bank"},"00-007");
 assert.equal(p.assignment_id,"internal-uuid");assert.equal(p.employee_id,"00-007");
 assert.equal(Object.hasOwn(p,"full_name"),false);assert.equal(Object.hasOwn(p,"bank"),false);
 assert.equal(Object.hasOwn(p,"employee_no"),false);
 assert.equal(Object.hasOwn(p,"terminal_employee_id"),false);
 assert.throws(()=>staffMasterIdentity({id:"x"},7),/identity/);
});
test("duplicate CMS numbers block both assignments",()=>{
 const r=preflight(input({roster:[employee("one"),employee("two")]}));
 assert.equal(r.summary.statuses.duplicate_employee_id,2);
});
test("duplicate terminal IDs are counted and block reuse",()=>{
 const r=preflight(input({mappings:[map()],inventory:{complete:true,ids:["0007","0007"]}}));
 assert.equal(r.summary.duplicate_terminal_ids,1);assert.equal(r.rows[0].status,"duplicate_terminal_id");
});
test("one terminal ID cannot map to two people",()=>{
 assert.equal(preflight(input({mappings:[map(),map({person_id:"other",assignment_id:"other"})]})).rows[0].status,"mapping_conflict");
});
test("incomplete inventory cannot authorize readiness",()=>{
 assert.throws(()=>preflight(input({inventory:{complete:false,ids:[]}})),/incomplete_terminal_inventory/);
});
test("foreign casino and terminal scope are refused",()=>{
 assert.throws(()=>preflight(input({scope:{...scope,casino_code:"MBY"}})),/scope/);
 assert.throws(()=>preflight(input({mappings:[map({terminal_id:"foreign"})]})),/mapping/);
});
const moves=[{person:"root",prior:"root",next_id:"visit-two"},{person:"root",prior:"visit-two",next_id:"visit-three"}];
test("returning employee keeps root identity across new assignment IDs",()=>{
 assert.equal(personId("visit-three",moves),"root");
});
test("transferred, deleted, inactive and ended assignments excluded",()=>{
 const r=preflight(input({roster:[employee(),{...employee("old","A"),moved_out_at:"2026-12-16T00:00:00Z"},
 {...employee("deleted","B"),deleted_at:"2026-12-16T00:00:00Z"},
 {...employee("inactive","C"),payroll_status:"inactive"},{...employee("ended","D"),termination_date:"2026-12-17"}]}));
 assert.equal(r.summary.active_assignments,1);assert.equal(r.summary.excluded_assignments,4);
});
test("old mapping held on assignment change even for same person",()=>{
 const r=preflight(input({roster:[employee("visit-three")],moves,
 mappings:[map({person_id:"root",assignment_id:"root"})]}));
 assert.equal(r.rows[0].status,"mapping_assignment_or_number_changed");
});
test("simultaneous active assignments for same person are held",()=>{
 const r=preflight(input({roster:[employee("root","A"),employee("visit-three","B")],moves}));
 assert.equal(r.summary.statuses.duplicate_active_person,2);
});
test("corrupt, cyclic and incomplete lineages are refused",()=>{
 assert.throws(()=>personId("visit-three",[moves[1]]),/incomplete/);
 assert.throws(()=>personId("root",[{person:"root",prior:"visit-three",next_id:"root"},...moves]),/cycle/);
});
test("preflight does not mutate its inputs or return names in summary",()=>{
 const x=input();const before=JSON.stringify(x);const r=preflight(x);
 assert.equal(JSON.stringify(x),before);assert.equal(JSON.stringify(r.summary).includes("synthetic-assignment"),false);
});
const session=()=>syntheticSession({scope:{...scope,synthetic:true},profile,mappings:[map({synthetic:true})]});
const mark=(source_event_id,action,minute="00",extra={})=>({synthetic:true,source_event_id,employee_id:"0007",
 occurred_at:"2026-12-17T12:"+minute+":00+03:00",action,...extra});
test("synthetic runner refuses ordinary or unmarked mappings",()=>{
 assert.throws(()=>syntheticSession({scope,profile,mappings:[map()]}),/synthetic/);
 assert.throws(()=>syntheticSession({scope:{...scope,synthetic:true},profile,mappings:[map()]}),/synthetic/);
});
test("four distinct states and replay produce exactly four test facts",()=>{
 const s=session(),ev=[mark("1","start"),mark("2","temporary_exit","10"),mark("3","return","20"),mark("4","end","30")];
 for(const e of ev){assert.equal(s.accept(e),"accepted");assert.equal(s.accept(e),"duplicate");}
 const r=s.snapshot();assert.equal(r.facts.length,4);assert.ok(r.facts.every(e=>e.employee_id==="0007"));assert.equal(r.production_writes,false);
 assert.ok(r.facts.every(e=>e.excluded_from_payroll));assert.equal(r.mode,"synthetic_only");
 r.facts.pop();assert.equal(s.snapshot().facts.length,4);
});
test("changed replay is a conflict and cannot replace history",()=>{
 const s=session();assert.equal(s.accept(mark("1","start")),"accepted");
 assert.equal(s.accept(mark("1","end")),"conflict");assert.equal(s.snapshot().facts.length,1);
});
test("unknown employee, invalid order, date and payload are held",()=>{
 const s=session();
 assert.equal(s.accept(mark("1","end")),"review_order");
 assert.equal(s.accept(mark("2","start","00",{employee_id:"7"})),"review_mapping");
 assert.equal(s.accept(mark("3","start","00",{occurred_at:"2026-02-30T12:00:00+03:00"})),"review_time");
 assert.equal(s.accept(mark("4","start","00",{photo:"forbidden"})),"invalid");
 assert.equal(s.accept(mark("5","start","00",{synthetic:false})),"invalid");
 assert.equal(s.snapshot().facts.length,0);
});
console.log(JSON.stringify({checks,synthetic_only:true,production_writes:false}));
