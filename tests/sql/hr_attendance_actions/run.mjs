import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {drizzle} from 'drizzle-orm/pglite';
import {migrate} from 'drizzle-orm/pglite/migrator';
import {createHash} from 'node:crypto';
const db = new PGlite();
const exec = async (path) => {
  const source = fs.readFileSync(path, 'utf8').replaceAll('--> statement-breakpoint', '')
    .replace(/INSERT INTO cms_release_recovery_0124\.steps[\s\S]*$/m, '')
    .replace(/^SELECT cms_release_recovery_0124\.require_predecessor\([^\n]+\);/gm, '');
  await db.exec(source);
  console.log('PASS', path);
};
try {
  await exec('tests/sql/people-release/schema.sql');
  const files = ['0060_people_queue_presence','0061_people_matters_documents','0062_people_workflow',
    '0063_people_attendance_corrections','0064_people_dashboard','0066_people_staff_desk',
    '0068_people_guest_style_checkin','0073_staff_actual_hours','0074_hr_month','0076_staff_cctv',
    '0116_staff_correction_decisions','0122_staff_shift_decisions'];
  for (const file of files) {
    if (file.startsWith('0122')) await db.exec('CREATE TABLE people_private.aru_hikvision_facts(session_id uuid,kind text,occurred_at timestamptz);');
    await exec('drizzle/migrations/' + file + '.sql');
  }
  await db.exec(`CREATE TABLE public.hr_departments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid, name text, rota_group text,is_default boolean DEFAULT false,updated_at timestamptz); ALTER TABLE public.employees ADD COLUMN hr_department_id uuid; CREATE TABLE public.payroll_audit_log(casino_id uuid,action text,actor_id uuid,details jsonb); CREATE FUNCTION public.effective_module_perms(u uuid) RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon) LANGUAGE sql AS $$ SELECT m.module_key,m.can_view,m.can_write,m.day_horizon FROM public.role_module_defaults m JOIN public.user_roles r ON r.role=m.role WHERE r.user_id=u $$;`);
  await db.exec(`CREATE TABLE people_private.recruit_sites(casino_id uuid,enabled boolean); CREATE FUNCTION people_private.primary_staff_site(c uuid,u uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT people_private.local_scope(u,c) $$;`);
  for (const table of ['payroll_periods','payroll_entries','employee_playlist_notes','monthly_tips_entries','weekly_bonus_entries','staff_advances','staff_loans','staff_warnings','staff_rota','pit_rota','breaklist']) {
    await db.exec(`CREATE TABLE IF NOT EXISTS public.${table}(casino_id uuid); ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.${table} TO authenticated;`);
  }
  await db.exec('CREATE TABLE public.employee_role_history(employee_id uuid); ALTER TABLE public.employee_role_history ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.employee_role_history TO authenticated;');
  await exec('tests/sql/hr_attendance_actions/baseline.sql');
  const entries=JSON.parse(fs.readFileSync('drizzle/migrations/meta/_journal.json','utf8')).entries;
  const previous=entries.find(row=>row.idx===125);
  const hash=createHash('sha256').update(fs.readFileSync('drizzle/migrations/'+previous.tag+'.sql')).digest('hex');
  await db.exec(`CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations(id serial PRIMARY KEY,hash text NOT NULL,created_at bigint);`);
  await db.query('INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES($1,$2)',[hash,previous.when]);
  const baseline=await db.dumpDataDir();
  await migrate(drizzle(db),{migrationsFolder:'drizzle/migrations'});
  const installed=(await db.query('SELECT count(*)::integer AS count FROM drizzle.__drizzle_migrations')).rows[0].count;
  await migrate(drizzle(db),{migrationsFolder:'drizzle/migrations'});
  const replay=(await db.query('SELECT count(*)::integer AS count FROM drizzle.__drizzle_migrations')).rows[0].count;
  if(installed!==2||replay!==2)throw Error('Migration did not replay without changes');
  console.log('PASS standard Drizzle install and replay');
  const recovery=new PGlite({loadDataDir:await db.dumpDataDir()});
  await recovery.exec(fs.readFileSync('docs/hr-attendance-actions/rollback-before-use.sql','utf8'));
  const restored=(await recovery.query("SELECT bool_and(pg_get_functiondef(to_regprocedure(signature))=definition) AS ok FROM hr_actions_recovery_0126.functions")).rows[0].ok;
  if(!restored)throw Error('Pre-use rollback did not restore function definitions');
  await recovery.close();
  console.log('PASS recovery restores original functions before use');
  const fault=new PGlite({loadDataDir:baseline});
  await fault.exec("COMMENT ON FUNCTION public.cms_staff_actual_desk(uuid) IS 'Synthetic change'; CREATE OR REPLACE FUNCTION people_private.role_is(u uuid,rs text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ SELECT false $$;");
  // Change a preflighted function, then verify that the normal runner rolls everything back.
  await fault.exec("CREATE OR REPLACE FUNCTION public.cms_staff_actual_desk(p_casino uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ BEGIN RETURN '{}'::jsonb; END $$;");
  let rejected=false;
  try{await migrate(drizzle(fault),{migrationsFolder:'drizzle/migrations'});}catch{rejected=true;}
  if(!rejected||(await fault.query("SELECT to_regclass('people_private.staff_session_notes') IS NULL AS ok")).rows[0].ok!==true)throw Error('Changed baseline was not rejected atomically');
  await fault.close();
  console.log('PASS stale function preflight rolls migration back');
  await exec('tests/sql/hr_attendance_actions/test.sql');
} catch (error) {
  console.error('FAIL', error.message, error.where ?? '', error.detail ?? '');
  process.exitCode = 1;
} finally {
  await db.close();
}
