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

### 3. Account menu for non-admins
**Steps:** As Lola (non-admin), open the account (avatar) menu — with **and** without an active plan.
**Expect:** **Overview**, **Connections**, and **Settings** are always visible. **Admin** is not shown. (Admin users still see Admin.)

### 4. Create plan — goal toggle + fitness dropdown + 0 km days
**Steps:**
1. Open Create plan. Confirm goal choices **A race / A time goal / General fitness** use the same home-zone toggle style as Today/Week and Events tabs.
2. Choose **General fitness**. Confirm activity type is a **dropdown** (includes run, triathlon, **duathlon**, **aquathlon**, etc.). Sport appears **once** as the fieldset legend (not also on the select).
3. Leave weekly volume empty (or `0`). Do not manually change experience.
4. Look at run-day choices and the week overview.
**Expect:** Experience defaults to **Beginner**. Day options include **1 / 2 / 3** with 1 (or 2) recommended for near-zero volume. Duathlon/aquathlon still listed. No false “need ~3 days” pressure warn when 1 day is intentionally selected.

### 4b. Recommended days prefill the week grid
**Steps:** Create plan for a race (or fitness with enough weekly volume) so the UI shows **3 days recommended** (or another N).
**Expect:** The week overview already has **those N run days** marked — not a single lonely day when the recommendation is 3+.

### 5. Walk–jog / Start to Run chips in light mode
**Steps:** Set Appearance → Light. Create or open a **Start to Run** plan so a Walk–jog / Start to Run chip appears on Home or Plan.
**Expect:** Chip text is clearly readable (not white-on-light / washed out).

### 6. Cancel create-plan from `/plan` — no `/home` flash
**Steps:** With an existing plan, go to `/plan` → Create plan (or New plan) → Cancel.
**Expect:** URL stays **`/plan`** (or returns there). No flash to `/home` then back. Same for Cancel from Events / agenda create-plan → back to **events**, not setup step 1, and no **Skip for now**.

### 7. Remove plan — friendly copy + optional event delete
**Steps:** On a plan (ideally Start to Run so there is a linked finish event), tap Remove plan. Read the first confirm, then the second if offered.
**Expect:** In-app confirms only (no browser `confirm`). First message works for **all plan types**. Second prompt is **Yes / No** for also deleting the linked agenda event.

### 7b. Remove goal event from agenda
**Steps:** On My agenda, remove the event that is the current plan’s goal.
**Expect:** In-app popup asks to remove the **plan and event**. **Yes** removes both. **No** keeps both (you cannot remove the goal event alone).

### 8. First week blank past days + load graph scale
**Steps:** Create a plan on a **Saturday** (or set machine date to Sat if needed). Open Plan overview and the load/volume chart.
**Expect:** Mon–Fri of week 1 are empty/rest (no fake sessions before the start day). Chart Y-axis scales to the actual bar peak (e.g. ~5), **not** a fixed ~50 axis with tiny bars.

### 9. Browse calendar — multi-distance + effort sheet
**Steps:** Events → Browse calendar. Find **Baloise Antwerp Park Miles** (and other multi-distance events). Tap **Add**.
**Expect:** One catalog entry with distance chips. Add → **distance popup** → **effort sheet** opens immediately (same chrome as day-dialog). Cancel undoes the add **quietly** (no “removed from agenda” toast).

### 9b. New plan starts tomorrow
**Steps:** Create a plan in the evening (after ~18:00). Open week 1.
**Expect:** **Today** has no training session — first session is **tomorrow** or later.

### 10. My agenda — Create plan / switch primary
**Steps:** On an agenda event that is not already the goal, use **Create your training plan** (or **Switch primary** if a plan exists). Confirm if prompted, then **Cancel** the create dialog without saving.
**Expect:** Create-plan opens prefilled (createOnly, no Skip). Cancel returns to events. **Old plan is still active** after cancelling switch-primary. Completing create replaces the old plan; other agenda races stay as supporting. Week grid is seeded when recommended days are shown.

### 10b. Own-risk checkbox
**Steps:** On create-plan, tap near / on **I understand…** without tapping Create.
**Expect:** Only the checkbox toggles — plan is **not** created.

### 11. Event naming — Half marathon (not “Marathon Half”)
**Steps:** Search / browse for Gent and Baloise Antwerp distances.
**Expect:** **Sofico Gent Half Marathon** (not “…Marathon Half”). Distance pills use friendly labels (**Half marathon**, **10 Miles**, **5K**, …). Multi-distance events are one entry (Park Miles 5/10/20K together; Baloise Antwerp 1/5/10 Miles together).

### 12. Event open / edit UX (sanity)
**Steps:** Open an event detail. Edit a **private** event. Edit a **public/catalog** event.
**Expect:** Detail actions are **Calendar / Edit / Remove** only. Edit opens an **in-app sheet** matching day-dialog chrome (not a bare confirm dump). Private: full fields + Cancel/Save. Public/catalog: effort (+ note) only.

### 13. Strava prefill (optional / Pauline2)
**Steps:** Connect or re-sync Strava on create-plan if `strava-sync` is deployed.
**Expect:** Last ~4 weeks sync first; weekly volume prefills; Continue stays usable while deeper history syncs.

### Retest checklist (5 Dec evening — include new fixes)
- [ ] **3** Account menu: Overview + Connections + Settings; Admin hidden for Lola (with and without a plan)
- [ ] **4.2** One Sport legend; 0 km fitness offers 1–3 days without false pressure warn
- [ ] **4b** When UI says N days recommended, week grid already has N days marked
- [ ] **6** Cancel create from `/plan` or events → back to that page (not `/home` / setup step 1)
- [ ] **7** Remove plan: in-app Yes/No for linked event
- [ ] **7b** Remove goal event: Yes = plan+event gone; No = keep both
- [ ] **9** Multi-distance one entry → distance → effort sheet; cancel silent
- [ ] **9b** New plan blanks today (first session tomorrow+)
- [ ] **10** Switch-primary cancel keeps old plan; agenda create seeds week grid
- [ ] **10b** Own-risk click does not create the plan
- [ ] **11** Naming + multi-distance grouping
- [ ] **12** Edit/effort sheets match app chrome
- [ ] **13** Strava — wait

### Sign-off
- [ ] All v4 items above pass on published SPA
- [ ] No passwords or secrets written into this doc during the run

