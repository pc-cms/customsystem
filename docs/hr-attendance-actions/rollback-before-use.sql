-- Owner-only recovery for a failed installation before the new UI is enabled.
-- Refuses to erase the meaning of an already recorded visit or departure reason.
BEGIN;
LOCK TABLE people_private.staff_session_notes IN ACCESS EXCLUSIVE MODE;
DO $$ DECLARE item record; BEGIN
 IF EXISTS(SELECT FROM people_private.staff_session_notes) THEN
  RAISE EXCEPTION 'Attendance annotations already exist; use a forward fix preserving visit semantics';
 END IF;
 FOR item IN SELECT * FROM hr_actions_recovery_0126.functions LOOP
  EXECUTE item.definition;
 END LOOP;
END $$;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.payroll_periods;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.payroll_entries;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.employee_playlist_notes;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.monthly_tips_entries;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.weekly_bonus_entries;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.staff_advances;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.staff_loans;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.staff_warnings;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.staff_rota;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.pit_rota;
DROP POLICY IF EXISTS hr_operator_read_0126 ON public.breaklist;
DROP POLICY IF EXISTS hr_operator_history_read_0126 ON public.employee_role_history;
DELETE FROM public.role_module_defaults WHERE role::text=ANY(ARRAY['manager','shift_manager','finance_manager','general_manager','boss','super_admin','hr'])
 AND module_key=ANY(ARRAY['staff_master','staff_presence','staff_rota','staff_attendance','pit_rota','pit_attendance','staff_employees','employee_playlist','payroll','hr_warnings','incidents','disciplinary_cases']);
INSERT INTO public.role_module_defaults SELECT * FROM hr_actions_recovery_0126.permissions WHERE role::text=ANY(ARRAY['manager','shift_manager','finance_manager','general_manager','boss','super_admin','hr'])
 AND module_key=ANY(ARRAY['staff_master','staff_presence','staff_rota','staff_attendance','pit_rota','pit_attendance','staff_employees','employee_playlist','payroll','hr_warnings','incidents','disciplinary_cases']);
REVOKE ALL ON FUNCTION public.cms_staff_correction_save(uuid,uuid,uuid,jsonb,text,text,uuid,text),
 public.cms_staff_departure_save(uuid,uuid,uuid,timestamptz,text,text,text,uuid,uuid),
 public.cms_staff_session_note(uuid,uuid,text,text,text,uuid,uuid),
 public.cms_staff_session_notes(uuid,uuid),public.cms_staff_visit_save(uuid,uuid,text,uuid),public.cms_hr_read_access(uuid) FROM authenticated;
COMMIT;
