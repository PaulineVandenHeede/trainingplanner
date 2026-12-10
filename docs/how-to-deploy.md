# How to deploy (Supabase)

Project: **Training Plans** (`nwdxrkowrfkzilxlnhrl`).

## One-time on this Mac

```bash
npx supabase login
npx supabase link --project-ref nwdxrkowrfkzilxlnhrl
```

The CLI stores the access token in the macOS Keychain (not in git). Re-run `login` if deploys start failing with “Access token not provided”.

## Edge functions

From the repo root (or a worktree):

```bash
npx supabase functions deploy <name> --yes
# or several:
npx supabase functions deploy admin coach garmin-sync --yes
```

If the project is not linked, add `--remote=nwdxrkowrfkzilxlnhrl`.

Deploy the full source under `supabase/functions/<name>/` only — never truncated stubs.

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
