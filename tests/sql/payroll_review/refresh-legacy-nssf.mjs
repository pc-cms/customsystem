import assert from "node:assert/strict";
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import {componentMigration} from "../cms-component-migration.mjs";

const modulePath = process.env.PGLITE_MODULE || "@electric-sql/pglite";
const {PGlite} = await import(modulePath.startsWith("/") ? pathToFileURL(modulePath).href : modulePath);
const db = new PGlite();
const site = "00000000-0000-0000-0000-00000000000a";
const period = "00000000-0000-0000-0000-0000000000d1";
const employee = "00000000-0000-0000-0000-0000000000e1";
const hr = "00000000-0000-0000-0000-0000000000f1";
const load = file => db.exec(fs.readFileSync(file, "utf8").replaceAll("--> statement-breakpoint", ""));
async function refresh() {
  await db.exec("SET ROLE authenticated");
  try {
    return await db.query("SELECT payroll_refresh_period($1)", [period]);
  } finally {
    await db.exec("RESET ROLE");
  }
}
const entry = async () => (await db.query(
  "SELECT gross_salary,nssf_employee,nssf_employer,gepf_employee,taxable_pay,paye,net_salary FROM payroll_entries",
)).rows[0];

try {
  await load("tests/sql/payroll_guide/stubs.sql");
  await load("tests/sql/payroll_review/setup.sql");
  await load("drizzle/migrations/0058_payroll_formula_guide.sql");
  const base = fs.readFileSync(
    "supabase/migrations/20260512161315_e01469e6-a106-47b5-8bd3-e6762e45a2c3.sql", "utf8",
  );
  const paye = base.match(/CREATE OR REPLACE FUNCTION public\.compute_paye_for_amount\(_amount BIGINT, _at DATE\)[\s\S]*?END;\s*\$\$;/i);
  assert.ok(paye, "baseline migration supplies the real PAYE function");
  await db.exec(paye[0]);
  await db.exec([
    "SELECT set_config('test.uid','" + hr + "',false),set_config('test.casino','" + site + "',false)",
    "INSERT INTO user_roles VALUES('" + hr + "','hr')",
    "INSERT INTO payroll_settings(casino_id,effective_from,gepf_pct,nssf_employee_multiplier) VALUES('" + site + "','2026-09-16',0,2)",
    "INSERT INTO payroll_periods(id,casino_id,year,month) VALUES('" + period + "','" + site + "',2026,12)",
    "INSERT INTO employees(id,casino_id,full_name,basic_salary) VALUES('" + employee + "','" + site + "','Synthetic Employee',1000000)",
    "INSERT INTO test_att VALUES('" + employee + "','2026-12-23',0,false,NULL)",
    "INSERT INTO payroll_entries(period_id,employee_id,casino_id,snapshot_basic_salary,prorata_days) VALUES('" + period + "','" + employee + "','" + site + "',1000000,31)",
  ].join(";\n"));
  const legacy = await entry();
  assert.equal(legacy.nssf_employee, 200000);

  await load("drizzle/migrations/0101_payroll_review.sql");
  await refresh();
  assert.deepEqual(await entry(), legacy, "0101 Refresh skips a stale row when its inputs are unchanged");

  const payrollSql = fs.readFileSync("drizzle/migrations/0124_payroll_refresh_recompute.sql", "utf8");
  await db.exec(componentMigration(payrollSql, "CREATE OR REPLACE FUNCTION public.compute_payroll_entry()"));
  assert.deepEqual(await entry(), legacy, "installing the function preserves existing amounts");
  await db.query("SELECT hr_employee_bank_save($1,'Synthetic Bank','SYN123','SYN','SYN')", [employee]);
  assert.deepEqual(await entry(), legacy, "editing only bank details preserves existing amounts");

  await refresh();
  const updated = await entry();
  assert.deepEqual(updated, {
    gross_salary: 1000000, nssf_employee: 100000, nssf_employer: 100000,
    gepf_employee: 0, taxable_pay: 900000, paye: 103000, net_salary: 797000,
  });
  await refresh();
  assert.deepEqual(await entry(), updated, "repeated Refresh produces the same amounts");

  for (const status of ["hr_approved", "locked", "paid"]) {
    await db.query("UPDATE payroll_periods SET status=$1 WHERE id=$2", [status, period]);
    await assert.rejects(refresh, /Only draft payroll may be refreshed/);
    assert.deepEqual(await entry(), updated, status + " period is protected");
  }
  console.log("PASS stale draft Refresh, bank-only edit, NSSF/PAYE, idempotence and reviewed guard");
} catch (error) {
  console.error("Synthetic Refresh check:", error.message, error.where ?? "");
  process.exitCode = 1;
} finally {
  await db.close();
}
