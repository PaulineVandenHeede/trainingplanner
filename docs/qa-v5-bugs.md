# QA checklist — v5 testing bugs

Local app for this round: `http://localhost:8003` (worktree `trainingplanner-wt-v5`, branch `feature/v5-testing-bugs`, based on `origin/feature/v4-testing-bugs`).  
Hard-refresh before each retest. Accounts (passwords only in gitignored `secrets/test-accounts.local.md`).

**Standing rules**
- Every fix is committed and pushed to `feature/v5-testing-bugs`.
- Never put secrets or passwords in git.
- Ask before any live Supabase migration or edge function deploy.

**Prep**
- [x] Sibling worktree created; main checkout left on `feature/v4-testing-bugs`
- [x] Branch `feature/v5-testing-bugs` pushed
- [x] App running on port 8003
- [x] Bugs logged below as Pauline reports them

---

## Bugs

### V5-01 — Interval cool-down missing from graph / estimated km (watch export still has it)
- **Status:** fixed — needs retest (label/title follow-up 2026-12-10 evening)
- **Reported:** 2026-12-10 (Europe/Brussels)
- **User:** `8b1a6109-2f15-4771-b9fa-a766c1a5d0e7` (Tue 8 Dec quality `6×400m`, and next week `5×3'`)
- **Notes:** Cool-down is hybrid: leftover of planned km after WU+work+recoveries if ≥0.3 km, else floor **1.5 km** (same as watch export). Not a literature study — practical “always cool down” + fit volume when possible. Timed reps use the athlete’s paces, so slower athletes outgrow the `Run ~5` budget. Overview/title now rewrite `Run ~N` from the structured estimate when it exceeds the stored day km.
- **Retest:**
  1. Hard-refresh `http://localhost:8003`.
  2. View-as that user’s Tue 8 Dec quality and next week’s `5×3'`.
  3. Check week strip label, day heading, and pace-card title.
  - **Expected:** Cool-down visible; title/label `Run ~` matches estimate (incl. cool-down), not the old short budget alone.

### V5-02 — Busy Sunday bike matched to Monday activity
- **Status:** fixed — needs retest (busy chip-only follow-up)
- **Reported:** 2026-12-10 (Europe/Brussels)
- **User:** same (`busy_days` 2026-12-06; plan Sun still `bike / —`; Mon rides claimed it via ±2 day flex)
- **Notes:** Matching fixed earlier. Week overview no longer shows the planned **Bike** chip on a busy day (Busy only). Day detail still keeps the planned session for coach rework under the busy banner.
- **Retest:**
  1. Hard-refresh; open week of 30 Nov for that user.
  2. Check Sun 6 Dec strip vs day detail.
  - **Expected:** Strip = Busy only (no Bike chip). Monday rides not matched to Sunday. Day detail can still show what was planned.

### V5-03 — Walks not all shown as Extra / commute vs non-commute
- **Status:** fixed — needs retest (`strava-sync` + `strava-webhook` deployed 2026-12-10 16:50 Europe/Brussels)
- **Reported:** 2026-12-10 (Europe/Brussels)
- **Notes:** Yes — re-sync Strava for that user to stamp `raw.commute` on older rows (new activities get it via webhook). Title heuristic already quiets `Ochtendwandeling` / `Ochtendrit` without re-sync. Apple Watch/HealthKit has **no separate e-bike workout type** (still `cycling`; Watch may adjust calories). Garmin/Training Pal keep `bike` vs `ebike`. Low-effort “recovery” tags are not a user control yet — possible follow-up (HR / Strava workout_type / manual tag).
- **Retest (client heuristic, no deploy):**
  1. Hard-refresh; open days with `Ochtendwandeling` / `Ochtendrit` vs e.g. `Naar de kerstmarkt…`.
  - **Expected:** Routine ochtend/middag titles stay quiet; non-commute walks show **Extra**.
- **Retest (after Strava re-sync):**
  1. Re-sync the athlete; confirm new/updated activities have `raw.commute` true/false.
  - **Expected:** Strava’s commute flag drives quiet vs Extra (heuristic only when flag missing).

### V5-04 — Garmin sync stuck on HTML 504 error (Pauline)
- **Status:** fixed — needs retest (`garmin-sync` deployed 2026-12-10 16:50 Europe/Brussels)
- **Reported:** 2026-12-10 (Europe/Brussels)
- **User:** `d2ca7333-0d4f-4afe-92af-41d40e6158ac` (`vandenheede.pauline@gmail.com`)
- **Notes:** `last_error` was a Garmin token **504** HTML gateway page from 2026-12-09. Key still valid (token exchange OK). Ran incremental sync successfully (cleared error; status refreshed). Hardened `garmin-sync` to retry 502/503/504 and stop storing HTML snippets; Connections UI sanitizes old HTML errors.
- **Retest:**
  1. Hard-refresh `http://localhost:8003`, open Connections while signed in as Pauline.
  - **Expected:** No HTML/504 dump; last sync shows a normal success line (Europe/Brussels afternoon 10 Dec).
  2. Tap **Sync Garmin** once.
  - **Expected:** Completes without token/HTML error.

---

<!-- Template for each bug:

### V5-NN — short title
- **Status:** open | in progress | fixed | needs retest | verified | blocked
- **Reported:** YYYY-MM-DD (Europe/Brussels)
- **Notes:** …
- **Retest:**
  1. …
  2. …
  - **Expected:** …
-->
