-- Admin audit log for operator actions (sync, delete, view-as, event approval).
-- Service role writes from the admin edge function; no client grants.

create table if not exists public.admin_audit_log (
  id bigserial primary key,
  actor_id uuid not null,
  action text not null,
  target_user_id uuid null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_at_idx
  on public.admin_audit_log (created_at desc);

create index if not exists admin_audit_log_actor_id_idx
  on public.admin_audit_log (actor_id);

create index if not exists admin_audit_log_target_user_id_idx
  on public.admin_audit_log (target_user_id);

alter table public.admin_audit_log enable row level security;
alter table public.admin_audit_log force row level security;

-- No authenticated/anon access — edge function uses service role only.
revoke all on table public.admin_audit_log from anon;
revoke all on table public.admin_audit_log from authenticated;

comment on table public.admin_audit_log is
  'Append-only admin operator audit trail. Written by admin edge function with service role.';
