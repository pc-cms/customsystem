ALTER TABLE public.casinos ADD COLUMN IF NOT EXISTS float_open_edit_until timestamptz;
COMMENT ON COLUMN public.casinos.float_open_edit_until IS 'While in the future, table float (chip_baseline) of this casino may be saved for open tables. NULL = normal rule.';

-- Table float can change only while the table is closed, unless the casino has an active temporary window
CREATE OR REPLACE FUNCTION public.tg_chip_baseline_table_closed_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.location_type = 'table' AND NEW.location_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM gaming_tables t
       JOIN casinos c ON c.id = t.casino_id
       WHERE t.id = NEW.location_id AND t.status = 'open'
         AND (c.float_open_edit_until IS NULL OR c.float_open_edit_until <= now()))
     AND (TG_OP = 'INSERT' OR NEW.expected_quantity IS DISTINCT FROM OLD.expected_quantity) THEN
    RAISE EXCEPTION 'Table float can only be changed before tables are opened';
  END IF;
  RETURN NEW;
END $function$;

-- Only Super Admin or maintenance (no signed-in user) may open or close the window
CREATE OR REPLACE FUNCTION public.tg_casinos_float_open_edit_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.float_open_edit_until IS DISTINCT FROM OLD.float_open_edit_until
     AND auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'super_admin') THEN
    RAISE EXCEPTION 'Not allowed to change the float edit window';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.tg_casinos_float_open_edit_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER tg_casinos_float_open_edit_guard BEFORE UPDATE OF float_open_edit_until ON public.casinos
  FOR EACH ROW EXECUTE FUNCTION public.tg_casinos_float_open_edit_guard();

CREATE OR REPLACE FUNCTION public.tg_activity_log_float_open_edit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF OLD.float_open_edit_until IS DISTINCT FROM NEW.float_open_edit_until THEN
    INSERT INTO public.activity_logs(casino_id, category, action, operator_id, details)
    VALUES (NEW.id, 'system'::public.log_category,
      CASE WHEN NEW.float_open_edit_until IS NULL THEN 'FLOAT_OPEN_EDIT_DISABLED' ELSE 'FLOAT_OPEN_EDIT_ENABLED' END,
      auth.uid(), jsonb_build_object('old_until', OLD.float_open_edit_until, 'new_until', NEW.float_open_edit_until));
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.tg_activity_log_float_open_edit() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER tg_activity_log_float_open_edit AFTER UPDATE OF float_open_edit_until ON public.casinos
  FOR EACH ROW EXECUTE FUNCTION public.tg_activity_log_float_open_edit();