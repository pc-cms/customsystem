CREATE OR REPLACE FUNCTION public.payroll_entries_for_period(_period uuid)
 RETURNS SETOF payroll_entries
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE c uuid;
BEGIN
 SELECT casino_id INTO c FROM public.payroll_periods WHERE id=_period;
 IF c IS NULL OR auth.uid() IS NULL OR NOT (public.payroll_bank_access(c) OR public.has_role(auth.uid(),'super_admin'::app_role) OR
  (public.has_casino_scope(auth.uid(),c) and exists(select from public.effective_module_perms(auth.uid()) m where m.module_key='payroll' and m.can_view)
    and (public.has_role(auth.uid(),'manager'::app_role) or public.has_role(auth.uid(),'shift_manager'::app_role) or public.has_role(auth.uid(),'finance_manager'::app_role))))
 THEN RAISE EXCEPTION 'Local payroll access required'; END IF;
 RETURN QUERY SELECT (CASE WHEN public.payroll_bank_access(c) THEN e ELSE
  jsonb_populate_record(NULL::public.payroll_entries,to_jsonb(e)||jsonb_build_object(
   'snapshot_bank_name','','snapshot_account_number','','snapshot_bank_code','','snapshot_branch_code','')) END).*
 FROM public.payroll_entries e WHERE e.period_id=_period AND e.casino_id=c ORDER BY e.snapshot_full_name;
END $function$
;
--> statement-breakpoint
-- Only draft grid inputs. Bank data, formulas, approvals and exports stay separate.
create function public.cms_edit_payroll_input(p_site uuid,p_entry uuid,p_field text,p_value numeric,p_expected numeric)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare u uuid:=auth.uid(); period uuid; prior numeric;
begin
 if u is null or not coalesce(public.has_casino_scope(u,p_site)
    and (public.has_role(u,'manager') or public.has_role(u,'finance_manager') or public.has_role(u,'super_admin'))
    and not public.cms_shift_limited() and
    (public.has_role(u,'super_admin') or exists(select from public.effective_module_perms(u) m where m.module_key='payroll' and m.can_write and m.can_view)),false)
 then raise exception 'Payroll edit not permitted'; end if;
 if p_field is null or p_field not in ('public_holiday_worked','off_days','cash_shortage','salary_advances','missing_days','gepf_loan')
 or p_value is null or p_value<0 or p_value<>trunc(p_value) or p_value::text in ('NaN','Infinity','-Infinity')
 then raise exception 'Invalid payroll input'; end if;
 select p.id into strict period from public.payroll_periods p join public.payroll_entries e on p.id=e.period_id
 where p.casino_id=p_site and e.casino_id=p_site and e.id=p_entry and p.status='draft' for update of p,e;
 select (to_jsonb(e)->>p_field)::numeric into prior from public.payroll_entries e where e.id=p_entry;
 if prior is distinct from p_expected then raise exception 'Value changed. Reload payroll.'; end if;
 execute format('update public.payroll_entries set %I=$1 where id=$2 and period_id=$3 and casino_id=$4',p_field) using p_value,p_entry,period,p_site;
end $$;
--> statement-breakpoint
revoke execute on function public.cms_edit_payroll_input(uuid,uuid,text,numeric,numeric) from public,anon;
--> statement-breakpoint
grant execute on function public.cms_edit_payroll_input(uuid,uuid,text,numeric,numeric) to authenticated;
