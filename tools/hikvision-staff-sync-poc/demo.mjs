import { mkdtemp,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { openJournal,tick } from "./agent.mjs";
import { openQueue } from "./queue.mjs";
import { adapter,cms,fakeTerminal } from "./wire.mjs";

const directory=await mkdtemp(join(tmpdir(),"synthetic-staff-sync-"));
const queue=openQueue(join(directory,"cms.sqlite"));
const journal=openJournal(join(directory,"agent.sqlite"));
const scope={site:"TEST-A",terminal:"test-arusha"};
const secret=randomUUID();
queue.rotate(scope.site,scope.terminal,secret);
const device=await fakeTerminal(scope.terminal);
const app=await cms(queue);
const agent={origin:app.origin,secret,terminal:adapter(device.origin),journal};
const sample={...scope,person:"test-person",revision:1,name:"Synthetic Employee",employeeId:"001-7"};
queue.setAssignment(sample);
queue.setAssignment({...sample,operation:"pull-portrait"});
queue.setAssignment({...sample,operation:"push-portrait"});
queue.setAssignment({...sample,person:"test-conflict",employeeId:"0008"});
device.users.set("0008",{employeeNo:"0008",name:"Synthetic Existing Employee"});
queue.setAssignment({...sample,person:"test-other",employeeId:"0010",terminal:"test-unavailable"});
for(let i=0;i<4;i++) await tick(agent);
console.log("Synthetic queue:",app.origin);
let closing=false;
async function shutdown(){
  if(closing)return;
  closing=true;
  await Promise.all([app.close(),device.close()]);
  journal.close();
  queue.close();
  await rm(directory,{recursive:true});
}
process.on("SIGINT",shutdown);
process.on("SIGTERM",shutdown);
