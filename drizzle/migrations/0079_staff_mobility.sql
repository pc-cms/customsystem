-- Private pilot. The release migrator owns the transaction. All sites default off.
SET LOCAL lock_timeout='3s';
ALTER TABLE public.employees ADD COLUMN moved_out_at timestamptz;
CREATE TABLE people_private.mobility_sites (
 casino_id uuid PRIMARY KEY REFERENCES public.casinos,
 former boolean NOT NULL DEFAULT false, transfers boolean NOT NULL DEFAULT false
);
CREATE TABLE people_private.assignment_moves (
 request uuid PRIMARY KEY,
 person uuid NOT NULL REFERENCES public.employees,
 prior uuid UNIQUE NOT NULL REFERENCES public.employees,
 next_id uuid UNIQUE NOT NULL REFERENCES public.employees,
 origin uuid NOT NULL REFERENCES public.casinos,
 destination uuid NOT NULL REFERENCES public.casinos,
 actor uuid NOT NULL REFERENCES auth.users, happened_at timestamptz NOT NULL,
 requested_terms jsonb NOT NULL, before_terms jsonb NOT NULL, after_terms jsonb NOT NULL,
 move_no bigint NOT NULL CHECK(move_no>0), UNIQUE(person,move_no),
 CHECK(origin<>destination AND prior<>next_id)
);
ALTER TABLE people_private.mobility_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE people_private.assignment_moves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.mobility_sites,people_private.assignment_moves FROM PUBLIC,anon,authenticated;
-- The unique (person,move_no) index also orders repeated visits to the same branch.
--> statement-breakpoint
CREATE FUNCTION people_private.keep_assignment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.moved_out_at IS NOT NULL THEN RAISE EXCEPTION 'Invalid assignment'; END IF;
  RETURN NEW;
 END IF;
 IF OLD.moved_out_at IS NOT NULL THEN RAISE EXCEPTION 'Archived transfer'; END IF;
 IF OLD.casino_id IS DISTINCT FROM NEW.casino_id AND EXISTS(
 SELECT FROM people_private.mobility_sites WHERE transfers AND casino_id IN (OLD.casino_id,NEW.casino_id))
 THEN RAISE EXCEPTION 'Use staff transfer'; END IF;
 IF NEW.moved_out_at IS NOT NULL AND NOT EXISTS(
 SELECT FROM people_private.assignment_moves WHERE prior=OLD.id AND origin=OLD.casino_id AND happened_at=NEW.moved_out_at)
 THEN RAISE EXCEPTION 'Invalid assignment'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION people_private.keep_assignment() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER cms_keep_assignment BEFORE INSERT OR UPDATE ON public.employees
 FOR EACH ROW EXECUTE FUNCTION people_private.keep_assignment();
--> statement-breakpoint
-- Card registration validates the employee before taking its attendance lock.
-- Revalidate against the committed assignment after a concurrent move.
CREATE FUNCTION people_private.check_active_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.employees e WHERE e.id=NEW.employee_id
  AND e.casino_id=NEW.casino_id AND e.moved_out_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Archived transfer'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION people_private.check_active_assignment() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER cms_card_assignment BEFORE INSERT ON people_private.cards
 FOR EACH ROW WHEN (NEW.revoked_at IS NULL) EXECUTE FUNCTION people_private.check_active_assignment();
CREATE TRIGGER cms_shift_assignment BEFORE INSERT ON people_private.sessions
 FOR EACH ROW WHEN (NEW.state <> 'ended') EXECUTE FUNCTION people_private.check_active_assignment();
--> statement-breakpoint
CREATE FUNCTION public.cms_staff_mobility(p_casino uuid,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 u uuid:=auth.uid(); c uuid:=p_casino; a text:=p_action; d jsonb:=p_data;
 super boolean:=people_private.role_is(u,ARRAY['super_admin']);
 site people_private.mobility_sites; e public.employees;
 t timestamptz:=clock_timestamp(); day_eat date:=(t AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
 dest uuid; req uuid; dst uuid; root uuid; step_no bigint; known people_private.assignment_moves;
 changes jsonb:=coalesce(d->'terms','{}'::jsonb);
 -- Snapshot of Staff Master positions. The server resolves department and pit flags.
 jobs constant jsonb:='{"Dealer":"Pit","Inspector":"Pit","Trainee":"Pit","Pit Boss":"Pit","Trainer":"Pit","Cashier":"Floor","Head Cashier":"Floor","Bartender":"Floor","Supervisor":"Floor","Housekeeper":"Floor","Attendant":"Floor","Hostess":"Floor","Receptionist":"Floor","Security":"Security","Supervisor Security":"Security","HR":"Office","IT":"Office"}'::jsonb;
 job text; dept text; salary bigint; category text; boss boolean;
BEGIN
 IF NOT coalesce(people_private.local_scope(u,c) AND (super OR (people_private.role_is(u,ARRAY['hr']) AND EXISTS(
 SELECT FROM public.effective_module_perms(u) WHERE module_key='staff_master' AND can_view AND day_horizon::text='all'))),false)
 THEN RAISE EXCEPTION 'HR access required'; END IF;
 SELECT * INTO STRICT site FROM people_private.mobility_sites WHERE casino_id=c FOR SHARE;
 IF a='Former' AND site.former THEN
  -- This intentional HR-only projection never returns dossiers or application IDs.
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('name',p.full_name,'site',l.name,
   'department',p.department,'position',p.position,'left',p.termination_date,'number',n.employee_no)
   ORDER BY p.termination_date DESC,p.full_name,p.id)
   FROM public.employees p JOIN public.casinos l ON p.casino_id=l.id
   JOIN people_private.mobility_sites f ON f.casino_id=p.casino_id AND f.former
   LEFT JOIN people_private.hr_numbers n ON n.employee_id=p.id AND n.casino_id=l.id
   WHERE p.termination_date<=day_eat AND (p.deleted_at IS NOT NULL OR p.payroll_status='inactive')
   AND p.moved_out_at IS NULL),'[]');
 END IF;
 IF NOT site.transfers THEN RAISE EXCEPTION 'Transfers disabled'; END IF;
 IF a='Move' THEN
  dest:=(d->>'to')::uuid; req:=(d->>'request')::uuid;
  IF NOT coalesce(super AND dest<>c AND people_private.local_scope(u,dest) AND req IS NOT NULL,false)
  THEN RAISE EXCEPTION 'Dual scope required'; END IF;
  PERFORM 1 FROM people_private.mobility_sites WHERE casino_id=dest AND transfers FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Destination unavailable'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cms-branch-transfer',0));
  SELECT * INTO known FROM people_private.assignment_moves WHERE request=req;
  IF FOUND THEN
   IF known.prior IS DISTINCT FROM (d->>'employee')::uuid OR known.destination<>dest OR known.origin<>c OR known.actor<>u OR known.requested_terms IS DISTINCT FROM changes
   THEN RAISE EXCEPTION 'Request mismatch'; END IF;
   RETURN jsonb_build_object('done',true,'repeat',true);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||c::text||((d->>'employee')::uuid)::text,0));
  SELECT * INTO STRICT e FROM public.employees WHERE id=(d->>'employee')::uuid AND casino_id=c FOR UPDATE;
  t:=clock_timestamp(); day_eat:=(t AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
 ELSE
  SELECT * INTO STRICT e FROM public.employees WHERE id=(d->>'employee')::uuid AND casino_id=c;
 END IF;
 -- Follow the immediate predecessor. A site may occur any number of times.
 SELECT person,move_no+1 INTO root,step_no FROM people_private.assignment_moves WHERE next_id=e.id;
 IF NOT FOUND THEN root:=e.id; step_no:=1; END IF;
 IF a='History' AND e.deleted_at IS NULL AND e.moved_out_at IS NULL THEN
  RETURN jsonb_build_object('name',e.full_name,'version',e.updated_at,
   'current',CASE WHEN super AND e.payroll_status='active' AND e.termination_date IS NULL AND EXISTS(
    SELECT 1 FROM people_private.mobility_sites f WHERE f.transfers AND f.casino_id<>c AND people_private.local_scope(u,f.casino_id))
    THEN jsonb_build_object('department',e.department,'position',e.position,'salary',e.basic_salary::text,'jobs',jobs) END,
   'destinations',CASE WHEN super AND e.payroll_status='active' AND e.termination_date IS NULL THEN coalesce((
     SELECT jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'returning',EXISTS(
       SELECT FROM people_private.assignment_moves h WHERE h.person=root AND h.origin=l.id)) ORDER BY l.name)
     FROM public.casinos l JOIN people_private.mobility_sites s ON l.id=s.casino_id
     WHERE l.id<>c AND s.transfers AND people_private.local_scope(u,l.id)),'[]') ELSE '[]'::jsonb END,
   'moves',coalesce((SELECT jsonb_agg(jsonb_build_object('from',src.name,'to',target.name,
    'step',m.move_no,'day',(m.happened_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date,
    'time',to_char(m.happened_at AT TIME ZONE 'Africa/Dar_es_Salaam','HH24:MI'),
    'next_position',m.after_terms->>'position','next_department',m.after_terms->>'department',
    'department',p.department,'position',p.position,'start',p.employment_date)
    ORDER BY m.move_no DESC) FROM people_private.assignment_moves m
    JOIN public.employees p ON p.id=m.prior JOIN public.casinos src ON src.id=m.origin
    JOIN public.casinos target ON target.id=m.destination WHERE m.person=root),'[]'));
 END IF;
 IF a IS DISTINCT FROM 'Move' OR e.moved_out_at IS NOT NULL OR e.deleted_at IS NOT NULL OR e.termination_date IS NOT NULL
   OR e.payroll_status<>'active' OR (d->>'version')::timestamptz IS DISTINCT FROM e.updated_at
 THEN RAISE EXCEPTION 'Refresh employee'; END IF;
 IF EXISTS(SELECT FROM people_private.sessions WHERE employee_id=e.id AND state<>'ended') THEN RAISE EXCEPTION 'Close the open shift first'; END IF;
 IF EXISTS(SELECT FROM people_private.cards WHERE employee_id=e.id AND revoked_at IS NULL) THEN RAISE EXCEPTION 'Revoke the original staff card first'; END IF;
 IF EXISTS(SELECT FROM public.staff_rota WHERE employee_id=e.id AND date>=day_eat)
 OR EXISTS(SELECT FROM public.pit_rota WHERE employee_id=e.id AND date>=day_eat)
 OR EXISTS(SELECT FROM public.breaklist WHERE employee_id=e.id AND date>=day_eat)
 THEN RAISE EXCEPTION 'Review current and future shifts first'; END IF;
 IF EXISTS(SELECT FROM public.pos_staff_access WHERE employee_id=e.id AND is_active)
 OR EXISTS(SELECT FROM public.pos_operator_sessions WHERE employee_id=e.id AND revoked_at IS NULL AND expires_at>t)
 THEN RAISE EXCEPTION 'Close POS access first'; END IF;
 IF EXISTS(SELECT FROM public.payroll_entries pe JOIN public.payroll_periods pp ON pp.id=pe.period_id WHERE pe.employee_id=e.id AND pp.status='draft')
 THEN RAISE EXCEPTION 'Review draft payroll first'; END IF;
 IF EXISTS(SELECT FROM public.employees x WHERE x.casino_id=dest AND x.moved_out_at IS NULL
  AND (lower(trim(x.full_name))=lower(trim(e.full_name)) OR (nullif(trim(e.nssf_number),'') IS NOT NULL AND x.nssf_number=e.nssf_number)))
 THEN RAISE EXCEPTION 'Review a possible match in the destination first'; END IF;
 IF jsonb_typeof(changes) IS DISTINCT FROM 'object' OR (changes - 'position' - 'salary')<>'{}'::jsonb
 THEN RAISE EXCEPTION 'Review transfer terms'; END IF;
 job:=e.position; dept:=e.department; category:=e.dealer_category; boss:=e.is_pit_boss; salary:=e.basic_salary;
 IF changes ? 'position' THEN
  IF jsonb_typeof(changes->'position') IS DISTINCT FROM 'string' OR NOT (jobs ? (changes->>'position'))
  THEN RAISE EXCEPTION 'Review position'; END IF;
  job:=changes->>'position'; dept:=jobs->>job;
  category:=CASE WHEN dept='Pit' AND job IN ('Dealer','Inspector','Trainee') THEN lower(job) END;
  boss:=dept='Pit' AND job IN ('Pit Boss','Trainer');
 END IF;
 IF changes ? 'salary' THEN
  IF jsonb_typeof(changes->'salary') IS DISTINCT FROM 'string' OR (changes->>'salary') !~ '^(0|[1-9][0-9]{0,18})$'
  THEN RAISE EXCEPTION 'Review basic salary'; END IF;
  IF (changes->>'salary')::numeric>9223372036854775807 THEN RAISE EXCEPTION 'Review basic salary'; END IF;
  salary:=(changes->>'salary')::bigint;
 END IF;
 -- No payment rows, staff access, attendance, schedules or candidate files are cloned.
 INSERT INTO public.employees(casino_id,full_name,first_name,last_name,department,position,employment_date,
  basic_salary,created_by,payroll_status,dealer_category,is_pit_boss)
 VALUES(dest,e.full_name,e.first_name,e.last_name,dept,job,day_eat,
  salary,u,'active',category,boss) RETURNING id INTO dst;
 INSERT INTO people_private.assignment_moves(request,person,prior,next_id,origin,destination,actor,happened_at,requested_terms,before_terms,after_terms,move_no)
 VALUES(req,root,e.id,dst,c,dest,u,t,changes,
  jsonb_build_object('position',e.position,'department',e.department,'salary',e.basic_salary::text),
  jsonb_build_object('position',job,'department',dept,'salary',salary::text),step_no);
 UPDATE public.employees SET moved_out_at=t,payroll_status='inactive' WHERE id=e.id;
 RETURN jsonb_build_object('done',true,'repeat',false);
END $$;
REVOKE ALL ON FUNCTION public.cms_staff_mobility(uuid,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_mobility(uuid,text,jsonb) TO authenticated;
