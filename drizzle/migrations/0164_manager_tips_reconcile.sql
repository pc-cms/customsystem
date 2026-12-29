alter policy cms_manager_insert on public.fin_other_incomes with check ((not (select public.cms_operational_manager()) or public.cms_manager_day_editable(casino_id,business_date)) or (source='jp' and amount>0 and public.cms_manager_closing_editable(casino_id,business_date))
 or (source='tips' and amount>0 and currency='TZS' and fx_rate=1
     and fin_category_id is null and reverses_id is null and reversed_by_id is null
     and created_by=auth.uid() and public.cms_manager_closing_editable(casino_id,business_date)
     and exists(select from public.effective_module_perms(auth.uid()) where module_key='tips_and_bonuses' and can_view and can_write)
     and exists(select from public.fin_wallets w where w.id=fin_other_incomes.wallet_id
       and w.casino_id=fin_other_incomes.casino_id and w.is_active and w.kind='cash' and w.currency='TZS')));
