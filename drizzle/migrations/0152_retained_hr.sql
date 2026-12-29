-- HR-only access is separate from the general casino and manager predicates.
create function people_private.hr_site(u uuid,c uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select people_private.local_scope(u,c) or exists(
   select from people_private.retained_hr_sites s join public.profiles p using(user_id)
   where s.user_id=u and s.casino_id=c and p.disabled_at is null
     and exists(select from public.user_roles r where r.user_id=u and r.role='hr')
 )
$$;
--> statement-breakpoint
revoke all on function people_private.hr_site(uuid,uuid) from public, anon, authenticated;
--> statement-breakpoint
-- Change only these HR call sites, preserving signatures, privileges and business logic.
-- Reject renamed/ambiguous functions or unexpected predicates.
do $change$
declare r record; fn text;
begin
 for r in select * from (values
   ('public.cms_observations', 'people_private.local_scope(actor,p_casino)', 'people_private.hr_site(actor,p_casino)'),
   ('people_private.authorize', 'allowed:=people_private.local_scope(u,c)', 'allowed:=(people_private.local_scope(u,c) OR (area=''cases'' AND people_private.hr_site(u,c)))'),
   ('people_private.city_incident_scope', 'people_private.local_scope(', 'people_private.hr_site('),
   ('public.cms_case_direct', 'people_private.local_scope(p_hr,p_casino)', 'people_private.hr_site(p_hr,p_casino)'),
   ('public.cms_case_link_options', 'people_private.local_scope(p.user_id,p_casino) AND people_private.role_is(p.user_id,ARRAY[''hr''', 'people_private.hr_site(p.user_id,p_casino) AND people_private.role_is(p.user_id,ARRAY[''hr'''),
   ('public.cms_case_open', 'people_private.local_scope(p_hr,p_casino)', 'people_private.hr_site(p_hr,p_casino)'),
   ('public.cms_case_open_v2', 'people_private.local_scope(p_hr,p_casino)', 'people_private.hr_site(p_hr,p_casino)'),
   ('public.cms_case_workflow', 'mgr:=u=x.manager_id;', 'mgr:=u=x.manager_id AND people_private.local_scope(u,x.casino_id);'),
   ('public.cms_hr_today', 'people_private.local_scope(', 'people_private.hr_site('),
   ('public.cms_incident_lane', 'people_private.local_scope(actor,p_casino)', '(people_private.local_scope(actor,p_casino) OR (p_lane IN (''hr'',''cctv'') AND people_private.hr_site(actor,p_casino)))'),
   ('public.cms_people_capabilities', 'people_private.local_scope(', 'people_private.hr_site('),
   ('people_private.report_allowed', 'SELECT people_private.local_scope(u,c)', 'SELECT (people_private.local_scope(u,c) OR (mode=''hr'' AND people_private.hr_site(u,c)))'),
   ('public.cms_former_staff', 'people_private.local_scope(', 'people_private.hr_site('),
   ('public.cms_hr_read_access', 'people_private.local_scope(', 'people_private.hr_site('),
   ('public.cms_staff_mobility', 'people_private.local_scope(u,c)', 'people_private.hr_site(u,c)'),
   ('public.cms_staff_site_permitted', 'people_private.local_scope(', 'people_private.hr_site('),
   ('public.hr_department_save', 'people_private.local_scope(', 'people_private.hr_site('),
   ('public.hr_employee_department_set', 'people_private.local_scope(', 'people_private.hr_site('),
   ('public.cms_case_link_options', 'PERFORM people_private.authorize(p_casino,''intake'');', 'PERFORM people_private.authorize(p_casino,CASE WHEN people_private.local_scope(auth.uid(),p_casino) THEN ''intake'' ELSE ''cases'' END);')
 ) as edits(target,prior,replacement)
 loop
   select pg_get_functiondef(p.oid) into strict fn from pg_proc p
   join pg_namespace n on n.oid=p.pronamespace
   where n.nspname||'.'||p.proname=r.target and p.prosecdef;
   if strpos(fn,r.prior)=0 then raise exception 'Review HR predicate in %',r.target; end if;
   execute replace(fn,r.prior,r.replacement);
 end loop;
end $change$;
--> statement-breakpoint
-- Expose the existing HR sites in the selector. No financial or Attendance policy uses this predicate.
create policy retained_hr_casino on public.casinos for select to authenticated
 using (public.has_role(auth.uid(),'hr') and not public.has_casino_scope(auth.uid(),id) and public.cms_hr_read_access(id));
--> statement-breakpoint
create policy retained_hr_employees on public.employees for all to authenticated
 using (public.has_role(auth.uid(),'hr') and not public.has_casino_scope(auth.uid(),casino_id) and public.cms_hr_read_access(casino_id))
 with check (public.has_role(auth.uid(),'hr') and not public.has_casino_scope(auth.uid(),casino_id) and public.cms_hr_read_access(casino_id));
