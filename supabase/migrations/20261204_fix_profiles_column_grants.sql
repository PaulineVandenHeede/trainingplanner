-- Restore column-level write grants required for client upserts (prefs only).
-- 20261204_account_deletion revoked table-level INSERT/UPDATE; column grants must exist
-- for PostgREST upsert (INSERT ... ON CONFLICT DO UPDATE).

revoke insert, update on table public.profiles from authenticated;
grant insert (user_id, username, units, language, updated_at) on table public.profiles to authenticated;
grant update (username, units, language, updated_at) on table public.profiles to authenticated;
-- Keep deletion_* columns service-role only (no client grants).
