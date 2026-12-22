import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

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

const migrationsFolder = 'drizzle/migrations';
const journal = JSON.parse(read(`${migrationsFolder}/meta/_journal.json`));
const chain = readMigrationFiles({ migrationsFolder });
const baseline = chain.at(-2);
const candidate = chain.at(-1);
const candidateTag = journal.entries.at(-1).tag;
const migrateCheckedIn = (connection) => migrate(drizzle(connection), { migrationsFolder });

const preUpgradeState = async (connection) => (await connection.query(`SELECT
  (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at) FROM drizzle.__drizzle_migrations l) AS ledger,
  (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.fin_month_report_snapshots s) AS snapshots,
  to_regclass('boss_bonus_private.office_close_snapshots') IS NOT NULL AS has_office_freeze,
  pg_get_functiondef('public.fin_close_month_report(uuid,integer,integer,text)'::regprocedure) AS close_definition,
  pg_get_functiondef('public.fin_reopen_month_report(uuid,integer,integer,text)'::regprocedure) AS reopen_definition,
  pg_get_functiondef('public.boss_monthly_report(uuid[],integer,integer)'::regprocedure) AS report_definition`)).rows[0];

function verifyPayrollOrdering() {
  const sourceRef = process.env.PAYROLL_REVIEW_REF;
  if (!sourceRef) return;
  const gitFile = (file) => execFileSync('git', ['show', `${sourceRef}:${file}`], { encoding: 'utf8' });
  const oldJournal = JSON.parse(gitFile(`${migrationsFolder}/meta/_journal.json`));
  const old = oldJournal.entries.at(-1);
  assert.equal(old.idx, 121);
  assert.equal(old.tag, '0121_payroll_refresh_recompute');
  assert.equal(old.when, 1797851429000);
  const sql = gitFile(`${migrationsFolder}/${old.tag}.sql`);
  const bumped = { ...old, idx: 122, tag: '0122_payroll_refresh_recompute' };
  const testFolder = mkdtempSync(`${tmpdir()}/boss-payroll-order-`);
  try {
    mkdirSync(`${testFolder}/meta`);
    writeFileSync(`${testFolder}/meta/_journal.json`, JSON.stringify({ ...journal, entries: [journal.entries.at(-1), bumped] }));
    symlinkSync(resolve(`${migrationsFolder}/${candidateTag}.sql`), `${testFolder}/${candidateTag}.sql`);
    writeFileSync(`${testFolder}/${bumped.tag}.sql`, sql);
    const next = readMigrationFiles({ migrationsFolder: testFolder });
    assert.deepEqual(next.map((entry) => entry.folderMillis), [candidate.folderMillis, old.when]);
    assert.equal(next[1].hash, '783f1ac014f9992b65eab19020f7066eaf7255d9690483e094ac07b2b4b7f776');
  } finally {
    rmSync(testFolder, { recursive: true, force: true });
  }
  console.log('Payroll journal candidate: 0121 → 0122, timestamp and SQL hash preserved. No Payroll SQL executed.');
}

async function verifyFailedInstallRollsBack(backup, expected) {
  const failed = new PGlite({ loadDataDir: backup });
  const testFolder = mkdtempSync(`${tmpdir()}/boss-failed-migration-`);
  try {
    mkdirSync(`${testFolder}/meta`);
    writeFileSync(`${testFolder}/meta/_journal.json`, JSON.stringify({ ...journal, entries: [journal.entries.at(-1)] }));
    writeFileSync(`${testFolder}/${candidateTag}.sql`, `${read(`${migrationsFolder}/${candidateTag}.sql`)}\n--> statement-breakpoint\nSELECT 1 / 0;\n`);
    await assert.rejects(
      () => migrate(drizzle(failed), { migrationsFolder: testFolder }),
      (error) => error.cause?.code === '22012',
    );
    assert.deepEqual(await preUpgradeState(failed), expected);
  } finally {
    await failed.close();
    rmSync(testFolder, { recursive: true, force: true });
  }
}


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
    await act('INSERT INTO public.finance_fixture VALUES ($1,$2,$3,$4,$5)',
      [id, [90e6, 160e6, 110e6, 150e6][i], [30e6, 60e6, 100e6, 350e6][i],
        [4e6, -1e6, 2e6, -3e6][i], [20e6, 20e6, 60e6, 5e6][i]]);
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

  for (const [index, migration] of journal.entries.entries()) {
    assert.equal(migration.idx, index);
    if (index > 0) assert.ok(migration.when > journal.entries[index - 1].when);
  }
  const previousSnapshot = JSON.parse(read(`${migrationsFolder}/meta/0120_snapshot.json`));
  const currentSnapshot = JSON.parse(read(`${migrationsFolder}/meta/0121_snapshot.json`));
  assert.equal(currentSnapshot.prevId, previousSnapshot.id);
  assert.equal(journal.entries.at(-2).tag, '0120_graphics_slots_final_cashdesk');
  assert.equal(baseline.folderMillis, 1797723847975);
  assert.equal(baseline.hash, '6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d');
  assert.equal(journal.entries.at(-1).idx, 121);
  assert.equal(candidateTag, '0121_boss_bonus_month_close');
  assert.equal(candidate.folderMillis, 1797851428000);
  verifyPayrollOrdering();
  await db.exec(`CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (
    id serial PRIMARY KEY, hash text NOT NULL, created_at bigint NOT NULL
  );`);
  for (const migration of chain.slice(0, -1)) {
    await act(`INSERT INTO drizzle.__drizzle_migrations(hash, created_at) VALUES ($1,$2)`, [migration.hash, migration.folderMillis]);
  }
  const before = await preUpgradeState(db);
  const backup = await db.dumpDataDir('gzip');
  assert.ok(backup.size > 0);
  await verifyFailedInstallRollsBack(backup, before);
  await migrateCheckedIn(db);
  const installed = await preUpgradeState(db);
  assert.equal(installed.ledger.length, before.ledger.length + 1);
  assert.deepEqual(installed.ledger.at(-1), { id: installed.ledger.length, hash: candidate.hash, created_at: candidate.folderMillis });
  assert.deepEqual(installed.snapshots, before.snapshots);
  assert.equal(installed.has_office_freeze, true);
  await migrateCheckedIn(db);
  assert.deepEqual(await preUpgradeState(db), installed);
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
  await act('UPDATE public.finance_fixture SET card_balance=NULL WHERE casino_id=$1', [ids[0]]);
  await assert.rejects(() => close(ids[0]), /Cannot freeze bonus: missing/);
  assert.equal((await monthFinance(ids[0])).status, 'open');
  await act('UPDATE public.finance_fixture SET card_balance=4000000 WHERE casino_id=$1', [ids[0]]);
  const first = await close(ids[0]);
  assert.equal(first.expenses_actual, 20e6);
  assert.ok(first.unplanned_not_in_actual > 0);
  assert.equal(first.total_income, 157e6);
  assert.equal(first.bonus_manager_profit_before_bonuses, 100e6);
  assert.equal(first.bonus_office_profit_before_bonuses, 104e6);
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
  assert.equal((await report()).office_bonus_snapshot_tzs, 39.35e6);
  assert.equal((await report(ids.slice(0, 3))).office_bonus_snapshot_tzs, undefined);
  assert.equal((await report(ids, 11)).office_bonus_snapshot_tzs, undefined);
  await act(`SELECT public.fin_override_manager_bonus($1,2026,12,0,'Approved synthetic zero')`, [ids[0]]);
  assert.equal((await monthFinance(ids[0])).manager_bonus, 0);
  assert.equal((await report()).office_bonus_snapshot_tzs, 39.35e6);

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
  await act('UPDATE public.finance_fixture SET table_income=95000000 WHERE casino_id=$1', [ids[0]]);
  await close(ids[0]);
  assert.equal(await frozenCount(), 2);
  assert.equal((await monthFinance(ids[0])).manager_bonus, 0);
  assert.equal((await report()).office_bonus_snapshot_tzs, 39.85e6);
  assert.equal((await monthFinance(ids[0], 11)).manager_bonus, 0);
  await migrateCheckedIn(db);
  assert.equal(await frozenCount(), 2);
  assert.deepEqual((await preUpgradeState(db)).ledger, installed.ledger);
  const restored = new PGlite({ loadDataDir: backup });
  try {
    assert.deepEqual(await preUpgradeState(restored), before);
  } finally {
    await restored.close();
  }
  console.log(`Drizzle applied ${candidateTag} (${candidate.hash}); replay, failed-transaction rollback and isolated backup restore passed.`);
  console.log('Synthetic PostgreSQL: Table + Slot, signed Card Balance only for Office, canonical actual expenses, ignored Unplanned aliases, private company freeze, scope, zero override and reopen/reclose passed');
} finally {
  await db.close();
}
