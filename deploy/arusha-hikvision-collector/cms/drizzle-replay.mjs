import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";

const root = new URL("../../../", import.meta.url);
const migrationsFolder = fileURLToPath(new URL("drizzle/migrations/", root));
const options = { migrationsFolder };
const fixture = "tests/sql/people-release/";
const read = (path) => readFile(new URL(path, root), "utf8");
const journal = JSON.parse(await read("drizzle/migrations/meta/_journal.json"));
const migrations = readMigrationFiles(options);
const receiverIndex = journal.entries.findIndex(({ tag }) => tag.endsWith("_aru_hikvision_device_key"));
assert.equal(receiverIndex, journal.entries.length - 1, "the receiver must be the only pending migration");
assert.ok(receiverIndex > 0);
assert.ok(journal.entries.every(({ idx, when }, i) =>
  idx === i && (i === 0 || when > journal.entries[i - 1].when)
), "journal indices and timestamps must be ordered");
assert.equal(journal.entries[receiverIndex - 1].tag, "0110_apply_pending_0109");
assert.equal(journal.entries[receiverIndex - 1].when, 1797603251623);

const db = new PGlite();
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
  ]) {
    await db.exec(`BEGIN;\n${await read(path)}\nCOMMIT;`);
  }
  await db.exec(`
    SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
    SET ROLE authenticated;
    SELECT public.cms_staff_manual_record(test.id('aru'),test.id('replay-reception'),
      'start','Synthetic Reception',test.id('replay-manual-start'),NULL,'Synthetic preexisting shift');
    RESET ROLE;
    CREATE SCHEMA drizzle;
    CREATE TABLE drizzle.__drizzle_migrations (
      id serial PRIMARY KEY, hash text NOT NULL, created_at bigint
    );
  `);
  const history = migrations.slice(0, receiverIndex);
  for (const migration of history) {
    await db.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES($1,$2)",
      [migration.hash, migration.folderMillis]);
  }
  const ledger = async () => (await db.query(`
    SELECT id,hash,created_at::text FROM drizzle.__drizzle_migrations ORDER BY id
  `)).rows;
  const manualSnapshot = async () => (await db.query(`
    SELECT to_jsonb(s) AS session,to_jsonb(e) AS original,to_jsonb(p) AS projection,
      (SELECT jsonb_agg(to_jsonb(item) ORDER BY item.ledger_order)
        FROM people_private.staff_effective(s.id) item) AS effective
    FROM people_private.sessions s
    JOIN people_private.presence_events e ON e.session_id=s.id
    JOIN people_private.staff_projections p ON p.session_id=s.id
    WHERE s.employee_id=test.id('replay-reception') ORDER BY e.id
  `)).rows;
  const manualBefore = await manualSnapshot();
  assert.equal(manualBefore.length, 1);
  assert.equal(manualBefore[0].effective.length, 1);
  assert.equal(manualBefore[0].original.method, "manual_observation");
  const before = await ledger();
  assert.equal(before.length, receiverIndex);

  const checkDisabled = async () => {
    const { rows: [state] } = await db.query(`
      SELECT (SELECT count(*)::int FROM people_private.aru_hikvision_source) AS sources,
        (SELECT count(*)::int FROM people_private.aru_hikvision_facts) AS facts,
        has_function_privilege('anon','public.cms_aru_hikvision_attendance(jsonb,timestamptz)','execute') AS anonymous
    `);
    assert.deepEqual(state, { sources: 0, facts: 0, anonymous: false });
  };
  const orm = drizzle(db);
  await migrate(orm, options);
  const installed = await ledger();
  assert.deepEqual(installed.slice(0, -1), before);
  assert.deepEqual(installed.at(-1), {
    id: before.length + 1,
    hash: migrations[receiverIndex].hash,
    created_at: String(migrations[receiverIndex].folderMillis),
  });
  assert.deepEqual(await manualSnapshot(), manualBefore);
  await checkDisabled();
  console.log("PASS first migration installs exactly one device API with no active source and preserves Reception history");

  await migrate(orm, options);
  assert.deepEqual(await ledger(), installed);
  assert.deepEqual(await manualSnapshot(), manualBefore);
  await checkDisabled();
  console.log("PASS repeated migration leaves the ledger, disabled receiver and Reception history unchanged");

  let assertions = 0;
  const receiverTests = await read("deploy/arusha-hikvision-collector/cms/receiver.test.sql");
  const deviceTests = await read("deploy/arusha-hikvision-collector/cms/device-key.test.sql");
  await db.exec(`BEGIN;\nSET CONSTRAINTS ALL IMMEDIATE;\n${receiverTests}\n${deviceTests}\nROLLBACK;`, {
    onNotice(notice) {
      if (notice.message.startsWith("PASS:")) assertions++;
    },
  });
  assert.ok(assertions > 0);
  await checkDisabled();
  assert.deepEqual(await manualSnapshot(), manualBefore);
  console.log(`PASS ${assertions} receiver assertions on synthetic marks`);
} finally {
  await db.close();
}
