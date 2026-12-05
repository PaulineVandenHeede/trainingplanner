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
Local: hard-refresh `http://localhost:8000` (or publish SPA) before each pass.

### Prep
- [ ] Publish SPA with `feature/v4-testing-bugs` so live UI matches this branch (or hard-refresh local)
- [x] Owner deploy: `admin` edge — **done**
- [x] DB: Half marathon naming migration applied (`Sofico Gent Half Marathon`)
- [ ] Optional: `npx supabase functions deploy strava-sync --project-ref nwdxrkowrfkzilxlnhrl`

### Lola feedback log (5 Dec evening — Europe/Brussels)
Use this as the source of “what still needs a pass”. Status = last human note; code may have landed since.

| # | What Lola reported | Last status |
|---|--------------------|-------------|
| 1 | Login Enter / Tab | OK |
| 2 | Theme OK; Settings install eyebrow said “On your phone”; avatar lost colour when menu open (light) | Partial — recheck extras |
| 3 | Admin visible for Lola → then only Overview left (Settings/Connections gone) | Needs retest |
| 4.2 | Sport labelled twice; time-goal needs Sport dropdown; STR must hide weekly volume; fitness walk/run option; 0 km + 1 day falsely warned “need ~3”; when **3 days recommended**, grid only had 1 day | Needs retest |
| 5 | Walk–jog / Start to Run chip in light mode | Original check — retest |
| 6 | Cancel create from `/plan` flashed / went to `/home` instead of staying on opener page | Needs retest |
| 7 | Remove plan: browser `confirm`; event follow-up should be Yes/No | Needs retest |
| 7b | Remove goal event: must ask to drop plan; No = keep both | Needs retest |
| 8 | Week-1 blank past days + load graph scale | Original check — retest |
| 9 | Effort switched to agenda page (wanted popup); Park Miles not one entry (20K split); effort UI ugly; Cancel toasted “removed…”; 10‑mile plan still scheduled **today** at ~22:00 | Needs retest |
| 10 | Agenda “Create your training plan”: Cancel → setup step 1; Skip shown; filling mileage cleared week; 3 recommended days left run row empty; after ticking days + I understand + Create → run row gone + “no run days”; click near I understand felt wrong; Cancel switch-primary wiped old plan | Needs retest |
| 11 | Multi-distance = one catalog entry → distance popup → effort (smooth, like CrossCup) | Needs retest |
| 12 | Edit event as popup — design did not match app | Needs retest |
| 13 | Strava | Wait |

---

### 1. Login — Enter submits, Tab email → password
**Steps:** Sign out. Open `/home`. Click into email, press Tab, then type password and press Enter (do not click Sign in).
**Expect:** Tab moves focus from email → password. Enter signs in and lands on Home (not blank `/`).
**Retest:** [ ] Pass

### 2. Appearance + Settings extras
**Steps:**
1. Open account menu → **Settings** (`/settings`). Under Appearance, tap System, then Light, then Dark.
2. On Settings, find the install block eyebrow.
3. In **light** mode, open the account (avatar) menu and leave it open.
**Expect:**
- Theme flips immediately; choice persists after refresh; light mode readable.
- Install eyebrow says **Install** (not “On your phone”).
- Avatar keeps its accent colour while the menu is open (does not wash to near-white).
**Retest:** [ ] Theme  [ ] Install eyebrow  [ ] Avatar colour

### 3. Account menu for non-admins (Lola)
**Steps:** As Lola, open the account menu **with** an active plan and **after removing** the plan (no plan).
**Expect:** Always show **Overview**, **Connections**, **Settings**. Never show **Admin**. (Admin users still see Admin.)
**Retest:** [ ] With plan  [ ] Without plan  [ ] Admin hidden

### 4. Create plan — goals, Sport, fitness / time / STR
**Steps:**
1. Open Create plan. Goal choices **A race / A time goal / General fitness** use the same home-zone toggle as Today/Week and Events.
2. **General fitness:** activity type is a **dropdown** (run, triathlon, **duathlon**, **aquathlon**, walk, …). Fieldset legend is **Sport** once — **not** repeated on the select.
3. Fitness: confirm **include walk/run** (walkrun) choice is available for standard fitness (not Start to Run).
4. Fitness + weekly volume `0` / empty, experience left alone: Beginner; day options **1 / 2 / 3**; 1 (or 2) recommended; week has that many days; **no** false “Only 7 free days left (need ~3)” when 1 day is selected.
5. **A time goal:** Sport is a dropdown (same style as fitness), not only race chips.
6. Fitness → **Start to Run**: weekly volume field is **hidden** / forced to 0 (not required).
**Expect:** All of the above.
**Retest:** [ ] Goal toggle  [ ] One Sport label  [ ] Walk/run option  [ ] 0 km / 1 day no false warn  [ ] Time-goal Sport dropdown  [ ] STR hides weekly

### 4b. Recommended days prefill the week grid
**Steps:** Race create (or fitness with enough volume) so the UI shows **3 days recommended** (or N). Do not tap day chips yet.
**Expect:** Week overview already has **those N run days** marked — not a single lonely day when recommendation is 3+.
**Retest:** [ ] Prefill matches recommendation

### 5. Walk–jog / Start to Run chips in light mode
**Steps:** Appearance → Light. Create or open a **Start to Run** plan so a Walk–jog / Start to Run chip appears on Home or Plan.
**Expect:** Chip text clearly readable (not white-on-light).
**Retest:** [ ] Pass

### 6. Cancel create-plan returns to opener page
**Steps:**
1. With a plan, go to **`/plan`** → Create plan → Cancel.
2. From **Events / agenda**, Create your training plan → Cancel.
**Expect:**
- From plan: back on **`/plan`** — no flash/landing on `/home`.
- From events: back on **events** — **not** setup step 1 of 2; **no** “Skip for now”.
**Retest:** [ ] From `/plan`  [ ] From events

### 7. Remove plan — in-app Yes/No
**Steps:** On a plan with a linked event, tap Remove plan. Read both confirms.
**Expect:** In-app dialogs only (no browser `window.confirm`). First copy works for all plan types. Second: **Yes** deletes linked agenda event, **No** keeps it (not as goal).
**Retest:** [ ] In-app only  [ ] Yes/No event

### 7b. Remove goal event from agenda
**Steps:** My agenda → Remove the event that is the current plan’s goal.
**Expect:** In-app popup: removing the goal event means removing the **plan + event**. **Yes** removes both. **No** keeps both (cannot drop the goal event alone).
**Retest:** [ ] Yes both gone  [ ] No keeps both

### 8. First week blank past days + load graph scale
**Steps:** Create a plan on a **Saturday** (or machine date Sat). Open Plan overview + load/volume chart.
**Expect:** Mon–Fri of week 1 empty/rest. Chart Y-axis scales to real peak (e.g. ~5), not a fixed ~50 with tiny bars.
**Retest:** [ ] Blank past days  [ ] Chart scale

### 9. Browse calendar — Add → distance → effort (stay on calendar)
**Steps:** Events → Browse calendar. Stay on calendar tab. Find **Baloise Antwerp Park Miles** (and CrossCup / Baloise Antwerp miles). Tap **Add**.
**Expect:**
- Multi-distance = **one** list entry with chips (Park Miles **5K / 10K / 20K** together; Antwerp **1 / 5 / 10 Miles** together).
- Add → **distance popup** → **effort sheet** immediately (no jump to My agenda / other page).
- Effort sheet chrome matches day-dialog (not a bare confirm dump).
- Cancel on effort: event not left on agenda; **no** toast “Removed from your agenda”.
**Retest:** [ ] One entry / chips  [ ] Stay on calendar  [ ] Smooth distance→effort  [ ] Cancel silent

### 9b. New plan starts tomorrow (not today)
**Steps:** Create a plan in the evening (e.g. after 18:00 / ~22:00). Open week 1 / today.
**Expect:** **Today** has no training session — first session is **tomorrow** or later.
**Retest:** [ ] Pass

### 10. My agenda — Create plan / switch primary
**Steps:**
1. Agenda event (not already goal) → **Create your training plan**.
2. Confirm createOnly dialog: prefilled event, **no Skip for now**, Cancel → **events**.
3. Re-open; with values/recommendation showing **3 days**: week grid has those days; typing/changing mileage does **not** wipe the run row.
4. Tick run days if needed → check **I understand** → **Create my plan** — must succeed (no “choose run days” error, run row must not vanish).
5. With an existing plan: **Switch primary** → confirm → then **Cancel** create without saving.
**Expect:** Old plan **still active** after cancel. Completing create replaces old plan; other agenda races stay supporting.
**Retest:** [ ] createOnly / no Skip  [ ] Cancel→events  [ ] Week seeds / survives mileage  [ ] Create succeeds after I understand  [ ] Switch-primary cancel keeps plan

### 10b. Own-risk checkbox
**Steps:** On create-plan, tap on / slightly beside **I understand…** without tapping Create.
**Expect:** Only the checkbox toggles — plan is **not** created.
**Retest:** [ ] Pass

### 11. Event naming + multi-distance grouping
**Steps:** Search / browse Gent + Baloise Antwerp + Park Miles.
**Expect:** **Sofico Gent Half Marathon** (not “Marathon Half”). Friendly chips (**Half marathon**, **10 Miles**, **5K**, **20K**, …). Multi-distance events are single entries as in §9.
**Retest:** [ ] Naming  [ ] Grouping

### 12. Event open / edit UX
**Steps:** Open event detail. Edit a **private** event. Edit a **public/catalog** event.
**Expect:** Actions **Calendar / Edit / Remove** only. Edit opens an **in-app sheet** matching day-dialog chrome (not ugly confirm dump). Private: full fields + Cancel/Save. Public/catalog: effort (+ note) only + Cancel/Save.
**Retest:** [ ] Private sheet  [ ] Public/effort sheet

### 13. Strava prefill (optional / Pauline2)
**Steps:** Connect or re-sync Strava on create-plan if `strava-sync` is deployed.
**Expect:** Last ~4 weeks sync first; weekly volume prefills; Continue stays usable while deeper history syncs.
**Retest:** [ ] Wait / skip until deploy

---

### Master tick-list (tick only after a fresh hard-refresh pass)

- [ ] 1 Login Enter/Tab
- [ ] 2 Theme + Install eyebrow + avatar colour (light, menu open)
- [ ] 3 Account menu: Overview + Connections + Settings; Admin hidden (with **and** without plan)
- [ ] 4 Goal toggle; one Sport legend; walk/run option; time-goal Sport dropdown; STR hides weekly; 0 km / 1 day no false pressure
- [ ] 4b Recommended N days → week grid has N days
- [ ] 5 Walk–jog chip readable in light mode
- [ ] 6 Cancel create → opener page (`/plan` or events), never `/home` / setup step 1 / Skip
- [ ] 7 Remove plan: in-app Yes/No for linked event
- [ ] 7b Remove goal event: Yes = plan+event; No = keep both
- [ ] 8 Week-1 blank past days + chart scale
- [ ] 9 Multi-distance one entry; distance→effort on calendar; cancel silent; sheet chrome OK
- [ ] 9b First session tomorrow+ (not today when creating at night)
- [ ] 10 Agenda createOnly; week seed; mileage doesn’t wipe days; Create after I understand works; switch-primary cancel keeps plan
- [ ] 10b Own-risk click does not create
- [ ] 11 Half marathon naming + multi-distance grouping
- [ ] 12 Edit/effort sheets match app
- [ ] 13 Strava (when ready)

### Sign-off
- [ ] All master tick-list items pass on published SPA (or agreed local build)
- [ ] No passwords or secrets written into this doc during the run

