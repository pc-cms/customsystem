import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

const root = new URL("../../", import.meta.url);
const fixture = "tests/sql/people-release/";
const read = (path) => readFile(new URL(path, root), "utf8");
const db = new PGlite();
const releaseMigrations = fileURLToPath(new URL("drizzle/migrations/", root));
const nextTag = "0121_aru_hikvision_cloud_push";
const sqlPath = `drizzle/migrations/${nextTag}.sql`;
const digest = (text) => createHash("sha256").update(text).digest("hex");

const state = async (connection) => (await connection.query(`SELECT
  (SELECT jsonb_agg(to_jsonb(l) ORDER BY created_at) FROM drizzle.__drizzle_migrations l) AS ledger,
  (SELECT jsonb_agg(to_jsonb(f) ORDER BY source_id, source_event_id)
    FROM people_private.aru_hikvision_facts f) AS facts,
  pg_get_functiondef('public.cms_aru_hikvision_device(text,timestamptz,jsonb)'::regprocedure) AS legacy_device,
  to_regclass('people_private.aru_hikvision_push_credentials') IS NOT NULL AS keys,
  to_regclass('people_private.aru_hikvision_push_receipts') IS NOT NULL AS receipts,
  to_regprocedure('public.cms_aru_hikvision_push(text,timestamptz,jsonb)') IS NOT NULL AS push
`)).rows[0];

async function verifyFailedInstall(connection, journal, next, sql) {
  const directory = await mkdtemp(join(tmpdir(), "aru-push-drizzle-"));
  try {
    await mkdir(join(directory, "meta"));
    await writeFile(join(directory, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: [next] }));
    await writeFile(join(directory, next.tag + ".sql"), sql + "\n--> statement-breakpoint\nSELECT 1 / 0;\n");
    assert.deepEqual(readMigrationFiles({ migrationsFolder: directory }).map((migration) => migration.folderMillis), [next.when]);
    await assert.rejects(() => migrate(drizzle(connection), { migrationsFolder: directory }),
      (error) => error.cause?.code === "22012");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function rehearseMigration() {
  const journal = JSON.parse(await read("drizzle/migrations/meta/_journal.json"));
  const history = readMigrationFiles({ migrationsFolder: releaseMigrations });
  const baseline = history.at(-2);
  const next = journal.entries.at(-1);
  const candidate = history.at(-1);
  assert.equal(journal.entries.at(-2).tag, "0120_graphics_slots_final_cashdesk");
  assert.deepEqual(next, { idx: 121, version: "7", when: 1797851427000, tag: nextTag, breakpoints: true });
  assert.equal(baseline.folderMillis, 1797723847975);
  assert.equal(baseline.hash, "6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d");
  assert.equal(candidate.folderMillis, next.when);
  for (const [index, entry] of journal.entries.entries()) {
    assert.equal(entry.idx, index);
    if (index > 0) assert.ok(entry.when > journal.entries[index - 1].when);
  }
  const previousSnapshot = JSON.parse(await read("drizzle/migrations/meta/0120_snapshot.json"));
  const currentSnapshot = JSON.parse(await read("drizzle/migrations/meta/0121_snapshot.json"));
  assert.equal(currentSnapshot.prevId, previousSnapshot.id);
  await db.exec(`CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (
    id serial PRIMARY KEY, hash text NOT NULL, created_at bigint NOT NULL
  )`);
  for (const entry of history.slice(0, -1)) {
    await db.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ($1,$2)", [entry.hash, entry.folderMillis]);
  }

  const sql = await read(sqlPath);
  assert.equal(digest(sql), "07341cd79be7e71e3cebd02d4aa3fbf0d20925f7dbfc15bdc6d700ab4572b2f9");
  const before = await state(db);
  const backup = await db.dumpDataDir("gzip");
  assert.ok(backup.size > 0);
  const restored = new PGlite({ loadDataDir: backup });
  try {
    assert.deepEqual(await state(restored), before);
    await verifyFailedInstall(restored, journal, next, sql);
    assert.deepEqual(await state(restored), before);
  } finally {
    await restored.close();
  }

  await migrate(drizzle(db), { migrationsFolder: releaseMigrations });
  const installed = await state(db);
  assert.deepEqual(installed, {
    ...before,
    ledger: [...before.ledger, { id: before.ledger.length + 1, hash: digest(sql), created_at: next.when }],
    keys: true, receipts: true, push: true,
  });
  await migrate(drizzle(db), { migrationsFolder: releaseMigrations });
  assert.deepEqual(await state(db), installed);
  console.log(`PASS isolated Drizzle 0120 → ${next.tag} at ${next.when}; replay, restore, and failed-DDL rollback`);
}

try {
  await db.exec(await read(fixture + "schema.sql"));
  await db.exec(await read("drizzle/migrations/0060_people_queue_presence.sql"));
  await db.exec(`
    INSERT INTO public.casinos(id,name,code)
      VALUES(test.id('aru'),'Synthetic Arusha','ARU'),(test.id('other'),'Synthetic Other','OTHER');
    INSERT INTO auth.users SELECT test.id(s) FROM unnest(ARRAY['reception','manager','hr']) s;
    INSERT INTO public.profiles(user_id,casino_id,display_name)
      SELECT id,test.id('aru'),'Synthetic Operator' FROM auth.users;
    INSERT INTO public.user_roles(user_id,role) VALUES
      (test.id('reception'),'reception'), (test.id('manager'),'manager'), (test.id('hr'),'hr');
    INSERT INTO people_private.flags(casino_id,reception_staff)
      VALUES (test.id('aru'),true),(test.id('other'),true);
    INSERT INTO public.employees(id,casino_id,full_name,department,position)
      VALUES(test.id('replay-reception'),test.id('aru'),'Synthetic Reception shift','Floor','Receptionist');
    INSERT INTO public.shift_codes(id,casino_id,department,unit,code,start_time,end_time,is_working)
      VALUES (test.id('replay-floor-night'),test.id('aru'),'floor','reception','N','20:00','08:00',true);
  `);
  for (const path of [
    fixture + "phase2-setup.sql",
    "drizzle/migrations/0061_people_matters_documents.sql",
    "drizzle/migrations/0062_people_workflow.sql",
    "drizzle/migrations/0063_people_attendance_corrections.sql",
    "drizzle/migrations/0064_people_dashboard.sql",
    "drizzle/migrations/0066_people_staff_desk.sql",
    "drizzle/migrations/0068_people_guest_style_checkin.sql",
    fixture + "cctv-fixture.sql",
    "drizzle/migrations/0073_staff_actual_hours.sql",
    "drizzle/migrations/0074_hr_month.sql",
    "drizzle/migrations/0079_staff_mobility.sql",
    "drizzle/migrations/0097_global_employee_id.sql",
    "drizzle/migrations/0109_aru_hikvision_receiver.sql",
    "drizzle/migrations/0111_aru_hikvision_device_key.sql",
    "drizzle/migrations/0113_aru_hikvision_early_checkin.sql",
    "drizzle/migrations/0115_aru_hikvision_extra_shift.sql",
  ]) {
    await db.exec(`BEGIN;\n${await read(path)}\nCOMMIT;`);
  }

  const extraShifts = await read("deploy/arusha-hikvision-collector/cms/extra-shifts.test.sql");
  await db.exec(`BEGIN; SET CONSTRAINTS ALL IMMEDIATE;\n${extraShifts}\nCOMMIT;`);
  await rehearseMigration();
  const query = (sql, params = []) => db.query(sql, params);
  const value = async (sql, params = []) => (await query(sql, params)).rows[0].value;
  const setKey = (key) => query(
    "SELECT set_config('request.headers',jsonb_build_object('x-hikvision-key',$1::text)::text,false)", [key],
  );
  const ibmKey = "a".repeat(64);
  const pushKey = randomBytes(32).toString("hex");
  const employee = async (name) => value("SELECT test.early_employee($1) AS value", [name]);
  const facts = () => value("SELECT count(*)::int AS value FROM people_private.aru_hikvision_facts");
  const receipts = () => value("SELECT count(*)::int AS value FROM people_private.aru_hikvision_push_receipts");
  const cutoff = "2026-12-16T18:00:00+03:00";
  const push = (event, start = cutoff) => value(
    "SELECT public.cms_aru_hikvision_push('SYNTHETIC-EARLY',$1,$2)::jsonb->>'status' AS value",
    [start, JSON.stringify(event)],
  );
  const scenario = {
    source_event_id: "5",
    employee_id: await employee("early"),
    occurred_at: "2026-12-17T17:00:00+03:00",
    action: "start",
  };
  assert.equal(await value("SELECT count(*)::int AS value FROM people_private.aru_hikvision_push_credentials"), 0);
  const bind = (serial, start) => value(`
    WITH provisioned AS (
      INSERT INTO people_private.aru_hikvision_push_credentials (source_id, key_hash)
      SELECT s.source_id, decode($3, 'hex')
      FROM people_private.aru_hikvision_source s
      JOIN public.casinos c ON c.id = s.casino_id AND c.code = 'ARU'
      JOIN people_private.flags f ON f.casino_id = s.casino_id AND f.reception_staff
      JOIN people_private.staff_actual_sites a ON a.casino_id = s.casino_id AND a.enabled
      WHERE s.enabled AND s.terminal_serial = $1 AND s.first_live_at = $2::timestamptz
      AND s.device_key_revoked_at IS NULL AND s.device_key_hash IS NOT NULL
      RETURNING 1
    )
    SELECT count(*)::int AS value FROM provisioned
  `, [serial, start, digest(pushKey)]);

  await setKey(pushKey);
  await assert.rejects(() => push(scenario), /authorization required/);
  assert.equal(await bind("WRONG-SYNTHETIC-TERMINAL", cutoff), 0);
  assert.equal(await bind("SYNTHETIC-EARLY", "2026-12-17T18:00:00+03:00"), 0);
  assert.equal(await bind("SYNTHETIC-EARLY", cutoff), 1);
  assert.equal(await facts(), 10);
  assert.equal(await receipts(), 0);
  await db.exec("SET ROLE anon");
  await setKey(ibmKey);
  await assert.rejects(() => push(scenario), /authorization required/);
  await setKey(pushKey);
  await assert.rejects(() => receipts(), /permission denied/);
  assert.equal(await push(scenario, "2026-12-17T18:00:00+03:00"), "unavailable");
  assert.equal(await push(scenario), "duplicate");
  assert.equal(await push(scenario), "duplicate");
  assert.equal(await push({ ...scenario, action: "end" }), "conflict");
  assert.equal(await push({ ...scenario, source_event_id: "55", employee_id: "MISSING" }), "review_mapping");
  await db.exec("RESET ROLE");
  assert.equal(await facts(), 10);
  assert.equal(await receipts(), 2);
  assert.equal(await value(`SELECT count(*)::int AS value FROM people_private.aru_hikvision_push_receipts
    WHERE (status='review_mapping' AND review_event->>'employee_id'='MISSING')
       OR (status='duplicate' AND review_event IS NULL)`), 2);

  await query(`INSERT INTO public.employees(id,casino_id,full_name,department,position)
    VALUES (test.id('push-first'),test.id('aru'),'Synthetic push-first person','Floor','Receptionist')`);
  const pushFirst = { ...scenario, source_event_id: "77", employee_id: await employee("push-first") };
  await db.exec("SET ROLE anon");
  assert.equal(await push(pushFirst), "accepted");
  await setKey(ibmKey);
  assert.equal(await value("SELECT test.early_device('push-first','77','2026-12-17T17:00:00+03:00') AS value"), "duplicate");
  await db.exec("RESET ROLE");
  assert.equal(await facts(), 11);
  assert.equal(await receipts(), 3);

  // If the receipt cannot commit after a new attendance write, the transaction must roll back both.
  await query(`INSERT INTO public.employees(id,casino_id,full_name,department,position)
    VALUES (test.id('rollback-employee'),test.id('aru'),'Synthetic rollback person','Floor','Receptionist')`);
  const rollback = { ...scenario, source_event_id: "78", employee_id: await employee("rollback-employee") };
  await db.exec(`ALTER TABLE people_private.aru_hikvision_push_receipts
    ADD CONSTRAINT synthetic_reject_receipt CHECK (source_event_id <> '78')`);
  await setKey(pushKey);
  await assert.rejects(() => push(rollback), /synthetic_reject_receipt/);
  assert.equal(await facts(), 11);
  assert.equal(await receipts(), 3);
  await db.exec(`ALTER TABLE people_private.aru_hikvision_push_receipts DROP CONSTRAINT synthetic_reject_receipt`);
  assert.equal(await push(rollback), "accepted");
  assert.equal(await facts(), 12);
  assert.equal(await receipts(), 4);
  // Revoke only the direct push key. Keep all canonical history and IBM access.
  await query("DELETE FROM people_private.aru_hikvision_push_credentials");
  await setKey(pushKey);
  await assert.rejects(() => push(rollback), /authorization required/);
  await setKey(ibmKey);
  assert.equal(await value("SELECT test.early_device('push-first','77','2026-12-17T17:00:00+03:00') AS value"), "duplicate");
  assert.equal(await facts(), 12);
  assert.equal(await receipts(), 4);
  console.log("PASS exact-source binding, isolated credentials, two-way IBM dedup, receipt rollback and key revocation");
} finally {
  await db.close();
}
