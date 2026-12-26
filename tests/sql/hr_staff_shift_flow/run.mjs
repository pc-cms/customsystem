import {drizzle} from 'drizzle-orm/pglite';
import {migrate} from 'drizzle-orm/pglite/migrator';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';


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
  await exec('drizzle/migrations/0126_hr_attendance_actions.sql');
  await db.exec(`ALTER TABLE people_private.aru_hikvision_facts ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ADD COLUMN source_id uuid, ADD COLUMN source_event_id text, ADD COLUMN employee_no text, ADD COLUMN employee_id uuid REFERENCES public.employees(id), ADD COLUMN replaces_manual_start_id uuid, ADD COLUMN recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(), ADD COLUMN ledger_order bigint NOT NULL DEFAULT nextval('people_private.staff_ledger_order'), ADD UNIQUE(source_id,source_event_id),ADD UNIQUE(session_id,occurred_at,kind);
    CREATE TABLE people_private.aru_hikvision_source(source_id uuid PRIMARY KEY,collector_user uuid,casino_id uuid,terminal_serial text,first_live_at timestamptz,pilot_employee_id text,enabled boolean);
    CREATE TABLE IF NOT EXISTS people_private.hr_numbers(casino_id uuid,employee_id uuid,employee_no text);
    CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT '2026-12-26T15:00:00+03:00'::timestamptz $$;
  `);
  await db.exec('ALTER TABLE public.employees ADD COLUMN moved_out_at timestamptz;');
  // Exact read-only production function definitions, no production rows or credentials.
  for(const item of JSON.parse(fs.readFileSync('docs/hr-staff-shift-flow/installed-baseline.json','utf8')))
    if(['staff_reproject','cms_staff_board','cms_staff_shift_decide','cms_staff_manual_record','cms_staff_presence_record','aru_hikvision_record','staff_effective','cms_staff_correction_context'].includes(item.proname)) await db.exec(item.definition);
  await db.exec('CREATE TABLE public.rota_locks(casino_id uuid,scope text,month date);');
  for(const item of JSON.parse(fs.readFileSync('docs/hr-staff-shift-flow/installed-baseline.json','utf8'))) if(['staff_rota_scope','guard_staff_rota_lock','guard_pit_rota_lock'].includes(item.proname)) await db.exec(item.definition);
  await db.exec('CREATE TRIGGER rota_freeze BEFORE UPDATE OR INSERT OR DELETE ON public.staff_rota FOR EACH ROW EXECUTE FUNCTION public.guard_staff_rota_lock();');
  const before=entries.find(row=>row.idx===129);
  await db.query('INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES($1,$2)',[createHash('sha256').update(fs.readFileSync('drizzle/migrations/'+before.tag+'.sql')).digest('hex'),before.when]);
  if(process.argv.includes('--handover')) {
    for(const idx of [130,131,135]) await exec('drizzle/migrations/'+entries.find(e=>e.idx===idx).tag+'.sql');
    const fixture=fs.readFileSync('tests/sql/hr_staff_shift_flow/test.sql','utf8').split("SELECT test.ok(test.flow('6'")[0];
    if(!fixture.includes("'changed replay rejected'"))throw Error('Missing boundary fixture');
    await db.exec(fixture.replace("'D','09:00','18:00'","'D','07:00','16:00'").replaceAll('T09:00:','T07:00:'));
    console.log('PASS planned check-ins at 07:00 EAT after open shift and open break');
    await exec('tests/sql/hr_staff_shift_flow/no-rota.sql');
    await exec('docs/hr-desktop/rollback-0135.sql');
    await db.exec("SELECT test.ok(test.flow('790','EXTRA','2026-12-26T07:00:00+03:00','start')='review_order','rollback restores prior rule'); SELECT test.ok((SELECT count(*)=5 FROM people_private.staff_session_rollovers),'rollback retains audit')");
    console.log('PASS rollback after use, all five rollover records retained');
  } else {
  if(!process.argv.includes('--baseline')) {
    const beforeData=await db.dumpDataDir();
    const drift=new PGlite({loadDataDir:beforeData});
    await drift.exec("CREATE OR REPLACE FUNCTION public.cms_staff_board(p_casino uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;");
    let blocked=false;
    try{await migrate(drizzle(drift),{migrationsFolder:'drizzle/migrations'});}catch{blocked=true;}
    if(!blocked||!(await drift.query("SELECT to_regclass('people_private.staff_session_rollovers') IS NULL ok")).rows[0].ok)throw Error('Drift did not abort the entire migration');
    await drift.close();
    console.log('PASS function drift rejected atomically');
    for(const signature of ['public.cms_cctv_options(uuid,timestamp)','people_private.cms_staff_actual_month_before_0126(uuid,date)']) {
      const changed=new PGlite({loadDataDir:beforeData});
      await changed.exec('ALTER FUNCTION '+signature+' VOLATILE');
      let rejected=false;
      try {await migrate(drizzle(changed),{migrationsFolder:'drizzle/migrations'});}
      catch(e) {rejected=String(e.cause?.message??e.message).includes('HR consumer definition drift');}
      if(!rejected || !(await changed.query("SELECT to_regclass('people_private.staff_session_rollovers') IS NULL ok")).rows[0].ok)
        throw Error('Expected atomic drift rejection for '+signature);
      await changed.close();
      console.log('PASS consumer drift rejected',signature);
    }
    await migrate(drizzle(db),{migrationsFolder:'drizzle/migrations'});
    const count=(await db.query('select count(*)::int n from drizzle.__drizzle_migrations')).rows[0].n;
    await migrate(drizzle(db),{migrationsFolder:'drizzle/migrations'});
    if((await db.query('select count(*)::int n from drizzle.__drizzle_migrations')).rows[0].n!==count)throw Error('Drizzle replay changed the ledger');
    const recovery=new PGlite({loadDataDir:await db.dumpDataDir()});
    await recovery.exec('BEGIN;'+fs.readFileSync('docs/hr-staff-shift-flow/rollback-before-use.sql','utf8')+'COMMIT;');
    if(!(await recovery.query('select bool_and(pg_get_functiondef(to_regprocedure(signature))=definition) ok from hr_shift_flow_recovery_0130.functions')).rows[0].ok)throw Error('Rollback failed to restore exact functions');
    await recovery.close();
    console.log('PASS standard Drizzle apply, repeat no-op and before-use rollback');
  }
  await exec('tests/sql/hr_staff_shift_flow/test.sql');
  if(!process.argv.includes('--baseline')) {
    await exec('tests/sql/hr_staff_shift_flow/actions.sql');
    if(process.argv.includes('--compatibility')) {
      await exec('tests/sql/hr_staff_shift_flow/compatibility.sql');
      const month=(await db.query(`SELECT public.cms_staff_actual_month(test.id('flow-aru'),'2026-12-01') result`)).rows[0].result;
      const id=(await db.query(`SELECT test.id('flow-compat') id`)).rows[0].id;
      const rows=month.filter(s=>s.employee_id===id);
      const cctv=(await db.query("SELECT test.compat_present('2026-12-26 15:00') present")).rows[0].present;
      const evidence={rows:rows.map(({day,status,seconds,end_at})=>({day,status,seconds,end_at})),cctv_present_after_all_real_exits:cctv,closed_hours:rows.filter(s=>s.status==='closed').reduce((n,s)=>n+Number(s.seconds),0)/3600};
      console.log('COMPATIBILITY EVIDENCE',JSON.stringify(evidence));
      const failures=[];
      if(rows.filter(s=>s.day==='2026-12-25'&&s.status==='closed'&&Number(s.seconds)===32400).length!==1)failures.push('Dec25 confirmed 9h was not closed');
      if(rows.filter(s=>s.day==='2026-12-26'&&s.status==='closed'&&Number(s.seconds)===10800).length!==1)failures.push('Dec26 confirmed 3h was not closed');
      if(rows.length!==3 || !rows.some(s=>s.day==='2026-12-24' && s.status==='review' && s.seconds===null && s.end_at===null))failures.push('Old start must remain unresolved without duration');
      if(cctv!==false)failures.push('CCTV reports presence from historical incomplete');
      if(evidence.closed_hours!==12)failures.push('Existing closed-only consumer loses confirmed 12h');
      for(const failure of failures)console.error('COMPATIBILITY FAIL',failure);
      if(failures.length)throw Error('Consumer compatibility regression');
      await exec('tests/sql/hr_staff_shift_flow/late-end.sql');
    }
    const used=new PGlite({loadDataDir:await db.dumpDataDir()});
    let denied=false;
    try{await used.exec('BEGIN;'+fs.readFileSync('docs/hr-staff-shift-flow/rollback-before-use.sql','utf8')+'COMMIT;');}catch{denied=true;await used.exec('ROLLBACK;');}
    if(!denied||!(await used.query('select count(*)>0 ok from people_private.staff_session_rollovers')).rows[0].ok)throw Error('Rollback allowed destruction of new audit history');
    await used.close();
    console.log('PASS after-use rollback refused without losing history');
  }
  }
} catch(error) {console.error('FAIL',error.cause?.message??error.message,error.cause?.where??error.where??'',error.cause?.detail??error.detail??'');process.exitCode=1;} finally {await db.close();}
