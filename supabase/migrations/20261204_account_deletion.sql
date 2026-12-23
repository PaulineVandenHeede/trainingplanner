-- Soft-delete account flow: schedule deletion, remind at 7 days, purge after 30 days.
-- Login during the grace period clears these columns (cancel).

alter table public.profiles
  add column if not exists deletion_requested_at timestamptz,
  add column if not exists deletion_scheduled_for timestamptz,
  add column if not exists deletion_reminder_sent_at timestamptz;

comment on column public.profiles.deletion_requested_at is
  'When the user requested account deletion. Null = not pending.';
comment on column public.profiles.deletion_scheduled_for is
  'Hard-delete after this timestamp if the user does not sign in again.';
comment on column public.profiles.deletion_reminder_sent_at is
  'When the 7-day warning email was sent.';

create index if not exists profiles_deletion_scheduled_idx
  on public.profiles (deletion_scheduled_for)
  where deletion_scheduled_for is not null;

-- Clients may update prefs only; deletion columns are service-role / edge-function managed.
revoke update on table public.profiles from authenticated;
grant update (username, units, language, updated_at) on table public.profiles to authenticated;

revoke insert on table public.profiles from authenticated;
grant insert (user_id, username, units, language, updated_at) on table public.profiles to authenticated;

-- Hosted setup (already applied on Training Plans):
--   create extension pg_cron / pg_net
--   vault secrets: project_url, account_deletion_cron_secret
--   cron job account-deletion-daily @ 06:15 UTC → POST /functions/v1/account-deletion
-- Edge Function secrets required:
--   ACCOUNT_DELETION_CRON_SECRET (same value as vault account_deletion_cron_secret)
--   RESEND_API_KEY (+ optional RESEND_FROM) for request + 7-day reminder emails
