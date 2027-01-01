// Run with @electric-sql/pglite installed in an isolated test workspace.
// Stubs only dependencies of the exact migration; no production data or connection.
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const db = new PGlite();
const user='00000000-0000-0000-0000-000000000001';
const site='00000000-0000-0000-0000-000000000002';
const other='00000000-0000-0000-0000-000000000003';
const tzs='00000000-0000-0000-0000-000000000004';
const usd='00000000-0000-0000-0000-000000000005';
const wrong='00000000-0000-0000-0000-000000000006';
await db.exec(`
CREATE SCHEMA auth;
CREATE ROLE authenticated;
CREATE TYPE app_role AS ENUM ('manager','shift_manager','finance_manager','super_admin','general_manager');
CREATE TYPE expense_category AS ENUM ('other');
CREATE TABLE profiles (user_id uuid, disabled_at timestamptz);
INSERT INTO profiles VALUES ('${user}', NULL);
CREATE TABLE fin_wallets (id uuid, casino_id uuid, is_active bool, currency text);
INSERT INTO fin_wallets VALUES ('${tzs}','${site}',true,'TZS'), ('${usd}','${site}',true,'USD'), ('${wrong}','${other}',true,'TZS');
CREATE TABLE fin_month_closures(id int);
CREATE TABLE fin_month_report_snapshots(id int);
CREATE TABLE fin_categories(id uuid, group_code text);
CREATE TABLE fin_daily_rates(casino_id uuid,business_date date,currency text,rate_to_tzs numeric);
INSERT INTO fin_daily_rates VALUES ('${site}','2026-12-31','USD',2700), ('${site}','2027-01-01','USD',2800);
CREATE TABLE expenses (id uuid DEFAULT gen_random_uuid(), casino_id uuid, category expense_category, category_code text,
 fin_category_id uuid, amount numeric, description text, player_name text, created_by uuid,
 cage_type text, source text, wallet_id uuid, currency text, exchange_rate numeric, amount_tzs numeric, business_date date);
CREATE TABLE fixture_ledger(expense uuid, wallet_id uuid, amount numeric, business_date date);
CREATE FUNCTION fixture_mirror() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO fixture_ledger VALUES (NEW.id, NEW.wallet_id, -NEW.amount, NEW.business_date); RETURN NEW; END $$;
CREATE TRIGGER fixture_mirror AFTER INSERT ON expenses FOR EACH ROW EXECUTE FUNCTION fixture_mirror();
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '${user}'::uuid $$;
CREATE FUNCTION has_role(uid uuid,r app_role) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT r::text=current_setting('test.role') $$;
CREATE FUNCTION cms_operational_manager() RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role') IN ('manager','shift_manager') $$;
CREATE FUNCTION cms_today_eat() RETURNS date LANGUAGE sql STABLE AS $$ SELECT '2027-01-01'::date $$;
CREATE FUNCTION cms_shift_limited() RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role')='shift_manager' $$;
CREATE FUNCTION cms_site_cctv() RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.cctv')='on' $$;
CREATE FUNCTION has_casino_scope(uid uuid,s uuid) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT s='${site}'::uuid $$;
CREATE FUNCTION cms_manager_day_editable(s uuid,d date) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT s='${site}'::uuid AND d='2027-01-01'::date $$;
CREATE FUNCTION effective_module_perms(uid uuid) RETURNS TABLE(module_key text, can_view bool, can_write bool) LANGUAGE sql STABLE AS $$
 SELECT 'expenses',true,current_setting('test.write')='on' $$;
CREATE FUNCTION fin_month_opening_status(s uuid,y int,m int) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN y=2026 AND m=12 THEN current_setting('test.month') WHEN y=2027 AND m=1 THEN 'open' ELSE 'not_opened' END $$;
CREATE FUNCTION fin_month_report_is_closed(s uuid,y int,m int) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('test.frozen')='on' $$;
CREATE FUNCTION fin_assert_month_started(s uuid,d date) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF fin_month_opening_status(s,extract(year from d)::int,extract(month from d)::int)<>'open' THEN RAISE EXCEPTION 'month not open'; END IF;
 END $$;
GRANT USAGE ON SCHEMA auth TO authenticated;
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
GRANT INSERT,UPDATE,DELETE,SELECT ON expenses TO authenticated;
CREATE POLICY base_policy ON expenses FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY cms_manager_insert ON expenses AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT cms_operational_manager() OR cms_manager_day_editable(casino_id,business_date));
CREATE POLICY cms_manager_update ON expenses AS RESTRICTIVE FOR UPDATE TO authenticated USING (NOT cms_operational_manager() OR cms_manager_day_editable(casino_id,business_date)) WITH CHECK (NOT cms_operational_manager() OR cms_manager_day_editable(casino_id,business_date));
CREATE POLICY cms_manager_delete ON expenses AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT cms_operational_manager() OR cms_manager_day_editable(casino_id,business_date));
SET test.role='manager'; SET test.month='open'; SET test.cctv='off'; SET test.write='on'; SET test.frozen='off';
`);
await db.exec(readFileSync(process.argv[2] ?? new URL('../drizzle/migrations/0184_manager_open_month_expense.sql',import.meta.url),'utf8'));
const call=(d='2026-12-31',s=site,w=tzs,c='TZS',r=1)=>db.query('SELECT create_office_expense($1,$2,$3,$4,$5,NULL,$6,$7,$8)',[s,'other',20,'synthetic',w,c,r,d]);
const asAuth=async fn=>{await db.exec('SET ROLE authenticated');try{return await fn()}finally{await db.exec('RESET ROLE')}};
let count=0;
async function pass(fn){await fn();count++}
async function deny(fn){await assert.rejects(fn);count++}
await pass(()=>asAuth(()=>call()));
await pass(()=>asAuth(()=>call('2026-12-31',site,usd,'USD',2800)));
await pass(()=>asAuth(()=>call('2027-01-01')));
await pass(async()=>{const r=await db.query("SELECT business_date::text, exchange_rate, amount_tzs FROM expenses WHERE currency='USD'");assert.deepEqual(r.rows,[{business_date:'2026-12-31',exchange_rate:'2700',amount_tzs:'54000'}])});
await pass(async()=>{const r=await db.query('SELECT count(*)::int AS n FROM expenses JOIN fixture_ledger ON id=expense AND expenses.business_date=fixture_ledger.business_date AND expenses.wallet_id=fixture_ledger.wallet_id AND expenses.amount=-fixture_ledger.amount');assert.equal(r.rows[0].n,3)});
await deny(()=>asAuth(()=>call('2027-01-02')));
await deny(()=>asAuth(()=>call('2026-11-30')));
await deny(()=>asAuth(()=>call('2026-12-31',other,wrong)));
await deny(()=>asAuth(()=>call('2026-12-31',site,wrong)));
await deny(()=>asAuth(()=>call('2026-12-31',site,usd,'TZS')));
await deny(()=>asAuth(()=>call('2026-12-30',site,usd,'USD',2800)));
for(const [setting,value,reset] of [['month','closed','open'],['month','not_opened','open'],['frozen','on','off'],['write','off','on'],['cctv','on','off'],['role','shift_manager','manager']]){
 await db.exec(`SET test.${setting}='${value}'`);await deny(()=>asAuth(()=>call()));await db.exec(`SET test.${setting}='${reset}'`);
}
await db.exec('UPDATE profiles SET disabled_at=now()');
await deny(()=>asAuth(()=>call()));
await db.exec('UPDATE profiles SET disabled_at=NULL');
await deny(()=>asAuth(()=>db.query("INSERT INTO expenses(casino_id,business_date,source) VALUES($1,'2026-12-31','live_game')",[site])));
await pass(async()=>{const r=await asAuth(()=>db.query("UPDATE expenses SET business_date='2026-12-30' WHERE business_date='2026-12-31' RETURNING id"));assert.equal(r.rows.length,0)});
await pass(async()=>{const r=await asAuth(()=>db.query("DELETE FROM expenses WHERE business_date='2026-12-31' RETURNING id"));assert.equal(r.rows.length,0)});
await pass(async()=>{const r=await db.query('SELECT count(*)::int AS n FROM expenses');assert.equal(r.rows[0].n,3)});
console.log(`${count} synthetic PostgreSQL assertions passed`);
await db.close();
