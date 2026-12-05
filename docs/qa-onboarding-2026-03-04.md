# QA: onboarding + create-plan (2026-03-04)

Test accounts (emails only — passwords stay in gitignored `secrets/test-accounts.local.md`):
- `liverton.lola@gmail.com`
- `vandenheede.pauline2@gmail.com` (+ Strava)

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

## Evening retest — v4 testing bugs (`feature/v4-testing-bugs`)

Passwords: use gitignored `secrets/test-accounts.local.md` only — **never paste them into this file or git**.
Accounts: `liverton.lola@gmail.com` (primary walkthrough); `vandenheede.pauline2@gmail.com` for Strava if needed.
Product brainstorm (not a test gate): `docs/brainstorm-plan-types-v4.md`.

### Prep
- [ ] Publish SPA with `feature/v4-testing-bugs` so live UI matches this branch
- [x] Owner deploy: `admin` edge — **done**
- [x] DB: Half marathon naming migration applied (`Sofico Gent Half Marathon`)
- [ ] Optional: `npx supabase functions deploy strava-sync --project-ref nwdxrkowrfkzilxlnhrl`

---

### 1. Login — Enter submits, Tab email → password
**Steps:** Sign out. Open `/home`. Click into email, press Tab, then type password and press Enter (do not click Sign in).
**Expect:** Tab moves focus from email → password. Enter signs in and lands on Home (not blank `/`).

### 2. Appearance toggle (light / dark / system)
**Steps:** Open Profile → Settings (or `/settings`). Under Appearance, tap System, then Light, then Dark.
**Expect:** Theme flips immediately; choice persists after refresh. Light mode is not washed-out/unreadable.

### 3. Admin menu hidden for non-admins
**Steps:** As Lola (non-admin), open the main menu / nav.
**Expect:** **Admin** is not shown. (Admin users still see it.)

### 4. Create plan — goal toggle + fitness dropdown + 0 km days
**Steps:**
1. Open Create plan. Confirm goal choices **A race / A time goal / General fitness** use the same home-zone toggle style as Today/Week and Events tabs.
2. Choose **General fitness**. Confirm activity type is a **dropdown** (includes run, triathlon, **duathlon**, **aquathlon**, etc.).
3. Leave weekly volume empty (or `0`). Do not manually change experience.
4. Look at run-day choices.
**Expect:** Experience defaults to **Beginner**. Day options include **1 / 2 / 3** with 1 (or 2) recommended — not a hard jump to “3 days recommended” only. Duathlon/aquathlon still listed.

### 5. Walk–jog / Start to Run chips in light mode
**Steps:** Set Appearance → Light. Create or open a **Start to Run** plan so a Walk–jog / Start to Run chip appears on Home or Plan.
**Expect:** Chip text is clearly readable (not white-on-light / washed out).

### 6. Cancel create-plan from `/plan` — no `/home` flash
**Steps:** With an existing plan, go to `/plan` → Create plan (or New plan) → Cancel.
**Expect:** URL stays **`/plan`** (or returns there). No flash to `/home` then back.

### 7. Remove plan — friendly copy + optional event delete
**Steps:** On a plan (ideally Start to Run so there is a linked finish event), tap Remove plan. Read the first confirm, then the second if offered.
**Expect:** First message works for **all plan types** (no “goal race” wording for Start to Run). It explains the calendar event stays but is **not** marked as goal. Second prompt asks whether to also delete the linked agenda event; Keep vs Remove both work. Agenda matches the choice.

### 8. First week blank past days + load graph scale
**Steps:** Create a plan on a **Saturday** (or set machine date to Sat if needed). Open Plan overview and the load/volume chart.
**Expect:** Mon–Fri of week 1 are empty/rest (no fake sessions before the start day). Chart Y-axis scales to the actual bar peak (e.g. ~5), **not** a fixed ~50 axis with tiny bars.

### 9. Browse calendar — Add + effort popup
**Steps:** Events → Browse calendar. Find an event. Tap a distance pill that shows **Add** (not only the bare label).
**Expect:** Event is added; UI switches to **My agenda** (or shows follow-up) with the **How hard…** effort form (no masterdata disclaimer dump). Cancel/Save work.

### 10. My agenda — Create plan / switch primary
**Steps:** On an agenda event that is not already the goal, use **Create your training plan** (or **Switch primary** if a plan exists). Confirm if prompted.
**Expect:** Create-plan opens prefilled for that event. With an existing plan, confirm → old plan removed/replaced and new plan starts; other agenda races stay as supporting.

### 11. Event naming — Half marathon (not “Marathon Half”)
**Steps:** Search / browse for Gent and Baloise Antwerp distances.
**Expect:** **Sofico Gent Half Marathon** (not “…Marathon Half”). Distance pills use friendly labels (**Half marathon**, **10 Miles**, **5K**, …). Baloise Antwerp 1 / 5 / 10 Miles still present; no stray Water extra.

### 12. Event open / edit UX (sanity)
**Steps:** Open an event detail. Edit a **private** event. Edit a **public/catalog** event.
**Expect:** Detail actions are **Calendar / Edit / Remove** only. Private edit is one step with full fields and **Cancel + Save** (no Back). Public/catalog edit is effort (+ note) only — Cancel + Save.

### 13. Strava prefill (optional / Pauline2)
**Steps:** Connect or re-sync Strava on create-plan if `strava-sync` is deployed.
**Expect:** Last ~4 weeks sync first; weekly volume prefills; Continue stays usable while deeper history syncs.

### Retest notes (5 Dec evening — Lola feedback)
- [x] 1 Login Enter/Tab — OK
- [x] 2 Theme — OK; extras: install eyebrow not “On your phone”; profile avatar colour stays on open
- [ ] 3 Admin hidden for Lola — fixed (`showAppChrome` no longer unhides Admin)
- [ ] 4.2 Sport label + time-goal sport dropdown; STR hides weekly volume; fitness walk/run option
- [ ] 6 Cancel create from `/plan` — paint return page under dialog, navigate before close (no Home flash)
- [x] 7 Remove plan — OK; event follow-up Yes/No
- [ ] 9 Effort as popup (stay on calendar); Cancel deletes just-added event
- [ ] 10 Agenda create-plan: createOnly, return to events, no Skip; empty seed no longer wipes week grid
- [ ] 11 Multi-distance one entry → distance popup → effort
- [ ] 12 Edit event as popup (no /events navigation)
- [ ] 13 Strava — wait

### Sign-off
- [ ] All v4 items 1–12 pass on published SPA
- [ ] No passwords or secrets written into this doc during the run

