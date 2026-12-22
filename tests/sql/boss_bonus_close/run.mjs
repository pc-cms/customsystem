import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : '@electric-sql/pglite');
const db = new PGlite();
const act = (source, params = []) => db.query(source, params);
const get = async (source, params = []) => (await act(source, params)).rows[0].value;
const read = (path) => readFileSync(path, 'utf8');
const load = (path) => db.exec(read(path));
const upstream = (path, name, label) => {
  const sql = read(path);
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  assert.ok(start >= 0, `Missing baseline ${name}`);
  const stop = sql.indexOf(`END $${label}$;`, start);
  assert.ok(stop > start, `Missing definition end for ${name}`);
  return db.exec(sql.slice(start, stop + `END $${label}$;`.length));
};
const firstOffice = 'supabase/migrations/20260824193505_78c2fd31-67d7-43e3-88ef-de385cac014e.sql';
const closeOffice = 'supabase/migrations/20260824210321_002774a0-5a0c-4086-af8c-a73065d97669.sql';
const ids = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
const actor = (role) => act(`SELECT set_config('test.role',$1,false), set_config('test.uid',$2,false)`,
  [role, role ? '00000000-0000-4000-8000-100000000000' : '']);
const close = (id, month = 12) => get(`SELECT public.fin_close_month_report($1,2026,$2) AS value`, [id, month]);
const monthFinance = (id, month = 12) => get(`SELECT public.fin_month_finance($1,2026,$2) AS value`, [id, month]);
const report = (selection = ids, month = 12) => get(`SELECT public.boss_monthly_report($1,2026,$2) AS value`, [selection, month]);
const frozenCount = () => get(`SELECT count(*)::int AS value FROM boss_bonus_private.office_close_snapshots`);

try {
  await load('tests/sql/boss_bonus_close/schema.sql');
  await load('supabase/migrations/20260824214212_1cb9f46a-f6c7-423a-b52c-b0a5de21fd30.sql');
  await upstream(closeOffice, 'fin_close_month_report', 'function');
  await upstream(closeOffice, 'fin_override_manager_bonus', 'function');
  await upstream(firstOffice, 'fin_reopen_month_report', 'fn');
  await load('drizzle/migrations/0029_boss_report_closed_month_snapshot_fast.sql');
  await load('drizzle/migrations/0057_boss_report_closed_month_manager_bonus.sql');
  await db.exec(`GRANT EXECUTE ON FUNCTION public.boss_monthly_report(uuid[],integer,integer) TO authenticated;`);

  const sites = ['arusha', 'dodoma', 'mbeya', 'mwanza'];
  for (const [i, id] of ids.entries()) {
    await act('INSERT INTO public.casinos VALUES ($1,$2)', [id, sites[i]]);
    await act('INSERT INTO public.finance_fixture VALUES ($1,$2,$3)', [id, [120e6, 220e6, 210e6, 500e6][i], [20e6, 20e6, 60e6, 5e6][i]]);
    await act(`INSERT INTO public.fin_budget VALUES ($1,2026,12,900000000,'TZS')`, [id]);
  }
  await act(`INSERT INTO public.fin_month_report_snapshots(casino_id,year,month,payload)
    VALUES ($1,2026,11,'{"manager_bonus":0,"total_income":999999999,"expenses_actual":1}')`, [ids[0]]);
  const wallet = '00000000-0000-4000-8000-200000000001';
  const linked = '00000000-0000-4000-8000-200000000002';
  await act(`INSERT INTO public.boss_report_extras(casino_id,year,month,business_date,amount_tzs,paid,paid_business_date,expense_id,wallet_tx_id)
    VALUES
    ($1,2026,12,'2026-12-10',5000000,true,'2026-12-11',NULL,$2),
    ($1,2026,12,'2026-12-10',5000000,true,'2026-12-11',NULL,$2),
    ($1,2026,12,'2026-12-10',3000000,true,'2026-12-11',$3,NULL),
    ($1,2026,12,'2026-12-10',5000000,true,'2026-12-11',$3,$2),
    ($1,2026,12,'2026-12-10',7000000,false,NULL,NULL,NULL),
    ($1,2026,12,'2026-12-10',7000000,true,'2027-01-02',NULL,gen_random_uuid())`, [ids[0], wallet, linked]);

  await load('drizzle/pending/boss_bonus_month_close.sql');
  assert.equal(await get(`SELECT count(*)::int AS value FROM public.fin_month_report_snapshots`), 1);
  assert.equal(await frozenCount(), 0);
  assert.equal((await monthFinance(ids[0], 11)).manager_bonus, 0);
  for (const [input, expected] of [[-1,0],[79999999,0],[80000000,2400000],[100000000,4400000]]) {
    assert.equal(await get('SELECT boss_bonus_private.manager_amount($1)::float8 AS value', [input]), expected);
  }
  for (const [input, expected] of [[-1,0],[404999999,0],[405000000,8100000],[540000000,12150000],[810000000,25650000],[945000000,39150000]]) {
    assert.equal(await get('SELECT boss_bonus_private.office_amount($1)::float8 AS value', [input]), expected);
  }
  await actor('');
  await assert.rejects(() => close(ids[0]), /Not authenticated/i);
  await actor('boss');
  await assert.rejects(() => close(ids[0]), /Only finance/);
  await actor('finance');
  const first = await close(ids[0]);
  assert.equal(first.expenses_actual, 20e6);
  assert.ok(first.unplanned_not_in_actual > 0);
  assert.equal(first.bonus_profit_before_bonuses, 100e6);
  assert.equal(first.manager_bonus, 4.4e6);
  assert.equal((await monthFinance(ids[0])).manager_bonus, 4.4e6);
  assert.equal(await frozenCount(), 0);
  assert.equal((await report()).office_bonus_snapshot_tzs, undefined);
  await close(ids[1]);
  await close(ids[2]);
  assert.equal(await frozenCount(), 0);
  await close(ids[3]);
  assert.equal(await frozenCount(), 1);
  await assert.rejects(() => close(ids[3]), /already closed/);
  assert.equal(await frozenCount(), 1);
  assert.equal((await report()).office_bonus_snapshot_tzs, 39.15e6);
  assert.equal((await report(ids.slice(0, 3))).office_bonus_snapshot_tzs, undefined);
  assert.equal((await report(ids, 11)).office_bonus_snapshot_tzs, undefined);
  await act(`SELECT public.fin_override_manager_bonus($1,2026,12,0,'Approved synthetic zero')`, [ids[0]]);
  assert.equal((await monthFinance(ids[0])).manager_bonus, 0);
  assert.equal((await report()).office_bonus_snapshot_tzs, 39.15e6);

  await actor('limited');
  await db.exec('SET ROLE authenticated');
  try {
    const restricted = await report();
    assert.equal(restricted.per_casino.length, 1);
    assert.equal(restricted.office_bonus_snapshot_tzs, undefined);
    await assert.rejects(() => db.exec('SELECT * FROM boss_bonus_private.office_close_snapshots'), /permission denied/i);
  } finally {
    await db.exec('RESET ROLE');
  }

  await actor('super_admin');
  await act(`SELECT public.fin_reopen_month_report($1,2026,12,'Synthetic correction')`, [ids[0]]);
  assert.equal((await report()).office_bonus_snapshot_tzs, undefined);
  assert.equal(await frozenCount(), 1);
  await act('UPDATE public.finance_fixture SET income=125000000 WHERE casino_id=$1', [ids[0]]);
  await close(ids[0]);
  assert.equal(await frozenCount(), 2);
  assert.equal((await monthFinance(ids[0])).manager_bonus, 0);
  assert.equal((await report()).office_bonus_snapshot_tzs, 39.65e6);
  assert.equal((await monthFinance(ids[0], 11)).manager_bonus, 0);
  console.log('Synthetic PostgreSQL: financial close on canonical actual expenses, ignored Unplanned aliases, private company freeze, scope, zero override and reopen/reclose passed');
} finally {
  await db.close();
}
