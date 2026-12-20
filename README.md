# Training Pal

AI-driven training companion for run, swim, bike, and triathlon (including 70.3).

Static SPA + Supabase Auth, Postgres, and Edge Functions. Live site: [health.paulinevandenheede.com](https://health.paulinevandenheede.com).

The website lives in [`web/`](web/). The iPhone app lives in [`ios/`](ios/README.md). It is a separate SwiftUI client on the same Supabase project. Open `ios/TrainingPal.xcodeproj` on a Mac with Xcode. Privacy: [web/privacy.html](web/privacy.html).

## Local

```bash
cd web
node server.js
```

Copy `web/config.example.js` to `web/config.js` if you need a different Supabase project. `web/config.js` only holds the public URL + anon/publishable key.

After editing `web/index.html`, keep the GitHub Pages SPA entrypoints in sync:

```bash
node web/sync-spa-routes.js
```

## GitHub Pages

The live site is the `web/` folder. Custom domain: `web/CNAME` (`health.paulinevandenheede.com`). A copy of `CNAME` and `.nojekyll` also sits at the repo root so a branch-root Pages build still sees the custom domain.

Publish `web/` with GitHub Actions (`.github/workflows/pages.yml`) once Pages is set to **GitHub Actions**. Until that setting is switched, Pages still publishes the branch root, which is why the root `CNAME` stays in place. Do not point Pages at `/docs`: that folder holds project notes, not the site.

## Edge functions

| Function | Role |
|----------|------|
| `garmin-sync` | Personal API key → activities, gear, wellness, metrics (+ admin_sync) |
| `strava-sync` | OAuth connect/sync (invite passcode gated) |
| `strava-webhook` | Activity push + deauth |
| `coach` | Plan review, progress report, week feedback, week adaptations (Cursor Agents API) |
| `admin` | Operator dashboard API (usage, sync health, Strava/Garmin full sync) |

Deploy from `supabase/functions/<name>/index.ts` (full source only — never truncated stubs). **Owner deploys edge functions manually** — agents must not run `supabase functions deploy` or MCP deploy; they only edit sources and name which function needs publishing. Step-by-step: [docs/how-to-deploy.md](docs/how-to-deploy.md).

## Notes

- Garmin Personal API and Strava passcode keep this a small private group product.
- Coach uses wellness/recovery to warn when load looks too heavy; it prefers easing paces over gutting race-reachable volume.
- Missed-week / mid-week rescue / niggle adaptations are proposed as pending changes the athlete accepts — not silent plan rewrites.
