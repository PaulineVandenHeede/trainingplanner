# QA: onboarding + create-plan (2026-03-04)

Test accounts:
- `liverton.lola@gmail.com`
- `vandenheede.pauline2@gmail.com` (+ Strava)

Shared test password used for signup: `TrainPal#2026Test!`

## Pre-check
- Live site login UI loads at `/home` (Sign in / Create account).
- Supabase `auth.users`: **neither email exists yet** → full signup + onboarding required.

## Progress
### liverton.lola@gmail.com
- [x] Signup + email confirm
- [x] Onboarding step 1 — name `Lola Liverton`, units metric
- [x] Onboarding step 2 — Sofico Gent Marathon 42.2km / 30km/week / intermediate / 5 run days / strength yes / bodyweight
- [x] Plan created → home Week 1 of 16 · Base, 107 days to event
- [x] DB: username, metric, event, weekly_km=30, run_days=5, include_strength, 16 weeks
- [x] `/create-plan` as returning user — form opens (Create plan eyebrow, Cancel, no Skip/Back-to-connect)
- [x] Create second plan — verified locally: Gent kept `active=false`, Ironman Belgium became live (Week 1 of 32 · Rebuild, 275 days)

### vandenheede.pauline2@gmail.com
- [x] Signup + email confirm
- [x] Strava OAuth with `training-friends` → Connected + sync (363 activities)
- [x] Step 1 continue after profile-save fix override → name `Pauline Vandenheede`, metric
- [x] Step 2: weekly volume prefilled **23.4 km** from Strava; Ironman Belgium Knokke-Heist triathlon
- [x] Plan created → home Week 1 of 32 · Rebuild, 275 days to race; activities “up to 3 Dec”

## Issues log
1. **Minor UX (signup lead copy):** Create account tab still says "Sign in to open your plan."
2. **Tab switch clears success note** after signup.
3. **Possible autofill flicker** between emails while filling password.
4. **Units hint says "location" but uses browser locale region** (`en-US` → imperial) even when timezone is `Europe/Brussels`. Misleading copy; wrong default for EU users with en-US browser language.
5. **CRITICAL — create-plan cannot replace existing plan:** ~~`plans_user_id_key`~~ **Fixed:** migration `20261204_plans_multi_active` (applied) + `saveGeneratedPlan` deactivates the current plan then inserts a new `active` row. Prior plans are kept; only one is active. Agenda “create plan for event” uses the same deactivate path. Client publish still required for live SPA.
6. **Fitness run-days copy says "For a 10K"** on a General fitness plan (because fitness maps to preset `10k` internally). Copy feels wrong for fitness goal.
7. **Observed once:** selected public event disappeared after weekly-volume interaction during automation (may be race from parallel actions / clear). Re-selected and filled via sequential CDP without loss — needs human recheck.
8. **Hidden leftover search results** can remain in DOM/a11y after picking an event.
9. **CRITICAL — Coach chat rail stays open on login + onboarding:** **Fixed in repo:** `syncCoachChatUi()` on `resetApp`, login/auth loading/password-reset, and setup shell; rail only when `hasPlan()` + home/plan/activities.
10. **CRITICAL — Setup step 1 wiped by `enterApp` → `loadOrCreatePlan` → `renderOnboarding`:** **Fixed in repo:** `loadOrCreatePlan` skips remount when setup UI exists; `stashSetupIdentityDraft` keeps name+units across Strava OAuth; Strava return prefers `paintSetupConnect` over full remount.
11. **Production Strava passcode:** live secret is `training-friends` (code fallback `tri-friends-70.3` rejected).
12. **CRITICAL — profiles upsert broken after account-deletion grants:** `revoke insert/update` + column grants; plain insert/update work, but `.upsert()` fails with `permission denied for table profiles` (PostgREST ON CONFLICT needs table-level UPDATE). Blocked Continue until insert override / client fix. **Fixed in repo:** `saveProfilePrefs` insert-or-update in `app.js` (needs deploy). DB column grants re-applied via `20261204_fix_profiles_column_grants`.
13. **Strava sync UX:** Step 2 briefly kept “Syncing activities…” while weekly volume already showed 23.4; later correctly “Prefilling 23.4 km/week from your synced activities.”

