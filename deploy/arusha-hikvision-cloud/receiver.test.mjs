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
  to_regclass('people_private.hikvision_push_routes') IS NOT NULL AS routes,
  to_regclass('people_private.aru_hikvision_push_credentials') IS NOT NULL AS keys,
  to_regclass('people_private.aru_hikvision_push_receipts') IS NOT NULL AS receipts,
  to_regprocedure('public.cms_hikvision_push(text,text,jsonb)') IS NOT NULL AS push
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
  assert.equal(digest(sql), "e4b4270db38aff93c1c42969f8c6650eda63ecfcdfd6fce44feca9141cff6332");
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
    routes: true, keys: true, receipts: true, push: true,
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
      VALUES(test.id('aru'),'Synthetic Arusha','ARU'),(test.id('other'),'Synthetic Other','OTHER'),
        (test.id('dod'),'Synthetic Dodoma','DOD'),(test.id('mby'),'Synthetic Mbeya','MBY'),
        (test.id('mwz'),'Synthetic Mwanza','MWZ');
    INSERT INTO auth.users SELECT test.id(s) FROM unnest(ARRAY['reception','manager','hr']) s;
    INSERT INTO public.profiles(user_id,casino_id,display_name)
      SELECT id,test.id('aru'),'Synthetic Operator' FROM auth.users;
    INSERT INTO public.user_roles(user_id,role) VALUES
      (test.id('reception'),'reception'), (test.id('manager'),'manager'), (test.id('hr'),'hr');
    INSERT INTO people_private.flags(casino_id,reception_staff)
      SELECT id,true FROM public.casinos;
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
  const generateKey = () => randomBytes(32).toString("hex");
  const tenant = (code, city) => ({
    code, host: "hik." + city + ".casinosystem.app", user: code.toLowerCase() + "-device",
    gateway: generateKey(), key: generateKey(),
  });
  const aru = tenant("ARU", "arusha");
  const dod = tenant("DOD", "dodoma");
  const mby = tenant("MBY", "mbeya");
  const mwz = tenant("MWZ", "mwanza");
  const setPushHeaders = (gateway, key) => query(
    "SELECT set_config('request.headers',jsonb_build_object('x-hikvision-gateway-key',$1::text,'x-hikvision-device-key',$2::text)::text,false)",
    [gateway, key],
  );
  const employee = async (name) => value("SELECT test.early_employee($1) AS value", [name]);
  const facts = () => value("SELECT count(*)::int AS value FROM people_private.aru_hikvision_facts");
  const receipts = () => value("SELECT count(*)::int AS value FROM people_private.aru_hikvision_push_receipts");
  const cutoff = "2026-12-16T18:00:00+03:00";
  const push = (event, site = aru) => value(
    "SELECT public.cms_hikvision_push($1,$2,$3)::jsonb->>'status' AS value",
    [site.host, site.user, event === null ? null : JSON.stringify(event)],
  );
  const scenario = {
    source_event_id: "5",
    employee_id: await employee("early"),
    occurred_at: "2026-12-17T17:00:00+03:00",
    action: "start",
  };
  assert.equal(await value("SELECT count(*)::int AS value FROM people_private.aru_hikvision_push_credentials"), 0);
  const bind = async (site, serial, start) => {
    const bound = await value(`
      WITH provisioned AS (
        INSERT INTO people_private.aru_hikvision_push_credentials (source_id, device_username, key_hash)
        SELECT s.source_id, $4, decode($5, 'hex')
        FROM people_private.aru_hikvision_source s
        JOIN public.casinos c ON c.id = s.casino_id AND c.code = $1
        WHERE s.enabled AND s.terminal_serial = $2 AND s.first_live_at = $3::timestamptz
        RETURNING 1
      )
      SELECT count(*)::int AS value FROM provisioned
    `, [site.code, serial, start, site.user, digest(site.key)]);
    if (bound) await query(`
      INSERT INTO people_private.hikvision_push_routes(hostname, casino_id, gateway_key_hash, enabled)
      SELECT $2, id, decode($3, 'hex'), true FROM public.casinos WHERE code = $1
    `, [site.code, site.host, digest(site.gateway)]);
    return bound;
  };

  await setPushHeaders(aru.gateway, aru.key);
  assert.equal(await push(scenario), "unauthorized");
  assert.equal(await bind(aru, "WRONG-SYNTHETIC-TERMINAL", cutoff), 0);
  assert.equal(await bind(aru, "SYNTHETIC-EARLY", "2026-12-17T18:00:00+03:00"), 0);
  assert.equal(await bind(aru, "SYNTHETIC-EARLY", cutoff), 1);
  assert.equal(await push(null), "ready");
  assert.equal(await push(scenario), "unavailable");
  await query("UPDATE people_private.hikvision_push_routes SET accept_events=true WHERE hostname=$1", [aru.host]);
  assert.equal(await facts(), 10);
  assert.equal(await receipts(), 0);
  await db.exec("SET ROLE anon");
  await setKey(ibmKey);
  assert.equal(await push(scenario), "unauthorized");
  await setPushHeaders(aru.gateway, aru.key);
  await assert.rejects(() => receipts(), /permission denied/);
  assert.equal(await push(null), "ready");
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
  await setPushHeaders(aru.gateway, aru.key);
  await assert.rejects(() => push(rollback), /synthetic_reject_receipt/);
  assert.equal(await facts(), 11);
  assert.equal(await receipts(), 3);
  await db.exec(`ALTER TABLE people_private.aru_hikvision_push_receipts DROP CONSTRAINT synthetic_reject_receipt`);
  assert.equal(await push(rollback), "accepted");
  assert.equal(await facts(), 12);
  assert.equal(await receipts(), 4);
  // Revoke only the direct push key. Keep all canonical history and IBM access.
  await query("UPDATE people_private.aru_hikvision_push_credentials SET revoked_at=now() WHERE device_username=$1", [aru.user]);
  await setPushHeaders(aru.gateway, aru.key);
  assert.equal(await push(rollback), "unauthorized");
  await setKey(ibmKey);
  assert.equal(await value("SELECT test.early_device('push-first','77','2026-12-17T17:00:00+03:00') AS value"), "duplicate");
  assert.equal(await facts(), 12);
  assert.equal(await receipts(), 4);
  await query("UPDATE people_private.aru_hikvision_push_credentials SET revoked_at=NULL,key_hash=decode($2,'hex') WHERE device_username=$1",
    [aru.user, digest(aru.key = generateKey())]);
  assert.equal(await push(null), "unauthorized");
  await setPushHeaders(aru.gateway, aru.key);
  assert.equal(await push(null), "ready");
  assert.equal(await push(rollback), "accepted");
  assert.equal(await facts(), 12);

  await db.exec(`
    INSERT INTO people_private.staff_actual_sites(casino_id,enabled)
      SELECT id,true FROM public.casinos WHERE code IN ('DOD','MBY','MWZ');
    INSERT INTO people_private.aru_hikvision_source(source_id,casino_id,terminal_serial,first_live_at,pilot_employee_id,enabled)
      SELECT test.id(code || '-terminal'),id,'SYNTHETIC-' || code,'2026-12-16T18:00:00+03:00','SYNTHETICPILOT',true
      FROM public.casinos WHERE code IN ('DOD','MBY','MWZ')
  `);
  for (const site of [dod, mby, mwz]) {
    assert.equal(await bind(site, "SYNTHETIC-" + site.code, cutoff), 1);
    await query("UPDATE people_private.hikvision_push_routes SET accept_events=true WHERE hostname=$1", [site.host]);
  }
  await query(`
    INSERT INTO public.employees(id,casino_id,full_name,department,position)
      VALUES(test.id('dod-push'),test.id('dod'),'Synthetic Dodoma Reception','Floor','Receptionist')
  `);
  const dodomaMark = { ...scenario, employee_id: await employee("dod-push") };
  const sameSerial = { ...scenario, employee_id: "SYNTHETICMISSING" };
  await db.exec("SET ROLE anon");
  for (const site of [aru, dod, mby, mwz]) {
    for (const other of [aru, dod, mby, mwz].filter((entry) => entry !== site)) {
      await setPushHeaders(site.gateway, site.key);
      assert.equal(await push(sameSerial, other), "unauthorized");
      await setPushHeaders(site.gateway, other.key);
      assert.equal(await push(sameSerial, { ...site, user: other.user }), "unauthorized");
      await setPushHeaders(other.gateway, site.key);
      assert.equal(await push(sameSerial, site), "unauthorized");
    }
    await setPushHeaders(site.gateway, site.key);
    assert.equal(await push(null, site), "ready");
    const mark = site === dod ? dodomaMark : sameSerial;
    const status = { ARU: "conflict", DOD: "accepted", MBY: "review_mapping", MWZ: "review_mapping" }[site.code];
    assert.equal(await push(mark, site), status);
    assert.equal(await push(mark, site), status);
  }
  await db.exec("RESET ROLE");
  assert.equal(await facts(), 13);
  assert.equal(await receipts(), 7);
  assert.equal(await value(`
    SELECT count(*)::int AS value FROM people_private.aru_hikvision_facts f
    JOIN people_private.sessions s ON s.id=f.session_id
    WHERE f.employee_id=test.id('dod-push') AND s.casino_id=test.id('dod') AND f.source_event_id='5'
  `), 1);
  assert.equal(await value(`
    SELECT count(DISTINCT source_id)::int AS value
    FROM people_private.aru_hikvision_push_receipts WHERE source_event_id = '5'
  `), 4);

  await query("UPDATE people_private.hikvision_push_routes SET revoked_at=now() WHERE hostname=$1", [dod.host]);
  await setPushHeaders(dod.gateway, dod.key);
  assert.equal(await push(null, dod), "unauthorized");
  await query("UPDATE people_private.hikvision_push_routes SET enabled=false WHERE hostname=$1", [mby.host]);
  await setPushHeaders(mby.gateway, mby.key);
  assert.equal(await push(null, mby), "unauthorized");
  await setPushHeaders(mwz.gateway, mwz.key);
  assert.equal(await push(null, mwz), "ready");
  // Use the actual receiver RPC and an independent Mwanza source in the disposable database.
  await query(`
    INSERT INTO public.employees(id,casino_id,full_name,department,position)
      VALUES(test.id('mwz-retry'),test.id('mwz'),'Synthetic Mwanza Reception','Floor','Receptionist')
  `);
  const mwzMark = { ...scenario, source_event_id: "790001", employee_id: await employee("mwz-retry") };
  const mwzCounts = async () => (await query(`
    SELECT
      (SELECT count(*)::int FROM people_private.aru_hikvision_facts
        WHERE source_id=test.id('MWZ-terminal') AND source_event_id=$1) AS facts,
      (SELECT count(*)::int FROM people_private.aru_hikvision_push_receipts
        WHERE source_id=test.id('MWZ-terminal') AND source_event_id=$1) AS receipts
  `, [mwzMark.source_event_id])).rows[0];
  const beforeMwanzaFacts = await facts();
  const beforeMwanzaReceipts = await receipts();

  await query("UPDATE people_private.hikvision_push_routes SET accept_events=false WHERE hostname=$1", [mwz.host]);
  await db.exec("SET ROLE anon");
  assert.equal(await push(null, mwz), "ready");
  assert.equal(await push(mwzMark, mwz), "unavailable");
  await db.exec("RESET ROLE");
  assert.deepEqual(await mwzCounts(), { facts: 0, receipts: 0 });

  await query("UPDATE people_private.hikvision_push_routes SET accept_events=true WHERE hostname=$1", [mwz.host]);
  await db.exec(`ALTER TABLE people_private.aru_hikvision_push_receipts
    ADD CONSTRAINT synthetic_mwz_fail_receipt CHECK (source_event_id <> '790001')`);
  await db.exec("SET ROLE anon");
  await assert.rejects(() => push(mwzMark, mwz), /synthetic_mwz_fail_receipt/);
  await db.exec("RESET ROLE");
  assert.deepEqual(await mwzCounts(), { facts: 0, receipts: 0 });
  assert.equal(await value(`
    SELECT count(*)::int AS value FROM people_private.sessions WHERE employee_id=test.id('mwz-retry')
  `), 0);
  await db.exec("ALTER TABLE people_private.aru_hikvision_push_receipts DROP CONSTRAINT synthetic_mwz_fail_receipt");
  await db.exec("SET ROLE anon");
  assert.equal(await push(mwzMark, mwz), "accepted");
  // Push replay returns its original receipt status; row counts must still stay at one.
  assert.equal(await push(mwzMark, mwz), "accepted");
  assert.equal(await push({ ...mwzMark, action: "end" }, mwz), "conflict");
  await db.exec("RESET ROLE");
  assert.deepEqual(await mwzCounts(), { facts: 1, receipts: 1 });
  assert.equal(await facts(), beforeMwanzaFacts + 1);
  assert.equal(await receipts(), beforeMwanzaReceipts + 1);
  assert.equal(await value(`
    SELECT count(*)::int AS value FROM people_private.sessions
    WHERE employee_id=test.id('mwz-retry') AND casino_id=test.id('mwz')
  `), 1);
  console.log("PASS Mwanza auth-only gate, transaction rollback, retry, receipt dedup and conflict");
  console.log("PASS four tenant bindings, cross-host/site/key denial, scoped serials, rotation and independent revocation");
  console.log("PASS exact-source binding, isolated credentials, two-way IBM dedup, receipt rollback and key revocation");
} finally {
  await db.close();
}
