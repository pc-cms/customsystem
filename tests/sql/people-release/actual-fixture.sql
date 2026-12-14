CREATE FUNCTION public.effective_module_perms(p_user_id uuid) RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon)
 LANGUAGE sql AS $$ SELECT 'staff_master'::text,true,true,'all'::public.day_horizon WHERE p_user_id IN(test.id('manager'),test.id('hr')) $$;
CREATE TABLE people_private.device_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL REFERENCES public.casinos(id),
 device_id text NOT NULL CHECK(length(device_id) BETWEEN 1 AND 128),
 enabled boolean NOT NULL DEFAULT false, profile_verified boolean NOT NULL DEFAULT false,
 timezone text NOT NULL DEFAULT 'Africa/Dar_es_Salaam' CHECK(timezone='Africa/Dar_es_Salaam'),
 record_id_required boolean NOT NULL DEFAULT true,
 UNIQUE(casino_id,device_id)
);
CREATE TABLE people_private.device_employee_map (
 source_id uuid NOT NULL REFERENCES people_private.device_sources(id),
 device_employee_id text NOT NULL CHECK(length(device_employee_id) BETWEEN 1 AND 128),
 employee_id uuid NOT NULL REFERENCES public.employees(id), approved_by uuid NOT NULL REFERENCES auth.users(id),
 PRIMARY KEY(source_id,device_employee_id)
);
