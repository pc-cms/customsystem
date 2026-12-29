-- Preserve the last complete live sample across clients. Never infer an outage from a real zero.
-- The BEFORE UPDATE trigger only applies to the existing live row, never a closed-day import.
create function public.cms_keep_ace_sample() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if old.period_id=0 and new.period_id=0 and old.casino_id is not distinct from new.casino_id
   and old.location_code=new.location_code and old.win_cashdesk is not null and old.received_at is not null
   and (new.win_cashdesk is null or new.received_at is null or new.received_at<old.received_at
     or (new.active_credits is null and old.active_credits is not null)
     or (new.cashless_money_difference is null and old.cashless_money_difference is not null))
 then return null; end if;
 return new;
end $$;
--> statement-breakpoint
create trigger cms_keep_ace_sample before update on public.ace_finance_snapshots for each row execute function public.cms_keep_ace_sample();
