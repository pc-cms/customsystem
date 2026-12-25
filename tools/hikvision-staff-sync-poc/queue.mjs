import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export class Rejected extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
const digest = value => createHash("sha256").update(value).digest("hex");
const outcomes = {
  verified:new Set(["created","linked"]),
  review:new Set(["existing-conflict","readback-mismatch","uncertain-create","invalid-profile","stale"]),
  blocked:new Set(["portrait-disabled","wrong-device"]),
  retry:new Set(["terminal-unavailable"]),
};

export function openQueue(file,{now=Date.now,leaseMs=60_000,retryMs=120_000}={}) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;");
  db.exec(
    "CREATE TABLE IF NOT EXISTS agents(key TEXT PRIMARY KEY, site TEXT NOT NULL, terminal TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS assignments(site TEXT, terminal TEXT, employee TEXT, person TEXT, name TEXT, revision INTEGER, active INTEGER," +
    " PRIMARY KEY (site,terminal,employee));" +
    "CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, site TEXT, terminal TEXT, employee TEXT, person TEXT, name TEXT," +
    " revision INTEGER, operation TEXT, state TEXT DEFAULT 'queued', code TEXT, token TEXT, key TEXT, until_ms INTEGER," +
    " ready_ms INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, ack_state TEXT, ack_code TEXT, UNIQUE(site,terminal,employee,revision,operation));" +
    "CREATE TABLE IF NOT EXISTS links(site TEXT, terminal TEXT, employee TEXT, person TEXT, PRIMARY KEY(site,terminal,employee));"
  );
  const txn = action => {
    db.exec("BEGIN IMMEDIATE");
    try { const value=action(); db.exec("COMMIT"); return value; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  };
  const getJob = id => db.prepare("SELECT * FROM jobs WHERE id=?").get(id);
  const lookup = (table, row) => db.prepare("SELECT * FROM "+table+" WHERE site=? AND terminal=? AND employee=?")
    .get(row.site,row.terminal,row.employee);
  function authenticate(secret) {
    const a = db.prepare("SELECT * FROM agents WHERE key=?").get(digest(secret||""));
    if (!a) throw new Rejected(401,"agent key rejected");
    return a;
  }
  function isCurrent(row) {
    const current = lookup("assignments",row);
    return current?.active === 1 && current.revision === row.revision && current.person === row.person;
  }
  function authorize(a,row,token) {
    if (!row || row.site!==a.site || row.terminal!==a.terminal || row.key!==a.key || row.token!==token)
      throw new Rejected(409,"lease or scope changed");
  }
  function mark(row,state,code) {
    db.prepare("UPDATE jobs SET state=?,code=? WHERE id=?").run(state,code,row.id);
  }
  return {
    setAssignment({site,terminal,employeeId,person,name,revision,active=true,operation="ensure-person"}) {
      if (!/^TEST-[A-Z0-9-]+$/.test(site) || !/^test-[a-z0-9-]+$/.test(terminal) ||
        typeof employeeId!=="string" || !/^[0-9-]{1,32}$/.test(employeeId) ||
        typeof person!=="string" || !person.startsWith("test-") ||
        typeof name!=="string" || !name.startsWith("Synthetic ") ||
        !Number.isSafeInteger(revision) || revision<1 ||
        !["ensure-person","pull-portrait","push-portrait"].includes(operation))
        throw new Rejected(400,"synthetic assignments only");
      return txn(()=>{
        const existing=lookup("assignments",{site,terminal,employee:employeeId});
        if (existing && (existing.person!==person || existing.revision>revision ||
          (existing.revision===revision && (existing.name!==name || existing.active!==Number(active)))))
          throw new Rejected(409,"assignment changed or ID belongs to another person");
        db.prepare("INSERT INTO assignments VALUES(?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET name=excluded.name,revision=excluded.revision,active=excluded.active")
          .run(site,terminal,employeeId,person,name,revision,Number(active));
        if (!active) return null;
        const id=randomUUID();
        db.prepare("INSERT INTO jobs(id,site,terminal,employee,person,name,revision,operation,state,code) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
          .run(id,site,terminal,employeeId,person,name,revision,operation,
            operation==="ensure-person"?"queued":"blocked",operation==="ensure-person"?null:"portrait-disabled");
        return db.prepare("SELECT id,state FROM jobs WHERE site=? AND terminal=? AND employee=? AND revision=? AND operation=?")
          .get(site,terminal,employeeId,revision,operation);
      });
    },
    rotate(site,terminal,secret) {
      txn(()=>{
        db.prepare("DELETE FROM agents WHERE site=? AND terminal=?").run(site,terminal);
        db.prepare("INSERT INTO agents VALUES(?,?,?)").run(digest(secret),site,terminal);
        db.prepare("UPDATE jobs SET state='queued',token=NULL,key=NULL,until_ms=NULL WHERE site=? AND terminal=? AND state='leased'")
          .run(site,terminal);
      });
    },
    claim(secret) {
      return txn(()=>{
        const a=authenticate(secret);
        const row=db.prepare("SELECT * FROM jobs WHERE site=? AND terminal=? AND operation='ensure-person' AND ready_ms<=? AND " +
          "(state IN ('queued','retry') OR (state='leased' AND until_ms<=?)) ORDER BY rowid LIMIT 1")
          .get(a.site,a.terminal,now(),now());
        if (!row) return null;
        if (!isCurrent(row)) { mark(row,"review","stale"); return null; }
        const token=randomUUID();
        db.prepare("UPDATE jobs SET state='leased',key=?,token=?,until_ms=?,attempts=attempts+1,ack_state=NULL,ack_code=NULL WHERE id=?")
          .run(a.key,token,now()+leaseMs,row.id);
        return {id:row.id,token,job:{site:row.site,terminal:row.terminal,employeeId:row.employee,person:row.person,
          name:row.name,revision:row.revision,operation:row.operation, linked:lookup("links",row)?.person===row.person}};
      });
    },
    check(secret,id,token) {
      const a=authenticate(secret), row=getJob(id);
      authorize(a,row,token);
      if (row.state!=="leased" || row.until_ms<=now() || !isCurrent(row)) throw new Rejected(409,"job no longer current");
    },
    ack(secret,id,{token,state,code}) {
      return txn(()=>{
        const a=authenticate(secret), row=getJob(id);
        authorize(a,row,token);
        if (row.ack_state) {
          if (row.ack_state===state && row.ack_code===code) return {state:row.state,code:row.code};
          throw new Rejected(409,"result changed");
        }
        if (row.state!=="leased" || row.until_ms<=now()) throw new Rejected(409,"lease expired");
        if (!outcomes[state]?.has(code) || (state==="verified" && row.operation!=="ensure-person"))
          throw new Rejected(400,"invalid result");
        db.prepare("UPDATE jobs SET ack_state=?,ack_code=? WHERE id=?").run(state,code,id);
        if (!isCurrent(row)) { state="review"; code="stale"; }
        if (state==="retry") {
          if (row.attempts>=5) { state="review"; }
          else db.prepare("UPDATE jobs SET ready_ms=? WHERE id=?").run(now()+Math.min(retryMs*2**(row.attempts-1),900_000),id);
        }
        if (state==="verified") {
          const binding=lookup("links",row);
          if (binding && binding.person!==row.person) throw new Rejected(409,"binding conflict");
          db.prepare("INSERT INTO links VALUES(?,?,?,?) ON CONFLICT DO NOTHING").run(row.site,row.terminal,row.employee,row.person);
        }
        mark(row,state,code);
        return {state,code};
      });
    },
    status() {
      return db.prepare("SELECT site,terminal,employee employeeId,operation,state,code,attempts FROM jobs ORDER BY rowid").all();
    },
    close:()=>db.close(),
  };
}
