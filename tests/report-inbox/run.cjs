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
ctl(['-l',dir+'/out.log','-o','-h 127.0.0.1 -p '+port,'start'])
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
console.log('All assertions',notices.length,notices.at(-1))
const [previewGate]=await db.unsafe('SELECT b.allowed as prior, a.allowed as candidate FROM preview_before b CROSS JOIN preview_after a')
console.log('Date-only draft access before and after SQL',previewGate)
const blocked=previewGate.prior!==previewGate.candidate
const peer=postgres({host:'127.0.0.1',port,username:'lab',password:pw,database:'postgres',ssl:false,max:1})
try{await require('./verify.cjs')(db,peer)}finally{await peer.end()}
if(blocked){console.error("RELEASE BLOCKED: pre-save access changed for an unscoped date-only key");process.exitCode=2}
}
} catch(e){console.error(name,e.message,e.where||'',e.position||'',e.detail||'');process.exitCode=1}
finally{await db.end();ctl(['stop','-m','fast'])}})()
