create function public.edit_office_expense_note(
  p_site uuid, p_expense_id uuid, p_expected text, p_note text
) returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
set lock_timeout = '2s'
as $$
declare
  v_actor uuid := auth.uid();
  v_is_finance boolean;
  v_day date;
  v_expense public.expenses%rowtype;
begin
  if v_actor is null or p_site is null
    or not exists (select from public.profiles where user_id = v_actor and disabled_at is null)
    or public.has_casino_scope(v_actor, p_site) is not true
    or not exists (select from public.effective_module_perms(v_actor)
                   where module_key = 'expenses' and can_view and can_write)
  then
    raise insufficient_privilege using message = 'Expense note access denied';
  end if;

  v_is_finance := public.has_role(v_actor, 'finance_manager') or public.has_role(v_actor, 'super_admin');
  if not v_is_finance and (not public.has_role(v_actor, 'manager')
      or not public.cms_operational_manager()
      or public.cms_shift_limited() or public.cms_site_cctv())
  then
    raise insufficient_privilege using message = 'Expense note access denied';
  end if;
  if p_note is null or char_length(p_note) > 1000 then
    raise invalid_parameter_value using message = 'Enter a note of up to 1000 characters';
  end if;

  -- Match the month-close lock order used by Finance. Hold closure state through the write.
  select e.business_date into v_day from public.expenses e
   where e.id = p_expense_id and e.casino_id = p_site;
  if not found or v_day is null then
    raise insufficient_privilege using message = 'Expense note access denied';
  end if;
  perform pg_advisory_xact_lock(193831656,
    extract(year from v_day)::int * 100 + extract(month from v_day)::int);
  lock table public.fin_month_closures, public.fin_month_report_snapshots,
    public.business_day_closures, public.fin_day_closing in share mode;

  select e.* into v_expense from public.expenses e
   where e.id = p_expense_id and e.casino_id = p_site
   for update;
  if not found or v_expense.business_date is distinct from v_day or v_expense.source is distinct from 'office' or v_expense.approved is not true
    or v_expense.shift_id is not null or v_expense.cage_slots_shift_id is not null
    or v_expense.category = 'bar_charge' or v_expense.voided_at is not null
    or v_expense.reversal_of is not null or v_expense.reversed_by is not null
    or exists (select from public.office_final_links where expense_id = p_expense_id)
  then
    raise insufficient_privilege using message = 'Expense is unavailable for note editing';
  end if;
  if v_expense.business_date is null or v_expense.business_date > public.cms_today_eat()
    or public.fin_month_opening_status(p_site, extract(year from v_expense.business_date)::int,
      extract(month from v_expense.business_date)::int) is distinct from 'open'
    or public.fin_month_report_is_closed(p_site, extract(year from v_expense.business_date)::int,
      extract(month from v_expense.business_date)::int) is not false
    or (not v_is_finance and public.cms_manager_day_editable(p_site, v_expense.business_date) is not true)
  then
    raise insufficient_privilege using message = 'Expense date is closed or outside your edit window';
  end if;

  if v_expense.description is not distinct from p_note then return false; end if;
  if v_expense.description is distinct from p_expected then
    raise sqlstate '40001' using message = 'Note changed. Refresh the expense and try again';
  end if;

  -- The existing expense audit trigger records auth.uid(). Ledger triggers watch other columns.
  update public.expenses set description = p_note where id = v_expense.id;
  return true;
end;
$$;
revoke all on function public.edit_office_expense_note(uuid, uuid, text, text) from public, anon;
grant execute on function public.edit_office_expense_note(uuid, uuid, text, text) to authenticated;
