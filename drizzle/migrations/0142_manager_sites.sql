CREATE OR REPLACE FUNCTION public.has_casino_scope(_uid uuid, _casino_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _casino_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = _uid
        AND ur.user_id NOT IN (
          '3a72e633-071a-4b86-8ecd-1ec5f4283128'::uuid,
          '9841cf5a-bedf-4ca4-9797-3d17e2aa40dd'::uuid,
          '62adf3f5-5c93-4877-8173-058027994fcc'::uuid,
          '7e060d42-1200-4992-b330-2cd9abd39b7c'::uuid,
          '28f894bb-bbf1-42b4-8c96-b2fe6b000e68'::uuid,
          '5de3ae4a-6630-463a-9018-d77cdd580484'::uuid,
          '5ac864f2-0603-4a2a-aa00-bc973b84db1a'::uuid
        )
        AND ur.role IN (
          'super_admin'::app_role, 'manager'::app_role, 'shift_manager'::app_role,
          'finance_manager'::app_role, 'general_manager'::app_role,
          'boss'::app_role, 'surveillance'::app_role
        )
    )
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = _uid AND p.casino_id = _casino_id
    )
    OR EXISTS (
      SELECT 1 FROM public.user_casino_access a
      WHERE a.user_id = _uid AND a.casino_id = _casino_id
    )
  );
$function$;
