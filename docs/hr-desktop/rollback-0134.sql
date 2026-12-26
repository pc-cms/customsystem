-- Restores prior visibility. Review CCTV access before rolling back.
DROP FUNCTION public.cms_hr_cctv_directory(uuid);
DROP POLICY hr_cctv_directory_0134 ON public.employees;
DROP FUNCTION public.cms_hr_raw_employee_allowed(uuid);
DROP FUNCTION public.cms_hr_today(uuid);
