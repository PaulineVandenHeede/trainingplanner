# How to deploy (Supabase)

Project: **Training Plans** (`nwdxrkowrfkzilxlnhrl`).

## One-time on this Mac

```bash
npx supabase login
npx supabase link --project-ref nwdxrkowrfkzilxlnhrl
```

The CLI stores the access token in the macOS Keychain (not in git). Re-run `login` if deploys start failing with “Access token not provided”.

## Edge functions

From the repo root (or a worktree). The website files are in `web/`; Supabase sources stay in `supabase/`.

```bash
npx supabase functions deploy <name> --yes
# or several:
npx supabase functions deploy admin coach garmin-sync --yes
```

If the project is not linked, add `--remote=nwdxrkowrfkzilxlnhrl`.

Deploy the full source under `supabase/functions/<name>/` only — never truncated stubs.

## Admin access (secure allowlist)

Admin UIDs are **not** hardcoded in git. An account is admin if either:

1. **Secret allowlist** — edge function secret `ADMIN_USER_IDS` = comma-separated Auth user UUIDs, and/or
2. **`app_metadata`** — `role: "admin"` or `admin: true` on the Auth user (service role / Auth Admin API only; never `user_metadata`)

Set secrets (Dashboard → Edge Functions → Secrets, or CLI):

```bash
npx supabase secrets set ADMIN_USER_IDS="<uuid1>,<uuid2>" --project-ref nwdxrkowrfkzilxlnhrl
# optional: require MFA (aal2) for privileged admin actions
npx supabase secrets set ADMIN_REQUIRE_MFA=true --project-ref nwdxrkowrfkzilxlnhrl
```

Grant via `app_metadata` (SQL editor / service role — replace the UUID):

```sql
-- Auth Admin API preferred; SQL example for hosted projects with access to auth schema:
update auth.users
set raw_app_meta_data =
  coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
where id = '<admin-user-uuid>';
```

Or with the Management/Auth Admin API: `updateUserById(id, { app_metadata: { role: "admin" } })`.

**Before deploying** admin/coach/garmin-sync after removing hardcoded UIDs: set `ADMIN_USER_IDS` and/or `app_metadata` first, or you will lock yourself out of Admin.

**MFA:** enable multi-factor for admin accounts in Supabase Auth. When `ADMIN_REQUIRE_MFA=true`, privileged admin actions need an `aal2` session (complete MFA, then sign in again). The `session` probe still returns `admin: true` without MFA so the Admin link can show the prompt.

Redeploy after changing secrets:

```bash
npx supabase functions deploy admin coach garmin-sync --yes
```

## SQL migrations

Prefer applying a single file when that is all you need:

```bash
npx supabase db query --remote=nwdxrkowrfkzilxlnhrl -f supabase/migrations/<file>.sql --yes
```

Or paste the file into the Supabase SQL editor. Avoid blind `db push` unless you intend to apply every pending migration.

## Who deploys

By default the project owner publishes edge functions. Agents edit sources and name which function needs a publish unless the owner explicitly asks them to deploy a live change.

## Cursor MCP (optional)

Local Cursor can use `@supabase/mcp-server-supabase` scoped to this project. Config lives in `~/.cursor/mcp.json` and reads the CLI token from Keychain via a local wrapper — never put tokens in the repo. Enable the server in Cursor Settings → MCP and restart Cursor if tools do not appear.
