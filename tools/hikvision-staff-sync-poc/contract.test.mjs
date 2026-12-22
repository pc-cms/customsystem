import assert from "node:assert/strict";
import test from "node:test";
import { execute, portraitEligible, queue } from "./contract.mjs";

const job = {site:"TEST-A",terminal:"test-terminal",employeeId:"001-7",person:"test-person",
  operation:"ensure-person",revision:1,name:"Synthetic Employee"};
const agent = {id:"test-agent",site:job.site,terminal:job.terminal,operations:["ensure-person"]};
const key = JSON.stringify([job.site,job.terminal,job.employeeId]);
const fixture = () => {
  const roster = new Map();
  const state = {
    terminal: {id:job.terminal,site:job.site,capabilities:{idPattern:/^[0-9-]+$/,maxIdLength:16,maxNameLength:32},
      search:number=>roster.get(number),
      create:person=>{
        assert(!roster.has(person.employeeId));
        assert.deepEqual([person.access,person.credentials],[false,[]]);
        roster.set(person.employeeId,person);
      }},
    links:new Map(),journal:new Map(),current:()=>job,approvePortrait:()=>false,
  };
  return {roster,state};
};

test("exact CMS ID is preserved across a lost acknowledgement", () => {
  let clock=0;
  const cms=queue([job],()=>clock);
  const {state,roster}=fixture();
  const first=cms.claim(agent);
  assert.equal(execute(first,state),"verified");
  clock=61_000;
  const retried=cms.claim(agent);
  assert.equal(retried.id,first.id);
  assert.throws(()=>cms.ack(agent,first,"verified"),/lease/);
  assert.equal(execute(retried,state),"verified");
  assert.equal(cms.ack(agent,retried,"verified"),"verified");
  assert.equal(cms.ack(agent,retried,"verified"),"verified");
  assert.throws(()=>cms.ack(agent,retried,"review"),/differs/);
  assert.equal(cms.claim(agent),null);
  assert.deepEqual([...roster.keys()],["001-7"]);
});

test("queue and ACK enforce site, device, role and revocation", () => {
  const cms=queue([job],()=>0);
  for(const other of [{site:"TEST-B"},{terminal:"other"},{operations:[]},{revoked:true}])
    assert.equal(cms.claim({...agent,...other}),null);
  const claim=cms.claim(agent);
  for(const other of [{site:"TEST-B"},{terminal:"other"},{id:"another-agent"},{revoked:true}])
    assert.throws(()=>cms.ack({...agent,...other},claim,"verified"),/scope/);
  assert.throws(()=>queue([job,job],()=>0),/duplicate/);
});

test("existing unbound row, wrong identity and stale assignment are held for review", () => {
  const {state,roster}=fixture();
  const claim={id:"test-job",job};
  roster.set(job.employeeId,{employeeId:job.employeeId,name:job.name});
  assert.equal(execute(claim,state),"review");
  state.links.set(key,job.person);
  assert.equal(execute(claim,state),"verified");
  roster.set(job.employeeId,{employeeId:job.employeeId,name:"Different Synthetic Name"});
  assert.equal(execute(claim,state),"review");
  state.current=()=>({...job,revision:2});
  assert.equal(execute(claim,state),"review");
  assert.equal(roster.size,1);
});

test("create timeout stays in review, preventing blind second writes", () => {
  const {state,roster}=fixture();
  const create=state.terminal.create;
  let writes=0;
  state.terminal.create=person=>{writes++;create(person);throw Error("response lost");};
  for(let i=0;i<2;i++) assert.equal(execute({id:"test-failed",job},state),"review");
  assert.equal(writes,1);
  assert.equal(roster.size,1);
});

test("photos are blocked in both directions without an approved adapter", () => {
  const {state,roster}=fixture();
  state.links.set(key,job.person);
  for(const operation of ["pull-portrait","push-portrait"]) {
    const claim={id:"test-photo",job:{...job,operation,portrait:{version:2,sha256:"9".repeat(64)}}};
    state.terminal.capabilities.standalonePortrait=false;
    state.approvePortrait=()=>true;
    assert.equal(portraitEligible(claim.job,state),false);
    state.terminal.capabilities.standalonePortrait=true;
    state.approvePortrait=()=>false;
    assert.equal(portraitEligible(claim.job,state),false);
    state.approvePortrait=()=>true;
    assert.equal(portraitEligible(claim.job,state),true);
    assert.equal(portraitEligible({...claim.job,portrait:{version:1,sha256:"bad-digest"}},state),false);
    assert.equal(execute(claim,state),"blocked");
  }
  assert.equal(roster.size,0);
});

test("device cannot get a shortened or normalized employee ID", () => {
  const {state,roster}=fixture();
  state.terminal.capabilities.idPattern=/^[0-9]+$/;
  assert.equal(execute({id:"test-id",job},state),"review");
  assert.equal(roster.size,0);
});
