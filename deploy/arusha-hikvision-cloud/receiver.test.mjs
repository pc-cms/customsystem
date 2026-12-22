import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const root = new URL("../../", import.meta.url);
const fixture = "tests/sql/people-release/";
const read = (path) => readFile(new URL(path, root), "utf8");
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
    "drizzle/migrations/0111_aru_hikvision_device_key.sql",
    "drizzle/migrations/0113_aru_hikvision_early_checkin.sql",
    "drizzle/migrations/0115_aru_hikvision_extra_shift.sql",
  ]) {
    await db.exec(`BEGIN;\n${await read(path)}\nCOMMIT;`);
  }

  const extraShifts = await read("deploy/arusha-hikvision-collector/cms/extra-shifts.test.sql");
  await db.exec(`BEGIN; SET CONSTRAINTS ALL IMMEDIATE;\n${extraShifts}\nCOMMIT;`);
  const sql = await read("deploy/arusha-hikvision-cloud/receiver.sql");
  await db.exec(`BEGIN;\n${sql}\nCOMMIT;`);
  const query = (sql, params = []) => db.query(sql, params);
  const value = async (sql, params = []) => (await query(sql, params)).rows[0].value;
  const header = (letter) => query(
    "SELECT set_config('request.headers',jsonb_build_object('x-hikvision-key',repeat($1::text,64))::text,false)", [letter],
  );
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
  await query(`
    INSERT INTO people_private.aru_hikvision_push_credentials
    SELECT source_id,sha256(convert_to(repeat('b',64),'UTF8')) FROM people_private.aru_hikvision_source
  `);
  await db.exec("SET ROLE anon");
  await header("a");
  await assert.rejects(() => push(scenario), /authorization required/);
  await header("b");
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
  await header("a");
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
  await header("b");
  await assert.rejects(() => push(rollback), /synthetic_reject_receipt/);
  assert.equal(await facts(), 11);
  assert.equal(await receipts(), 3);
  await db.exec(`ALTER TABLE people_private.aru_hikvision_push_receipts DROP CONSTRAINT synthetic_reject_receipt`);
  assert.equal(await push(rollback), "accepted");
  assert.equal(await facts(), 12);
  assert.equal(await receipts(), 4);
  console.log("PASS canonical Extra fixtures, separate credentials, two-way IBM dedup, private receipt, and atomic rollback/retry");
} finally {
  await db.close();
}
