-- Manager Add Transaction in an explicitly open historical month only.
-- Preserve the existing today/JP/Tips alternatives and every other RLS policy.
alter policy cms_manager_insert on public.fin_other_incomes with check (
  (not (select public.cms_operational_manager()) or public.cms_manager_day_editable(casino_id,business_date))
  or (source='jp' and amount>0 and public.cms_manager_closing_editable(casino_id,business_date))
  or (source='tips' and amount>0 and currency='TZS' and fx_rate=1
      and fin_category_id is null and reverses_id is null and reversed_by_id is null
      and created_by=auth.uid() and public.cms_manager_closing_editable(casino_id,business_date)
      and exists(select from public.effective_module_perms(auth.uid()) where module_key='tips_and_bonuses' and can_view and can_write)
      and exists(select from public.fin_wallets w where w.id=fin_other_incomes.wallet_id
        and w.casino_id=fin_other_incomes.casino_id and w.is_active and w.kind='cash' and w.currency='TZS'))
  or (
    public.cms_operational_manager()
    and public.has_role(auth.uid(),'manager')
    and not public.cms_shift_limited()
    and not public.cms_site_cctv()
    and public.has_casino_scope(auth.uid(),casino_id)
    and exists(select from public.effective_module_perms(auth.uid()) where module_key='finance_review' and can_view and can_write)
    and business_date < public.cms_today_eat()
    and public.fin_month_opening_status(casino_id,extract(year from business_date)::int,extract(month from business_date)::int)='open'
    and public.fin_month_report_is_closed(casino_id,extract(year from business_date)::int,extract(month from business_date)::int) is false
    and source in ('investment','office','commission','agent_commission','fee','add_float','other')
    and amount<>0 and fx_rate>0
    and (currency<>'TZS' or fx_rate=1)
    and created_by=auth.uid()
    and reverses_id is null and reversed_by_id is null
    and exists(select from public.fin_wallets w where w.id=fin_other_incomes.wallet_id
      and w.casino_id=fin_other_incomes.casino_id and w.is_active and w.currency=fin_other_incomes.currency)
    and (fin_category_id is null or exists(select from public.fin_categories c where c.id=fin_other_incomes.fin_category_id
      and c.is_active and c.is_income and c.bucket='expense'))
  )
);
