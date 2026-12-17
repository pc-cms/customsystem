// Synthetic payroll projection at0098 plus the complete real journal/hash ledger.
// Runs Drizzle's normal readMigrationFiles + migrator twice; never accepts a database URL.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import postgres from 'postgres';
import {drizzle} from 'drizzle-orm/postgres-js';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {readMigrationFiles} from 'drizzle-orm/migrator';
import {pathToFileURL} from 'node:url';
const work=fs.mkdtempSync(path.join(os.tmpdir(),'payroll-drizzle-'));
const bin=name=>process.env.PAYROLL_PG_BIN?path.join(process.env.PAYROLL_PG_BIN,name):name;
const pg=(name,args)=>{
 if(process.getuid?.()===0)return execFileSync('setpriv',['--reuid=nobody','--regid=nogroup','--clear-groups',bin(name),...args],{stdio:'pipe'});
 return execFileSync(bin(name),args,{stdio:'pipe'});
};
if(process.getuid?.()===0)fs.chmodSync(work,0o777);
let sqlClient,pglite,started=false;
const inProcess=!!process.env.PGLITE_MODULE;
const config={migrationsFolder:'drizzle/migrations'};
const journal=JSON.parse(fs.readFileSync(config.migrationsFolder+'/meta/_journal.json','utf8'));
const pending=journal.entries.at(-1);
assert.equal(pending.tag,'0101_payroll_review');
assert.equal(pending.idx,101);
assert.equal(pending.when,1797550000000);
for(let i=0;i<journal.entries.length;i++){
 assert.equal(journal.entries[i].idx,i,'unique consecutive index');
 if(i)assert(journal.entries[i].when>journal.entries[i-1].when,'strictly increasing timestamp');
}
const migrations=readMigrationFiles(config);
const q=async text=>pglite?(await pglite.query(text)).rows:Array.from(await sqlClient.unsafe(text));
const exec=async text=>pglite?pglite.exec(text):sqlClient.unsafe(text);
const parameters=async(text,args)=>pglite?pglite.query(text,args):sqlClient.unsafe(text,args);
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function snapshot(){
 const data={};
 for(const table of ['payroll_settings','payroll_entries','payroll_periods','employees','employee_bank_accounts','payroll_audit_log','staff_loans','staff_loan_payments','hr_departments','staff_attendance','dealer_attendance'])
  data[table]=await q(`SELECT to_jsonb(t) AS row FROM public.${table} t ORDER BY to_jsonb(t)::text`);
 data.ledger=await q('SELECT id,hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id');
 data.functions=await q("SELECT p.oid::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' ORDER BY p.oid");
 data.columns=await q("SELECT table_name,column_name,data_type,column_default,is_nullable FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position");
 data.policies=await q("SELECT * FROM pg_policies WHERE schemaname='public' ORDER BY tablename,policyname");
 data.triggers=await q('SELECT oid::text,pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal ORDER BY oid');
 return hash(data);
}
try{
 let client,runMigrate=migrate;
 if(inProcess){
  const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE).href);pglite=new PGlite();
  const orm=process.env.DRIZZLE_MODULE;
  const adapter=await import(orm?pathToFileURL(orm+'/pglite/index.js').href:'drizzle-orm/pglite');
  runMigrate=(await import(orm?pathToFileURL(orm+'/pglite/migrator.js').href:'drizzle-orm/pglite/migrator')).migrate;
  client=adapter.drizzle(pglite);
 }else{
  pg('initdb',['-D',work+'/data','-U','postgres','--auth=trust']);
  pg('pg_ctl',['-D',work+'/data','-l',work+'/postgres.log','-o',`-k ${work} -c listen_addresses='' -p 54343 -c timezone=UTC`,'-w','start']);started=true;
  sqlClient=postgres({host:work,port:54343,user:'postgres',database:'postgres',max:1,prepare:false,onnotice:()=>{}});
  client=drizzle(sqlClient);
 }
 for(const file of ['tests/sql/payroll_guide/stubs.sql','tests/sql/payroll_review/setup.sql','drizzle/migrations/0058_payroll_formula_guide.sql','tests/sql/payroll_review/jackpot-0098-fixture.sql'])
  await exec(fs.readFileSync(file,'utf8').replaceAll('--> statement-breakpoint',''));
 await exec('CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations(id serial PRIMARY KEY,hash text NOT NULL,created_at bigint)');
 for(const migration of migrations.slice(0,99))await parameters('INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES($1,$2)',[migration.hash,migration.folderMillis]);
 assert.equal((await q('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations'))[0].n,99);
 // PGlite's prepared query adapter cannot execute main0099's multi-statement
 // chunks. Bootstrap that independent module from its unchanged SQL/hash only in
 // in-process mode; payroll0101 still goes through the unmodified Drizzle migrator.
 if(inProcess){
  await exec(fs.readFileSync('drizzle/migrations/0099_jackpot_screen_catalog.sql','utf8').replaceAll('--> statement-breakpoint',''));
  await parameters('INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES($1,$2)',[migrations[99].hash,migrations[99].folderMillis]);
 }
 await runMigrate(client,config);
 const first=await q('SELECT id,hash,created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1');
 assert.equal(Number(first[0].created_at),pending.when);
 assert.equal(first[0].hash,migrations[101].hash);
 assert.equal((await q('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations'))[0].n,102);
 await exec(fs.readFileSync('tests/sql/payroll_review/test.sql','utf8'));
 await exec(fs.readFileSync('tests/sql/payroll_review/departments-attendance.sql','utf8'));
 const before=await snapshot();
 await runMigrate(client,config);
 const after=await snapshot();
 assert.equal(after,before,'replay changes neither ledger, catalog nor synthetic payroll data');
 await exec(fs.readFileSync('tests/sql/payroll_review/overnight-acceptance.sql','utf8'));
 console.log(JSON.stringify({engine:inProcess?'PGlite PostgreSQL17 / standard Drizzle PGlite migrator':'PostgreSQL17 / standard Drizzle postgres-js migrator',main0099_bootstrap:inProcess?'unchanged SQL/hash through PGlite exec':'standard Drizzle',full_standard_from0098:!inProcess,baseline:'synthetic payroll schema with complete real0000-0098 hash ledger; not live restore',slot:pending.idx,tag:pending.tag,timestamp:pending.when,migration_sha256:migrations[101].hash,first_pass_rows:102,second_pass_rows:102,replay_unchanged:before===after,snapshot:after,overnight:{ordinary_hours:2,holiday_hours:3,before_23_december_recorded_hours:0,financial_formula_accepted:false}},null,2));
}catch(error){console.error('Migration acceptance failed:',error.cause?.message||error.message);if(fs.existsSync(work+'/postgres.log'))console.error(fs.readFileSync(work+'/postgres.log','utf8').slice(-2200));process.exitCode=1}finally{if(sqlClient)await sqlClient.end();if(pglite)await pglite.close();if(started)pg('pg_ctl',['-D',work+'/data','-m','immediate','stop']);fs.rmSync(work,{recursive:true,force:true})}
