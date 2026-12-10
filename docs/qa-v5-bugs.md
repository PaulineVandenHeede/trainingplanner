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
- **Status:** fixed — needs retest (recovery tagging 2026-12-10 evening Europe/Brussels)
- **Reported:** 2026-12-10 (Europe/Brussels)
- **Notes:** Strava `commute` flag preferred; title heuristic when missing (`Ochtendwandeling` / `Ochtendrit`). Apple Watch has **no e-bike type** (always cycling) — distinguish sport vs e-bike via **effort (HR)** + short weekday duration, optional gear assignment, or mark commute in Strava. Unmatched **low-effort** sessions now show **Recovery** (not Extra) and do not count as bonus training; they also won’t claim quality/long/race/brick (or short bike plan days).
- **Retest (client, no deploy):**
  1. Hard-refresh `http://localhost:8003`; view-as Mario; open weekday mornings with `Ochtendrit` / walks vs a higher-HR intentional session.
  - **Expected:** Low-effort / commute-like → **Recovery** tag; intentional unmatched work → **Extra**; planned matches still **Matched**.
- **Retest (after Strava re-sync):**
  1. Re-sync the athlete; confirm `raw.commute` true/false where Strava has it.
  - **Expected:** Flag wins over title heuristic when present.

### V5-06 — Refresh triggers device sync
- **Status:** fixed — needs retest
- **Reported:** 2026-12-10 (Europe/Brussels)
- **Notes:** Boot used to call `maybeAutoSyncConnections()` after first paint (Garmin/Strava if not synced today). Removed — refresh/boot only reloads app data. Sync stays on the Sync button / Connections actions. Pull-to-refresh was already data-only.
- **Retest:**
  1. Hard-refresh Home while Garmin/Strava connected and last sync was earlier today or yesterday.
  - **Expected:** No automatic device sync / sync toast; Connections “last sync” time unchanged until you tap Sync.

### V5-07 — “1” badge on Full plan
- **Status:** explained — not a plan-day bug
- **Reported:** 2026-12-10 (Europe/Brussels)
- **Notes:** Full plan nav badge = count of **pending coach changes** (non-event). Mario has one pending: `Busy on 2026-12-06`. Send to coach or dismiss to clear the **1**. (Coach-chat badge separately shows `1` when there is unread chat.)
- **Retest:**
  1. View-as Mario → Full plan badge.
  - **Expected:** Badge **1** while that busy change is pending; gone after coach applies/dismisses it.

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
