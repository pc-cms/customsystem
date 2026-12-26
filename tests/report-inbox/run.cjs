const fs=require('fs'),path=require('path'),{execFileSync:exec}=require('child_process'),crypto=require('crypto')
const bin=process.env.PG_BIN
if(!bin||!path.isAbsolute(bin))throw Error("Set PG_BIN to the trusted local PostgreSQL bin folder")
const dir=path.resolve(require('os').tmpdir(),'report-lab-'+crypto.randomUUID()),pw=crypto.randomBytes(32).toString('hex'),port=35900+Math.floor(Math.random()*500)
const run=(f,args)=>exec(path.join(bin,f+(process.platform==="win32"?'.exe':'')),args,{windowsHide:true,stdio:['ignore','ignore','inherit'],timeout:40000})
fs.mkdirSync(dir)
fs.writeFileSync(dir+'/pw',pw)
run('initdb',['-D',dir+'/db','-U','lab','--encoding=UTF8','--locale=C','--auth=scram-sha-256','--pwfile='+dir+'/pw'])
fs.unlinkSync(dir+'/pw')
const ctl=cmd=>run('pg_ctl',['-D',dir+'/db','-w',...cmd])
ctl(['-l',dir+'/out.log','-o','-h 127.0.0.1 -c unix_socket_directories= -p '+port,'start'])
const postgres=require('postgres'), notices=[]
const db=postgres({host:'127.0.0.1',port,username:'lab',password:pw,database:'postgres',ssl:false,onnotice:n=>{if(n.message.includes('PASS'))notices.push(n.message)},max:1})
const read=f=>fs.readFileSync(f,'utf8')
;(async()=>{let name
try{
const files=[...read('scripts/people-release-sql-test.mjs').matchAll(/"((?:tests\/sql|drizzle\/migrations)\/[^"]+?\.sql)"/g)].map(m=>m[1])
for(name of files){
 if(!fs.existsSync(name))throw Error('Missing fixture '+name)
 await db.unsafe('RESET ROLE; RESET ALL;'+read(name)).simple()
}
console.log('Legacy assertions',notices.length)
if(process.env.EMPLOYEE_ID_ONLY==="1"){
 name='global employee ID'
 const peer=postgres({host:'127.0.0.1',port,username:'lab',password:pw,database:'postgres',ssl:false,max:1})
 try{await require('./employee-id.cjs')(db,peer)}finally{await peer.end()}
 return
}
name='workflow'
{
const originals=[
 ['20260608145609_1f252d52-fb19-4a57-98f9-578dc02fb1ca','Incident photos staff upload scoped'],
 ['20260608145609_1f252d52-fb19-4a57-98f9-578dc02fb1ca','Incident photos staff read scoped'],
 ['20260612161831_30e8c61d-03ff-4528-814c-71b5f8700d0f','Role-gated cross-casino select incident photos']
].map(([file,policy])=>{
 const sql=read('supabase/migrations/'+file+'.sql'), start=sql.indexOf('CREATE POLICY "'+policy+'"')
 if(start<0)throw Error('Missing policy '+policy)
 return sql.slice(start,sql.indexOf(';',start)+1).replaceAll('::app_role','::text')
}).join('\n')
const query=(read('tests/sql/people-release/report-route.sql')+'\n'+read('tests/sql/people-release/report-city.sql')).replace('-- @prior-incident-policies',originals).replace(/^\\ir (.+)$/gm,(_,f)=>read(f.trim()))
await db.unsafe('RESET ROLE; RESET ALL;'+query).simple()
name='archive links'
await db.unsafe('RESET ROLE; RESET ALL;'+read('tests/sql/people-release/archive-staff.sql').replace(/^\\ir (.+)$/gm,(_,f)=>read(f.trim()))).simple()
name='incident reviews'
await db.unsafe('RESET ROLE; RESET ALL;'+read('tests/sql/people-release/incident-review.sql').replace(/^\\ir (.+)$/gm,(_,f)=>read(f.trim()))).simple()
name='HR workspaces'
await db.unsafe('RESET ROLE; RESET ALL;'+read('tests/sql/people-release/hr-workspaces.sql').replace(/^\\ir (.+)$/gm,(_,f)=>read(f.trim()))).simple()
name='unified incidents'
const today=read('tests/sql/people-release/hr-today.sql')
 .replace('-- @notes',()=>read('drizzle/migrations/0126_hr_attendance_actions.sql').split('--> statement-breakpoint').find(x=>x.includes('CREATE TABLE people_private.staff_session_notes(')))

 .replace('-- @rollback',()=>read('docs/hr-desktop/rollback-0134.sql'))
const hrOperator=read('drizzle/migrations/0126_hr_attendance_actions.sql')
 .split('--> statement-breakpoint').find(sql=>sql.includes('CREATE FUNCTION people_private.hr_operator('))
if(!hrOperator)throw Error('Missing current HR role helper')
await db.unsafe('RESET ROLE; RESET ALL;'+hrOperator+read('tests/sql/people-release/unified-incidents.sql')
 .replace(/ROLLBACK;\s*$/,()=>read('tests/sql/people-release/lifecycle.sql').replace('-- @lifecycle',()=>read('drizzle/migrations/0132_incident_lifecycle.sql'))+'\n'+today.replace('-- @today',()=>read('drizzle/migrations/0134_hr_today.sql'))+'\nROLLBACK;')
 .replace('-- @unified-migration',()=>read('drizzle/migrations/0128_unified_aru_incidents.sql'))).simple()
console.log('All assertions',notices.length,notices.at(-1))
if(process.env.HR_DESKTOP_SQL_ONLY==="1"){
 // Synthetic pre-0132 schema. Apply multi-command SQL using PostgreSQL simple protocol.
 const {drizzle}=require('drizzle-orm/postgres-js')
 const {migrate}=require('drizzle-orm/postgres-js/migrator')
 const entries=JSON.parse(read('drizzle/migrations/meta/_journal.json')).entries
 const journal=entries.map(({idx,when,tag},i)=>{
  if(idx!==i||(i&&entries[i-1].when>=when))throw Error('Invalid journal at '+tag)
  const sql=read('drizzle/migrations/'+tag+'.sql')
  return {sql,when,hash:crypto.createHash('sha256').update(sql).digest('hex')}
 })
 const helper=journal[130].sql.split('--> statement-breakpoint').find(s=>s.includes('CREATE FUNCTION people_private.staff_prepare_start('))
 const stamp=({when,hash})=>`INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES('${hash}',${when});`
 const install=[helper,'REVOKE ALL ON FUNCTION people_private.staff_prepare_start(uuid,uuid,timestamptz,jsonb,uuid,text) FROM PUBLIC,anon,authenticated;',
  'CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations(id serial PRIMARY KEY,hash text NOT NULL,created_at bigint);',
  stamp(journal[131]),journal[132].sql,stamp(journal[132]),journal[133].sql,stamp(journal[133])].join('\n')
 name='0132-0135 migration replay'
 await db.unsafe('RESET ROLE; RESET ALL;'+hrOperator+read('tests/sql/people-release/unified-incidents.sql')
  .replace(/ROLLBACK;\s*$/,()=>read('tests/sql/people-release/lifecycle.sql').replace('-- @lifecycle',()=>install)+'\n'+today.split('-- @today')[0]+'\nCOMMIT;')
  .replace('-- @unified-migration',()=>read('drizzle/migrations/0128_unified_aru_incidents.sql'))).simple()
 const orm=drizzle(db)
 for(let i=0;i<2;i++)await migrate(orm,{migrationsFolder:'drizzle/migrations'})
 const ledger=await db.unsafe("SELECT hash,created_at,to_regprocedure('public.cms_hr_today(uuid)') IS NOT NULL ok FROM drizzle.__drizzle_migrations ORDER BY id")
 if(ledger.length!==journal.length-131||ledger.some((r,i)=>!r.ok||r.hash!==journal[i+131].hash||Number(r.created_at)!==journal[i+131].when))throw Error('Unexpected migration ledger')
 await db.unsafe(read('docs/hr-desktop/rollback-0135.sql')).simple()
 await db.unsafe(read('docs/hr-desktop/rollback-0134.sql')).simple()
 console.log('PASS journal files',journal.length,'synthetic 0131 -> simple 0132/0133 -> Drizzle 0134/0135, hashes, timestamps, replay and rollback')

 return
}
if(process.env.LINKS_SQL_ONLY==="1")return
const peer=postgres({host:'127.0.0.1',port,username:'lab',password:pw,database:'postgres',ssl:false,max:1})
try{await require('./verify.cjs')(db,peer)}finally{await peer.end()}

}
} catch(e){console.error(name,e.message,e.where||'',e.position||'',e.detail||'');process.exitCode=1}
finally{await db.end();ctl(['stop','-m','fast'])}})()
