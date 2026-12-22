import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";

const migrationsFolder = "drizzle/migrations";
const people = "tests/sql/people-release/";
const finance = "tests/sql/boss_bonus_close/";
const read = (path) => readFile(path, "utf8");
const run = async (db, path) => await db.exec(await read(path));
const all = readMigrationFiles({ migrationsFolder });
const journal = JSON.parse(await read(migrationsFolder + "/meta/_journal.json"));
const expected = [
  ["0120_graphics_slots_final_cashdesk", 1797723847975, "6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d"],
  ["0121_aru_hikvision_cloud_push", 1797851427000, "b55c3d8a050384f2096292535d7f08ee9d69b6036f90ef31e9b5359ceb23f037"],
  ["0122_staff_shift_decisions", 1797851427001, "45737a99ca928ef58e8f0e07c9f2ff21a2761a565a8b13539f3ed7669edeb932"],
  ["0123_boss_bonus_month_close", 1797851428000, "2604bfdc6942842a68d9680bf389b2daf25a0b411ae243028cb33f6e88432f9d"],
  ["0124_payroll_refresh_recompute", 1797851429000, "d645c905e4f27c5e061decde181ebe1e7815f9b97a762e90dd3290c00ea57efa"],
];

async function schema(db) {
  await run(db, people + "schema.sql");
  const financeFixture = await read(finance + "schema.sql");
  await db.exec(financeFixture.slice(financeFixture.indexOf("CREATE FUNCTION public.has_role"))
    .replace("CREATE TABLE public.casinos (id uuid PRIMARY KEY, slug text UNIQUE NOT NULL);", ""));
  const payrollFixture = await read("tests/sql/payroll_guide/stubs.sql");
  await db.exec(payrollFixture.split("\n").filter((line) => ![
    "CREATE ROLE ", "CREATE SCHEMA auth", "CREATE FUNCTION auth.uid", "CREATE TYPE public.app_role",
    "CREATE TABLE public.user_roles", "CREATE FUNCTION public.has_role", "CREATE TABLE public.employees",
    "CREATE TABLE public.staff_rota", "CREATE TABLE public.pit_rota",
  ].some((prefix) => line.startsWith(prefix))).join("\n"));

  await db.exec("BEGIN");
  await run(db, migrationsFolder + "/0060_people_queue_presence.sql");
  await db.exec("COMMIT");
  await db.exec(`
    INSERT INTO public.casinos(id,name,code,slug)
    VALUES (test.id('aru'),'Synthetic Arusha','ARU','arusha'),
           (test.id('other'),'Synthetic Other','OTHER','other');
    INSERT INTO auth.users SELECT test.id(name) FROM unnest(ARRAY['reception','manager','hr','admin','finance','foreign']) name;
    INSERT INTO public.profiles(user_id,casino_id,display_name)
      SELECT id, CASE WHEN id=test.id('foreign') THEN test.id('other') ELSE test.id('aru') END,'Synthetic Operator'
      FROM auth.users;
    INSERT INTO public.user_roles(user_id,role) VALUES
      (test.id('reception'),'reception'),(test.id('manager'),'manager'),(test.id('hr'),'hr'),
      (test.id('admin'),'super_admin'),(test.id('finance'),'finance_manager'),(test.id('foreign'),'manager');
    INSERT INTO people_private.flags(casino_id,reception_staff) VALUES (test.id('aru'),true),(test.id('other'),true);
  `);
  for (const file of [
    people + "phase2-setup.sql",
    migrationsFolder + "/0061_people_matters_documents.sql",
    migrationsFolder + "/0062_people_workflow.sql",
    migrationsFolder + "/0063_people_attendance_corrections.sql",
    migrationsFolder + "/0064_people_dashboard.sql",
    migrationsFolder + "/0066_people_staff_desk.sql",
    migrationsFolder + "/0068_people_guest_style_checkin.sql",
    people + "cctv-fixture.sql",
    migrationsFolder + "/0073_staff_actual_hours.sql",
    migrationsFolder + "/0074_hr_month.sql",
    migrationsFolder + "/0079_staff_mobility.sql",
    migrationsFolder + "/0097_global_employee_id.sql",
    migrationsFolder + "/0109_aru_hikvision_receiver.sql",
    migrationsFolder + "/0111_aru_hikvision_device_key.sql",
    migrationsFolder + "/0113_aru_hikvision_early_checkin.sql",
    migrationsFolder + "/0115_aru_hikvision_extra_shift.sql",
    migrationsFolder + "/0116_staff_correction_decisions.sql",
    "supabase/migrations/20260824214212_1cb9f46a-f6c7-423a-b52c-b0a5de21fd30.sql",
    migrationsFolder + "/0029_boss_report_closed_month_snapshot_fast.sql",
    migrationsFolder + "/0057_boss_report_closed_month_manager_bonus.sql",
  ]) {
    await db.exec("BEGIN;\n" + await read(file) + "\nCOMMIT;");
  }
  await db.exec("INSERT INTO people_private.staff_actual_sites(casino_id,enabled) VALUES(test.id('aru'),true)");
  for (const [file, name, delimiter] of [
    ["20260824210321_002774a0-5a0c-4086-af8c-a73065d97669.sql", "fin_close_month_report", "$function$"],
    ["20260824193505_78c2fd31-67d7-43e3-88ef-de385cac014e.sql", "fin_reopen_month_report", "$fn$"],
  ]) {
    const sql = await read("supabase/migrations/" + file);
    const begin = sql.indexOf("CREATE OR REPLACE FUNCTION public." + name + "(");
    const endTag = "END " + delimiter + ";";
    const end = sql.indexOf(endTag, begin);
    assert.ok(begin >= 0 && end > begin, "released function " + name);
    await db.exec(sql.slice(begin, end + endTag.length));
  }
  await db.exec("CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY,hash text NOT NULL,created_at bigint NOT NULL)");
  for (const entry of all.slice(0, 121)) {
    await db.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES($1,$2)", [entry.hash, entry.folderMillis]);
  }
}

const state = async (db) => (await db.query(`SELECT
  (SELECT jsonb_agg(jsonb_build_object('hash',l.hash,'created_at',l.created_at) ORDER BY l.created_at) FROM drizzle.__drizzle_migrations l) AS ledger,
  pg_get_functiondef('public.fin_close_month_report(uuid,integer,integer,text)'::regprocedure) AS close_fn,
  pg_get_functiondef('public.fin_reopen_month_report(uuid,integer,integer,text)'::regprocedure) AS reopen_fn,
  pg_get_functiondef('public.boss_monthly_report(uuid[],integer,integer)'::regprocedure) AS report_fn,
  pg_get_functiondef('public.compute_payroll_entry()'::regprocedure) AS payroll_fn,
  pg_get_functiondef('people_private.aru_hikvision_record(people_private.aru_hikvision_source,jsonb,timestamp with time zone)'::regprocedure) AS writer,
  to_regclass('people_private.hikvision_push_routes') IS NOT NULL AS push,
  to_regclass('people_private.staff_shift_decisions') IS NOT NULL AS decisions,
  to_regclass('boss_bonus_private.office_close_snapshots') IS NOT NULL AS bonus,
  (SELECT count(*)::int FROM public.payroll_entries) AS payroll_rows,
  (SELECT count(*)::int FROM public.fin_month_report_snapshots) AS finance_rows
`)).rows[0];

async function subset(directory, last, { failAt, wrongPredecessor, drift, marker } = {}) {
  const folder = join(directory, "through-" + last + (failAt ? "-fail" : wrongPredecessor ? "-wrong-hash" : drift ? "-drift" : marker ? "-marker" : ""));
  await mkdir(join(folder, "meta"), { recursive: true });
  const entries = journal.entries.slice(121, last + 1).map((entry) => marker
    ? { ...entry, when: entry.when + 60_000 } : entry);
  if (marker) {
    entries.push({ idx: 125, version: "7", when: 1797852000000, tag: "0125_apply_staged_cms", breakpoints: true });
    await writeFile(join(folder, "0125_apply_staged_cms.sql"), "-- apply staged CMS migrations\n");
  }
  await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const entry of entries) {
    if (entry.idx === 125) continue;
    const name = entry.tag + ".sql";
    let sql = await read(join(migrationsFolder, name));
    if (wrongPredecessor && entry.idx === 121) sql += "\n-- Wrong predecessor hash for the failure test.\n";
    if (drift && entry.idx === 122) sql = "ALTER TABLE people_private.hikvision_push_routes DISABLE ROW LEVEL SECURITY;\n--> statement-breakpoint\n" + sql;
    if (failAt === entry.idx) sql += "\n--> statement-breakpoint\nSELECT 1 / 0;\n";
    await writeFile(join(folder, name), sql);
  }
  return folder;
}

const recovery = "deploy/cms-release-recovery/";

async function inTransaction(connection, action) {
  await connection.exec("BEGIN");
  try {
    const result = await action();
    await connection.exec("COMMIT");
    return result;
  } catch (error) {
    await connection.exec("ROLLBACK");
    throw error;
  }
}

async function verifyScopedRecovery(backup, baseline) {
  const protectedDb = new PGlite({ loadDataDir: backup });
  let financeUsed;
  let payrollUsed;
  try {
    await migrate(drizzle(protectedDb), { migrationsFolder });
    const installed = await state(protectedDb);
    assert.deepEqual(installed.ledger.slice(121).map((row) => [row.created_at, row.hash]), expected.slice(1).map((row) => row.slice(1)));
    assert.equal((await protectedDb.query("SELECT count(*)::int AS amount FROM cms_release_recovery_0124.routines")).rows[0].amount, 4);
    assert.equal((await protectedDb.query("SELECT has_schema_privilege('anon','cms_release_recovery_0124','USAGE') OR has_schema_privilege('authenticated','cms_release_recovery_0124','USAGE') AS allowed")).rows[0].allowed, false);
    const reverse = (connection) => inTransaction(connection, () => run(connection, recovery + "reverse-before-use.sql"));
    const afterBackup = await protectedDb.dumpDataDir("gzip");
    financeUsed = new PGlite({ loadDataDir: afterBackup });
    await financeUsed.exec("UPDATE public.fin_month_report_snapshots SET payload = '{\"synthetic\":\"after close\"}' WHERE year=2026");
    await assert.rejects(reverse(financeUsed), /Operational writes or provisioning detected/);
    assert.equal((await state(financeUsed)).finance_rows, baseline.finance_rows);
    assert.deepEqual((await state(financeUsed)).ledger, installed.ledger);

    payrollUsed = new PGlite({ loadDataDir: afterBackup });
    await payrollUsed.exec("UPDATE public.payroll_entries SET net_salary=net_salary");
    await assert.rejects(reverse(payrollUsed), /Operational writes or provisioning detected/);
    assert.equal((await state(payrollUsed)).payroll_rows, baseline.payroll_rows);
    assert.deepEqual((await state(payrollUsed)).ledger, installed.ledger);

    await reverse(protectedDb);
    assert.deepEqual(await state(protectedDb), { ...baseline, ledger: installed.ledger });
    assert.equal((await protectedDb.query("SELECT reversed_at IS NOT NULL AS audited FROM cms_release_recovery_0124.release_state")).rows[0].audited, true);
  } finally {
    await financeUsed?.close();
    await payrollUsed?.close();
    await protectedDb.close();
  }
}

const db = new PGlite();
let directory;
let replay;
let invalid;
try {
  assert.deepEqual(journal.entries.slice(120).map(({ idx, tag, when }, index) => {
    assert.equal(idx, index + 120);
    return [tag, when, all[idx].hash];
  }), expected);
  directory = await mkdtemp(join(tmpdir(), "cms-release-train-"));
  await schema(db);
  await db.exec(`
    INSERT INTO public.fin_month_report_snapshots(casino_id,year,month,payload)
      VALUES(test.id('aru'),2026,11,'{"synthetic":"saved prior approval"}');
    INSERT INTO public.payroll_periods(id,casino_id,year,month)
      VALUES(test.id('recovery-period'),test.id('aru'),2026,12);
    INSERT INTO public.payroll_entries(period_id,casino_id,net_salary)
      VALUES(test.id('recovery-period'),test.id('aru'),42);
  `);
  const before = await state(db);
  const backup = await db.dumpDataDir("gzip");
  invalid = new PGlite({ loadDataDir: backup });
  assert.deepEqual(await state(invalid), before);
  const wrongHash = await subset(directory, 122, { wrongPredecessor: true });
  await assert.rejects(migrate(drizzle(invalid), { migrationsFolder: wrongHash }),
    (error) => /exact predecessor journal and schema/.test(error.cause?.message));
  assert.deepEqual(await state(invalid), before);
  const drift = await subset(directory, 122, { drift: true });
  await assert.rejects(migrate(drizzle(invalid), { migrationsFolder: drift }),
    (error) => /exact predecessor journal and schema/.test(error.cause?.message));
  assert.deepEqual(await state(invalid), before);
  const failed = await subset(directory, 124, { failAt: 124 });
  await assert.rejects(migrate(drizzle(invalid), { migrationsFolder: failed }), (error) => error.cause?.code === "22012");
  assert.deepEqual(await state(invalid), before);
  assert.equal((await invalid.query("SELECT to_regnamespace('cms_release_recovery_0124') IS NULL AS absent")).rows[0].absent, true);

  await migrate(drizzle(db), { migrationsFolder });
  const installed = await state(db);
  assert.deepEqual(installed.ledger.slice(121).map((row) => [row.created_at, row.hash]), expected.slice(1).map((row) => row.slice(1)));
  assert.equal(installed.writer, before.writer);
  assert.equal(installed.finance_rows, before.finance_rows);
  assert.equal(installed.payroll_rows, before.payroll_rows);
  assert.equal(installed.push && installed.decisions && installed.bonus, true);
  assert.notEqual(installed.payroll_fn, before.payroll_fn);
  assert.notEqual(installed.report_fn, before.report_fn);
  await migrate(drizzle(db), { migrationsFolder });
  assert.deepEqual(await state(db), installed);
  await run(db, people + "staff-shift-decisions.sql");
  assert.deepEqual(await state(db), installed);

  replay = new PGlite({ loadDataDir: backup });
  await migrate(drizzle(replay), { migrationsFolder: await subset(directory, 124, { marker: true }) });
  const markerState = await state(replay);
  assert.deepEqual(markerState.ledger.slice(121,125).map(row=>row.hash),expected.slice(1).map(row=>row[2]));
  assert.equal(markerState.ledger.length, installed.ledger.length+1);
  assert.deepEqual({ ...markerState, ledger: installed.ledger }, installed);
  await verifyScopedRecovery(backup, before);
  console.log("PASS private four-definition capture, atomic failure, exact pre-use reverse and refusal after Finance or Payroll changes");
  console.log("PASS full 0120 → 0124 install, provider marker with different timestamps, no-op replay, wrong predecessor and schema drift rejection, Check-in behavior and 0124-injected rollback");
} catch (error) {
  console.error(error.cause?.message ?? error.message, error.cause?.where ?? error.where ?? "");
  process.exitCode = 1;
} finally {
  await replay?.close();
  await invalid?.close();
  await db.close();
  if (directory) await rm(directory, { recursive: true, force: true });
}
