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
- **Status:** fixed — needs retest (cool-down = max(1.5, leftover); feedback uses estimate; 2026-12-10 night Europe/Brussels)
- **Reported:** 2026-12-10 (Europe/Brussels)
- **User:** `8b1a6109-2f15-4771-b9fa-a766c1a5d0e7` (Tue 8 Dec quality `6×400m`, and next week `5×3'`)
- **Notes:** Cool-down is always **at least 1.5 km**; if leftover after WU+work+recoveries is larger, use that leftover. Applies to **all weeks** via `sessionProfile` / labels (no DB rewrite). Full-plan overview graph still uses stored **week.km** (progressive order unchanged). Day feedback compares to the structured estimate when it exceeds the stored day km; Apple ~0 km no longer claims “X km short”.
- **Retest:**
  1. Hard-refresh `http://localhost:8003`.
  2. View-as that user — past + upcoming quality days, overview volume bars, day feedback.
  - **Expected:** Cool-down ≥1.5 km; `Run ~` labels use estimate; week bars still rise in plan order; feedback mentions estimate / missing watch distance sensibly.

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
- **Status:** fixed — needs retest (recovery tightened 2026-12-10 night Europe/Brussels)
- **Reported:** 2026-12-10 (Europe/Brussels)
- **Notes:** Quiet tagging is **distance/effort-first**, not auto-titles. Bike Recovery/commute only if ≤**30 km** (Apple ~0 km → duration stand-in; ≥75′ ≠ recovery). Strava commute flag / explicit “commute|woon-werk” words still count. Overview + week targets use **weekPlannedRunKm** (sum of day estimates incl. cool-down).
- **Retest (client, no deploy):**
  1. Hard-refresh; view-as Mario — **22 Nov** 3h ride not Recovery; short easy weekday rides can be Recovery if ≤30 km / low effort.
  2. Full plan overview bars — weekly km includes cool-down bumps; still progressive.
- **Retest (after Strava re-sync):**
  1. Re-sync; confirm `raw.commute` when Strava has it.
  - **Expected:** Flag wins over title heuristic when present.

### V5-06 — Refresh triggers device sync
- **Status:** fixed — needs retest
- **Reported:** 2026-12-10 (Europe/Brussels)
- **Notes:** Boot used to call `maybeAutoSyncConnections()` after first paint (Garmin/Strava if not synced today). Removed — refresh/boot only reloads app data. Sync stays on the Sync button / Connections actions. Pull-to-refresh was already data-only.
- **Retest:**
  1. Hard-refresh Home while Garmin/Strava connected and last sync was earlier today or yesterday.
  - **Expected:** No automatic device sync / sync toast; Connections “last sync” time unchanged until you tap Sync.

### V5-07 — “1” badge on Full plan
- **Status:** deferred — badge hidden; revisit pending-change notifications
- **Reported:** 2026-12-10 (Europe/Brussels)
- **Notes:** Was pending coach changes count (`Busy on 2026-12-06`). Nav badge temporarily **hidden**. Topic parked for product: pending-change notifications need a rethink (not just a raw count on Full plan).
- **Retest:**
  1. View-as Mario → Full plan / nav.
  - **Expected:** No pending-change **1** badge.

### V5-08 — Antwerp Park Miles on both 23 and 24 Jan
- **Status:** fixed — needs retest (live plan row corrected 2026-12-10 night Europe/Brussels)
- **Reported:** 2026-12-10 (Europe/Brussels)
- **User:** Mario — agenda event is **only** `2027-01-24` (Sun); plan W11 had event on Sat **and** Sun (note even said “Sat 24 Jan”).
- **Notes:** Stale weave left a duplicate day. `applyAgendaEventToWeeks` now clears woven copies of an event outside its real date window. Mario W11 Sat → Rest (protect event); Sun keeps the race.
- **Retest:**
  1. Hard-refresh; open week of 18 Jan 2027 for Mario.
  - **Expected:** Park Miles only on **Sun 24**; Sat is rest/protect.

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
