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
- **Status:** fixed — needs retest
- **Reported:** 2026-12-10 (Europe/Brussels)
- **User:** `8b1a6109-2f15-4771-b9fa-a766c1a5d0e7` (Tue 8 Dec quality `6×400m`, and next week `5×3'`)
- **Notes:** Graph/`finishSegments` only added cool-down when leftover planned km ≥ 0.3. Timed reps are converted with the athlete’s paces, so slower paces can consume the whole ~5 km budget and drop the cool-down. Watch export always appended ≥1.5 km via `coolDownMeters`. Aligned both paths.
- **Retest:**
  1. Hard-refresh `http://localhost:8003`.
  2. View-as / open that user’s Tue 8 Dec quality (`Run ~5 · 6×400m @ interval`) and next week’s `5×3' @ interval`.
  3. Check the pace graph strip and the `~X km` estimate.
  - **Expected:** Cool-down segment is visible; estimated km includes ~1.5 km cool-down (or leftover if larger). Watch export still has cool-down.

### V5-02 — Busy Sunday bike matched to Monday activity
- **Status:** fixed — needs retest
- **Reported:** 2026-12-10 (Europe/Brussels)
- **User:** same (`busy_days` 2026-12-06; plan Sun still `bike / —`; Mon rides claimed it via ±2 day flex)
- **Notes:** Matching had **no effort check** (sport + distance + soft time only) and did not skip busy plan days. Busy days are now excluded from matching; off-day claims need score ≥ 55; commute-like activities no longer satisfy run/bike/quality sessions.
- **Retest:**
  1. Hard-refresh; open week of 30 Nov / 7 Dec for that user.
  2. Check Sun 6 Dec (busy) and Mon 7 Dec rides.
  - **Expected:** Sunday’s planned bike is **not** marked done via Monday’s ride. Monday rides stay unmatched / commute, not “matched 1 day late” to Sunday.

### V5-03 — Walks not all shown as Extra / commute vs non-commute
- **Status:** fixed — needs retest (`strava-sync` + `strava-webhook` deployed 2026-12-10 16:50 Europe/Brussels)
- **Reported:** 2026-12-10 (Europe/Brussels)
- **Notes:** UI treated every walk/e-bike as a quiet non-Extra. There is still no general “effort” field on activities. Strava exposes a boolean `commute` (and `trainer`); we now store those on sync/webhook and use them (plus a light title heuristic until existing rows are re-synced) so commute stays quiet and intentional walks show as Extra. Matching also refuses commute rides for planned training.
- **Retest (client heuristic, no deploy):**
  1. Hard-refresh; open days with `Ochtendwandeling` / `Ochtendrit` vs e.g. `Naar de kerstmarkt…`.
  - **Expected:** Routine ochtend/middag titles stay quiet; non-commute walks show **Extra**.
- **Retest (after `strava-sync` + `strava-webhook` deploy + a Strava re-sync):**
  1. Re-sync the athlete; confirm new activities have `raw.commute` true/false.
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
