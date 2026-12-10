# QA checklist — v4 testing bugs

Hard-refresh before each pass (`http://localhost:8000` or published SPA on `feature/v4-testing-bugs`).  
Accounts (passwords only in gitignored `secrets/test-accounts.local.md`): `liverton.lola@gmail.com` · `vandenheede.pauline2@gmail.com` (Strava).

**Prep**
- [ ] SPA matches this branch (local hard-refresh or publish)
- [x] `admin` edge deployed
- [x] Half marathon naming migration applied
- [ ] Optional: deploy `strava-sync` before item 13

---

## Checklist

### Account & chrome
- [ ] **Login** — Tab moves email → password; Enter signs in to Home (not blank `/`)
- [ ] **Theme** — Settings → System / Light / Dark flip immediately and survive refresh; light mode readable
- [ ] **Install eyebrow** — says **Install**, not “On your phone”
- [ ] **Avatar colour** — in light mode, avatar keeps its accent while the account menu is open
- [ ] **Account menu (Lola)** — always Overview + Connections + Settings; never Admin — check **with** a plan and **after removing** the plan

### Create plan — goals & fitness
- [ ] **Goal toggle** — A race / A time goal / General fitness use the same home-zone toggle style as Today/Week
- [ ] **Sport label once** — fitness (and time-goal) show **Sport** as a single legend, not repeated on the select
- [ ] **Fitness Sport dropdown** — includes run, triathlon, duathlon, aquathlon, walk, **walk/run**
- [ ] **Time goal** — Sport is a dropdown (same style), not only race chips
- [ ] **Start to Run** — weekly volume field is hidden / forced to 0 (not required)
- [ ] **0 km + 1 day** — Beginner, day options 1/2/3, no false “need ~3” pressure warning when 1 day is selected
- [ ] **Recommended days prefill** — when UI says “3 days recommended” (or N), week grid already has those N days marked before you tap chips
- [ ] **Walk–jog chip** — light mode: Start to Run / Walk–jog chip text is clearly readable

### Cancel & remove
- [ ] **Cancel from `/plan`** — Create plan → Cancel returns to `/plan` (no flash / no `/home`)
- [ ] **Cancel from Events** — Create your training plan → Cancel returns to events (not setup step 1; no “Skip for now”)
- [ ] **Remove plan** — in-app dialogs only (no browser `confirm`); then Yes deletes linked agenda event, No keeps it (not as goal)
- [ ] **Remove goal event** — agenda remove on the plan’s goal asks to drop **plan + event**; Yes removes both; No keeps both

### Browse calendar / catalog
- [ ] **Multi-distance grouping** — Park Miles = one entry with 5K/10K/20K chips; Antwerp Miles = one entry with 1/5/10 Miles; CrossCup style
- [ ] **Add → distance → effort** — stays on Browse calendar; distance popup then effort sheet hand off immediately (no jump to My agenda)
- [ ] **Effort sheet chrome** — matches day-dialog look (not a bare confirm dump)
- [ ] **Cancel effort** — event not left on agenda; **no** “Removed from your agenda” toast
- [ ] **Naming** — Sofico Gent **Half Marathon** (not “Marathon Half”); friendly chips (Half marathon, 10 Miles, 5K, 20K, …)

### Agenda create / switch primary
- [ ] **createOnly dialog** — Create your training plan on a non-goal event: prefilled event, no Skip, Cancel → events
- [ ] **Week seed survives mileage** — with 3 recommended days, grid has them; changing mileage does **not** wipe the run row
- [ ] **Create after I understand** — tick days if needed → check I understand → Create succeeds (no “choose run days”; run row stays)
- [ ] **Own-risk click** — tapping on/near “I understand…” only toggles the checkbox — does **not** create the plan
- [ ] **Switch-primary Cancel** — Switch primary → confirm → Cancel create without saving → **old plan still active**

### Plan start & overview
- [ ] **First session tomorrow+** — create a plan in the evening (~after 18:00); today has no session
- [ ] **Week-1 blank past days** — create on a Saturday → Mon–Fri of week 1 empty/rest
- [ ] **Load chart scale** — Y-axis fits real peak (e.g. ~5), not a fixed ~50 with tiny bars

### Edit event
- [ ] **Actions** — event detail shows Calendar / Edit / Remove only
- [ ] **Private edit** — opens in-app sheet (day-dialog chrome); full fields + Cancel/Save
- [ ] **Public/catalog edit** — effort (+ note) sheet only + Cancel/Save; same chrome

### Strava (optional — Pauline2)
- [ ] **Prefill** — after `strava-sync` deploy: last ~4 weeks sync; weekly volume prefills; Continue usable while deeper history syncs *(skip until ready)*

---

## Sign-off
- [ ] All checklist items pass on published SPA (or agreed local build)
- [ ] No passwords or secrets written into this doc

---

## Earlier onboarding (done — do not re-run unless resetting accounts)

**Lola:** signup → Sofico Gent Marathon plan → second plan (Ironman Belgium) as active.  
**Pauline2:** signup → Strava (`training-friends`) → volume prefilled 23.4 km → Ironman Belgium plan.

Historical bugs / fixes from that pass live in git history for this file if needed.
