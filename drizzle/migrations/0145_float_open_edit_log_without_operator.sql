CREATE OR REPLACE FUNCTION public.tg_activity_log_float_open_edit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF OLD.float_open_edit_until IS DISTINCT FROM NEW.float_open_edit_until THEN
    INSERT INTO public.activity_logs(casino_id, category, action, operator_id, details)
    VALUES (NEW.id, 'system'::public.log_category,
      CASE WHEN NEW.float_open_edit_until IS NULL THEN 'FLOAT_OPEN_EDIT_DISABLED' ELSE 'FLOAT_OPEN_EDIT_ENABLED' END,
      auth.uid(), jsonb_build_object('old_until', OLD.float_open_edit_until, 'new_until', NEW.float_open_edit_until));
  END IF;
  RETURN NEW;
END $function$;