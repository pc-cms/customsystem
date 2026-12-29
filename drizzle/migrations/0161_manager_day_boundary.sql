CREATE OR REPLACE FUNCTION public.cms_manager_day_editable(site uuid, d date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select d=public.cms_today_eat()
   and d=public.get_current_business_date(site)
   and not exists(select from public.business_day_closures where casino_id=site and business_date=d)
   and not exists(select from public.fin_day_closing where casino_id=site and business_date=d and locked_at is not null)
   and not exists(select from public.fin_month_closures where casino_id=site and year=extract(year from d) and month=extract(month from d))
   and public.has_casino_scope(auth.uid(),site)
$function$;
