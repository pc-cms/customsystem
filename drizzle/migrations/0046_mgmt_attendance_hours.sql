alter table public.management_attendance drop constraint if exists management_attendance_value_check;
alter table public.management_attendance add constraint management_attendance_value_check
  check (value ~ '^(A|L|S|[0-9]{1,2}(\.[0-9]{1,2})?)$');