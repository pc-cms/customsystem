import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const db=new PGlite(), exec=s=>db.exec(s), query=async s=>(await db.query(s)).rows, one=async s=>Object.values((await query(s))[0])[0];
const id=n=>"'00000000-0000-0000-0000-"+String(n).padStart(12,'0')+"'";
try{
await exec(`create role authenticated;
create schema auth; create schema people_private;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid'),'')::uuid$$;
create domain app_role as text;
create table profiles(user_id uuid primary key,casino_id uuid,disabled_at timestamptz);
create table user_roles(user_id uuid,role app_role,unique(user_id,role));
create table user_casino_access(user_id uuid,casino_id uuid,granted_by uuid not null,unique(user_id,casino_id));
create table role_module_defaults(role app_role,module_key text,can_view boolean,can_write boolean,day_horizon text,primary key(role,module_key));
create function has_role(uuid,app_role) returns boolean language sql security definer as $$select exists(select from user_roles where user_id=$1 and role=$2)$$;
create table business_day_closures(casino_id uuid,business_date date);
create table fin_month_closures(casino_id uuid,year int,month int);
create table fin_day_closing(casino_id uuid,business_date date,locked_at timestamptz,tables_result numeric,slots_result numeric);
create table transactions(id uuid,shift_id uuid,player_id uuid,business_date date,created_at timestamptz,type text,amount numeric,casino_id uuid,cancelled_at timestamptz);
create table shifts(id uuid primary key,casino_id uuid,manager_name text,shift_result numeric,opened_at timestamptz,closed_at timestamptz,status text);
grant usage on schema auth to authenticated;`);
for(const t of ['breaklist','breaklist_logs','breaklist_logs_archive','expenses','player_day_drop_cache','cage_slots_shifts','fin_wallet_tx','fin_other_incomes','fin_money_change','fin_wallets','fin_budget','fin_month_opening','fin_month_final_collection','payroll_periods']){
 await exec('create table '+t+'(casino_id uuid,date date,business_date date,amount numeric)');
}
for(let i=1;i<=15;i++){
 await exec(`insert into profiles values(${id(i)},${id(101)},null);
 insert into user_roles values(${id(i)},'${i===15?'boss':i>8?'shift_manager':'manager'}');`);
 if(i<=7)for(let j=101;j<=104;j++) await exec(`insert into user_casino_access values(${id(i)},${id(j)},${id(100)})`);
}
await exec(`insert into user_roles values(${id(2)},'hr'),(${id(1)},'general_manager'),(${id(100)},'super_admin');
alter table breaklist enable row level security;
create policy base on breaklist for all to authenticated using(true) with check(true);
grant select,insert,update on breaklist,expenses,shifts,transactions to authenticated;`);
await exec(readFileSync('tests/auto-close853.sql','utf8'));
await exec("insert into casinos select ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,'test' from generate_series(101,104) i");
for(const table of ['expenses','fin_wallet_tx','fin_other_incomes','fin_money_change','fin_day_closing']){
 await exec(`alter table ${table} enable row level security;create policy base on ${table} to authenticated using(true) with check(true);grant select,insert,update,delete on ${table} to authenticated;`);
}
const raw=readFileSync("drizzle/migrations/0147_manager_access.sql","utf8").replaceAll("now()", "public.test_now()");
const fingerprint=await one(raw.slice(raw.indexOf('select md5'),raw.indexOf(';\n if n<>16')).replace(' into roster,n',''));
await assert.rejects(exec(raw),/roster/);
const hrHash=await one("select md5(string_agg(user_id::text||':'||casino_id::text,',' order by user_id,casino_id)) from user_casino_access where user_id="+id(2)+" and casino_id<>"+id(101));
await exec(raw.replace(/hr_sites is distinct from '[0-9a-f]+'/, "hr_sites is distinct from '"+hrHash+"'").replace(/roster is distinct from '[0-9a-f]+'/,"roster is distinct from '"+fingerprint+"'"));
assert.equal(await one("select count(*)::int from user_roles where role in ('general_manager','boss')"),0);
assert.equal(await one("select count(*)::int from user_casino_access"),7);
for(let i=1;i<=15;i++)for(let j=101;j<=104;j++)
 assert.equal(await one(`select has_casino_scope(${id(i)},${id(j)})`),i===15||j===101);
await exec(`insert into user_casino_access values(${id(1)},${id(102)},${id(100)}),(${id(1)},${id(103)},${id(100)});
insert into breaklist select ${id(101)},cms_today_eat()-n from generate_series(0,40) n;
insert into breaklist values(${id(104)},cms_today_eat());
set role authenticated; set test.uid=${id(9)}`);
assert.equal(await one('select count(*)::int from breaklist'),30);
await assert.rejects(query("select * from manager_day_ranking('{}',current_date,current_date)"),/not allowed/);
await exec(`set test.uid=${id(1)}`);
assert.equal(await one('select count(*)::int from breaklist'),41);
assert.equal(await one(`select has_casino_scope(auth.uid(),${id(103)})`),true);
const day="'2026-12-27'::date";
const add=(site,n)=>exec(`insert into expenses(casino_id,business_date) values(${id(site)},${day} - (${n}))`);
await add(101,0);
await assert.rejects(add(101,1),/row-level security/);
await assert.rejects(add(104,0),/row-level security/);
await assert.rejects(exec("update expenses set business_date=business_date-1"),/row-level security/);
await exec(`reset role;
insert into fin_wallet_tx(casino_id,business_date,id) select id,${day},1 from casinos;
insert into shifts(id,casino_id,status,opened_at,tables_result) select id,id,'open',test_now(),150 from casinos;
insert into ace_finance_snapshots(casino_id,period_id,received_at,win_cashdesk,total_drop,cashless_money_difference) select id,0,'2026-12-28 06:55+03',90,210,5 from casinos;`);
for(const time of ['27 21:00','28 03:00','28 06:59:59']){
 await exec(`set test.clock='2026-12-${time}+03';set role authenticated`);
 for(const user of [1,9]){
  await exec(`set test.uid=${id(user)}`);
  assert.equal((await query("update expenses set amount=11 returning amount")).length,1);
 }
 await exec("reset role");
}
// Delayed scheduler must not extend the previous day's editing window.
await exec("begin;set test.clock='2026-12-28 07:01+03';set role authenticated");
assert.equal((await query("update expenses set amount=22 returning amount")).length,0);
await exec("rollback");
// Regression: posting after a closure insert cannot be blocked by the manager's user context.
for(const user of [1,9]){
 await exec(`begin;set test.uid=${id(user)};insert into business_day_closures(casino_id,business_date) values(${id(101)},${day})`);
 assert.equal(await one(`select posted_at is not null from fin_wallet_tx where casino_id=${id(101)}`),true);
 await exec("rollback");
}
console.log("PASS delayed scheduler and wallet posting with manager context");
await exec("set test.uid='';select force_close_business_day_0800()");
assert.equal(await one("select count(*)::int from business_day_closures"),0);
await exec("set test.clock='2026-12-28 07:00+03';select force_close_business_day_0800();select force_close_business_day_0800()");
assert.deepEqual(await query("select details->>'error' as error from cron_run_log where status='error'"),[]);
assert.equal(await one(`select count(*)::int from business_day_closures where business_date=${day} and closed_by is null`),4);
assert.equal(await one('select count(*)::int from fin_wallet_tx where posted_at is not null'),4);
assert.equal(await one("select count(*)::int from shifts where status='closed'"),4);
assert.equal(await one("select count(*)::int from fin_day_closing where tables_result=150 and cashdesk_win=90"),4);
for(const time of ['07:00:00','07:01:00']){
 await exec(`set test.clock='2026-12-28 ${time}+03';set role authenticated`);
 for(const user of [1,9]){
  await exec(`set test.uid=${id(user)}`);
  assert.equal((await query(`update expenses set amount=12 where business_date=${day} returning amount`)).length,0);
  assert.equal((await query(`delete from expenses where business_date=${day} returning amount`)).length,0);
  await assert.rejects(add(101,0),/row-level security/);
  if(time==='07:01:00') await add(101,-1);
 }
 await exec("reset role");
}
await exec(`set role authenticated;set test.uid=${id(1)}`);
for(const table of ['fin_other_incomes','fin_money_change','fin_wallet_tx','fin_day_closing']){
 await assert.rejects(exec(`insert into ${table}(casino_id,business_date) values(${id(101)},${day})`),/row-level security/);
 assert.equal((await query(`delete from ${table} where business_date=${day} returning casino_id`)).length,0);
}
console.log("PASS closed-day direct Office writes denied");
await exec(`set role authenticated;set test.uid=${id(15)}`);
assert.equal(await one('select count(*)::int from breaklist'),42);
console.log("PASS roster, branches, 30-day RLS, Manager/Shift Manager edits, 4-site 07:00 auto close, repeat run, wallet posting, ACE and table seed, closed day, new day");
await exec(`reset role;
create role anon;
alter table payroll_periods add column id uuid, add column status text;
create table payroll_entries(id uuid,period_id uuid,casino_id uuid,snapshot_full_name text,snapshot_bank_name text,off_days int);
create function payroll_bank_access(uuid) returns boolean language sql as $$select false$$;
create function effective_module_perms(uuid) returns table(module_key text,can_view boolean,can_write boolean) language sql as $$ select 'payroll',true,true $$;
insert into payroll_periods(casino_id,id,status) values(${id(101)},${id(200)},'draft');
insert into payroll_entries values(${id(300)},${id(200)},${id(101)},'Test','Hidden',0);`)
await exec(readFileSync("drizzle/migrations/0149_payroll_inputs.sql","utf8"))
await exec(`set role authenticated;set test.uid=${id(9)}`)
const save=`select cms_edit_payroll_input(${id(101)},${id(300)},'off_days',2,0)`
assert.equal(await one(`select snapshot_bank_name from payroll_entries_for_period(${id(200)})`),'')
await assert.rejects(query(save),/not permitted/)
await exec(`set test.uid=${id(1)}`)
await assert.rejects(query(save.replace('off_days','snapshot_bank_name')),/Invalid/)
await assert.rejects(query(save.replace(id(101),id(104))),/not permitted/)
await query(save)
await assert.rejects(query(save),/Value changed/)
assert.equal(await one(`select off_days from payroll_entries_for_period(${id(200)})`),2)
await exec("reset role;update payroll_periods set status='locked';set role authenticated")
await assert.rejects(query(save),/no rows/)
console.log("PASS payroll draft, masked fields, shift read-only, site, stale and locked period")
await exec(`reset role;truncate ace_finance_snapshots;
insert into ace_finance_snapshots values(${id(101)},'demo',0,'2026-12-01 03:59Z',100,12,3);`)
await exec(readFileSync("drizzle/migrations/0150_ace_sample.sql","utf8"))
await exec("update ace_finance_snapshots set win_cashdesk=null,received_at='2026-12-01 04:01Z'")
assert.equal(await one("select win_cashdesk::int from ace_finance_snapshots"),100)
assert.equal(await one("select received_at='2026-12-01 03:59Z' from ace_finance_snapshots"),true)
await exec("update ace_finance_snapshots set win_cashdesk=0,active_credits=0,cashless_money_difference=0,received_at='2026-12-01 04:02Z'")
await exec("update ace_finance_snapshots set win_cashdesk=250,received_at='2026-12-01 03:58Z'")
assert.equal(await one("select win_cashdesk::int from ace_finance_snapshots"),0)
console.log("PASS ACE outage, timestamp, valid zero, out-of-order sample")
}catch(e){console.error(e.message,e.where,e.position);process.exitCode=1}finally{await db.close()}
