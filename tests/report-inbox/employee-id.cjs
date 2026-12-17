// Runs only on the disposable PostgreSQL instance from run.cjs
const {readFileSync}=require('node:fs')
const assert=require('node:assert/strict')
module.exports=async function testIds(db,peer) {
 const read=f=>readFileSync(f,'utf8')
 const sql=s=>db.unsafe(s).simple()
 const install=()=>sql('BEGIN;'+read('drizzle/migrations/0097_global_employee_id.sql')+'COMMIT;')
 await sql('RESET ROLE; RESET ALL;'+read('drizzle/migrations/0079_staff_mobility.sql'))
 await db`insert into people_private.staff_actual_sites(casino_id,enabled) values(test.id('aru'),true),(test.id('other'),true) on conflict(casino_id) do update set enabled=true`
 const snapshot=async()=> (await db`select md5(string_agg(row_to_json(e)::text,'' order by e.id)) sig from public.employees e`)[0].sig
 const before=await snapshot()
 // A pre-existing incompatible or duplicate ID must interrupt the whole install.
 await sql("BEGIN; INSERT INTO people_private.hr_numbers(casino_id,employee_id,employee_no,assigned_by) SELECT casino_id,id,'OLD-1',test.id('hr') FROM public.employees LIMIT 1;")
 await assert.rejects(sql(read('drizzle/migrations/0097_global_employee_id.sql')),/Conflicting existing number/)
 await sql('ROLLBACK;')
 assert.equal((await db`select to_regclass('people_private.employee_id_registry') is null as undone`)[0].undone,true)
 await install()
 assert.equal(await snapshot(),before)
 await sql('RESET ROLE; RESET ALL;'+read('tests/staff-mobility.sql'))
 await sql('RESET ROLE; RESET ALL;')
 const coverage=async()=> {
  let [row]=await db`select count(*)=count(h.employee_no) and count(distinct coalesce(m.person,e.id))=count(distinct h.employee_no)
   and bool_and(h.person=coalesce(m.person,e.id)) and bool_and(h.employee_no ~ '^[1-9][0-9]{5,8}$') ok
   from public.employees e left join people_private.assignment_moves m on e.id=m.next_id
   left join people_private.hr_numbers h on h.employee_id=e.id and h.casino_id=e.casino_id`
  assert.equal(row.ok,true)
 }
 await coverage()
 const [chain]=await db`select count(distinct employee_no) n,count(*) assignments from people_private.hr_numbers where person=test.id('travel')`
 assert.equal(+chain.n,1); assert.equal(+chain.assignments,101)
 const hash=async()=> (await db`select md5(string_agg(row_to_json(h)::text,'' order by h.employee_id)) sig from people_private.hr_numbers h`)[0].sig
 const original=await hash()
 await install()
 assert.equal(await hash(),original)
 const hire=(conn,i)=>conn`insert into public.employees(id,casino_id,full_name) values(test.id(${'id-'+i}),test.id(${i%2?'aru':'other'}),${'Test '+i})`
 await Promise.all([hire(db,1),hire(peer,2)])
 const [last]=await db`select last_value from people_private.employee_id_seq`
 await sql('BEGIN;')
 await hire(db,4)
 await sql('SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;')
 assert.equal((await db`select count(*)::int n from public.employees where id=test.id('id-4')`)[0].n,0)
 await hire(db,5)
 const [next]=await db`select employee_no from people_private.hr_numbers where employee_id=test.id('id-5')`
 assert.ok(+next.employee_no>+last.last_value+1)
 await db`insert into public.employees(casino_id,full_name) select test.id('aru'),'Bulk '||g from generate_series(1,273)g`
 await coverage()
 const [gone]=await db`select employee_no from people_private.hr_numbers where employee_id=test.id('id-1')`
 await db`delete from public.employees where id=test.id('id-1')`
 await assert.rejects(hire(db,1))
 await hire(db,3)
 const [again]=await db`select employee_no from people_private.hr_numbers where employee_id=test.id('id-3')`
 assert.ok(+again.employee_no>+gone.employee_no)
 assert.equal((await db`select from people_private.employee_id_registry where employee_no=${gone.employee_no}`).length,1)
 await assert.rejects(db`delete from people_private.employee_id_registry where person=test.id('id-1')`)
 await assert.rejects(db`update people_private.hr_numbers set employee_no='900001' where employee_id=test.id('id-3')`)
 await sql("SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false)")
 await assert.rejects(db`select * from people_private.employee_id_registry`)
 await assert.rejects(db`select public.cms_hr_number(test.id('aru'),test.id('id-3'),'900001')`)
 await assert.rejects(db`select public.cms_hr_number(test.id('other'))`)
 const [scope]=await db`select public.cms_hr_number(test.id('aru')) ->> test.id('id-3')::text as mine, public.cms_hr_number(test.id('aru')) ? test.id('id-2')::text as foreign_id`
 assert.equal(scope.mine,again.employee_no);assert.equal(scope.foreign_id,false)
 await sql("RESET ROLE; RESET ALL;")
 await install();await coverage()
 console.log('PASS global numbers: legacy rows, repeated installation, 100 transfers, concurrent hires, 273-row import, tombstone, UUID reuse, manual override and site isolation')
}
