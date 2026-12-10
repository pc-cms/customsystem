-- Synthetic-only structural fixture generated from metadata; NO production rows.
-- SQL assertions inject synthetic request GUCs; this is not a live GoTrue sign-in test.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$;
CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated,anon;
CREATE TYPE public."app_role" AS ENUM ('cashier','pit','manager','reception','finance_manager','surveillance','super_admin','hr','shift_manager','cashier_slots','pos_waiter','pos_bartender','pos_manager','account_manager','boss','general_manager');
CREATE TYPE public."cage_slots_comment_type" AS ENUM ('cashier_note','manager_comment','reversal_reason');
CREATE TYPE public."cage_slots_count_type" AS ENUM ('opening','check','closing');
CREATE TYPE public."cage_slots_inventory_type" AS ENUM ('opening','closing');
CREATE TYPE public."cage_slots_shift_type" AS ENUM ('day','night');
CREATE TYPE public."cage_slots_status" AS ENUM ('draft','open','ready_for_review','approved','closed','reversed');
CREATE TYPE public."card_type" AS ENUM ('manual','rfid');
CREATE TYPE public."casino_server_role" AS ENUM ('primary','replica');
CREATE TYPE public."day_horizon" AS ENUM ('today','7d','30d','all');
CREATE TYPE public."dealer_category" AS ENUM ('trainee','dealer','inspector','expert','pit_boss');
CREATE TYPE public."dealer_role" AS ENUM ('BJ','BJi','AR1','AR1i','AR1c','BR','P','Pi','AR','ARi','ARc','S','TR','SRT','CLS','LT','CLR','CP');
CREATE TYPE public."expense_category" AS ENUM ('food','alcohol','taxi','hotel','flight','other','pos_comp','bar_charge');
CREATE TYPE public."history_horizon" AS ENUM ('today','7d','30d','all');
CREATE TYPE public."kyc_review_source" AS ENUM ('reception','club','club_app');
CREATE TYPE public."kyc_review_status" AS ENUM ('pending','approved','rejected','cancelled','revoked','trusted_bypass');
CREATE TYPE public."log_category" AS ENUM ('transaction','edit','lock','expense','player','system','breaklist','pit');
CREATE TYPE public."office_expense_category" AS ENUM ('salary','bonus','fuel','transport','repairs','internet_it','security_expense','cleaning','rent','utilities','office','gaming_tax','fixed_tax','license','visa','machines','parts','debts','adjustments','other_office');
CREATE TYPE public."player_category" AS ENUM ('casino','diamond','platinum','gold','normal');
CREATE TYPE public."player_crm_segment" AS ENUM ('vip','regular','new','dormant','custom');
CREATE TYPE public."player_status" AS ENUM ('active','blacklist','merged');
CREATE TYPE public."player_type" AS ENUM ('slots','table','mix');
CREATE TYPE public."player_verification_status" AS ENUM ('unverified','verified','rejected');
CREATE TYPE public."pos_order_status" AS ENUM ('pending','preparing','ready','served','void');
CREATE TYPE public."pos_payment_mode" AS ENUM ('cash','card','comp_player','comp_house');
CREATE TYPE public."promo_campaign_scope" AS ENUM ('reception_verify','club_verify','code','manual');
CREATE TYPE public."promo_campaign_status" AS ENUM ('planned','active','completed','cancelled');
CREATE TYPE public."promo_campaign_type" AS ENUM ('event','bonus','advertising','sponsorship','other');
CREATE TYPE public."promo_funding_source" AS ENUM ('house','am_budget','campaign_budget');
CREATE TYPE public."promo_grant_lifetime_mode" AS ENUM ('lifetime','days_after_redeem','fixed_business_date');
CREATE TYPE public."promo_grant_source" AS ENUM ('verification_bonus','manual_am','cashback','campaign','code_redeem','reversal','expiry_writeoff');
CREATE TYPE public."promo_grant_status" AS ENUM ('active','exhausted','expired','reversed');
CREATE TYPE public."shift_type" AS ENUM ('M','N','A','S','E','L','EM','EN','T','SW','ESW','D','O','NN','SUN');
CREATE TYPE public."staff_department" AS ENUM ('security','cashier','bartender','hostess','waiter','cleaner','it','hr','driver','reception');
CREATE TYPE public."table_status" AS ENUM ('open','closed');
CREATE TYPE public."transaction_type" AS ENUM ('buy','cashout','in','out','tips_live','tips_poker','tips_floor');
CREATE TYPE public."wallet_tx_type" AS ENUM ('transfer','allocate_reserve','use_reserve','manual_expense','daily_result','initial_balance','collection','adjustment','external_income','pos_deposit');
CREATE TYPE public."wallet_type" AS ENUM ('main_cash','office_safe','rent_reserve','license_reserve','tax_reserve','other_reserve','cage_slot','cage_table','mobile_money','bank_account','bar_cash');
CREATE TABLE public."casino_visits" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "casino_id" uuid NOT NULL,
 "player_id" uuid NOT NULL,
 "date" date DEFAULT CURRENT_DATE NOT NULL,
 "checked_in_at" timestamp with time zone DEFAULT now() NOT NULL,
 "checked_in_by" uuid NOT NULL,
 "checked_out_at" timestamp with time zone,
 "position" text DEFAULT 'hall'::text NOT NULL
);
CREATE TABLE public."casinos" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "name" text NOT NULL,
 "code" text NOT NULL,
 "timezone" text DEFAULT 'Europe/London'::text NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "float_locked" boolean DEFAULT false NOT NULL,
 "shift_start" text DEFAULT '18:00'::text NOT NULL,
 "shift_end" text DEFAULT '05:00'::text NOT NULL,
 "tables_open" text DEFAULT '17:30'::text NOT NULL,
 "breaklist_lock" text DEFAULT '05:30'::text NOT NULL,
 "cage_float" numeric DEFAULT 0 NOT NULL,
 "slug" text,
 "chip_conservation_mode" text DEFAULT 'strict'::text NOT NULL,
 "brand_primary_hsl" text,
 "brand_accent_hsl" text,
 "logo_url" text,
 "shift_end_pending" text,
 "shift_end_pending_from" date,
 "breaklist_lock_pending" text,
 "breaklist_lock_pending_from" date,
 "verification_bonus_amount" bigint DEFAULT 0 NOT NULL,
 "verification_bonus_funding_pool" text DEFAULT 'house'::text NOT NULL,
 "verification_bonus_lifetime_days" integer DEFAULT 30 NOT NULL,
 "short_name" text,
 "tagline" text,
 "meta_title" text,
 "meta_description" text,
 "theme_color" text,
 "background_color" text,
 "pwa_display" text DEFAULT 'standalone'::text,
 "favicon_url" text,
 "apple_touch_icon_url" text,
 "pwa_icon_192_url" text,
 "pwa_icon_512_url" text,
 "og_image_url" text,
 "n_shift_start" time without time zone,
 "d_shift_start" time without time zone,
 "cage_close_deadline_min" integer,
 "manager_override_window_min" integer,
 "shift_matrix" jsonb DEFAULT '[]'::jsonb NOT NULL,
 "winnings_tax_rate" numeric DEFAULT 0.15 NOT NULL,
 "report_layout" text DEFAULT 'legacy'::text NOT NULL
);
CREATE TABLE public."employees" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "casino_id" uuid NOT NULL,
 "full_name" text NOT NULL,
 "position" text DEFAULT ''::text NOT NULL,
 "department" text DEFAULT ''::text NOT NULL,
 "employment_date" date,
 "photo_url" text,
 "nssf_number" text,
 "tax_id" text,
 "gepf_number" text,
 "basic_salary" bigint DEFAULT 0 NOT NULL,
 "payroll_status" text DEFAULT 'active'::text NOT NULL,
 "created_by" uuid,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
 "onboarding_date" date,
 "contract_start" date,
 "contract_end" date,
 "dealer_category" text,
 "is_pit_boss" boolean DEFAULT false NOT NULL,
 "source_table" text,
 "contract_type" text,
 "birthday" date,
 "phone" text,
 "job_description" text,
 "general_details" text,
 "intro_to_work" boolean DEFAULT false NOT NULL,
 "staff_rules_acknowledged" boolean DEFAULT false NOT NULL,
 "disciplinary_acknowledged" boolean DEFAULT false NOT NULL,
 "confidentiality_agreement" boolean DEFAULT false NOT NULL,
 "annual_leave_earned" numeric(6,2) DEFAULT 0 NOT NULL,
 "annual_leave_used" numeric(6,2) DEFAULT 0 NOT NULL,
 "annual_leave_sold" numeric(6,2) DEFAULT 0 NOT NULL,
 "corporate_mail" text,
 "gender" text,
 "nationality" text,
 "license_type" text,
 "license_available" boolean DEFAULT false NOT NULL,
 "license_pass_date" date,
 "uniform_issued" boolean DEFAULT false NOT NULL,
 "first_name" text DEFAULT ''::text NOT NULL,
 "last_name" text DEFAULT ''::text NOT NULL,
 "termination_date" date,
 "deleted_at" timestamp with time zone,
 "deleted_by" uuid,
 "tips_participant" boolean DEFAULT false NOT NULL
);
CREATE TABLE public."incidents" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "casino_id" uuid NOT NULL,
 "incident_date" date NOT NULL,
 "incident_time" time without time zone NOT NULL,
 "cctv_observer" text,
 "manager" text,
 "department" text,
 "employees" text,
 "table_name" text,
 "dealer_name" text,
 "inspector_name" text,
 "violation_type" text,
 "incident" text NOT NULL,
 "outcome" text,
 "points" integer DEFAULT 0 NOT NULL,
 "comments" text,
 "created_by" uuid,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "photo_url" text,
 "business_date" date
);
CREATE TABLE public."incidents_audit" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "incident_id" uuid NOT NULL,
 "casino_id" uuid NOT NULL,
 "edited_by" uuid,
 "edited_at" timestamp with time zone DEFAULT now() NOT NULL,
 "changes" jsonb NOT NULL
);
CREATE TABLE public."pit_rota" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "casino_id" uuid NOT NULL,
 "shift" shift_type NOT NULL,
 "date" date NOT NULL,
 "created_by" uuid NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "employee_id" uuid NOT NULL
);
CREATE TABLE public."player_cards" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "player_id" uuid NOT NULL,
 "card_number" text NOT NULL,
 "card_type" card_type DEFAULT 'manual'::card_type NOT NULL,
 "rfid_uid" text,
 "is_active" boolean DEFAULT true NOT NULL,
 "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
 "issued_by" uuid
);
CREATE TABLE public."players" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "casino_id" uuid NOT NULL,
 "first_name" text NOT NULL,
 "last_name" text NOT NULL,
 "nickname" text DEFAULT ''::text NOT NULL,
 "phone" text DEFAULT ''::text NOT NULL,
 "status" player_status DEFAULT 'active'::player_status NOT NULL,
 "photo_url" text,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
 "player_type" player_type DEFAULT 'table'::player_type NOT NULL,
 "id_number" text DEFAULT ''::text NOT NULL,
 "id_document_url" text,
 "category" player_category DEFAULT 'normal'::player_category NOT NULL,
 "birth_date" date,
 "verification_status" player_verification_status DEFAULT 'unverified'::player_verification_status NOT NULL,
 "verified_at" timestamp with time zone,
 "verified_by" uuid,
 "am_reviewed_at" timestamp with time zone,
 "am_reviewed_by" uuid,
 "locked_at" timestamp with time zone,
 "full_name" text GENERATED ALWAYS AS (TRIM(BOTH FROM ((COALESCE(first_name, ''::text) || ' '::text) || COALESCE(last_name, ''::text)))) STORED,
 "verified_source" text,
 "merged_into_id" uuid,
 "merged_at" timestamp with time zone,
 "merged_by" uuid,
 "is_ace_auto" boolean DEFAULT false NOT NULL
);
CREATE TABLE public."profiles" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "user_id" uuid NOT NULL,
 "casino_id" uuid NOT NULL,
 "display_name" text NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
 "disabled_at" timestamp with time zone,
 "disabled_by" uuid
);
CREATE TABLE public."role_module_defaults" (
 "role" app_role NOT NULL,
 "module_key" text NOT NULL,
 "can_view" boolean DEFAULT false NOT NULL,
 "can_write" boolean DEFAULT false NOT NULL,
 "day_horizon" day_horizon DEFAULT 'today'::day_horizon NOT NULL,
 "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."shift_codes" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "casino_id" uuid NOT NULL,
 "department" text NOT NULL,
 "code" text NOT NULL,
 "start_time" time without time zone,
 "end_time" time without time zone,
 "hours" numeric DEFAULT 0 NOT NULL,
 "color" text,
 "is_working" boolean DEFAULT true NOT NULL,
 "sort_order" integer DEFAULT 0 NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
 "unit" text
);
CREATE TABLE public."staff_rota" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "casino_id" uuid NOT NULL,
 "date" date NOT NULL,
 "shift" text DEFAULT 'D'::text NOT NULL,
 "created_by" uuid NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "employee_id" uuid NOT NULL
);
CREATE TABLE public."staff_warnings" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "casino_id" uuid NOT NULL,
 "employee_id" uuid NOT NULL,
 "business_date" date NOT NULL,
 "kind" text NOT NULL,
 "comment" text DEFAULT ''::text NOT NULL,
 "source_table" text DEFAULT 'dealer_attendance'::text NOT NULL,
 "created_by" uuid,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."user_casino_access" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "user_id" uuid NOT NULL,
 "casino_id" uuid NOT NULL,
 "granted_by" uuid NOT NULL,
 "granted_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."user_roles" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "user_id" uuid NOT NULL,
 "role" app_role NOT NULL
);
ALTER TABLE public."casino_visits" ADD CONSTRAINT "casino_visits_casino_id_player_id_date_key" UNIQUE (casino_id, player_id, date);
ALTER TABLE public."casino_visits" ADD CONSTRAINT "casino_visits_pkey" PRIMARY KEY (id);
ALTER TABLE public."employees" ADD CONSTRAINT "employees_basic_salary_check" CHECK ((basic_salary >= 0));
ALTER TABLE public."employees" ADD CONSTRAINT "employees_payroll_status_check" CHECK ((payroll_status = ANY (ARRAY['active'::text, 'inactive'::text])));
ALTER TABLE public."employees" ADD CONSTRAINT "employees_pkey" PRIMARY KEY (id);
ALTER TABLE public."incidents" ADD CONSTRAINT "incidents_pkey" PRIMARY KEY (id);
ALTER TABLE public."incidents_audit" ADD CONSTRAINT "incidents_audit_pkey" PRIMARY KEY (id);
ALTER TABLE public."pit_rota" ADD CONSTRAINT "pit_rota_casino_employee_date_key" UNIQUE (casino_id, employee_id, date);
ALTER TABLE public."pit_rota" ADD CONSTRAINT "pit_rota_pkey" PRIMARY KEY (id);
ALTER TABLE public."player_cards" ADD CONSTRAINT "card_number_format" CHECK ((card_number ~ '^\d{4,}$'::text));
ALTER TABLE public."player_cards" ADD CONSTRAINT "player_cards_card_number_unique" UNIQUE (card_number);
ALTER TABLE public."player_cards" ADD CONSTRAINT "player_cards_pkey" PRIMARY KEY (id);
ALTER TABLE public."player_cards" ADD CONSTRAINT "player_cards_rfid_uid_key" UNIQUE (rfid_uid);
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_user_id_key" UNIQUE (user_id);
ALTER TABLE public."shift_codes" ADD CONSTRAINT "shift_codes_department_check" CHECK ((department = ANY (ARRAY['pit'::text, 'floor'::text, 'security'::text, 'office'::text, 'management'::text])));
ALTER TABLE public."shift_codes" ADD CONSTRAINT "shift_codes_pkey" PRIMARY KEY (id);
ALTER TABLE public."staff_rota" ADD CONSTRAINT "staff_rota_casino_employee_date_key" UNIQUE (casino_id, employee_id, date);
ALTER TABLE public."staff_rota" ADD CONSTRAINT "staff_rota_pkey" PRIMARY KEY (id);
ALTER TABLE public."staff_warnings" ADD CONSTRAINT "staff_warnings_casino_id_employee_id_business_date_key" UNIQUE (casino_id, employee_id, business_date);
ALTER TABLE public."staff_warnings" ADD CONSTRAINT "staff_warnings_kind_check" CHECK ((kind = ANY (ARRAY['absent'::text, 'suspend'::text, 'sick'::text, 'late'::text])));
ALTER TABLE public."staff_warnings" ADD CONSTRAINT "staff_warnings_pkey" PRIMARY KEY (id);
ALTER TABLE public."user_casino_access" ADD CONSTRAINT "user_casino_access_pkey" PRIMARY KEY (id);
ALTER TABLE public."user_casino_access" ADD CONSTRAINT "user_casino_access_user_id_casino_id_key" UNIQUE (user_id, casino_id);
ALTER TABLE public."user_roles" ADD CONSTRAINT "user_roles_pkey" PRIMARY KEY (id);
ALTER TABLE public."user_roles" ADD CONSTRAINT "user_roles_user_id_role_key" UNIQUE (user_id, role);
ALTER TABLE public."casinos" ADD CONSTRAINT "casinos_code_key" UNIQUE (code);
ALTER TABLE public."casinos" ADD CONSTRAINT "casinos_pkey" PRIMARY KEY (id);
ALTER TABLE public."casinos" ADD CONSTRAINT "casinos_slug_key" UNIQUE (slug);
ALTER TABLE public."players" ADD CONSTRAINT "players_pkey" PRIMARY KEY (id);
ALTER TABLE public."players" ADD CONSTRAINT "players_verified_source_check" CHECK (((verified_source IS NULL) OR (verified_source = ANY (ARRAY['reception'::text, 'club_app'::text, 'am_trusted'::text]))));
ALTER TABLE public."role_module_defaults" ADD CONSTRAINT "role_module_defaults_pkey" PRIMARY KEY (role, module_key);
ALTER TABLE public."casino_visits" ADD CONSTRAINT "casino_visits_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id);
ALTER TABLE public."casino_visits" ADD CONSTRAINT "casino_visits_checked_in_by_fkey" FOREIGN KEY (checked_in_by) REFERENCES auth.users(id);
ALTER TABLE public."casino_visits" ADD CONSTRAINT "casino_visits_player_id_fkey" FOREIGN KEY (player_id) REFERENCES players(id);
ALTER TABLE public."employees" ADD CONSTRAINT "employees_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id) ON DELETE RESTRICT;
ALTER TABLE public."employees" ADD CONSTRAINT "employees_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id);
ALTER TABLE public."incidents" ADD CONSTRAINT "incidents_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id) ON DELETE CASCADE;
ALTER TABLE public."incidents" ADD CONSTRAINT "incidents_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id);
ALTER TABLE public."incidents_audit" ADD CONSTRAINT "incidents_audit_incident_id_fkey" FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE;
ALTER TABLE public."pit_rota" ADD CONSTRAINT "pit_rota_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id);
ALTER TABLE public."pit_rota" ADD CONSTRAINT "pit_rota_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id);
ALTER TABLE public."pit_rota" ADD CONSTRAINT "pit_rota_employee_id_fkey" FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE RESTRICT;
ALTER TABLE public."player_cards" ADD CONSTRAINT "player_cards_issued_by_fkey" FOREIGN KEY (issued_by) REFERENCES auth.users(id);
ALTER TABLE public."player_cards" ADD CONSTRAINT "player_cards_player_id_fkey" FOREIGN KEY (player_id) REFERENCES players(id);
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id);
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public."shift_codes" ADD CONSTRAINT "shift_codes_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id) ON DELETE CASCADE;
ALTER TABLE public."staff_rota" ADD CONSTRAINT "staff_rota_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id);
ALTER TABLE public."staff_rota" ADD CONSTRAINT "staff_rota_employee_id_fkey" FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE RESTRICT;
ALTER TABLE public."staff_warnings" ADD CONSTRAINT "staff_warnings_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id);
ALTER TABLE public."staff_warnings" ADD CONSTRAINT "staff_warnings_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id);
ALTER TABLE public."staff_warnings" ADD CONSTRAINT "staff_warnings_employee_id_fkey" FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE RESTRICT;
ALTER TABLE public."user_casino_access" ADD CONSTRAINT "user_casino_access_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id) ON DELETE CASCADE;
ALTER TABLE public."user_casino_access" ADD CONSTRAINT "user_casino_access_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public."user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public."players" ADD CONSTRAINT "players_casino_id_fkey" FOREIGN KEY (casino_id) REFERENCES casinos(id);
ALTER TABLE public."players" ADD CONSTRAINT "players_merged_into_id_fkey" FOREIGN KEY (merged_into_id) REFERENCES players(id);
ALTER TABLE public."casino_visits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."casinos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."employees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."incidents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."incidents_audit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pit_rota" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."player_cards" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."players" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."role_module_defaults" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."shift_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_rota" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_warnings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_casino_access" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_roles" ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.employee_unit_key(_department text,_position text,_is_pit_boss boolean) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN _department='Pit' THEN CASE WHEN coalesce(_is_pit_boss,false) OR _position IN ('Pit Boss','Trainer') THEN 'pit_bosses' ELSE 'dealers' END
 WHEN _department='Security' THEN 'security'
 WHEN _department='Office' THEN CASE WHEN _position='HR' THEN 'hr' ELSE 'it' END
 WHEN _department='Floor' THEN CASE _position WHEN 'Cashier' THEN 'cashier' WHEN 'Bartender' THEN 'bartender' WHEN 'Receptionist' THEN 'reception' ELSE 'cleaner' END ELSE NULL END $$;
CREATE SCHEMA test;
CREATE FUNCTION test.id(s text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT md5(s)::uuid$$;
CREATE FUNCTION test.ok(b boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$BEGIN IF b IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',msg; END IF; RAISE NOTICE 'PASS: %',msg; END$$;
CREATE FUNCTION test.denied(q text,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  RAISE NOTICE 'PASS: % (rejected: %)',msg,SQLERRM; RETURN;
 END;
 RAISE EXCEPTION 'FAIL: % accepted',msg;
END$$;
GRANT USAGE ON SCHEMA test TO authenticated,anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA test TO authenticated,anon;


CREATE OR REPLACE FUNCTION auth.uid()
 RETURNS uuid
 LANGUAGE sql
 STABLE
AS $function$
  select
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$function$
;

CREATE OR REPLACE FUNCTION public.employee_unit_key(_department text, _position text, _is_pit_boss boolean)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN _department = 'Pit' THEN CASE WHEN coalesce(_is_pit_boss,false) OR _position IN ('Pit Boss','Trainer') THEN 'pit_bosses' ELSE 'dealers' END
    WHEN _department = 'Security' THEN 'security'
    WHEN _department = 'Office' THEN CASE WHEN _position = 'HR' THEN 'hr' ELSE 'it' END
    WHEN _department = 'Floor' THEN CASE _position
        WHEN 'Cashier' THEN 'cashier' WHEN 'Head Cashier' THEN 'cashier'
        WHEN 'Bartender' THEN 'bartender' WHEN 'Supervisor' THEN 'bartender'
        WHEN 'Housekeeper' THEN 'cleaner'
        WHEN 'Attendant' THEN 'hostess' WHEN 'Hostess' THEN 'hostess'
        WHEN 'Receptionist' THEN 'reception'
        ELSE 'cleaner' END
    ELSE NULL END
$function$
;
