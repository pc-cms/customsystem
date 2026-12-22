import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openJournal,tick } from "./agent.mjs";
import { isapi,route } from "./contract.mjs";
import { openQueue } from "./queue.mjs";
import { adapter,cms,fakeTerminal,request } from "./wire.mjs";

const sample={site:"TEST-A",terminal:"test-arusha",employeeId:"001-7",person:"test-person",name:"Synthetic Example",revision:1};
const scope=[sample.site,sample.terminal];
const oldKey="synthetic-first-key", newKey="synthetic-rotated-key";
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),"staff-sync-test-"));
  let time=1000;
  const opts={now:()=>time,leaseMs:100,retryMs:50};
  const qfile=join(dir,"queue.sqlite"), afile=join(dir,"agent.sqlite");
  let queue=openQueue(qfile,opts), journal=openJournal(afile);
  let app=await cms(queue);
  const device=await fakeTerminal(sample.terminal);
  queue.rotate(...scope,oldKey);
  let agent={origin:app.origin,secret:oldKey,terminal:adapter(device.origin),journal};
  t.after(async ()=>{
    await Promise.all([app.close(),device.close()]);
    journal.close();queue.close();
    await rm(dir,{recursive:true,force:true});
  });
  return {
    device, advance:ms=>{time+=ms;},
    get queue(){return queue;},
    get app(){return app;},
    get agent(){return agent;},
    async restart(){
      await app.close();queue.close();journal.close();
      queue=openQueue(qfile,opts);journal=openJournal(afile);app=await cms(queue);
      agent={...agent,origin:app.origin,journal};
    },
  };
}
const post=(app,path,body={},secret=oldKey)=>request(app.origin,route+path,{body,secret});
const claim=app=>post(app,"/jobs/claim");
const ack=(app,lease,state="verified",code="created",secret=oldKey)=>
  post(app,"/jobs/"+lease.id+"/ack",{token:lease.token,state,code},secret);
const status=app=>request(app.origin,route+"/status");
const statusError=code=>error=>error.status===code;

test("one exact string ID through both HTTP hops, persistent queue, and status UI",async t=>{
  const h=await setup(t);
  const first=h.queue.setAssignment(sample);
  assert.equal(h.queue.setAssignment(sample).id,first.id);
  assert.throws(()=>h.queue.setAssignment({...sample,person:"test-unrelated",revision:2}),statusError(409));
  assert.throws(()=>h.queue.setAssignment({...sample,employeeId:17}),statusError(400));
  assert.equal((await status(h.app))[0].state,"queued");
  assert.deepEqual(await tick(h.agent),{state:"verified",code:"created"});
  assert.equal(h.device.records(),1);
  assert.deepEqual([...h.device.users.keys()],["001-7"]);
  const saved=h.device.users.get("001-7");
  assert.deepEqual([saved.doorRight,saved.localUIRight,saved.RightPlan,saved.numOfFP,saved.numOfFace],["",false,[],0,0]);
  await h.restart();
  assert.equal((await status(h.app))[0].state,"verified");
  assert.equal(await tick(h.agent),null);
  assert.match(await (await fetch(h.app.origin)).text(),/Очередь Hikvision/);
  assert.equal(h.device.records(),1);
});

test("lost ACK and two process restarts recover with exactly one device create",async t=>{
  const h=await setup(t);
  h.queue.setAssignment(sample);
  const send=(origin,path,opt)=>{
    if(path.endsWith("/ack")) throw Error("CMS disconnected before ACK");
    return request(origin,path,opt);
  };
  await assert.rejects(tick({...h.agent,send}),/disconnected/);
  assert.equal((await status(h.app))[0].state,"leased");
  h.advance(101);
  await h.restart();
  assert.deepEqual(await tick(h.agent),{state:"verified",code:"created"});
  assert.equal(h.device.records(),1);
});

test("atomic claim, duplicate ACK, wrong terminal and old key after rotation",async t=>{
  const h=await setup(t);
  h.queue.setAssignment(sample);
  h.queue.rotate(sample.site,"test-other","synthetic-other-terminal");
  assert.equal(await post(h.app,"/jobs/claim",{},"synthetic-other-terminal"),null);
  const simultaneous=await Promise.all([claim(h.app),claim(h.app)]);
  const [lease]=simultaneous.filter(Boolean);
  assert.equal(simultaneous.filter(Boolean).length,1);
  await assert.rejects(ack(h.app,lease,"verified","created","synthetic-other-terminal"),statusError(409));
  h.queue.rotate(...scope,newKey);
  await assert.rejects(claim(h.app),statusError(401));
  await assert.rejects(ack(h.app,lease),statusError(401));
  await assert.rejects(ack(h.app,lease,"verified","created",newKey),statusError(409));
  let used;
  const send=async (origin,path,opt)=>{
    const result=await request(origin,path,opt);
    if(path.endsWith("/claim")) used=result;
    return result;
  };
  await tick({...h.agent,secret:newKey,send});
  assert.deepEqual(await ack(h.app,used,"verified","created",newKey),{state:"verified",code:"created"});
  await assert.rejects(ack(h.app,used,"review","existing-conflict",newKey),statusError(409));
  assert.equal(h.device.records(),1);
});

test("failure before write delays retry; loss of the device create response requires review",async t=>{
  const h=await setup(t);
  h.queue.setAssignment(sample);
  let attempts=0;
  const terminal={...h.agent.terminal,
    capabilities:async ()=>{
      if(++attempts===1) throw Error("offline");
      return h.agent.terminal.capabilities();
    },
    create:async job=>{await h.agent.terminal.create(job);throw Error("response lost");},
  };
  assert.deepEqual(await tick({...h.agent,terminal}),{state:"retry",code:"terminal-unavailable"});
  assert.equal(await tick({...h.agent,terminal}),null);
  h.advance(51);
  assert.deepEqual(await tick({...h.agent,terminal}),{state:"review",code:"uncertain-create"});
  assert.equal(await tick(h.agent),null);
  assert.equal(h.device.records(),1);
});

test("stale assignment cannot write, and existing unbound profiles stay untouched",async t=>{
  const h=await setup(t);
  h.queue.setAssignment(sample);
  const terminal={...h.agent.terminal,find:async id=>{
    h.queue.setAssignment({...sample,revision:2,active:false});
    return h.agent.terminal.find(id);
  }};
  assert.deepEqual(await tick({...h.agent,terminal}),{state:"review",code:"stale"});
  assert.equal(h.device.records(),0);
  h.queue.setAssignment({...sample,revision:3});
  h.device.users.set(sample.employeeId,{employeeNo:sample.employeeId,name:sample.name});
  assert.deepEqual(await tick(h.agent),{state:"review",code:"existing-conflict"});
  assert.equal(h.device.records(),0);
});

test("portrait directions stay blocked and the device exposes no photo or roster operations",async t=>{
  const h=await setup(t);
  for(const operation of ["pull-portrait","push-portrait"]){
    h.queue.setAssignment({...sample,operation});
    assert.equal(await tick(h.agent),null);
  }
  assert.deepEqual((await status(h.app)).map(row=>row.code),["portrait-disabled","portrait-disabled"]);
  await assert.rejects(request(h.device.origin,"/ISAPI/Intelligent/FDLib/FDSearch",{body:{}}),statusError(404));
  await assert.rejects(request(h.device.origin,isapi+"/Search",{body:{UserInfoSearchCond:{EmployeeNoList:[]}}}),statusError(400));
  await assert.rejects(request("https://example.invalid","/"),/loopback/);
  assert.equal(h.device.records(),0);
});

test("an exact ID above the device limit is rejected without truncation",async t=>{
  const h=await setup(t);
  h.queue.setAssignment({...sample,employeeId:"00000000000000001"});
  const terminal={...h.agent.terminal,capabilities:async()=>({...await h.agent.terminal.capabilities(),maxId:16})};
  assert.deepEqual(await tick({...h.agent,terminal}),{state:"review",code:"invalid-profile"});
  assert.equal(h.device.records(),0);
});
