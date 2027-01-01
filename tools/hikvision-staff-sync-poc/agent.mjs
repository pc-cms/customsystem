import { DatabaseSync } from "node:sqlite";
import { hasNoAccess, readback, route, validateProfile } from "./contract.mjs";
import { Rejected } from "./queue.mjs";
import { request } from "./wire.mjs";

export function openJournal(file) {
  const db=new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS journal(id TEXT PRIMARY KEY,state TEXT);");
  return {
    get:id=>db.prepare("SELECT state FROM journal WHERE id=?").get(id)?.state,
    start:id=>db.prepare("INSERT INTO journal VALUES(?,'creating') ON CONFLICT DO NOTHING").run(id).changes===1,
    verify:id=>db.prepare("UPDATE journal SET state='verified' WHERE id=? AND state='creating'").run(id),
    close:()=>db.close(),
  };
}

export async function tick({origin,secret,terminal,journal,send=request}) {
  const cms=(path,body)=>send(origin,route+path,{body,secret});
  const claim=await cms("/jobs/claim",{});
  if (!claim) return null;
  const {id,token,job}=claim;
  const ack=(state,code)=>cms("/jobs/"+id+"/ack",{token,state,code});
  if (job.operation!=="ensure-person") return ack("blocked","portrait-disabled");
  let capabilities, found;
  try {
    capabilities=await terminal.capabilities();
    if (capabilities.terminal===job.terminal && validateProfile(job,capabilities))
      found=await terminal.find(job.employeeId);
  } catch {
    return ack("retry","terminal-unavailable");
  }
  if (capabilities.terminal!==job.terminal) return ack("blocked","wrong-device");
  if (!validateProfile(job,capabilities)) return ack("review","invalid-profile");
  const receipt=journal.get(id);
  if (receipt==="creating") return ack("review","uncertain-create");
  if (found) {
    if (readback(found,job) && (job.linked || (receipt==="verified" && hasNoAccess(found))))
      return ack("verified",job.linked?"linked":"created");
    return ack("review","existing-conflict");
  }
  if (receipt || job.linked) return ack("review","readback-mismatch");
  // Changes to assignment or agent key are checked again before recording a device intent.
  try { await cms("/jobs/"+id+"/check",{token}); }
  catch(error) {
    if (error instanceof Rejected && error.status===409) return ack("review","stale");
    throw error;
  }
  if (!journal.start(id)) return ack("review","uncertain-create");
  try {
    await terminal.create(job);
    found=await terminal.find(job.employeeId);
  } catch {
    return ack("review","uncertain-create");
  }
  if (!readback(found,job) || !hasNoAccess(found)) return ack("review","readback-mismatch");
  journal.verify(id);
  return ack("verified","created");
}

export async function runAgent(config,{signal,baseMs=90_000,maxMs=900_000,random=Math.random}={}) {
  const {setTimeout:sleep}=await import("node:timers/promises");
  let delay=baseMs;
  while (!signal?.aborted) {
    try { await tick(config); delay=baseMs; }
    catch(error) {
      if (error instanceof Rejected && error.status===401) throw error;
      delay=Math.min(delay*2,maxMs);
    }
    try { await sleep(Math.min(maxMs,delay*(0.8+0.4*random())),undefined,{signal}); }
    catch(error) { if (!signal?.aborted) throw error; }
  }
}
