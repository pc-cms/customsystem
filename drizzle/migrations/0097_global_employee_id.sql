-- Run in the release transaction. No changes to employee, attendance or payroll rows.
SET LOCAL lock_timeout='5s';
LOCK TABLE public.employees, people_private.assignment_moves, people_private.hr_numbers IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
-- Permanent reservations survive deletion of an assignment. Only the HR projection
-- has an employee FK. No user credentials, names or device secrets are kept here.
CREATE SEQUENCE IF NOT EXISTS people_private.employee_id_seq
 AS bigint START WITH 100001 MINVALUE 100001 MAXVALUE 999999999 INCREMENT BY 1 NO CYCLE CACHE 1;
REVOKE ALL ON SEQUENCE people_private.employee_id_seq FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS people_private.employee_id_registry (
 person uuid PRIMARY KEY,
 employee_no text NOT NULL DEFAULT nextval('people_private.employee_id_seq'::regclass)::text
   UNIQUE CHECK (employee_no ~ '^[1-9][0-9]{5,8}$' AND employee_no::bigint>=100001),
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(person,employee_no)
);
ALTER TABLE people_private.employee_id_registry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.employee_id_registry FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
-- Reuse only documented transfer roots. Never merge two people by name.
ALTER TABLE people_private.hr_numbers ADD COLUMN IF NOT EXISTS person uuid;
ALTER TABLE people_private.hr_numbers ALTER COLUMN assigned_by DROP NOT NULL;
COMMENT ON COLUMN people_private.hr_numbers.assigned_by IS 'Authenticated creator, NULL for system issuance or migration';
DO $init$
BEGIN
 IF EXISTS(SELECT FROM people_private.hr_numbers h LEFT JOIN public.employees e ON h.employee_id=e.id
    LEFT JOIN people_private.assignment_moves m ON m.next_id=e.id
    WHERE e.casino_id IS DISTINCT FROM h.casino_id OR h.employee_no !~ '^[1-9][0-9]{5,8}$'
       OR h.employee_no::bigint < 100001 OR (h.person IS NOT NULL AND h.person<>coalesce(m.person,e.id)))
 THEN RAISE EXCEPTION 'Conflicting existing number or assignment; reconcile before installing'; END IF;
 UPDATE people_private.hr_numbers h SET person=coalesce(m.person,e.id)
 FROM public.employees e LEFT JOIN people_private.assignment_moves m ON m.next_id=e.id
 WHERE h.employee_id=e.id AND h.person IS NULL;
 INSERT INTO people_private.employee_id_registry(person,employee_no)
 SELECT DISTINCT h.person,h.employee_no FROM people_private.hr_numbers h
 WHERE NOT EXISTS (SELECT FROM people_private.employee_id_registry r WHERE r.person=h.person AND r.employee_no=h.employee_no);
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='people_private.hr_numbers'::regclass AND conname='hr_number_reservation') THEN
   -- A return to the same casino can have two historical assignments for one person.
   ALTER TABLE people_private.hr_numbers DROP CONSTRAINT hr_numbers_casino_id_employee_no_key,
     DROP CONSTRAINT hr_numbers_employee_id_fkey,
     ADD CONSTRAINT hr_numbers_employee_id_fkey FOREIGN KEY(employee_id) REFERENCES public.employees(id) ON DELETE CASCADE,
     ADD CONSTRAINT hr_number_reservation FOREIGN KEY(person,employee_no)
         REFERENCES people_private.employee_id_registry(person,employee_no);
 END IF;
END $init$;
ALTER TABLE people_private.hr_numbers ALTER COLUMN person SET NOT NULL;
CREATE INDEX IF NOT EXISTS hr_employee_lookup ON people_private.hr_numbers(casino_id,employee_no);
--> statement-breakpoint
-- Never rewind the sequence on a retry, including after a rolled-back hire.
DO $reserve$
DECLARE top_no bigint; high_water bigint;
BEGIN
 SELECT max(employee_no::bigint) INTO top_no FROM people_private.employee_id_registry;
 SELECT CASE WHEN is_called THEN last_value ELSE last_value-1 END INTO high_water FROM people_private.employee_id_seq;
 IF top_no>high_water THEN PERFORM pg_catalog.setval('people_private.employee_id_seq'::regclass,top_no,true); END IF;
 INSERT INTO people_private.employee_id_registry(person)
 SELECT e.id FROM public.employees e
 WHERE NOT EXISTS (SELECT FROM people_private.assignment_moves m WHERE m.next_id=e.id)
 AND NOT EXISTS (SELECT FROM people_private.employee_id_registry r WHERE r.person=e.id)
 ORDER BY coalesce(e.employment_date,e.onboarding_date) NULLS LAST,e.created_at,e.id;
 INSERT INTO people_private.hr_numbers(casino_id,employee_id,employee_no,person,assigned_by)
 SELECT e.casino_id,e.id,r.employee_no,r.person,NULL
 FROM public.employees e LEFT JOIN people_private.assignment_moves m ON m.next_id=e.id
 JOIN people_private.employee_id_registry r ON r.person=coalesce(m.person,e.id)
 WHERE NOT EXISTS(SELECT FROM people_private.hr_numbers h WHERE h.employee_id=e.id);
 IF EXISTS (SELECT FROM public.employees e LEFT JOIN people_private.hr_numbers h ON h.employee_id=e.id
 WHERE h.casino_id IS DISTINCT FROM e.casino_id OR h.employee_id IS NULL)
 THEN RAISE EXCEPTION 'Incomplete employee number coverage'; END IF;
END $reserve$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.lock_employee_number() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'Permanent employee number cannot be changed or released';
END $$;
REVOKE ALL ON FUNCTION people_private.lock_employee_number() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS keep_employee_id ON people_private.employee_id_registry;
CREATE TRIGGER keep_employee_id BEFORE UPDATE OR DELETE OR TRUNCATE ON people_private.employee_id_registry
FOR EACH STATEMENT EXECUTE FUNCTION people_private.lock_employee_number();
DROP TRIGGER IF EXISTS keep_employee_number ON people_private.hr_numbers;
CREATE TRIGGER keep_employee_number BEFORE UPDATE ON people_private.hr_numbers
FOR EACH ROW EXECUTE FUNCTION people_private.lock_employee_number();
--> statement-breakpoint
-- The existing transfer RPC inserts the destination first, then the move, in a
-- single transaction. Resolve only at commit. A duplicate root UUID fails closed.
CREATE OR REPLACE FUNCTION people_private.issue_employee_id() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE root uuid; num text; site uuid;
BEGIN
 SELECT casino_id INTO site FROM public.employees WHERE id=NEW.id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT m.person INTO root FROM people_private.assignment_moves m
 WHERE m.next_id=NEW.id AND m.destination=site;
 IF FOUND THEN
   SELECT employee_no INTO STRICT num FROM people_private.employee_id_registry WHERE person=root;
 ELSE
   root:=NEW.id;
   INSERT INTO people_private.employee_id_registry(person) VALUES(root) RETURNING employee_no INTO num;
 END IF;
 INSERT INTO people_private.hr_numbers(casino_id,employee_id,employee_no,person,assigned_by)
 VALUES(site,NEW.id,num,root,auth.uid());
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION people_private.issue_employee_id() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS cms_assign_employee_id ON public.employees;
CREATE CONSTRAINT TRIGGER cms_assign_employee_id AFTER INSERT ON public.employees
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION people_private.issue_employee_id();
--> statement-breakpoint
-- Guard against a move being recorded after an assignment already got an unrelated ID.
CREATE OR REPLACE FUNCTION people_private.check_number_move() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM people_private.hr_numbers h WHERE h.employee_id=NEW.next_id
     AND h.casino_id=NEW.destination AND h.person=NEW.person)
 OR NOT EXISTS(SELECT FROM people_private.hr_numbers h WHERE h.employee_id=NEW.prior
     AND h.casino_id=NEW.origin AND h.person=NEW.person)
 THEN RAISE EXCEPTION 'Invalid employee number chain'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION people_private.check_number_move() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS cms_verify_employee_move ON people_private.assignment_moves;
CREATE CONSTRAINT TRIGGER cms_verify_employee_move AFTER INSERT ON people_private.assignment_moves
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION people_private.check_number_move();
--> statement-breakpoint
-- Preserve the existing scoped API and harmless exact retries from old clients.
CREATE OR REPLACE FUNCTION public.cms_hr_number(p_casino uuid,p_employee uuid DEFAULT NULL,p_number text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM people_private.hr_scope(p_casino,p_employee IS NOT NULL);
 IF p_employee IS NOT NULL AND (NOT coalesce(people_private.role_is(auth.uid(),ARRAY['hr','super_admin']),false)
   OR NOT EXISTS(SELECT FROM people_private.hr_numbers h JOIN public.employees e ON e.id=h.employee_id
      WHERE h.casino_id=p_casino AND e.casino_id=p_casino AND e.deleted_at IS NULL
        AND h.employee_id=p_employee AND h.employee_no=trim(p_number)))
 THEN RAISE EXCEPTION 'Employee ID is assigned automatically'; END IF;
 RETURN coalesce((SELECT jsonb_object_agg(h.employee_id,h.employee_no)
 FROM people_private.hr_numbers h JOIN public.employees e ON e.id=h.employee_id AND e.casino_id=h.casino_id
 WHERE h.casino_id=p_casino AND e.deleted_at IS NULL AND e.moved_out_at IS NULL),'{}'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.cms_hr_number(uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_hr_number(uuid,uuid,text) TO authenticated;
