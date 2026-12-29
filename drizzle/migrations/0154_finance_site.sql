-- Protect only the three existing read RPCs before any DECLARE initializer runs.
-- Fail on drift. Preserve the original signature, settings, owner and ACL.
do $change$
declare
  target record;
  original text;
  ddl text;
  updated text;
  guard constant text := $check$BEGIN
 IF p_casino_id IS NULL OR NOT (
   (auth.uid() IS NULL AND (current_setting('role') = 'service_role'
     OR (current_setting('role') = 'none' AND session_user IN ('postgres','supabase_admin','service_role'))))
   OR (auth.uid() IS NOT NULL AND current_setting('role') <> 'anon'
     AND EXISTS (SELECT FROM public.profiles p WHERE p.user_id=auth.uid() AND p.disabled_at IS NULL)
     AND EXISTS (SELECT FROM public.user_roles r WHERE r.user_id=auth.uid()
       AND r.role IN ('super_admin','finance_manager','boss','manager','general_manager'))
     AND public.has_casino_scope(auth.uid(),p_casino_id) IS TRUE)
 ) THEN
   RAISE insufficient_privilege USING MESSAGE='Finance site access required';
 END IF;
$check$;
  ending text;
begin
  for target in select * from (values
    ('public.fin_balance_snapshot(uuid,date,date)','3e406354d9b15e7dbb2f07a56a507bde'),
    ('public.fin_balance_snapshot_base(uuid,date,date)','736287785fc41910eb766a8803b73d2d'),
    ('public.fin_month_finance(uuid,integer,integer)','f74831941961921eeb31fcc3d0bb2987')
  ) v(sig,expected) loop
    ending:=case when target.sig='public.fin_balance_snapshot(uuid,date,date)' then '' else ';' end || E'\nEND;\n';
    select p.prosrc, pg_get_functiondef(p.oid) into strict original,ddl
    from pg_proc p where p.oid=target.sig::regprocedure and p.prosecdef and p.proargnames[1]='p_casino_id';
    updated:=guard || original || ending;
    if md5(original)<>target.expected or strpos(ddl,original)=0 then
      raise exception 'Finance definition drift %',target.sig;
    end if;
    execute replace(ddl,original,updated);
    if (select prosrc from pg_proc where oid=target.sig::regprocedure) is distinct from updated then
      raise exception 'Unexpected replacement %',target.sig;
    end if;
  end loop;
end $change$;
