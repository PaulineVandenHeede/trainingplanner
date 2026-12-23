-- Start to Run uses 1 run day; previous check required 2–6.
alter table public.plans drop constraint if exists plans_run_days_check;
alter table public.plans
  add constraint plans_run_days_check
  check (run_days is null or (run_days >= 1 and run_days <= 6));
