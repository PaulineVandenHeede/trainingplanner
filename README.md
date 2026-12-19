# Training Pal

AI-driven training companion for run, swim, bike, and triathlon (including 70.3).

Static SPA + Supabase Auth, Postgres, and Edge Functions. Live site: [health.paulinevandenheede.com](https://health.paulinevandenheede.com).

The iPhone app lives in [`ios/`](ios/README.md). It is a separate SwiftUI client on the same Supabase project. Open `ios/TrainingPal.xcodeproj` on a Mac with Xcode. Privacy: [privacy.html](privacy.html).

## Local

```bash
node server.js
```

Copy `config.example.js` to `config.js` if you need a different Supabase project. `config.js` only holds the public URL + anon/publishable key.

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
