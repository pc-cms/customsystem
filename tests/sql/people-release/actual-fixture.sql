CREATE FUNCTION public.effective_module_perms(p_user_id uuid) RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon)
 LANGUAGE sql AS $$ SELECT 'staff_master'::text,true,true,'all'::public.day_horizon WHERE p_user_id IN(test.id('manager'),test.id('hr')) $$;
