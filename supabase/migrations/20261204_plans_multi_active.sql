-- Allow multiple plans per user over time (e.g. marathon then Ironman).
-- Exactly one plan may be active at a time; create-plan activates the new one.

alter table public.plans
  add column if not exists active boolean not null default true;

comment on column public.plans.active is
  'When true, this is the plan Home/Plan/Coach use. Creating a new plan deactivates the previous one.';

-- Drop the old one-plan-per-user uniqueness (constraint and/or unique index).
alter table public.plans drop constraint if exists plans_user_id_key;
drop index if exists plans_user_id_key;

-- Existing rows are already unique per user; mark them active.
update public.plans set active = true where active is distinct from true;

create unique index if not exists plans_one_active_per_user
  on public.plans (user_id)
  where active;

create index if not exists plans_user_id_created_at_idx
  on public.plans (user_id, created_at desc);
