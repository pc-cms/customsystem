// Isolated real PostgreSQL test: npm install --prefix <tmp> embedded-postgres,
// copy this script and migration into <tmp>, then node test.mjs migration.sql.
// Synthetic rows, no production access. Uses actual migration SQL and real FK locks.
import EmbeddedPostgres from 'embedded-postgres';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const pg=new EmbeddedPostgres({databaseDir:'./wallet-test-pg-'+randomUUID(),user:'postgres',password:randomUUID(),port:55439,persistent:false,autoRehydrateSymlinks:true,postgresFlags:['-c','listen_addresses=127.0.0.1','-c',"unix_socket_directories="],onLog:console.log,onError:console.error});
let clients=[];
const keepAlive=setInterval(()=>{},1000);
try {
 await pg.initialise();await pg.start();
 async function client(){const c=pg.getPgClient();await c.connect();clients.push(c);return c}
 const db=await client(),a=await client(),b=await client();
 const site='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002',actor='00000000-0000-0000-0000-000000000003';
 const cash='00000000-0000-0000-0000-000000000004',safe='00000000-0000-0000-0000-000000000005',usd='00000000-0000-0000-0000-000000000006',wrong='00000000-0000-0000-0000-000000000007',inactive='00000000-0000-0000-0000-000000000008';
 const coll='00000000-0000-0000-0000-000000000010',capex='00000000-0000-0000-0000-000000000011',rent='00000000-0000-0000-0000-000000000012';
 await db.query(`
 CREATE SCHEMA auth; CREATE ROLE authenticated; CREATE ROLE anon;
 CREATE TABLE profiles(user_id uuid,disabled_at timestamptz);INSERT INTO profiles VALUES('${actor}',null);
 CREATE TABLE fin_month_closures(casino_id uuid,y int,m int);
 CREATE TABLE fin_month_report_snapshots(casino_id uuid,y int,m int);
 CREATE TABLE business_day_closures(id int);CREATE TABLE fin_day_closing(id int);
 CREATE TABLE fin_wallets(id uuid primary key,casino_id uuid,is_active bool,currency text,kind text,name text,starting_float_amount numeric);
 INSERT INTO fin_wallets VALUES('${cash}','${site}',true,'TZS','cash','Cash',100),('${safe}','${site}',true,'TZS','safe','Safe',0),('${usd}','${site}',true,'USD','bank','USD',0),('${wrong}','${other}',true,'TZS','cash','Other',0),('${inactive}','${site}',false,'TZS','cash','Inactive',0);
 CREATE TABLE fin_daily_rates(casino_id uuid,business_date date,currency text,rate_to_tzs numeric);
 INSERT INTO fin_daily_rates VALUES('${site}','2026-12-31','USD',2700),('${site}','2027-01-01','USD',2800);
 CREATE TABLE fin_categories(id uuid primary key,is_active bool,is_income bool,bucket text);
 INSERT INTO fin_categories VALUES('${coll}',true,false,'collection'),('${capex}',true,false,'capex'),('${rent}',true,false,'expense');
 CREATE TABLE fin_wallet_tx(id uuid primary key default gen_random_uuid(), casino_id uuid,wallet_id uuid REFERENCES fin_wallets(id) NOT DEFERRABLE,kind text,ref_table text,ref_id uuid,amount numeric,currency text,fx_rate numeric,amount_tzs numeric,business_date date,note text,created_by uuid,denominations jsonb,created_at timestamptz DEFAULT now(),posted_at timestamptz DEFAULT now());
 CREATE TABLE cash_count_snapshots(id uuid primary key default gen_random_uuid(),casino_id uuid,wallet_id uuid REFERENCES fin_wallets(id) NOT DEFERRABLE,business_date date,created_at timestamptz DEFAULT now(),physical_total numeric);
 INSERT INTO cash_count_snapshots(casino_id,wallet_id,business_date,created_at,physical_total) VALUES('${site}','${cash}','2026-12-31','2026-12-31T10:00:00Z',100000),('${site}','${safe}','2026-12-31','2026-12-31T10:00:00Z',20000),('${site}','${usd}','2026-12-31','2026-12-31T10:00:00Z',100);
 CREATE TABLE fin_other_incomes(id uuid primary key DEFAULT gen_random_uuid(),casino_id uuid,business_date date,wallet_id uuid REFERENCES fin_wallets(id) NOT DEFERRABLE,fin_category_id uuid,source text,currency text,amount numeric,fx_rate numeric,note text,created_by uuid);
 CREATE TABLE fixture_audit(id uuid,actor uuid);
 CREATE FUNCTION fixture_mirror() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN
 INSERT INTO fin_wallet_tx(casino_id,wallet_id,kind,ref_table,ref_id,amount,currency,fx_rate,amount_tzs,business_date,note,created_by) VALUES(NEW.casino_id,NEW.wallet_id,'income','fin_other_incomes',NEW.id,NEW.amount,NEW.currency,NEW.fx_rate,NEW.amount*NEW.fx_rate,NEW.business_date,NEW.note,NEW.created_by);
 INSERT INTO fixture_audit VALUES(NEW.id,NEW.created_by);RETURN NEW; END $$;
 CREATE TRIGGER fixture_mirror AFTER INSERT ON fin_other_incomes FOR EACH ROW EXECUTE FUNCTION fixture_mirror();
 CREATE FUNCTION fixture_fail_leg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF current_setting('test.fail',true)='on' AND NEW.wallet_id='${safe}' AND NEW.ref_table='wallet_movement' THEN RAISE EXCEPTION 'fixture destination failure'; END IF; RETURN NEW;END $$;
 CREATE TRIGGER fixture_failure BEFORE INSERT ON fin_wallet_tx FOR EACH ROW EXECUTE FUNCTION fixture_fail_leg();
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT CASE WHEN current_setting('test.role',true)='anonymous' THEN NULL ELSE '${actor}'::uuid END $$;
 CREATE FUNCTION has_role(uid uuid,r text) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role',true)=r $$;
 CREATE FUNCTION cms_operational_manager() RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role',true) IN ('manager','shift_manager') $$;
 CREATE FUNCTION cms_today_eat() RETURNS date LANGUAGE sql STABLE AS $$ SELECT '2027-01-01'::date $$;
 CREATE FUNCTION cms_shift_limited() RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role',true)='shift_manager' $$;
 CREATE FUNCTION cms_site_cctv() RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.cctv',true)='on' $$;
 CREATE FUNCTION has_casino_scope(uid uuid,s uuid) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT s='${site}'::uuid $$;
 CREATE FUNCTION can_manage(uid uuid) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role',true)='manager' $$;
 CREATE FUNCTION can_finance(uid uuid) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role',true)='finance_manager' $$;
 CREATE FUNCTION cms_manager_day_editable(s uuid,d date) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT s='${site}'::uuid AND d='2027-01-01'::date AND current_setting('test.day_open',true)='on' $$;
 CREATE FUNCTION effective_module_perms(uid uuid) RETURNS TABLE(module_key text,can_view bool,can_write bool) LANGUAGE sql STABLE AS $$ SELECT m,true,current_setting('test.write',true)='on' FROM (VALUES('finance_wallets'),('finance_review')) q(m) $$;
 CREATE FUNCTION fin_month_opening_status(s uuid,y int,m int) RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN EXISTS(SELECT FROM fin_month_closures c WHERE c.casino_id=s AND c.y=fin_month_opening_status.y AND c.m=fin_month_opening_status.m) THEN 'closed' WHEN (y=2026 AND m=12) OR (y=2027 AND m=1) THEN 'open' ELSE 'not_opened' END $$;
 CREATE FUNCTION fin_month_report_is_closed(s uuid,y int,m int) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT FROM fin_month_report_snapshots c WHERE c.casino_id=s AND c.y=fin_month_report_is_closed.y AND c.m=fin_month_report_is_closed.m) $$;
 CREATE FUNCTION fin_wallet_float_asof(s uuid,d date) RETURNS TABLE(wallet_id uuid,amount numeric,effective_date date) LANGUAGE sql STABLE AS $$ SELECT id,starting_float_amount,d FROM fin_wallets WHERE casino_id=s AND is_active $$;
 CREATE FUNCTION fin_balance_snapshot(s uuid,p_start date,p_end date) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('rates',jsonb_build_object('TZS',1,'USD',(SELECT rate_to_tzs FROM fin_daily_rates WHERE casino_id=s AND currency='USD' AND business_date<=p_end ORDER BY business_date DESC LIMIT 1)),
 'wallets',(SELECT jsonb_agg(jsonb_build_object('wallet_id',w.id,'actual_native',
  CASE WHEN c.physical_total IS NULL AND a.n=0 THEN NULL ELSE coalesce(c.physical_total,w.starting_float_amount,0)+coalesce(a.delta,0) END,
  'ledger_native',coalesce(w.starting_float_amount,0)+coalesce(e.delta,0))) FROM fin_wallets w
 LEFT JOIN LATERAL(SELECT physical_total,created_at,business_date FROM cash_count_snapshots WHERE wallet_id=w.id AND business_date BETWEEN p_start AND p_end ORDER BY business_date DESC,created_at DESC LIMIT 1)c ON true
 LEFT JOIN LATERAL(SELECT count(*) n,sum(amount) delta FROM fin_wallet_tx WHERE wallet_id=w.id AND kind='adjustment' AND ref_table='wallet_movement' AND business_date BETWEEN p_start AND p_end AND (c.created_at IS NULL OR (created_at>c.created_at AND business_date>=c.business_date)))a ON true
 LEFT JOIN LATERAL(SELECT sum(amount) delta FROM fin_wallet_tx WHERE wallet_id=w.id AND kind<>'adjustment' AND business_date BETWEEN p_start AND p_end)e ON true WHERE w.casino_id=s AND w.is_active)) $$;
 GRANT USAGE ON SCHEMA auth TO authenticated;GRANT SELECT ON fin_wallets,profiles,fin_month_closures,fin_month_report_snapshots TO authenticated;
 ALTER TABLE fin_wallet_tx ENABLE ROW LEVEL SECURITY;ALTER TABLE fin_other_incomes ENABLE ROW LEVEL SECURITY;
 GRANT INSERT,SELECT,UPDATE,DELETE ON fin_wallet_tx,fin_other_incomes,cash_count_snapshots TO authenticated;
 CREATE POLICY fixture_wallet_base ON fin_wallet_tx FOR ALL TO authenticated USING(true) WITH CHECK(true);
 CREATE POLICY fixture_collection_base ON fin_other_incomes FOR ALL TO authenticated USING(true) WITH CHECK(true);
 CREATE POLICY fixture_wallet_manager_insert ON fin_wallet_tx AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(NOT cms_operational_manager() OR cms_manager_day_editable(casino_id,business_date));
 CREATE POLICY fixture_collection_manager_insert ON fin_other_incomes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(NOT cms_operational_manager() OR cms_manager_day_editable(casino_id,business_date));
 `);
 const sql=readFileSync(process.argv[2]??new URL('../drizzle/migrations/0186_office_open_month_movements.sql',import.meta.url),'utf8');
 await db.query(sql);
 async function configure(c,role='manager'){await c.query(`SET test.role='${role}';SET test.write='on';SET test.cctv='off';SET test.day_open='on';SET test.fail='off';`)}
 for (let c of clients)await configure(c);
 async function auth(c,fn){await c.query('SET ROLE authenticated');try{return await fn()}finally{await c.query('RESET ROLE')}}
 const args=(mode='out',amount=50000,w=cash,to=null,d='2026-12-31',currency='TZS',denom={10000:5},request=randomUUID(),s=site)=>[s,d,w,to,mode,amount,currency,denom,'December 2026',request];
 const move=(c,x)=>c.query('SELECT cms_post_wallet_movement($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result',x);
 const collect=(c,d='2026-12-31',w=cash,cat=coll,amount=-5000,cc='TZS',s=site)=>c.query('SELECT cms_add_office_collection($1,$2,$3,$4,$5,$6,$7)',[s,d,w,cat,cc,amount,'December 2026']);
 let passed=0;
 async function ok(fn){await fn();passed++}
 async function deny(fn){await assert.rejects(fn);passed++}
 const num=r=>Number(r.rows[0].result.actual);
 const rows=()=>db.query("SELECT count(*)::int n FROM fin_wallet_tx");
 const snap=()=>db.query("SELECT fin_balance_snapshot($1,'2026-12-01','2026-12-31') s",[site]);
 const v=(s,w)=>s.rows[0].s.wallets.find(x=>x.wallet_id===w);
 let request=randomUUID(),out=args('out',50000,cash,null,'2026-12-31','TZS',{10000:5},request);
 await ok(async()=>assert.equal(num(await auth(a,()=>move(a,out))),50000));
 await ok(async()=>{let r=await auth(a,()=>move(a,out));assert.equal(r.rows[0].result.already_saved,true);assert.equal((await rows()).rows[0].n,1)});
 await deny(()=>auth(a,()=>move(a,args('out',10000,cash,null,'2026-12-31','TZS',{10000:1},request))));
 await ok(async()=>assert.equal(num(await auth(a,()=>move(a,args('in',20000,cash,null,'2026-12-31','TZS',{10000:2})))),70000));
 await ok(async()=>assert.equal(num(await auth(a,()=>move(a,args('transfer',10000,cash,safe,'2026-12-31','TZS',{10000:1})))),60000));
 await ok(async()=>{let s=await snap();assert.equal(v(s,cash).actual_native,60000);assert.equal(v(s,safe).actual_native,30000);assert.equal(v(s,cash).ledger_native,100);assert.equal(v(s,safe).ledger_native,0)});
 await a.query("SET test.fail='on'");
 let before=(await rows()).rows[0].n;
 await deny(()=>auth(a,()=>move(a,args('transfer',10000,cash,safe,'2026-12-31','TZS',{10000:1}))));
 await ok(async()=>assert.equal((await rows()).rows[0].n,before));
 await a.query("SET test.fail='off'");
 for(const x of [args('out',100000,cash,null,'2026-12-31','TZS',{10000:10}),args('out',50000,cash,null,'2026-12-31','TZS',{500:100}),args('out',50000,cash,null,'2026-12-31','TZS',{10000:4}),args('transfer',10000,cash,cash,'2026-12-31','TZS',{10000:1}),args('transfer',10000,cash,usd,'2026-12-31','TZS',{10000:1}),args('transfer',10000,cash,wrong,'2026-12-31','TZS',{10000:1}),args('out',50000,inactive),args('out',50000,wrong),args('out',50000,cash,null,'2027-01-02'),args('out',50000,cash,null,'2026-11-30')]){
  await deny(()=>auth(a,()=>move(a,x)));
 }
 await ok(async()=>{await auth(a,()=>move(a,args('in',10,usd,null,'2026-12-31','USD',null)));let r=await db.query("SELECT fx_rate,amount_tzs FROM fin_wallet_tx WHERE wallet_id=$1 AND ref_table='wallet_movement'",[usd]);assert.equal(Number(r.rows[0].fx_rate),2700);assert.equal(Number(r.rows[0].amount_tzs),27000)});
 await db.query("INSERT INTO fin_month_report_snapshots VALUES($1,2026,12)",[site]);
 await deny(()=>auth(a,()=>move(a,args())));await deny(()=>auth(a,()=>collect(a)));await db.query('DELETE FROM fin_month_report_snapshots');
 await db.query("INSERT INTO fin_month_closures VALUES($1,2026,12)",[site]);
 await deny(()=>auth(a,()=>move(a,args())));await deny(()=>auth(a,()=>collect(a)));await db.query('DELETE FROM fin_month_closures');
 for(const [setting,value,reset] of [['role','shift_manager','manager'],['role','anonymous','manager'],['write','off','on'],['cctv','on','off']]){
  await a.query(`SET test.${setting}='${value}'`);await deny(()=>auth(a,()=>move(a,args())));await deny(()=>auth(a,()=>collect(a)));await a.query(`SET test.${setting}='${reset}'`);
 }
 await db.query('UPDATE profiles SET disabled_at=now()');await deny(()=>auth(a,()=>move(a,args())));await db.query('UPDATE profiles SET disabled_at=NULL');
 await deny(()=>auth(a,()=>a.query("SELECT cms_office_posting_guard($1,'2026-12-31','finance_wallets')",[site])));
 await ok(async()=>{await auth(a,()=>collect(a));await auth(a,()=>collect(a,'2026-12-31',cash,capex,1000));let r=await db.query("SELECT count(*)::int n,sum(t.amount) total FROM fin_wallet_tx t JOIN fin_other_incomes f ON f.id=t.ref_id JOIN fixture_audit au ON au.id=f.id AND au.actor=f.created_by WHERE t.ref_table='fin_other_incomes'");assert.equal(r.rows[0].n,2);assert.equal(Number(r.rows[0].total),-4000)});
 await deny(()=>auth(a,()=>collect(a,'2026-12-31',cash,rent)));await deny(()=>auth(a,()=>collect(a,'2026-12-31',wrong,coll)));await deny(()=>auth(a,()=>collect(a,'2027-01-02')));
 const direct=(c,ref,date='2027-01-01')=>c.query("INSERT INTO fin_wallet_tx(casino_id,wallet_id,kind,ref_table,amount,currency,fx_rate,amount_tzs,business_date,created_by) VALUES($1,$2,'adjustment',$3,1,'TZS',1,1,$4,$5)",[site,cash,ref,date,actor]);
 const directColl=(c,source,date='2027-01-01')=>c.query("INSERT INTO fin_other_incomes(casino_id,wallet_id,source,business_date,amount,currency,fx_rate,created_by,fin_category_id) VALUES($1,$2,$3,$4,1,'TZS',1,$5,$6)",[site,cash,source,date,actor,coll]);
 await ok(()=>auth(a,()=>direct(a,'wallet_movement')));await ok(()=>auth(a,()=>directColl(a,'collection')));
 await deny(()=>auth(a,()=>direct(a,'wallet_movement','2026-12-31'))); // old Manager restriction intact
 await deny(()=>auth(a,()=>a.query("INSERT INTO fin_wallet_tx(casino_id,wallet_id,kind,ref_table,ref_id,amount,currency,fx_rate,amount_tzs,business_date,created_by) VALUES($1,$2,'adjustment','wallet_movement',$3,1,'TZS',1,1,'2027-01-01',$4)",[site,cash,randomUUID(),actor])));
 await configure(a,'finance_manager');
 await deny(()=>auth(a,()=>direct(a,'wallet_movement','2027-01-02')));await deny(()=>auth(a,()=>directColl(a,'collection','2027-01-02')));
 await ok(()=>auth(a,()=>direct(a,'unrelated','2027-01-02')));await ok(()=>auth(a,()=>directColl(a,'other','2027-01-02')));
 await db.query('INSERT INTO fin_month_report_snapshots VALUES($1,2026,12)',[site]);
 await deny(()=>auth(a,()=>direct(a,'wallet_movement','2026-12-31')));await deny(()=>auth(a,()=>directColl(a,'collection','2026-12-31')));
 await db.query('DELETE FROM fin_month_report_snapshots');await configure(a);
 // Actual PostgreSQL concurrency: legacy wallet insert holds FK KEY SHARE,
 // movement's FOR UPDATE must wait and then read the committed state.
 await a.query('BEGIN');await a.query('SET LOCAL ROLE authenticated');await direct(a,'wallet_movement');
 let resolved=false,p=auth(b,()=>move(b,args('in',1000,cash,null,'2027-01-01','TZS',{1000:1}))).then(r=>{resolved=true;return r});
 await new Promise(r=>setTimeout(r,150));assert.equal(resolved,false);await a.query('COMMIT');await p;passed++;
 // Physical count insert waits/serializes for the same wallet; movement after commit sees new Actual.
 await a.query('BEGIN');await a.query('SET LOCAL ROLE authenticated');
 await a.query("INSERT INTO cash_count_snapshots(casino_id,wallet_id,business_date,physical_total) VALUES($1,$2,'2026-12-31',200000)",[site,cash]);
 resolved=false;p=auth(b,()=>move(b,args('out',50000,cash,null,'2026-12-31','TZS',{10000:5}))).then(r=>{resolved=true;return r});
 await new Promise(r=>setTimeout(r,150));assert.equal(resolved,false);await a.query('COMMIT');assert.equal(num(await p),150000);passed++;
 // Same month-close advisory protocol; pending closure cannot be bypassed.
 await a.query('BEGIN');await a.query('SELECT pg_advisory_xact_lock(193831656,202612)');await a.query('INSERT INTO fin_month_closures VALUES($1,2026,12)',[site]);
 let pending=auth(b,()=>move(b,args('in',1000,cash,null,'2026-12-31','TZS',{1000:1}))).then(()=>false,()=>true);
 await new Promise(r=>setTimeout(r,150));await a.query('COMMIT');assert.equal(await pending,true);passed++;
 await db.query('DELETE FROM fin_month_closures');
 // Existing corrupt negative destination cannot produce another negative Actual.
 await db.query("INSERT INTO cash_count_snapshots(casino_id,wallet_id,business_date,physical_total) VALUES($1,$2,'2026-12-31',-2000)",[site,safe]);
 await deny(()=>auth(a,()=>move(a,args('transfer',1000,cash,safe,'2026-12-31','TZS',{1000:1}))));
 // A conflicting wallet writer held longer than the bounded lock timeout
 // aborts the movement with no adjustment or half transfer.
 await a.query('BEGIN');await a.query('SELECT id FROM fin_wallets WHERE id=$1 FOR UPDATE',[cash]);
 before=(await rows()).rows[0].n;await deny(()=>auth(b,()=>move(b,args('transfer',1000,cash,safe,'2026-12-31','TZS',{1000:1}))));
 await a.query('ROLLBACK');await ok(async()=>assert.equal((await rows()).rows[0].n,before));
 console.log(passed+' real PostgreSQL synthetic assertions passed (including concurrent legacy insert/count, month close, lock timeout and atomic rollback)');
} finally { for(const c of clients)try{await c.end()}catch{};try{await pg.stop()}catch{};clearInterval(keepAlive) }
