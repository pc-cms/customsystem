import {spawnSync,execFile} from "node:child_process";
import fs from "node:fs";
const name="cms-people-release-"+Date.now(),db="people_release";
const docker=(args,input)=>{const r=spawnSync("docker",args,{input,encoding:"utf8",maxBuffer:16*1024*1024});if(r.error||r.status!==0)throw Error(r.stderr||r.error?.message);return r.stdout+r.stderr;};
docker(["run","-d","--name",name,"--network","none","--tmpfs","/var/lib/postgresql/data","-e","POSTGRES_PASSWORD=synthetic-test-only","postgres@sha256:d74eeac9a635390a49bc21bd49fccd973de707e2a53a76ac49b552b8712ec46f"]);
for(let i=0;i<40;i++){try{docker(["exec",name,"pg_isready","-U","postgres"]);break;}catch(e){if(i===39)throw e;await new Promise(r=>setTimeout(r,250));}}
try {
const target=JSON.parse(docker(["inspect",name]))[0];
if(target.HostConfig.NetworkMode!=="none"||Object.keys(target.HostConfig.PortBindings||{}).length||!Object.hasOwn(target.HostConfig.Tmpfs||{},"/var/lib/postgresql/data"))throw Error("Non-disposable SQL target refused");
docker(["exec",name,"createdb","-U","postgres",db]);
const psql=s=>docker(["exec","-i",name,"psql","-X","-v","ON_ERROR_STOP=1","-U","postgres","-d",db],s);
const files=["tests/sql/people-release/schema.sql","drizzle/migrations/0060_people_queue_presence.sql","tests/sql/people-release/test.sql","tests/sql/people-release/phase2-setup.sql","drizzle/migrations/0061_people_matters_documents.sql","drizzle/migrations/0062_people_workflow.sql","tests/sql/people-release/phase2-test.sql","drizzle/migrations/0063_people_attendance_corrections.sql","drizzle/migrations/0064_people_dashboard.sql","tests/sql/people-release/phase2-dashboard-test.sql","tests/sql/people-release/phase2-corrections-test.sql","tests/sql/people-release/phase2-branches-test.sql","tests/sql/people-release/phase2-final-test.sql"];
files.push("tests/sql/people-release/catalog-roster-test.sql","tests/sql/people-release/catalog-branding-test.sql"); files.push("drizzle/migrations/0066_people_staff_desk.sql","tests/sql/people-release/staff-desk-test.sql"); let logs="";
const output=fs.mkdtempSync((await import("node:os")).tmpdir()+"/cms-people-check-");
for(const f of files){process.stdout.write("Checking "+f+"\n");try{logs+=psql(fs.readFileSync(f,"utf8"));}catch(e){fs.writeFileSync(output+"/failure.txt",logs+"\n"+e.message);throw e;}}
logs+=psql(fs.readFileSync("drizzle/migrations/0068_people_guest_style_checkin.sql","utf8"));logs+=psql(fs.readFileSync("tests/sql/people-release/guest-style-checkin-test.sql","utf8"));
const worker=()=>new Promise((resolve,reject)=>{const c=execFile("docker",["exec","-i",name,"psql","-X","-q","-v","ON_ERROR_STOP=1","-U","postgres","-d",db],{encoding:"utf8"},(err,out,stderr)=>err?reject(Error(stderr)):resolve(out+stderr));c.stdin.end("SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false); SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='review_race'),true,true,'Synthetic concurrent review',test.id('review-race-worker'));");});
logs+=(await Promise.all([worker(),worker()])).join("\n");
logs+=psql("SELECT test.ok((SELECT count(*)=1 FROM people_private.staff_correction_reviews WHERE proposal_id=(SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='review_race')),'concurrent review replay creates one approval'); SELECT test.ok((SELECT count(*)=1 FROM people_private.staff_manual_events WHERE proposal_id=(SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='review_race')),'concurrent approval creates one manual event');");
const race=(statement)=>new Promise((resolve,reject)=>{const c=execFile("docker",["exec","-i",name,"psql","-X","-q","-v","ON_ERROR_STOP=1","-U","postgres","-d",db],{encoding:"utf8"},(err,out,stderr)=>err?reject(Error(stderr)):resolve(out+stderr));c.stdin.end("SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false); "+statement);});
const raceResults=await Promise.allSettled([race("SELECT public.cms_staff_manual_record(test.id('aru'),test.id('ux-race'),'start','Synthetic browser',test.id('ux-race-manual'),NULL,'Observed extra shift');"),race("SELECT public.cms_staff_presence_record(test.id('aru'),'SYN-UX-RACE','start','Synthetic reader',test.id('ux-race-rfid'),NULL,'Observed extra shift');")]);
if(raceResults.filter(r=>r.status==='fulfilled').length!==1||!raceResults.some(r=>r.status==='rejected'&&r.reason.message.includes('Shift already open')))throw Error('Manual/RFID race did not serialize');
logs+=psql("SELECT test.ok((SELECT count(*)=1 FROM people_private.sessions WHERE employee_id=test.id('ux-race')),'concurrent manual and RFID arrival creates exactly one session'); SELECT test.ok((SELECT count(*)=1 FROM people_private.presence_events WHERE employee_id=test.id('ux-race')),'concurrent manual and RFID arrival creates exactly one original event'); SELECT test.ok((SELECT state='inside' FROM people_private.sessions WHERE employee_id=test.id('ux-race')),'concurrent cross-source arrival retains a valid projection');");
if(process.argv.includes("--actual")){
 const runFile=(file)=>{files.push(file);console.log("Checking "+file);logs+=psql("BEGIN;\n"+fs.readFileSync(file,"utf8")+"\nCOMMIT;");};
 runFile("tests/sql/people-release/actual-fixture.sql");
 const original=()=>psql("SELECT md5(string_agg(body,'|' ORDER BY body)) FROM (SELECT to_jsonb(s)::text body FROM people_private.sessions s UNION ALL SELECT to_jsonb(e)::text FROM people_private.presence_events e UNION ALL SELECT to_jsonb(p)::text FROM people_private.staff_projections p UNION ALL SELECT to_jsonb(m)::text FROM people_private.staff_manual_events m UNION ALL SELECT to_jsonb(r)::text FROM public.staff_rota r UNION ALL SELECT to_jsonb(f)::text FROM people_private.flags f) t;");
 const baseline=original();
 runFile("drizzle/migrations/0073_staff_actual_hours.sql");
 runFile("drizzle/migrations/0073_staff_actual_hours.sql");
 runFile("tests/sql/people-release/actual-rollout.sql");
 logs+=psql("SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false); SET ROLE authenticated; SELECT test.ok(jsonb_typeof(public.cms_staff_actual_month(test.id('aru'),date_trunc('month',current_date)::date))='array','actual report works without terminal extension');");
 runFile("docs/people/actual/rollback.sql");
 logs+=psql("SELECT test.ok(to_regprocedure('public.cms_staff_actual_month(uuid,date)') IS NULL AND to_regprocedure('public.cms_staff_checkin_desk(uuid)') IS NOT NULL,'rollback keeps prior desk');");
 runFile("drizzle/migrations/0073_staff_actual_hours.sql");
 runFile("drizzle/migrations/0073_staff_actual_hours.sql");
 runFile("tests/sql/people-release/actual-rollout.sql");
 if(original()!==baseline)throw Error("Migration altered original roster, flags or staff records");
 console.log("Synthetic baseline unchanged after repeated install and rollback");
 runFile("staging/device-attendance/receiver.sql");
 runFile("staging/hikvision.sql");
 const scenarios="tests/sql/people-release/actual-shifts.sql";
 files.push(scenarios);
 logs+=psql(fs.readFileSync(scenarios,"utf8"));
 if(process.argv.includes("--hr")){
  runFile("drizzle/migrations/0074_hr_month.sql");
  runFile("drizzle/migrations/0074_hr_month.sql");
  runFile("tests/sql/people-release/hr-month.sql");
  runFile("tests/sql/people-release/terminal-bridge.sql");
 }
}
fs.writeFileSync(output+"/sql-results.txt",logs.split("\n").map(l=>l.trimEnd()).join("\n").trim()+"\n");
fs.writeFileSync(output+"/sql-summary.json",JSON.stringify({passed:(logs.match(/PASS:/g)||[]).length,db,files,version:psql("SELECT version()").trim()},null,2));
console.log("Phase2 core passed", (logs.match(/PASS:/g)||[]).length);

console.log("Synthetic results:",output);
} finally {const t=JSON.parse(docker(["inspect",name]))[0];if(t.HostConfig.NetworkMode!=="none"||Object.keys(t.HostConfig.PortBindings||{}).length||!Object.hasOwn(t.HostConfig.Tmpfs||{},"/var/lib/postgresql/data"))throw Error("Refuse unexpected cleanup target");docker(["rm","-f",name]);}
