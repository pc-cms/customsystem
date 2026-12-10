-- Reviewed configuration only. No DDL, personnel rows or legacy permissions.
INSERT INTO public.role_module_defaults(role,module_key,can_view,can_write,day_horizon) VALUES
('reception','staff_presence',true,true,'today'),
('manager','staff_presence',true,true,'all'),
('hr','staff_presence',true,true,'all'),
('manager','disciplinary_cases',true,true,'all'),
('hr','disciplinary_cases',true,true,'all')
ON CONFLICT(role,module_key) DO NOTHING;
