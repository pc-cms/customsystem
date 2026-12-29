import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite(), read=p=>readFileSync(p,'utf8')
const a='00000000-0000-0000-0000-000000000001',b=a.slice(0,-1)+'2',x=a.slice(0,-1)+'3',y=a.slice(0,-1)+'4'
const q=async s=>(await db.query(s)).rows
const exec=s=>db.exec(s)
const run=async()=>{
await exec(`create role anon;create role authenticated;create role service_role;
create schema auth;grant usage on schema auth to authenticated;
create function auth.uid() returns uuid language sql as $$select '${a}'::uuid$$;
create function has_role(uuid,text) returns boolean language sql as $$select $2=current_setting('test.role')$$;
create function can_finance(uuid) returns boolean language sql as $$select current_setting('test.role')='finance_manager'$$;
create function has_casino_scope(uuid,uuid) returns boolean language sql as $$select $2='${a}'::uuid$$;
create function fin_balance_snapshot(uuid,date,date) returns jsonb language sql as $$select '{"expenses_total":130}'::jsonb$$;
create table casinos(id uuid primary key);
insert into casinos values('${a}'),('${b}');
create table fin_categories(id uuid primary key,name text,is_active boolean,is_income boolean,bucket text);
insert into fin_categories values('${a}','Meals',true,false,'expense'),('${x}','Collection',true,false,'collection'),('${y}','CAPEX',true,false,'capex');
create table fin_wallets(id uuid primary key,casino_id uuid,currency text,is_active boolean);
insert into fin_wallets values('${a}','${a}','TZS',true);
create table fin_budget(casino_id uuid,year int,month int,category_id uuid,currency text,planned_amount numeric,overrun_limit_pct numeric,locked_at timestamptz,unique(casino_id,year,month,category_id,currency));
create table fin_month_opening(casino_id uuid,year int,month int);
create table fin_month_closures(casino_id uuid,year int,month int);
create table fin_month_report_snapshots(casino_id uuid,year int,month int,reopened_at timestamptz,payload jsonb);
create table fin_other_incomes(id uuid primary key,casino_id uuid,fin_category_id uuid,business_date date,amount numeric,fx_rate numeric,note text,source text,currency text,wallet_id uuid,wallet_tx_id uuid,reverses_id uuid,reversed_by_id uuid,created_by uuid);
create table fin_wallet_tx(id uuid primary key default gen_random_uuid(),casino_id uuid,wallet_id uuid,kind text,category_id uuid,amount numeric,currency text,fx_rate numeric,amount_tzs numeric,ref_table text,ref_id uuid,business_date date,note text,created_by uuid,reversal_of uuid);
create table expenses(id uuid primary key default gen_random_uuid(),casino_id uuid,fin_category_id uuid,wallet_id uuid,amount numeric,currency text,exchange_rate numeric,amount_tzs numeric,description text,business_date date,created_by uuid,source text,cage_type text,category text);
alter table expenses add column approved boolean, add column approved_by uuid, add column approved_at timestamptz,add column shift_id uuid,add column cage_slots_shift_id uuid,add column denominations jsonb,add column bank_statement_row_id uuid,add column voided_at timestamptz;
alter table fin_wallet_tx add column denominations jsonb,add column posted_at timestamptz;
create function business_date_of(timestamptz) returns date language sql as $$select $1::date$$;
create function expenses_office_after_insert() returns trigger language plpgsql as $tr$
DECLARE
  v_rate numeric := COALESCE(NULLIF(NEW.exchange_rate, 0), 1);
  v_tzs  numeric := COALESCE(NEW.amount_tzs, NEW.amount * COALESCE(NULLIF(NEW.exchange_rate, 0), 1));
  v_bd   date := COALESCE(NEW.business_date, business_date_of(now()));
BEGIN
  IF NEW.source = 'office' AND NEW.amount <> 0 AND NEW.wallet_id IS NOT NULL
     AND NEW.approved IS TRUE AND NEW.voided_at IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.fin_wallet_tx
       WHERE ref_table = 'expenses' AND ref_id = NEW.id
    ) THEN
      RETURN NEW;
    END IF;

    INSERT INTO public.fin_wallet_tx (
      casino_id, wallet_id, kind, category_id,
      amount, currency, fx_rate, amount_tzs,
      ref_table, ref_id, business_date, note, created_by, denominations, posted_at
    ) VALUES (
      NEW.casino_id, NEW.wallet_id, 'expense', NEW.fin_category_id,
      NEW.amount, COALESCE(NEW.currency, 'TZS'), v_rate, v_tzs,
      'expenses', NEW.id, v_bd,
      'Office expense: ' || COALESCE(NULLIF(NEW.description, ''), '(no description)'),
      NEW.created_by, NEW.denominations, now()
    );
  END IF;
  RETURN NEW;
END
$tr$;
CREATE TRIGGER trg_expenses_office_after_insert AFTER INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION expenses_office_after_insert();
create function expenses_office_before_insert() returns trigger language plpgsql as $tr$
BEGIN
  IF NEW.source = 'office' THEN
    IF NEW.wallet_id IS NULL THEN
      RAISE EXCEPTION 'Office expense requires a wallet';
    END IF;
    -- Bank-statement imports are DRAFTS: they must go through the normal
    -- approval queue. Every other office expense keeps its legacy
    -- auto-approve behaviour.
    IF NEW.bank_statement_row_id IS NULL THEN
      NEW.approved    := true;
      NEW.approved_by := COALESCE(NEW.approved_by, NEW.created_by);
      NEW.approved_at := COALESCE(NEW.approved_at, now());
    ELSE
      NEW.approved    := false;
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    END IF;
    NEW.shift_id            := NULL;
    NEW.cage_slots_shift_id := NULL;
    NEW.cage_type           := 'live_game'; -- legacy NOT NULL column
  END IF;
  RETURN NEW;
END $tr$;
CREATE TRIGGER trg_expenses_office_before_insert BEFORE INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION expenses_office_before_insert();
create table fin_audit_log(casino_id uuid,actor uuid,action text,entity_table text,entity_id uuid,before jsonb,after jsonb);
create table shifts(id uuid primary key,casino_id uuid,manager_name text,shift_result numeric,opened_at timestamptz,closed_at timestamptz,status text);
create table transactions(shift_id uuid,casino_id uuid,type text,table_id uuid,cancelled_at timestamptz,business_date date,amount numeric);
create type log_category as enum ('expense');
create table activity_logs(casino_id uuid,operator_id uuid,category log_category,action text,details jsonb);
grant select,insert,update on fin_budget,fin_month_opening to authenticated;
alter table transactions add column player_id uuid default '${b}',add column id serial,add column created_at timestamptz default now();
grant select on fin_month_closures,shifts,transactions to authenticated;
set test.role='finance_manager';`)
const guard=read('supabase/migrations/20260824200009_7b4e5e1a-04fb-48d6-a6c8-6b638b7a0c33.sql')
await exec(guard.slice(guard.indexOf('CREATE OR REPLACE FUNCTION public.fin_month_report_is_closed'),guard.indexOf('CREATE OR REPLACE FUNCTION public.fin_assert_date_open')))
const del=read('supabase/migrations/20260825210843_fb967721-cc1a-4136-be01-54f6dda4beb2.sql')
await exec(del.slice(del.indexOf('CREATE OR REPLACE FUNCTION public.fin_other_income_delete'),del.indexOf('-- 3. Direct update')))
const trg=read('supabase/migrations/20260802100709_c2954f5f-6852-4117-be10-ba060b3f94f9.sql')
await exec(trg.slice(trg.indexOf('CREATE OR REPLACE FUNCTION public.tg_foi_delete_wallet_tx'),trg.indexOf('DROP POLICY IF EXISTS foi_delete')))
await exec(read('drizzle/migrations/0045_boss_final_collection.sql'))
for(const part of read('drizzle/migrations/0141_office_reporting.sql').split('--> statement-breakpoint')) await exec(part)
await exec('create table fin_daily_rates(casino_id uuid,currency text,business_date date,rate_to_tzs numeric)')
await exec(read('drizzle/migrations/0146_move.sql'))
await exec('create trigger trg_expense_set_amount_tzs before insert or update on expenses for each row execute function expense_set_amount_tzs()')
await exec(`insert into fin_budget values ('${a}',2026,12,'${a}','TZS',100,110,null),('${a}',2026,12,'${x}','USD',50,110,null),('${b}',2026,12,'${y}','USD',9999,110,null);
set role authenticated;
insert into fin_month_opening values ('${a}',2027,1);
select office_budget_edit('${a}',2027,1,'${a}','TZS',0);
select office_budget_edit('${a}',2027,2,'${x}','USD',99);`)
assert.deepEqual((await q("select planned_amount::int n from fin_budget where year=2027 order by month,currency")).map(r=>r.n),[0,50,0,99])
await assert.rejects(q(`select office_budget_seed('${b}',2027,1)`),/scope/)
console.log('budget PASS')
await exec('reset role')
await exec(read('drizzle/migrations/0148_final_collection.sql'))
await exec(`reset role;
insert into fin_other_incomes values('${a}','${a}','${x}','2026-12-01',-55,1,'collection','collection','TZS','${a}',null,null,null,'${a}');
insert into shifts values('${a}','${a}','Alex',38,'2026-12-01 04:00Z','2026-12-01 19:00Z','closed');
insert into transactions values ('${a}','${a}','buy','${b}',null,'2026-12-01',250),('${a}','${a}','buy','${b}',now(),'2026-12-01',420);
set role authenticated;`)
const mark=`select office_mark_final('${a}','${a}',true,-55)`
await q(mark);await assert.rejects(q(mark),/duplicate/);
const rpt=`select * from office_report_lines(array['${a}','${b}']::uuid[],2026,12)`
const report=await q(rpt)
assert.equal(report.length,1);assert.equal(+report[0].final_collection,55);assert.equal(+report[0].expenses_total,130)
await exec(`reset role;
insert into transactions(shift_id,casino_id,type,business_date,amount) values ('${a}','${a}','out','2026-12-01',120),('${a}','${a}','in','2026-12-01',145);
set role authenticated`)
assert.equal(+(await q(`select * from office_shift_facts('${a}','2026-12-01','2026-12-01')`))[0].drop_amount,275)
await exec(`reset role`)
await assert.rejects(q('update fin_other_incomes set amount=10'),/Unmark/)
console.log('links + shifts PASS')
for(const [i,target] of [a,x,y].entries()){
 const amount=i===1?300:-100
 await exec(`reset role;
 insert into fin_other_incomes values('${b}','${a}',null,'2026-12-02',${amount},1,'test','commission','TZS','${a}','${b}',null,null,'${a}');
 insert into fin_wallet_tx(id,casino_id,wallet_id,amount,amount_tzs,ref_id,currency) values('${b}','${a}','${a}',${amount},${amount},'${b}','TZS');`)
 const expected=JSON.stringify((await q(`select to_jsonb(f) j from fin_other_incomes f where id='${b}'`))[0].j)
 const cmd=`select office_move_income('${a}','${b}','${target}','${expected}'::jsonb)`
 await exec("set role authenticated;set test.role='surveillance'")
 await assert.rejects(q(cmd),/Finance access/)
 await exec("set test.role='finance_manager'")
 if(i===0){
  await exec(`reset role;insert into fin_month_closures values('${a}',2026,12);set role authenticated`)
  await assert.rejects(q(cmd),/closed/)
  await assert.rejects(q(mark.replace('true','false')),/closed/)
  await assert.rejects(q(`select office_budget_seed('${a}',2026,12)`),/closed/)
  await exec("reset role;delete from fin_month_closures;set role authenticated")
  console.log("closure-only guards PASS")
 }
 await assert.rejects(q(cmd.replace(a,b)),/access/)
 await assert.rejects(q(cmd.replace('"test"','"edited"')),/changed/)
 if(i===0){
 await exec("reset role;alter table fin_wallet_tx add constraint test_failure check(kind <> 'expense'); set role authenticated")
 await assert.rejects(q(cmd),/test_failure/)
 await exec("reset role;alter table fin_wallet_tx drop constraint test_failure;set role authenticated")
 }
 const moved=await q(cmd)
 assert.equal(moved.length,1)
 await assert.rejects(q(cmd))
 await exec('reset role')
 assert.equal((await q(`select count(*)::int n from fin_other_incomes where id='${b}'`))[0].n,0)
 assert.equal((await q("select count(*)::int n from expenses"))[0].n,1)
 const tx=await q("select amount, amount_tzs from fin_wallet_tx")
 assert.equal(tx.length,1)
 assert.equal(+tx[0].amount,-amount)
 assert.equal(+tx[0].amount_tzs,-amount)
 console.log(['Expense','Collection','CAPEX'][i],'PASS')
 if(i===2){
   await exec("set role authenticated")
   const id=moved[0].office_move_income
   const tag=`select office_mark_final_expense('${a}','${id}',true,-100)`
   await assert.rejects(q(tag),/outgoing/)
   await q(mark.replace('true','false'))
   await exec(`reset role; update expenses set fin_category_id='${x}';set role authenticated`)
   await q(tag)
   assert.equal(+(await q(rpt))[0].final_collection,100)
   await assert.rejects(q(mark),/duplicate/)
   await q(tag.replace('true','false'))
   await exec('reset role')
   console.log('Final Collection: single payment, report, unmark, CAPEX excluded PASS')
 }
 await exec('delete from expenses;delete from fin_wallet_tx')
}
await exec(`insert into fin_wallets values('${y}','${a}','USD',true);
insert into fin_other_incomes values('${b}','${a}',null,'2026-12-02',-20,2700,'test','commission','USD','${y}','${b}',null,null,'${a}');
insert into fin_wallet_tx(id,casino_id,wallet_id,amount,amount_tzs,ref_id,currency) values('${b}','${a}','${y}',-20,-54000,'${b}','USD');`)
const exp=JSON.stringify((await q(`select to_jsonb(f) j from fin_other_incomes f where id='${b}'`))[0].j)
await exec('set role authenticated')
await q(`select office_move_income('${a}','${b}','${a}','${exp}'::jsonb)`)
await exec('reset role')
assert.equal(+(await q('select amount_tzs from fin_wallet_tx'))[0].amount_tzs,54000)
assert.equal((await q("select * from office_move_fx")).length,0)
console.log('USD original FX PASS')
await db.close()
}
run().catch(e=>{console.error(e.message,e.where);process.exitCode=1})
