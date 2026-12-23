// Training Pal app core (router, events, API, boot). Feature UI lives in:
// gear.js, connections.js, progress.js, home.js — loaded after this file.

(function initThemePreference() {
  const KEY = "tp-theme";
  function read() {
    try {
      const v = localStorage.getItem(KEY);
      return v === "light" || v === "dark" ? v : "system";
    } catch { return "system"; }
  }
  function apply(pref) {
    const root = document.documentElement;
    if (pref === "light" || pref === "dark") root.setAttribute("data-theme", pref);
    else root.removeAttribute("data-theme");
  }
  window.getThemePreference = read;
  window.setThemePreference = function setThemePreference(pref) {
    const next = pref === "light" || pref === "dark" ? pref : "system";
    try {
      if (next === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch { /* ignore */ }
    apply(next);
    return next;
  };
  apply(read());
})();

function DAY_NAMES() {
  return typeof window.dayNames === "function"
    ? window.dayNames()
    : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
}
function KIND_LABEL(kind) {
  if (typeof window.kindLabel === "function") return window.kindLabel(kind);
  const fallback = {
    run: "Easy run", quality: "Quality", long: "Long run", event: "Event", race: "Race",
    walk: "Walk", walkrun: "Walk–jog", ski: "Ski", swim: "Swim", walkswim: "Walk + swim", bike: "Bike", ebike: "E-bike", brick: "Brick",
    rest: "Rest", travel: "Travel",
  };
  return fallback[kind] || kind || "";
}
function tt(key, vars) {
  return typeof window.t === "function" ? window.t(key, vars) : key;
}
const KIND_MATCH = {
  run: ["run"], quality: ["run"], long: ["run", "walk"], event: ["run", "walk", "bike", "ebike", "swim", "ski"],
  race: ["run", "walk", "bike", "ebike", "swim", "ski"],
  walk: ["walk"], walkrun: ["run", "walk"], ski: ["ski"], swim: ["swim"], walkswim: ["swim"],
  bike: ["bike", "ebike"], ebike: ["bike", "ebike"], brick: ["bike", "run"],
};
const AGENDA_EVENT_SPORTS = () => (window.EVENT_SPORTS || ["run", "swim", "bike", "triathlon", "duathlon", "aquathlon", "walk", "ski"]);
const LEG_SPORTS = () => AGENDA_EVENT_SPORTS().filter((s) => !window.isMultiDisciplineSport?.(s));

// Activity ↔ planned session matching (sport + distance + soft time-of-day).
// Completions count only on the planned day; one activity claims at most one plan day.
const MATCH_SPORT_SCORE = 40;
const MATCH_DIST_MAX = 50;
const MATCH_TIME_MAX = 12;
const MATCH_SPACING_HARD_KINDS = new Set(["quality", "long", "event", "race", "brick"]);

function plannedSportCats(kind) {
  return KIND_MATCH[kind] || [];
}

/** Disciplines that count toward the current plan's goal event. */
function planGoalSports(plan = window.CURRENT_PLAN) {
  const sport = String(plan?.sport || "run").toLowerCase();
  if (sport === "triathlon") return ["run", "bike", "swim"];
  if (sport === "duathlon") return ["run", "bike"];
  if (sport === "aquathlon") return ["run", "swim"];
  if (sport === "bike") return ["bike"];
  if (sport === "swim") return ["swim"];
  if (sport === "walk") return ["walk", "run"];
  if (sport === "ski") return ["ski"];
  return ["run"];
}

/** True when a planned session matters for the goal event (missed / key tracking). */
function sessionMattersForEvent(kind, label = "", plan = window.CURRENT_PLAN) {
  const cats = plannedSportCats(kind);
  if (!cats.length) return false;
  const wanted = planGoalSports(plan);
  if (kind === "brick") return wanted.includes("bike") && wanted.includes("run");
  // Filler days shouldn't ding a race plan unless that sport is the goal.
  if (kind === "walk" || kind === "ebike" || kind === "walkswim") {
    if (kind === "walkswim") return wanted.includes("swim");
    if (kind === "ebike") return wanted.includes("bike");
    return wanted.includes("walk");
  }
  return cats.some((c) => wanted.includes(c));
}
window.planGoalSports = planGoalSports;
window.sessionMattersForEvent = sessionMattersForEvent;

function parsePlannedDistance(plan) {
  if (!plan) return null;
  const cat = plannedLogSport(plan);
  let n = Number(plan.km);
  const label = String(plan.label || "");

  // Quality / interval labels store a km budget; matching should use the
  // structured estimate (warm-up + reps + cool-down) when that is longer.
  if (cat !== "swim" && typeof planEffectiveKm === "function") {
    const effective = Number(planEffectiveKm(plan));
    if (effective > 0) n = effective;
  }

  if (!(n > 0)) {
    const swimM = label.match(/(\d+(?:\.\d+)?)\s*m\b/i);
    if (cat === "swim" && swimM) {
      return { value: Number(swimM[1]), unit: "m", cat };
    }
    const range = label.match(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)/);
    if (range) n = (Number(range[1]) + Number(range[2])) / 2;
    else {
      const km = label.match(/(\d+(?:\.\d+)?)\s*km\b/i);
      if (km) n = Number(km[1]);
    }
  }
  if (!(n > 0)) return null;

  // Swim activities store metres; plan day[2] / "X km" labels are kilometres.
  if (cat === "swim") {
    if (n >= 50) return { value: n, unit: "m", cat }; // already metres (race labels)
    return { value: Math.round(n * 1000), unit: "m", cat };
  }
  return { value: n, unit: "km", cat };
}

function activityHour(a) {
  const raw = String(a?.datetime || "");
  const h = Number(raw.slice(11, 13));
  return Number.isFinite(h) ? h : null;
}

function matchTimeBonus(plan, act) {
  const hour = activityHour(act);
  if (hour == null || !plan) return 0;
  const kind = plan.kind;
  if (kind === "long" || kind === "event" || kind === "race" || kind === "brick") {
    if (hour >= 5 && hour <= 11) return MATCH_TIME_MAX;
    if (hour >= 12 && hour <= 15) return 4;
    return 0;
  }
  if (kind === "quality") {
    if ((hour >= 6 && hour <= 9) || (hour >= 16 && hour <= 20)) return 10;
    return 0;
  }
  return 0;
}

function matchDistanceScore(planned, act) {
  if (!planned || !(planned.value > 0) || !(Number(act?.dist) > 0)) {
    return { points: 0, relErr: null };
  }
  const relErr = Math.abs(1 - (Number(act.dist) / planned.value));
  let points = 0;
  if (relErr <= 0.12) points = MATCH_DIST_MAX;
  else if (relErr <= 0.25) points = 38;
  else if (relErr <= 0.4) points = 25;
  else if (relErr <= 0.6) points = 12;
  else points = 4;
  return { points, relErr };
}

/** Commute / recovery bike rides stay under this — longer is real training. */
const QUIET_BIKE_MAX_KM = 30;

function activityDistKm(act) {
  const d = Number(act?.dist);
  return Number.isFinite(d) && d > 0.2 ? d : null;
}

/**
 * Commute signal for quiet tagging / match rejection.
 * Prefer Strava's commute flag or explicit commute words — not auto-titles
 * (Apple/Strava name almost everything "Ochtendrit"). Distance caps long rides.
 */
function activityIsCommute(act) {
  const dist = activityDistKm(act);
  if (dist != null && dist > QUIET_BIKE_MAX_KM && (act?.cat === "bike" || act?.cat === "ebike")) {
    return false;
  }
  const raw = act?.raw || {};
  if (raw.commute === true || raw.stravaCommute === true) return true;
  if (raw.commute === false || raw.stravaCommute === false) return false;
  const title = String(act?.title || raw.Title || "").toLowerCase().trim();
  // Explicit intent only — ignore generic auto-titles like Ochtendrit / Avondwandeling.
  if (/\b(commute|woon-?werk|naar het werk|from work|to work)\b/i.test(title)) return true;
  return false;
}
window.activityIsCommute = activityIsCommute;

function activityAvgHr(act) {
  const fromAct = Number(act?.hr);
  if (Number.isFinite(fromAct) && fromAct >= 60) return fromAct;
  const raw = Number(act?.raw?.["Avg HR"]);
  if (Number.isFinite(raw) && raw >= 60) return raw;
  return null;
}

function activitySessionMaxHr(act) {
  const raw = Number(act?.raw?.["Max HR"]);
  return Number.isFinite(raw) && raw >= 100 ? raw : null;
}

/** Athlete max HR for effort math — prefer profile zones, not a single-session spike. */
function activityMaxHrHint(act) {
  if (typeof trainingMetrics === "function") {
    const max = Number(trainingMetrics()?.max_hr);
    if (max >= 150) return max;
  }
  const sessionMax = activitySessionMaxHr(act);
  const avg = activityAvgHr(act);
  // Ignore spike maxes (common on intervals) — they make avg/max look falsely easy.
  if (sessionMax && avg && sessionMax > avg + 35) return null;
  return sessionMax;
}

/** 0–1 aerobic load guess from HR (+ zones when present). Null when HR is unusable. */
function activityEffortFrac(act) {
  const hr = activityAvgHr(act);
  if (!(hr >= 90)) return null;
  const maxHint = activityMaxHrHint(act) || hr + 40;
  if (typeof effortFraction === "function") return effortFraction(hr, maxHint, act);
  if (maxHint > hr) return Math.max(0.55, Math.min(0.98, hr / maxHint));
  return null;
}

function activityLooksLikeHardWork(act) {
  if (!act) return false;
  const sessionMax = activitySessionMaxHr(act);
  const avg = activityAvgHr(act);
  if (sessionMax >= 155) return true;
  if (sessionMax && avg && sessionMax >= avg + 25) return true;
  const wt = Number(act?.raw?.stravaWorkoutType);
  if (wt === 1 || wt === 2 || wt === 3) return true;
  const title = String(act?.title || act?.raw?.Title || "").toLowerCase();
  if (/\b(interval|tempo|threshold|quality|workout|strides|vo2|reps?)\b/.test(title)) return true;
  return false;
}

/**
 * Low-effort transport / recovery only.
 * Bikes: distance matters most (≤30 km). Auto-titles are ignored.
 * Apple often stores ~0 km — then duration is the stand-in (long rides ≠ recovery).
 */
function activityIsLowEffort(act) {
  if (!act) return false;
  const sec = durationSec(act.time);
  const dist = activityDistKm(act);

  if (act.cat === "bike" || act.cat === "ebike") {
    if (dist != null && dist > QUIET_BIKE_MAX_KM) return false;
    // No usable distance (common from Apple): a long ride is still training.
    if (dist == null && sec >= 75 * 60) return false;
    if (activityLooksLikeHardWork(act)) return false;
  }

  if (act.cat === "run" || act.cat === "swim") {
    if (activityLooksLikeHardWork(act)) return false;
    if (sec >= 50 * 60) return false;
  }

  const frac = activityEffortFrac(act);
  if (frac != null) {
    if (act.cat === "run" || act.cat === "swim") return frac <= 0.65;
    if (act.cat === "bike" || act.cat === "ebike") {
      // Easy short-ish bike only — distance already capped above.
      return frac <= 0.70 && (dist == null || dist <= QUIET_BIKE_MAX_KM);
    }
    return frac <= 0.70;
  }

  if (!(sec > 0)) return false;
  if (act.cat === "walk") return sec <= 55 * 60;
  if (act.cat === "ebike" || act.cat === "bike") {
    // No HR: short duration + under 30 km (or unknown km) counts as recovery transport.
    if (dist != null && dist > QUIET_BIKE_MAX_KM) return false;
    return sec <= 45 * 60;
  }
  return false;
}
window.activityIsLowEffort = activityIsLowEffort;

/** Quiet extras: commute or low-effort — not intentional bonus training. */
function activityIsQuietExtra(act) {
  if ((act?.cat === "bike" || act?.cat === "ebike") && activityDistKm(act) > QUIET_BIKE_MAX_KM) {
    return false;
  }
  return activityIsCommute(act) || activityIsLowEffort(act);
}
window.activityIsQuietExtra = activityIsQuietExtra;

function scoreActivityAgainstPlan(act, plan) {
  if (!act || !plan) return null;
  const wanted = plannedSportCats(plan.kind);
  if (!wanted.length || !wanted.includes(act.cat)) return null;
  // Commutes / easy transport should not satisfy a planned training session.
  const commute = activityIsCommute(act);
  const lowEffort = activityIsLowEffort(act);
  if (commute && plan.kind !== "walk" && plan.kind !== "ebike") return null;
  // Low-effort sessions shouldn't claim quality / long / race / brick.
  if (lowEffort && MATCH_SPACING_HARD_KINDS.has(plan.kind)) return null;
  // Short easy bike rides also shouldn't fill a planned bike training day.
  if (lowEffort && plan.kind === "bike" && durationSec(act.time) > 0 && durationSec(act.time) < 50 * 60) {
    return null;
  }
  const planned = parsePlannedDistance(plan);
  const dist = matchDistanceScore(planned, act);
  const time = matchTimeBonus(plan, act);
  let score = Math.min(100, MATCH_SPORT_SCORE + dist.points + time);
  // Walk/ebike plan days may still accept a commute, but never as a high-confidence hit.
  if (commute) score = Math.min(score, 50);
  else if (lowEffort) score = Math.min(score, 58);
  // Quality / long / race / brick usually need distance. Apple Watch often stores ~0 km —
  // then allow a same-sport, real-length session with a usable time-of-day bonus.
  if (MATCH_SPACING_HARD_KINDS.has(plan.kind) && !(planned?.value > 0 && dist.points >= 12)) {
    const missingDist = !(Number(act.dist) > 0.2);
    const sec = durationSec(act.time);
    if (!(missingDist && sec >= 25 * 60 && time >= 4 && act.cat === "run")) return null;
    score = Math.min(score, 64);
  }
  const confidence = score >= 78 ? "high" : score >= 55 ? "medium" : "low";
  return {
    score,
    confidence,
    sportOk: true,
    relErr: dist.relErr,
    plannedDist: planned,
    commute,
  };
}

function planDayDate(plan) {
  if (!plan?.week || plan.i == null) return null;
  return ymd(addDays(weekStart(plan.week.wk), plan.i));
}

function emptyPlanMatch(acts = [], trainable = false) {
  return {
    trainable,
    done: false,
    partial: false,
    matched: null,
    match: null,
    unmatched: (acts || []).slice(),
    byDatetime: {},
    offsetDays: 0,
    spacing: null,
  };
}

function withOffsetConfidence(confidence, offsetDays) {
  if (!offsetDays || confidence !== "high") return confidence;
  return Math.abs(offsetDays) >= 2 ? "medium" : confidence;
}

function matchOffsetLabel(offsetDays) {
  if (!offsetDays) return "";
  const n = Math.abs(offsetDays);
  if (offsetDays < 0) {
    return n === 1 ? tt("day.matchDayEarly", { n }) : tt("day.matchDaysEarly", { n });
  }
  return n === 1 ? tt("day.matchDayLate", { n }) : tt("day.matchDaysLate", { n });
}

/** Soft spacing check when an early/late completion crowds another hard planned session. */
function matchSpacingNote(plan, actDate, offsetDays) {
  if (!plan || !actDate || !offsetDays) return null;
  if (!MATCH_SPACING_HARD_KINDS.has(plan.kind)) return null;

  const planDs = planDayDate(plan);
  if (!planDs || typeof planFor !== "function") return null;

  const hardNeighbors = (centerDs, maxGap) => {
    const out = [];
    const center = parseDate(centerDs);
    for (let delta = -maxGap; delta <= maxGap; delta++) {
      if (!delta) continue;
      const ds = ymd(addDays(center, delta));
      const other = planFor(ds);
      if (!other || (other.week?.wk === plan.week?.wk && other.i === plan.i)) continue;
      if (!MATCH_SPACING_HARD_KINDS.has(other.kind)) continue;
      out.push({ ds, plan: other, gap: Math.abs(delta) });
    }
    return out;
  };

  const actual = hardNeighbors(actDate, 2).sort((a, b) => a.gap - b.gap);
  if (!actual.length) return null;
  const near = actual[0];
  const plannedGap = Math.abs(daysBetween(parseDate(planDs), parseDate(near.ds)));
  // Only speak up when the shift made spacing tighter than the plan intended.
  if (!(near.gap < plannedGap)) return null;

  const nearLabel = (typeof displayPlanLabel === "function" ? displayPlanLabel(near.plan.label) : near.plan.label) || KIND_LABEL(near.plan.kind);
  const nearDay = fmt(parseDate(near.ds), { weekday: "short", day: "numeric", month: "short" });
  if (near.gap <= 1) {
    return {
      level: "warn",
      neighborDate: near.ds,
      neighborKind: near.plan.kind,
      text: tt("day.matchTooClose", { session: nearLabel, day: nearDay }),
    };
  }
  return {
    level: "note",
    neighborDate: near.ds,
    neighborKind: near.plan.kind,
    text: tt("day.matchCloser", { session: nearLabel, day: nearDay }),
  };
}

function finalizeMatchMeta(plan, match, matchedAct) {
  if (!match || !matchedAct) return { match: null, offsetDays: 0, spacing: null };
  const planDs = planDayDate(plan);
  const offsetDays = planDs ? daysBetween(parseDate(planDs), parseDate(matchedAct.date)) : 0;
  const confidence = withOffsetConfidence(match.confidence, offsetDays);
  const next = { ...match, confidence, offsetDays };
  const spacing = matchSpacingNote(plan, matchedAct.date, offsetDays);
  if (spacing) next.spacing = spacing;
  return { match: next, offsetDays, spacing };
}

function matchActsOnSameDay(plan, dayActs) {
  const acts = Array.isArray(dayActs) ? dayActs : [];
  if (plan.kind === "ebike") {
    const legs = acts.filter((a) => a.cat === "ebike");
    if (!legs.length) return null;
    const totalDist = legs.reduce((sum, a) => sum + (Number(a.dist) || 0), 0);
    const synthetic = { ...legs[0], dist: totalDist };
    const m = scoreActivityAgainstPlan(synthetic, plan);
    if (!m) return null;
    return {
      kind: "ebike",
      score: m.score,
      matched: legs[0],
      legs,
      match: { ...m, legs: legs.length, totalDist },
      datetimes: legs.map((a) => a.datetime),
    };
  }

  if (plan.kind === "brick") {
    const wantedCats = (Array.isArray(plan.legs) && plan.legs.length
      ? plan.legs.map((leg) => leg.sport)
      : ["bike", "run"]
    ).filter((cat, i, arr) => cat && arr.indexOf(cat) === i);
    const cats = wantedCats.length ? wantedCats : ["bike", "run"];
    const byCat = {};
    for (const cat of cats) {
      const planKind = cat === "bike" || cat === "swim" || cat === "run" ? cat : "run";
      const scored = acts
        .filter((a) => a.cat === cat)
        .map((a) => ({ a, m: scoreActivityAgainstPlan(a, { ...plan, kind: planKind, km: null, legs: null }) }))
        .filter((row) => row.m)
        .sort((x, y) => y.m.score - x.m.score);
      if (scored[0]) byCat[cat] = scored[0];
    }
    const parts = cats.map((cat) => byCat[cat]).filter(Boolean);
    if (!parts.length) return null;
    const done = parts.length >= Math.min(2, cats.length);
    const primary = parts[0];
    const confidence = done
      ? (parts.every((p) => p.m.confidence === "high") ? "high" : "medium")
      : "low";
    const score = parts.reduce((s, p) => s + p.m.score, 0) / parts.length;
    return {
      kind: "brick",
      score,
      matched: primary.a,
      legs: parts.map((p) => p.a),
      match: {
        ...primary.m,
        confidence,
        brickLegs: parts.length,
      },
      done,
      partial: parts.length > 0 && parts.length < cats.length,
      datetimes: parts.map((p) => p.a.datetime),
    };
  }

  const scored = acts
    .map((a) => ({ a, m: scoreActivityAgainstPlan(a, plan) }))
    .filter((row) => row.m)
    .sort((x, y) => {
      if (y.m.score !== x.m.score) return y.m.score - x.m.score;
      return String(x.a.datetime).localeCompare(String(y.a.datetime));
    });
  const best = scored[0];
  if (!best) return null;
  const family = (cat) => (cat === "bike" || cat === "ebike" ? "bike" : cat);
  const siblings = scored.filter((row) => family(row.a.cat) === family(best.a.cat));
  if (siblings.length > 1) {
    const legs = siblings.map((row) => row.a).sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)));
    const totalDist = legs.reduce((sum, a) => sum + (Number(a.dist) || 0), 0);
    const synthetic = { ...legs[0], dist: totalDist };
    const combined = scoreActivityAgainstPlan(synthetic, plan);
    const planned = combined?.plannedDist?.value || 0;
    const bestDist = Number(best.a.dist) || 0;
    const combinedCloser = planned > 0 && Math.abs(totalDist - planned) + 0.05 < Math.abs(bestDist - planned);
    if (combined && (combinedCloser || combined.score >= best.m.score)) {
      return {
        kind: "split",
        score: combined.score,
        matched: legs[0],
        legs,
        match: { ...combined, legs: legs.length, totalDist },
        datetimes: legs.map((a) => a.datetime),
      };
    }
  }
  return {
    kind: "single",
    score: best.m.score,
    matched: best.a,
    match: best.m,
    datetimes: [best.a.datetime],
  };
}

function collectTrainablePlanDays() {
  if (typeof hasPlan !== "function" || !hasPlan() || !Array.isArray(WEEKS)) return [];
  const out = [];
  for (const week of WEEKS) {
    (week.days || []).forEach((day, i) => {
      const kind = typeof window.dayKind === "function" ? window.dayKind(day) : (day?.kind || day?.[0]);
      const label = typeof window.dayLabel === "function" ? window.dayLabel(day) : (day?.label || day?.[1] || "");
      const km = typeof window.dayKm === "function" ? window.dayKm(day) : (Number(day?.km ?? day?.[2]) || null);
      const hours = typeof window.dayHours === "function" ? window.dayHours(day) : (Number(day?.hours) || null);
      const legs = typeof window.dayLegs === "function" ? window.dayLegs(day) : (day?.legs || null);
      if (!plannedSportCats(kind).length) return;
      const plan = {
        week,
        i,
        kind,
        label: typeof fmtPlanLabel === "function" ? fmtPlanLabel(label) : label,
        km: km > 0 ? km : null,
        hours: hours > 0 ? hours : null,
        legs: legs?.length ? legs : null,
        day,
      };
      const ds = planDayDate(plan);
      if (ds) out.push({ plan, ds });
    });
  }
  return out;
}

function buildPlanMatchIndex(allActs) {
  const acts = Array.isArray(allActs) ? allActs : [];
  const byDate = new Map();
  for (const a of acts) {
    if (!a?.date) continue;
    if (!byDate.has(a.date)) byDate.set(a.date, []);
    byDate.get(a.date).push(a);
  }

  const planDays = collectTrainablePlanDays();
  const candidates = [];

  for (const { plan, ds } of planDays) {
    // Busy days stay unmatched — do not let their planned session claim an activity
    // on another day (e.g. Sunday bike marked busy grabbing Monday's commute ride).
    // Agenda events own the day and clear the busy overlay in the UI.
    const hasAgendaEvent = typeof eventsOn === "function" && eventsOn(ds).length > 0;
    if (!hasAgendaEvent && typeof BUSY !== "undefined" && BUSY[ds]) continue;

    // Only activities on the planned calendar day can complete that session.
    const dayActs = byDate.get(ds) || [];
    if (!dayActs.length) continue;
    const hit = matchActsOnSameDay(plan, dayActs);
    if (!hit) continue;
    if (plan.kind === "brick" && !hit.done && !hit.partial) continue;
    // Prefer complete bricks over partial when assigning.
    const completeness = plan.kind === "brick" ? (hit.done ? 2 : 1) : 2;
    candidates.push({
      plan,
      planDs: ds,
      offsetDays: 0,
      adjusted: hit.score,
      completeness,
      hit,
    });
  }

  candidates.sort((a, b) => {
    if (b.completeness !== a.completeness) return b.completeness - a.completeness;
    if (b.adjusted !== a.adjusted) return b.adjusted - a.adjusted;
    if (Math.abs(a.offsetDays) !== Math.abs(b.offsetDays)) {
      return Math.abs(a.offsetDays) - Math.abs(b.offsetDays);
    }
    return String(a.hit.matched?.datetime || "").localeCompare(String(b.hit.matched?.datetime || ""));
  });

  const usedActs = new Set();
  const usedPlans = new Set();
  const byPlanDate = Object.create(null);
  const byDatetime = Object.create(null);

  for (const cand of candidates) {
    if (usedPlans.has(cand.planDs)) continue;
    if (cand.hit.datetimes.some((dt) => usedActs.has(dt))) continue;

    const meta = finalizeMatchMeta(cand.plan, cand.hit.match, cand.hit.matched);
    const byDt = {};
    if (cand.hit.kind === "ebike" || cand.hit.kind === "split") {
      for (const leg of cand.hit.legs) {
        byDt[leg.datetime] = { ...meta.match, leg: cand.hit.kind, totalDist: cand.hit.match.totalDist };
      }
    } else if (cand.hit.kind === "brick") {
      for (const leg of cand.hit.legs) {
        const legCat = leg.cat === "bike" ? "bike" : "run";
        byDt[leg.datetime] = { ...meta.match, leg: legCat };
      }
    } else {
      byDt[cand.hit.matched.datetime] = meta.match;
    }

    const result = {
      trainable: true,
      done: cand.hit.kind === "brick" ? !!cand.hit.done : true,
      partial: cand.hit.kind === "brick" ? !!cand.hit.partial : false,
      matched: cand.hit.matched,
      match: meta.match,
      unmatched: [],
      byDatetime: byDt,
      offsetDays: meta.offsetDays,
      spacing: meta.spacing,
      planDate: cand.planDs,
      plan: cand.plan,
    };

    byPlanDate[cand.planDs] = result;
    usedPlans.add(cand.planDs);
    for (const dt of cand.hit.datetimes) {
      usedActs.add(dt);
      byDatetime[dt] = {
        planDate: cand.planDs,
        plan: cand.plan,
        match: byDt[dt],
        offsetDays: meta.offsetDays,
        spacing: meta.spacing,
      };
    }
  }

  return { byPlanDate, byDatetime };
}

let _planMatchIndex = null;
let _planMatchIndexKey = "";

function planMatchIndexKey(acts) {
  const list = Array.isArray(acts) ? acts : [];
  const head = list[0]?.datetime || "";
  const mid = list.length > 2 ? list[Math.floor(list.length / 2)]?.datetime || "" : "";
  const tail = list.length ? list[list.length - 1]?.datetime || "" : "";
  const weeks = typeof WEEKS !== "undefined" && Array.isArray(WEEKS) ? WEEKS : [];
  const start = typeof START !== "undefined" && START ? ymd(START) : "";
  const busyKey = typeof BUSY !== "undefined" && BUSY
    ? Object.keys(BUSY).sort().join(",")
    : "";
  const fingerprint = weeks.map((w) => (w.days || []).map((d) => {
    const kind = typeof window.dayKind === "function" ? window.dayKind(d) : (d?.kind || d?.[0] || "");
    const km = typeof window.dayKm === "function" ? window.dayKm(d) : (d?.km ?? d?.[2] ?? "");
    const hours = typeof window.dayHours === "function" ? window.dayHours(d) : (d?.hours ?? "");
    return `${kind}:${km}:${hours}`;
  }).join(",")).join("|");
  return `${list.length}:${head}:${mid}:${tail}:${weeks.length}:${start}:${busyKey}:${fingerprint}`;
}

function invalidatePlanMatchIndex() {
  _planMatchIndex = null;
  _planMatchIndexKey = "";
}

function getPlanMatchIndex(acts) {
  const pool = Array.isArray(acts) && acts.length
    ? acts
    : (typeof ACTS !== "undefined" && Array.isArray(ACTS) ? ACTS : []);
  const key = planMatchIndexKey(pool);
  if (_planMatchIndex && _planMatchIndexKey === key) return _planMatchIndex;
  _planMatchIndex = buildPlanMatchIndex(pool);
  _planMatchIndexKey = key;
  return _planMatchIndex;
}

function activityPlanClaim(act, acts) {
  if (!act?.datetime) return null;
  return getPlanMatchIndex(acts).byDatetime[act.datetime] || null;
}

function matchPlanDay(plan, dayActs, allActs) {
  const localActs = Array.isArray(dayActs) ? dayActs : [];
  const wanted = plan ? plannedSportCats(plan.kind) : [];
  if (!plan || !wanted.length) return emptyPlanMatch(localActs, false);

  const planDs = planDayDate(plan);
  const pool = Array.isArray(allActs) && allActs.length
    ? allActs
    : (typeof ACTS !== "undefined" && Array.isArray(ACTS) && ACTS.length ? ACTS : localActs);
  const index = getPlanMatchIndex(pool);
  const assigned = planDs ? index.byPlanDate[planDs] : null;

  if (!assigned) {
    return {
      ...emptyPlanMatch(localActs, true),
      unmatched: localActs.slice(),
    };
  }

  // Local acts not part of this plan day's match (may still be claimed by another day).
  const unmatchedLocal = localActs.filter((a) => !assigned.byDatetime[a.datetime]);

  return {
    ...assigned,
    unmatched: unmatchedLocal,
  };
}

function planDayDone(plan, dayActs, allActs) {
  return matchPlanDay(plan, dayActs, allActs).done;
}

function matchConfidenceLabel(confidence) {
  if (confidence === "high") return tt("day.matchHigh");
  if (confidence === "medium") return tt("day.matchMedium");
  if (confidence === "low") return tt("day.matchLow");
  return tt("day.matched");
}

function matchSummaryExtras(dayMatch) {
  const bits = [];
  const offset = dayMatch?.match?.offsetDays || dayMatch?.offsetDays || 0;
  if (offset) bits.push(matchOffsetLabel(offset));
  if (dayMatch?.spacing?.text) bits.push(dayMatch.spacing.text);
  else if (dayMatch?.match?.spacing?.text) bits.push(dayMatch.match.spacing.text);
  const legs = Number(dayMatch?.match?.legs || 0);
  if (legs > 1) {
    const total = Number(dayMatch.match.totalDist || 0);
    const kind = dayMatch?.plan?.kind || "";
    const volume = total > 0 ? `${total.toFixed(1)} km` : "";
    const hard = MATCH_SPACING_HARD_KINDS.has(kind);
    bits.push(hard
      ? `Matched as ${legs} sessions${volume ? ` · ${volume} combined` : ""}. This planned session is a key one, so one continuous effort usually keeps the training effect better than splitting it.`
      : `Matched as ${legs} sessions${volume ? ` · ${volume} combined` : ""}. Splitting is fine here if the combined work still matches the plan.`);
  }
  return bits.filter(Boolean);
}

function formatMatchDistance(value, planned) {
  if (!(Number(value) > 0)) return "";
  if (planned?.unit === "m" || planned?.cat === "swim") return `${Math.round(Number(value))} m`;
  return typeof fmtDistWithUnit === "function" ? fmtDistWithUnit(value, 1) : `${Number(value).toFixed(1)} km`;
}

/** Why a logged session is Extra instead of the planned workout. Recovery needs no reason. */
function unmatchedActivityReason(act, plan, dayMatch) {
  if (!act) return "";
  const quiet = typeof activityIsQuietExtra === "function" && activityIsQuietExtra(act);
  if (quiet) return "";
  if (!plan || !plannedSportCats(plan.kind).length) {
    return tt("day.extraRest");
  }
  if (dayMatch?.done) return tt("day.extraAlreadyMatched");
  if (typeof activityIsCommute === "function" && activityIsCommute(act) && plan.kind !== "walk" && plan.kind !== "ebike") {
    return tt("day.extraCommute");
  }
  const wanted = plannedSportCats(plan.kind);
  const sportOk = wanted.includes(act.cat) || ((plan.kind === "bike" || plan.kind === "ebike") && (act.cat === "bike" || act.cat === "ebike"));
  if (!sportOk) {
    const plannedSport = plannedLogSport(plan);
    const sportName = (cat) => tt(`day.sport.${cat}`) || KIND_LABEL(cat) || cat;
    return tt("day.extraSport", {
      sport: sportName(act.cat),
      planned: sportName(plannedSport),
    });
  }
  const planned = parsePlannedDistance(plan);
  const dist = matchDistanceScore(planned, act);
  if (planned?.value > 0 && dist.relErr != null && dist.relErr > 0.6) {
    return tt("day.extraDistance", {
      actual: formatMatchDistance(act.dist, planned),
      planned: formatMatchDistance(planned.value, planned),
    });
  }
  return tt("day.unmatchedHint");
}
window.unmatchedActivityReason = unmatchedActivityReason;

const pad = (n) => String(n).padStart(2, "0");
const parseDate = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const daysBetween = (a, b) => Math.round((b - a) / 864e5);
const fmt = (d, opts) => d.toLocaleDateString(
  typeof window.localeTag === "function" ? window.localeTag() : "en-GB",
  opts
);
const short = (d) => fmt(d, { day: "numeric", month: "short" });
const KM_PER_MILE = 1.609344;
const LB_PER_KG = 2.2046226218;
const IMPERIAL_REGIONS = new Set(["US", "LR", "MM"]);

function guessUnitsFromLocale() {
  try {
    const loc = new Intl.Locale(navigator.language || "en").maximize();
    const region = String(loc.region || "").toUpperCase();
    if (IMPERIAL_REGIONS.has(region)) return "imperial";
  } catch { /* ignore */ }
  return "metric";
}

function normalizeUnits(raw) {
  return raw === "imperial" ? "imperial" : "metric";
}

function profileUnits() {
  return normalizeUnits(window.CURRENT_PROFILE?.units);
}

function isImperial() {
  return profileUnits() === "imperial";
}

function distUnit() {
  return isImperial() ? "mi" : "km";
}

function weightUnit() {
  return isImperial() ? "lb" : "kg";
}

function fmtNum(n, digits = 2) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "";
  return String(Number(x.toFixed(digits)));
}

// Raw km number formatting (storage units). Prefer fmtDist for UI.
const fmtKm = (n) => fmtNum(n, 2);

function fmtDist(km, digits = 2) {
  const x = Number(km);
  if (!Number.isFinite(x)) return "";
  return isImperial() ? fmtNum(x / KM_PER_MILE, digits) : fmtNum(x, digits);
}

function fmtDistWithUnit(km, digits = 2) {
  const n = fmtDist(km, digits);
  return n ? `${n} ${distUnit()}` : "";
}

function parseDistInput(value) {
  const x = Number(value);
  if (!Number.isFinite(x)) return NaN;
  return isImperial() ? x * KM_PER_MILE : x;
}

function displayDistValue(km, digits = 2) {
  const n = fmtDist(km, digits);
  return n;
}

function fmtWeight(kg, digits = 1) {
  const x = Number(kg);
  if (!Number.isFinite(x) || x <= 0) return "";
  return isImperial() ? fmtNum(x * LB_PER_KG, digits) : fmtNum(x, digits);
}

function fmtWeightWithUnit(kg, digits = 1) {
  const n = fmtWeight(kg, digits);
  return n ? `${n} ${weightUnit()}` : "";
}

function parseWeightInput(value) {
  const x = Number(value);
  if (!Number.isFinite(x) || x <= 0) return null;
  return isImperial() ? x / LB_PER_KG : x;
}

function parsePaceToSec(str) {
  const m = String(str || "").trim().match(/^(\d+):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function fmtPaceSec(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

function fmtRunPace(paceStr) {
  if (!paceStr) return "";
  if (!isImperial()) return `${paceStr}/km`;
  const sec = parsePaceToSec(paceStr);
  if (sec == null) return `${paceStr}/km`;
  return `${fmtPaceSec(sec * KM_PER_MILE)}/mi`;
}

function fmtBikeSpeed(paceStr) {
  const x = Number(paceStr);
  if (!Number.isFinite(x)) return paceStr ? `${paceStr} km/h` : "";
  if (!isImperial()) return `${fmtNum(x, 1)} km/h`;
  return `${fmtNum(x / KM_PER_MILE, 1)} mph`;
}

function paceSuffix(sport) {
  if (sport === "swim") return " /100m";
  if (sport === "bike" || sport === "ebike") return isImperial() ? " mph" : " km/h";
  return isImperial() ? " /mi" : " /km";
}

function distSuffix(sport) {
  if (sport === "swim") return " m";
  return ` ${distUnit()}`;
}

function logDistUnit(sport) {
  return sport === "swim" ? "m" : distUnit();
}

const fmtPlanLabel = (label) => String(label ?? "").replace(/-?\d+\.\d+/g, (m) => fmtDist(m));
function displayPlanLabel(label) {
  const formatted = fmtPlanLabel(label);
  return typeof translatePlanLabel === "function" ? translatePlanLabel(formatted) : formatted;
}
window.fmtKm = fmtKm;
window.fmtDist = fmtDist;
window.fmtDistWithUnit = fmtDistWithUnit;
window.fmtPlanLabel = fmtPlanLabel;
window.displayPlanLabel = displayPlanLabel;
window.fmtWeight = fmtWeight;
window.fmtWeightWithUnit = fmtWeightWithUnit;
window.parseDistInput = parseDistInput;
window.parseWeightInput = parseWeightInput;
window.distUnit = distUnit;
window.weightUnit = weightUnit;
window.isImperial = isImperial;
window.profileUnits = profileUnits;
window.guessUnitsFromLocale = guessUnitsFromLocale;
window.normalizeUnits = normalizeUnits;
window.displayDistValue = displayDistValue;
window.logDistUnit = logDistUnit;

let START, RACE;
window.syncPlanDates = function syncPlanDates() {
  START = parseDate(PLAN_START);
  RACE = parseDate(MARATHON_DATE);
};
const eventLabel = () => (window.CURRENT_PLAN && window.CURRENT_PLAN.event_name) || "race";

function today() {
  const override = new URLSearchParams(location.search).get("date");
  if (override) return parseDate(override);
  const t = new Date();
  return new Date(t.getFullYear(), t.getMonth(), t.getDate());
}

const weekStart = (wk) => addDays(START, (wk - 1) * 7);
const weekOf = (date) => Math.floor(daysBetween(START, date) / 7) + 1;
const phaseOf = (wk) => PHASES.find((p) => wk >= p.from && wk <= p.to) || PHASES[0] || { name: "", focus: "" };

function categorize(type) {
  if (typeof window.activityFamilyOf === "function") return window.activityFamilyOf(type);
  const t = String(type || "").toLowerCase();
  if (t.includes("run") || t === "trail_run" || t === "treadmill_run" || t === "track_run") return "run";
  if (t.includes("swim") || t === "pool_swim" || t === "open_water_swim") return "swim";
  if (/e[\s_-]*bike|electric[\s_-]*bike|ebiking/.test(t) || t === "ebike") return "ebike";
  if (
    t.includes("cycl") || t.includes("bik") || t.includes("ride") ||
    t.includes("gravel") || t === "mountain_bike" || t === "virtual_ride" || t === "road_ride"
  ) return "bike";
  if (t.includes("ski") || t.includes("snowboard") || t.includes("piste") || t === "alpine_ski") return "ski";
  if (t.includes("walk") || t.includes("hik") || t === "hike") return "walk";
  if (t.includes("strength")) return "strength";
  if (t.includes("kayak") || t.includes("row") || t === "kayaking" || t === "rowing") return "water";
  return "other";
}

function mapCsvRows(rows) {
  return rows.map((r) => {
    const typeKey = r.typeSlug || r["Activity Type"] || "";
    const typeInfo = typeof window.getActivityType === "function"
      ? window.getActivityType(typeKey)
      : { slug: typeKey, name: r["Activity Type"] || typeKey, family: categorize(typeKey), metrics: "distance_pace" };
    const cat = typeInfo.family || categorize(typeKey) || "other";
    const dist = parseFloat(String(r["Distance"] || "").replace(/,/g, ""));
    const when = r["Date"] || "";
    if (!when) return null;
    return {
      datetime: when,
      date: when.slice(0, 10),
      raw: r,
      cat,
      typeSlug: typeInfo.slug || typeKey,
      typeName: typeInfo.name || r["Activity Type"] || typeKey,
      metrics: typeInfo.metrics || "distance_pace",
      title: r["Title"],
      dist: isNaN(dist) ? null : dist,
      time: r["Time"],
      hr: r["Avg HR"] !== "--" ? r["Avg HR"] : null,
      pace: r["Avg Pace"] !== "--" ? r["Avg Pace"] : null,
    };
  }).filter(Boolean);
}

function formatStarted(value) {
  if (!value) return "";
  return String(value).replace("T", " ").slice(0, 19);
}

function mapDbActivity(row) {
  const typeInfo = typeof window.getActivityType === "function"
    ? window.getActivityType(row.activity_type)
    : null;
  const family = typeInfo?.family || categorize(row.activity_type);
  const displayName = typeInfo?.name || row.activity_type;
  const raw = row.raw && typeof row.raw === "object" && Object.keys(row.raw).length
    ? { ...row.raw }
    : {
      "Activity Type": displayName,
      Date: formatStarted(row.started_at),
      Title: row.title,
      Distance: row.distance != null
        ? String(family === "swim" ? Math.round(Number(row.distance)) : Number(Number(row.distance).toFixed(2)))
        : "--",
      Time: row.duration || "--",
      "Avg HR": row.avg_hr != null ? String(row.avg_hr) : "--",
      "Avg Pace": row.avg_pace || "--",
    };
  if (!raw.Date) raw.Date = formatStarted(row.started_at);
  raw.typeSlug = row.activity_type;
  if (!raw["Activity Type"] || raw["Activity Type"] === row.activity_type) {
    raw["Activity Type"] = displayName;
  }
  return mapCsvRows([raw])[0] || null;
}
window.mapDbActivity = mapDbActivity;

function skipActsKey() {
  return `skip-acts:${CURRENT_USER_ID || "anon"}`;
}

function loadLocalActivities() {
  try {
    const raw = localStorage.getItem(skipActsKey());
    if (!raw) return [];
    const rows = JSON.parse(raw);
    return Array.isArray(rows) ? mapCsvRows(rows) : [];
  } catch {
    return [];
  }
}

function saveLocalActivities(rows) {
  localStorage.setItem(skipActsKey(), JSON.stringify(rows));
}

window.typicalWeeklyKm = function typicalWeeklyKm(acts, sport) {
  const cat = sport === "swim" ? "swim" : sport === "bike" ? "bike" : "run";
  const now = today();
  const from = ymd(addDays(now, -28));
  const pool = (acts || []).filter((a) => a.cat === cat && a.dist > 0 && a.date >= from);
  const fallback = (acts || []).filter((a) => a.cat === cat && a.dist > 0).slice(-16);
  const use = pool.length ? pool : fallback;
  if (!use.length) return null;
  const weeks = {};
  use.forEach((a) => {
    const d = parseDate(a.date);
    const mon = ymd(addDays(d, -((d.getDay() + 6) % 7)));
    weeks[mon] = (weeks[mon] || 0) + (a.dist || 0);
  });
  const vals = Object.values(weeks).filter((v) => v > 0).sort((a, b) => a - b);
  if (!vals.length) return null;
  let km = vals[Math.floor(vals.length / 2)];
  if (cat === "swim" && km > 30) km = km / 1000;
  return Math.max(1, Math.round(km * 10) / 10);
};

window.peekActivities = () => {
  if (typeof ACTS !== "undefined" && Array.isArray(ACTS) && ACTS.length) return ACTS;
  if (Array.isArray(window._setupActs) && window._setupActs.length) return window._setupActs;
  if (typeof ACTS !== "undefined" && Array.isArray(ACTS)) return ACTS;
  return [];
};

window.searchPublicEvents = async function searchPublicEvents(q) {
  const safe = String(q || "").trim().replace(/[%_,]/g, "").slice(0, 80);
  if (safe.length < 2) return [];
  const todayStr = ymd(today());
  const runQuery = async (columns) => {
    const { data, error } = await sb.from("race_catalog")
      .select(columns)
      .gte("date", todayStr)
      .ilike("name", `%${safe}%`)
      .order("date")
      .limit(30);
    return { data, error };
  };
  let remote = [];
  try {
    let { data, error } = await runQuery("id,name,date,km,sport,swim_m,bike_km,location");
    if (error) ({ data, error } = await runQuery("id,name,date,km,sport,swim_m,bike_km"));
    if (error) ({ data, error } = await runQuery("id,name,date,km"));
    if (!error && data) remote = data;
  } catch { /* ignore */ }
  const local = typeof window.searchEventCatalog === "function" ? window.searchEventCatalog(safe, { limit: 30 }) : [];
  // Prefer local catalog rows when the same race exists under an older alias
  // (e.g. "Antwerp 10 Miles" vs "Baloise Antwerp 10 Miles").
  const eventDedupeKey = (ev) => {
    const name = String(ev.name || "").toLowerCase()
      .replace(/\bbaloise\b/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
    const km = Number(ev.km);
    const kmKey = Number.isFinite(km) ? km.toFixed(1) : String(ev.km ?? "");
    // Year only: race_catalog and the local catalog can drift by a day.
    const year = String(ev.date || "").slice(0, 4);
    return `${name}|${kmKey}|${year}`;
  };
  const seen = new Set();
  const out = [];
  // Local (canonical Baloise names) first, then remote.
  for (const ev of [...local, ...remote]) {
    const key = eventDedupeKey(ev);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...ev,
      sport: typeof window.inferSportFromEvent === "function" ? window.inferSportFromEvent(ev) : (ev.sport || "run"),
    });
    if (out.length >= 30) break;
  }
  return out;
};

function isCatalogSourceId(id) {
  const s = String(id || "");
  if (!s) return false;
  if (s.startsWith("be2027-") || s.startsWith("cat-")) return true;
  return !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

async function loadActivities() {
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) {
    return Array.isArray(window.VIEW_AS?.acts) ? window.VIEW_AS.acts.slice() : [];
  }
  if (!CURRENT_USER_ID) return [];
  const { data, error } = await sb.from("activities")
    .select("activity_type,started_at,title,distance,duration,avg_hr,max_hr,avg_pace,raw")
    .eq("user_id", CURRENT_USER_ID)
    .order("started_at", { ascending: false });
  if (!error && data) return data.map(mapDbActivity).filter(Boolean);
  return loadLocalActivities();
}
window.loadActivities = loadActivities;


function gearFor(a) {
  const id = GEAR.assignments[a.datetime];
  return id ? GEAR.items.find((g) => g.id === id) : null;
}

function gearTypesFor(cat) {
  if (cat === "bike" || cat === "ebike") return ["bike"];
  if (cat === "run" || cat === "walk") return ["shoes"];
  if (cat === "swim") return ["swimsuit", "wetsuit"];
  if (cat === "strength") return ["kettlebell", "dumbbells", "barbell", "bands", "pullup", "gym"];
  return [];
}

function activityLine(a) {
  const dur = a.time && a.time.startsWith("00:") ? a.time.slice(3) : a.time;
  const gear = gearFor(a);
  const bits = [];
  const label = a.typeName || (typeof YEAR_SPORT_LABEL === "function" ? YEAR_SPORT_LABEL(a.cat) : a.cat) || "Activity";
  if (a.metrics === "duration" || a.cat === "strength" || a.cat === "other") {
    bits.push(label);
  } else if (a.cat === "swim") bits.push(`${label} ${Math.round(Number(a.dist) || 0)} m`);
  else if (a.dist != null) bits.push(`${label} ${fmtDistWithUnit(a.dist)}`);
  else bits.push(label);
  if (dur && a.cat !== "walk") bits.push(dur);
  if (a.pace && a.cat === "run") bits.push(fmtRunPace(a.pace));
  else if (a.pace && a.cat === "swim") bits.push(`${a.pace}/100m`);
  else if (a.pace && (a.cat === "bike" || a.cat === "ebike" || a.cat === "water" || a.cat === "ski")) {
    bits.push(fmtBikeSpeed(a.pace));
  }
  if (a.hr) bits.push(`HR ${a.hr}`);
  if (gear) bits.push(esc(gear.name));
  return bits.join(" · ");
}

/** @deprecated Prefer activityLogSpec — kept for older call sites that key by family. */
const LOG_TYPES = {
  run: { type: "Running", title: "Run", unitKey: "dist", slug: "run" },
  bike: { type: "Ride", title: "Ride", unitKey: "dist", slug: "ride" },
  ebike: { type: "E-Bike", title: "E-bike ride", unitKey: "dist", slug: "ebike" },
  swim: { type: "Pool Swim", title: "Swim", unitKey: "m", slug: "pool_swim" },
  walk: { type: "Walk", title: "Walk", unitKey: "dist", slug: "walk" },
  ski: { type: "Alpine Ski", title: "Ski", unitKey: "dist", slug: "alpine_ski" },
  strength: { type: "Strength", title: "Strength", unitKey: "none", slug: "strength" },
  water: { type: "Kayaking", title: "Kayaking", unitKey: "dist", slug: "kayaking" },
  other: { type: "Other", title: "Other", unitKey: "none", slug: "other" },
};

function resolveLogSpec(value) {
  if (typeof window.activityLogSpec === "function") return window.activityLogSpec(value);
  if (LOG_TYPES[value]) {
    const s = LOG_TYPES[value];
    return { ...s, family: value, metrics: value === "swim" ? "swim" : (value === "strength" || value === "other" ? "duration" : "distance_pace") };
  }
  return { ...LOG_TYPES.run, family: "run", metrics: "distance_pace" };
}

function isManualActivity(a) {
  return String(a?.raw?.Source || "").toLowerCase() === "manual";
}

function stravaActivityId(a) {
  const id = Number(a?.raw?.stravaActivityId);
  return Number.isFinite(id) && id > 0 ? id : 0;
}

function isStravaActivity(a) {
  return String(a?.raw?.Source || "") === "strava-api" || stravaActivityId(a) > 0;
}

function actsForCoach(acts = ACTS) {
  if (STRAVA.shareWithCoach) return acts || [];
  return (acts || []).filter((a) => !isStravaActivity(a));
}

function stravaViewLink(a) {
  const id = stravaActivityId(a);
  if (!id) return "";
  return `<a class="strava-view" href="https://www.strava.com/activities/${id}" target="_blank" rel="noopener">View on Strava</a>`;
}

function plannedLogSport(plan) {
  if (!plan) return "run";
  if (plan.kind === "ski" || plan.kind === "walk" || plan.kind === "swim" || plan.kind === "bike" || plan.kind === "ebike" || plan.kind === "strength") {
    return plan.kind;
  }
  const label = String(plan.label || "").toLowerCase();
  if (/\bski|skiing\b/.test(label)) return "ski";
  if (/\bwalk|walking\b/.test(label)) return "walk";
  if (/\bswim\b/.test(label)) return "swim";
  if (/\bbike|cycl|ride\b/.test(label)) return "bike";
  if (/\bstrength|gym|weights\b/.test(label)) return "strength";
  const wanted = KIND_MATCH[plan.kind] || [];
  return wanted[0] || "run";
}

function formatHms(sec) {
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function parseDurationInput(raw) {
  const text = String(raw || "").trim();
  if (!text) return { text: null, sec: null };
  if (/^\d{1,3}$/.test(text)) {
    const mins = Number(text);
    if (!(mins > 0 && mins < 24 * 60)) throw new Error("Time should be minutes, mm:ss or hh:mm:ss.");
    return { text: formatHms(mins * 60), sec: mins * 60 };
  }
  const parts = text.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) throw new Error("Time should be minutes, mm:ss or hh:mm:ss.");
  let sec = 0;
  if (parts.length === 2) {
    if (parts[1] >= 60) throw new Error("Seconds must be under 60.");
    sec = parts[0] * 60 + parts[1];
  } else if (parts.length === 3) {
    if (parts[1] >= 60 || parts[2] >= 60) throw new Error("Minutes and seconds must be under 60.");
    sec = parts[0] * 3600 + parts[1] * 60 + parts[2];
  } else {
    throw new Error("Time should be minutes, mm:ss or hh:mm:ss.");
  }
  if (!(sec > 0 && sec < 24 * 3600)) throw new Error("Enter a session time under 24 hours.");
  return { text: formatHms(sec), sec };
}

function computeAvgPace(cat, dist, sec) {
  if (!(sec > 0) || typeof fmtPace !== "function") return null;
  if (cat === "strength" || cat === "other") return null;
  if (!(dist > 0)) return null;
  if (cat === "run" || cat === "walk") return fmtPace(sec / dist);
  if (cat === "swim") return fmtPace(sec / (dist / 100));
  if (cat === "bike" || cat === "ebike" || cat === "water" || cat === "ski") {
    return (dist / (sec / 3600)).toFixed(1);
  }
  return null;
}

function uniqueStartedAt(ds) {
  const now = new Date();
  let t = ds === ymd(today())
    ? `${ds} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
    : `${ds} 12:00:00`;
  const taken = new Set(ACTS.map((a) => a.datetime));
  while (taken.has(t)) {
    const [date, time] = t.split(" ");
    const [h, m, s] = time.split(":").map(Number);
    const next = parseDate(date);
    next.setHours(h, m, s + 1);
    t = `${ymd(next)} ${pad(next.getHours())}:${pad(next.getMinutes())}:${pad(next.getSeconds())}`;
  }
  return t;
}

function logSessionFields(sport, { distance = "", duration = "", hr = "", date = "", showDate = false } = {}) {
  const opts = typeof window.activityLogOptions === "function" ? window.activityLogOptions() : [];
  const familyDefault = (typeof window.FAMILY_DEFAULT_SLUG === "object" && window.FAMILY_DEFAULT_SLUG[sport]) || sport;
  const selected = opts.some((o) => o.value === sport) ? sport : familyDefault;
  const spec = resolveLogSpec(selected);
  const durationOnly = spec.metrics === "duration" || spec.unitKey === "none";
  const swim = spec.family === "swim" || spec.metrics === "swim";
  const unit = durationOnly ? "" : (typeof logDistUnit === "function" ? logDistUnit(spec.family) : (swim ? "m" : "km"));
  const displayDist = distance === "" || distance == null
    ? ""
    : (swim ? String(distance) : (typeof displayDistValue === "function" ? displayDistValue(distance) : distance));
  const option = (value, label) => `<option value="${esc(value)}" ${selected === value ? "selected" : ""}>${esc(label)}</option>`;
  const typeOptions = (opts.length
    ? opts
    : [
      { value: "run", label: "Run" },
      { value: "ride", label: "Bike" },
      { value: "ebike", label: "E-bike" },
      { value: "pool_swim", label: "Swim" },
      { value: "walk", label: "Walk" },
      { value: "alpine_ski", label: "Ski" },
      { value: "strength", label: "Strength" },
    ]
  ).map((o) => option(o.value, o.label)).join("");
  return `
    ${showDate ? `
      <label>Date
        <input type="date" name="date" required max="${ymd(today())}" value="${esc(date || ymd(today()))}" />
      </label>` : ""}
    <label>Type
      <select name="type" data-action-change="log-type-changed">
        ${typeOptions}
        <option value="__new__">${esc(tt("act.addType") !== "act.addType" ? tt("act.addType") : "Add type…")}</option>
      </select>
    </label>
    <label class="log-new-type" hidden>
      New type name
      <input type="text" name="newTypeName" maxlength="80" placeholder="e.g. Pilates" autocomplete="off" />
    </label>
    ${durationOnly ? "" : `
    <label>Distance (<span data-unit>${esc(unit)}</span>)
      <input type="number" name="distance" ${durationOnly ? "" : "required"} min="${swim ? "25" : "0.1"}" step="${swim ? "25" : "0.01"}" value="${esc(displayDist)}" />
    </label>`}
    <label>Time ${durationOnly ? "" : `<span class="opt">(optional)</span>`}
      <input type="text" name="duration" ${durationOnly ? "required" : ""} placeholder="45:00" inputmode="numeric" autocomplete="off" value="${esc(duration)}" />
    </label>
    <label>Avg HR <span class="opt">(optional)</span>
      <input type="number" name="hr" min="40" max="220" step="1" placeholder="bpm" value="${esc(hr)}" />
    </label>`;
}

function logSessionForm(ds, plan, dayActs) {
  if (parseDate(ds) > today()) return "";
  const dayMatch = matchPlanDay(plan, dayActs, typeof ACTS !== "undefined" ? ACTS : dayActs);
  if (dayMatch.done) return "";
  const label = dayMatch.trainable ? tt("act.markDone") : tt("act.logSession");
  return `
    <section class="log-session">
      <button class="button" type="button" data-action="open-log-session" data-date="${esc(ds)}">${esc(label)}</button>
    </section>`;
}

let activityLogOpen = false;
let activityLogDraft = null;

function captureActivityLogDraft() {
  // Kept for older callers; logging now uses #log-dialog.
  const form = document.querySelector("#log-dialog .log-form");
  if (!form) return;
  activityLogDraft = Object.fromEntries(new FormData(form));
}

function logSessionDialogHtml({ date, sport, distance = "", duration = "", hr = "", showDate = false, title = "" } = {}) {
  const heading = title || (showDate ? tt("act.logSession") : tt("act.markDone"));
  return `
    <div class="dialog-body log-dialog-body">
      <header class="dialog-head">
        <div>
          <div class="eyebrow">${esc(tt("act.log"))}</div>
          <h2>${esc(heading)}</h2>
          <p class="muted small-text">${esc(tt("act.logHint"))}</p>
        </div>
        <button class="icon-button" type="button" data-action="close-log-dialog" aria-label="${esc(tt("common.close"))}">✕</button>
      </header>
      <form class="log-form log-form-dialog" data-date="${esc(date || "")}">
        <div class="log-fields${showDate ? " log-fields-dated" : ""}">
          ${logSessionFields(sport, { showDate, date, distance, duration, hr })}
        </div>
        <div class="form-actions">
          <span class="form-error"></span>
          <button class="button ghost small" type="button" data-action="close-log-dialog">${esc(tt("common.cancel"))}</button>
          <button class="button small" type="submit">${esc(tt("act.saveSession"))}</button>
        </div>
      </form>
    </div>`;
}

function openLogSessionDialog(opts = {}) {
  const dialog = document.getElementById("log-dialog");
  if (!dialog) return;
  const ds = String(opts.date || ymd(today())).slice(0, 10);
  const plan = opts.plan || planFor(ds);
  const family = LOG_TYPES[opts.sport] ? opts.sport : plannedLogSport(plan);
  const sport = (typeof window.FAMILY_DEFAULT_SLUG === "object" && window.FAMILY_DEFAULT_SLUG[family]) || family;
  const prefill = opts.distance != null
    ? opts.distance
    : (plan && family !== "swim" && Number(plan.km) > 0 ? plan.km : "");
  const showDate = !!opts.showDate;
  const trainable = !!(plan && matchPlanDay(plan, (ACTS || []).filter((a) => a.date === ds), ACTS).trainable);
  dialog.innerHTML = logSessionDialogHtml({
    date: ds,
    sport,
    distance: prefill,
    duration: opts.duration || "",
    hr: opts.hr || "",
    showDate,
    title: opts.title || (showDate ? tt("act.logSession") : (trainable ? tt("act.markDone") : tt("act.logSession"))),
  });
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  bindLogTypeSelect(dialog);
  const focusEl = dialog.querySelector("[name=distance]") || dialog.querySelector("[name=duration]");
  focusEl?.focus();
}

function bindLogTypeSelect(root = document) {
  const sel = root.querySelector?.("select[name=type]") || root.matches?.("select[name=type]") && root;
  if (!sel) return;
  sel.addEventListener("change", () => {
    const form = sel.closest("form");
    if (!form) return;
    const newWrap = form.querySelector(".log-new-type");
    const isNew = sel.value === "__new__";
    if (newWrap) newWrap.hidden = !isNew;
    if (isNew) {
      form.querySelector("[name=newTypeName]")?.focus();
      return;
    }
    const spec = resolveLogSpec(sel.value);
    const fields = form.querySelector(".log-fields");
    if (!fields) return;
    const ds = form.dataset.date || form.querySelector("[name=date]")?.value || "";
    const showDate = !!form.querySelector("[name=date]");
    fields.innerHTML = logSessionFields(sel.value, {
      showDate,
      date: ds,
      distance: form.querySelector("[name=distance]")?.value || "",
      duration: form.querySelector("[name=duration]")?.value || "",
      hr: form.querySelector("[name=hr]")?.value || "",
    });
    bindLogTypeSelect(form);
    // Keep selection after re-render
    const next = form.querySelector("select[name=type]");
    if (next) next.value = spec.slug;
  });
}

function closeLogSessionDialog() {
  const dialog = document.getElementById("log-dialog");
  if (!dialog) return;
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
  dialog.innerHTML = "";
  activityLogOpen = false;
  activityLogDraft = null;
}

// ---------- Rendering helpers ----------

let EVENTS = [];
let eventFormDraft = null;
let eventFollowUpId = null;
let eventEditingId = null;
let eventPersonalDraft = null;
let eventsPageTab = "agenda"; // agenda | calendar
let catalogFilters = { sport: "all", minKm: 0, maxKm: null, q: "" };
let catalogFiltersOpen = false;
let catalogMonth = null; // YYYY-MM
let catalogSelectedDay = null; // YYYY-MM-DD

function captureEventFormDraft(formEl) {
  const form = formEl || document.querySelector("#app .event-form");
  if (!form) return;
  if (form.hidden) {
    if (!eventEditingId) eventFormDraft = null;
    return;
  }
  syncLegsJson(form);
  const fields = Object.fromEntries(new FormData(form));
  if (fields.legs_json) {
    try { fields.legs = JSON.parse(fields.legs_json); } catch { /* keep string */ }
  }
  eventFormDraft = {
    open: true,
    locked: form.classList.contains("from-public"),
    ownEvent: form.dataset.ownEvent === "1",
    editId: form.dataset.editId || eventEditingId || null,
    fields,
  };
  if (form.dataset.editId) eventEditingId = form.dataset.editId;
}
function rememberEventForm(form) {
  captureEventFormDraft(form);
}

function captureEventPersonalDraft(formEl) {
  const form = formEl || document.querySelector("#app .event-personal.is-followup");
  if (!form) return;
  const id = form.dataset.id;
  if (!id || (eventFollowUpId && String(id) !== String(eventFollowUpId))) return;
  eventPersonalDraft = {
    id: String(id),
    effort: form.effort?.value || "",
    note: form.querySelector("[name=note]")?.value || "",
  };
}
function rememberEventPersonal(form) {
  captureEventPersonalDraft(form);
}

function restoreEventFormDraft(root) {
  const form = root.querySelector(".event-form");
  if (!form || !eventFormDraft?.open) return;
  if (eventFormDraft.editId) form.dataset.editId = eventFormDraft.editId;
  if (eventFormDraft.ownEvent) form.dataset.ownEvent = "1";
  if (eventFormDraft.locked) setAgendaEventLocked(form, true);
  syncAgendaEventMode(form);
  const search = form.querySelector("input[name=event_search]");
  if (search && !eventFormDraft.locked && !eventFormDraft.ownEvent && search.value.trim().length >= 2) {
    search.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

function syncAgendaEventMode(form) {
  if (!form) return;
  const showFields = form.dataset.ownEvent === "1"
    || form.classList.contains("from-public")
    || !!form.dataset.editId;
  const canBack = form.dataset.ownEvent === "1"
    && !form.classList.contains("from-public")
    && !form.dataset.editId;
  form.querySelector(".event-entry")?.toggleAttribute("hidden", showFields);
  form.querySelector("[data-action=agenda-back-search]")?.toggleAttribute("hidden", !canBack);
  form.querySelector(".event-own-fields")?.toggleAttribute("hidden", !showFields);
  if (form.date) form.date.required = showFields;
  if (form.name) form.name.required = showFields;
}

function agendaFieldsFromEvent(ev) {
  if (!ev) return {};
  const start = String(ev.date || "").slice(0, 10);
  const end = String(ev.end_date || ev.date || "").slice(0, 10);
  const multi = !!(start && end && end > start);
  let legs = Array.isArray(ev.legs) ? ev.legs : [];
  if (!legs.some((leg) => (leg.items || []).length)) {
    legs = [{ date: start, items: itemsFromEventSummary(ev) }];
  }
  const sport = ev.sport || "run";
  let preset = typeof window.inferPresetFromEvent === "function"
    ? window.inferPresetFromEvent(sport, ev)
    : "custom";
  if (!preset) preset = Number(ev.km) > 0 ? "custom" : "";
  return {
    date: start,
    end_date: end,
    multi_day: multi ? "yes" : "no",
    name: ev.name || "",
    location: ev.location || "",
    kind: ev.kind || "race",
    sport,
    km: ev.km != null ? String(ev.km) : "",
    event_note: ev.event_note || "",
    is_public: ev.is_public ? "yes" : "no",
    legs,
    legs_json: JSON.stringify(legs),
    swim_m: ev.swim_m != null ? String(ev.swim_m) : "",
    bike_km: ev.bike_km != null ? String(ev.bike_km) : "",
    source_id: ev.source_id || "",
    preset,
  };
}

function eventSharesPublicly(ev) {
  return !!(ev && (ev.is_public || ev.source_id));
}

function openEventFormForEdit(ev) {
  if (!ev?.id) return;
  captureEventPersonalDraft();
  document.getElementById("day-dialog")?.close();
  // Public / catalog masterdata: effort (+ personal note) in a popup.
  if (ev.source_id || ev.is_public) {
    eventEditingId = null;
    eventFormDraft = null;
    eventPersonalDraft = {
      id: String(ev.id),
      effort: ev.effort === "steady" ? "other" : (ev.effort || ""),
      note: ev.note || "",
    };
    openEffortDialog(ev, { pendingDeleteOnCancel: false });
    return;
  }
  // Private own event: full editable fields in a popup (Cancel + Save).
  eventFollowUpId = null;
  eventEditingId = String(ev.id);
  eventFormDraft = {
    open: true,
    locked: false,
    ownEvent: true,
    editId: String(ev.id),
    fields: agendaFieldsFromEvent(ev),
  };
  openEventEditDialog(ev);
}

function ensureEventEditDialog() {
  let dialog = document.getElementById("event-edit-dialog");
  if (dialog && !dialog.querySelector("[data-event-edit-form]")) {
    dialog.remove();
    dialog = null;
  }
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.id = "event-edit-dialog";
  dialog.className = "app-sheet-dialog event-edit-dialog";
  dialog.innerHTML = `
    <div class="dialog-body" data-event-edit-body>
      <div class="dialog-head">
        <h2>${esc(tt("events.edit"))}</h2>
        <button class="icon-btn" type="button" data-action="toggle-form" aria-label="${esc(tt("common.cancel"))}">×</button>
      </div>
      <div data-event-edit-form></div>
    </div>`;
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeEventEditDialog();
  });
  document.body.appendChild(dialog);
  return dialog;
}

function closeEventEditDialog() {
  const dialog = document.getElementById("event-edit-dialog");
  if (!dialog) return;
  try { if (dialog.open) dialog.close(); } catch { /* ignore */ }
  const formHost = dialog.querySelector("[data-event-edit-form]");
  if (formHost) formHost.innerHTML = "";
  eventEditingId = null;
  eventFormDraft = null;
}

function openEventEditDialog(ev) {
  if (!ev?.id) return;
  // Same sheet look as day-dialog — only the event form, no agenda card chrome.
  const dialog = ensureEventEditDialog();
  const formHost = dialog.querySelector("[data-event-edit-form]");
  const title = dialog.querySelector(".dialog-head h2");
  if (!formHost) return;
  if (title) title.textContent = tt("events.edit");
  const now = typeof today === "function" ? today() : new Date();
  const upcoming = typeof upcomingEventsList === "function"
    ? upcomingEventsList(now, ACTS)
    : [];
  const wrap = document.createElement("div");
  wrap.innerHTML = eventsCard(now, upcoming, { acts: ACTS });
  const form = wrap.querySelector(".event-form");
  if (!form) return;
  form.hidden = false;
  form.dataset.ownEvent = "1";
  form.dataset.editId = String(ev.id);
  setAgendaEventLocked(form, false);
  syncAgendaEventMode(form);
  formHost.innerHTML = "";
  formHost.appendChild(form);
  if (!dialog.open) {
    try { dialog.showModal(); } catch { dialog.setAttribute("open", ""); }
  }
}
window.closeEventEditDialog = closeEventEditDialog;
const EFFORT_LABEL = { easy: "easy", steady: "steady", race: "race pace", other: "something else" };

function effortLabel(effort) {
  return EFFORT_LABEL[effort] || "easy";
}

function clipText(value, max) {
  return String(value || "").trim().slice(0, max);
}

function columnMissing(error, column) {
  const msg = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`;
  return error?.code === "PGRST204" || error?.code === "42703" || msg.includes(column);
}
const LONG_KINDS = ["long", "event", "race"];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

async function loadEvents() {
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) {
    return Array.isArray(window.VIEW_AS?.events) ? window.VIEW_AS.events.slice() : [];
  }
  if (!CURRENT_USER_ID) return [];
  const { data, error } = await sb.from("events").select("*").eq("user_id", CURRENT_USER_ID).order("date");
  if (error) return [];
  return data || [];
}
window.loadEvents = loadEvents;
window.peekEvents = () => EVENTS;

function ownsEvent(ev) {
  return !!(ev && !ev.source_id);
}

const eventsOn = (dateStr) => {
  const ds = String(dateStr || "").slice(0, 10);
  return EVENTS.filter((e) => (
    typeof window.eventCoversDate === "function"
      ? window.eventCoversDate(e, ds)
      : eventDay(e) === ds
  ));
};

function isGoalRace(ev) {
  if (!ev) return false;
  const plan = window.CURRENT_PLAN;
  if (!plan?.event_date) return false;
  const start = String(ev.date || "").slice(0, 10);
  if (!start) return false;
  // Only the *active plan's* goal race — other race:true agenda events (e.g. Gent
  // while training for Ironman) must still weave into the plan weeks.
  if (String(plan.event_date).slice(0, 10) === start) {
    if (!plan.event_name || plan.event_name === ev.name) return true;
  }
  if (plan.event_end_date && plan.event_name && plan.event_name === ev.name) {
    const end = typeof window.eventEndYmd === "function" ? window.eventEndYmd(ev) : start;
    return String(plan.event_date).slice(0, 10) === start
      && String(plan.event_end_date).slice(0, 10) === String(end).slice(0, 10);
  }
  return false;
}

// An added event that the plan doesn't account for yet: flag when the same week already has a long run.
function eventConflict(week, dayIndex, ev) {
  if (ev.km < 8) return "";
  const otherLong = week.days.findIndex((d, i) => {
    const kind = typeof window.dayKind === "function" ? window.dayKind(d) : (d?.kind || d?.[0]);
    return i !== dayIndex && LONG_KINDS.includes(kind);
  });
  if (otherLong === -1) return "";
  const label = typeof window.dayLabel === "function" ? window.dayLabel(week.days[otherLong]) : (week.days[otherLong]?.label || week.days[otherLong]?.[1] || "");
  return `This week also has a long run on ${DAY_NAMES()[otherLong]} (${esc(fmtPlanLabel(label))}). Consider letting the event replace it so you don't stack two longs.`;
}

function eventLines(week, dayIndex, ds) {
  const day = week.days[dayIndex] || {};
  const kind = typeof window.dayKind === "function" ? window.dayKind(day) : (day?.kind || day?.[0]);
  const label = typeof window.dayLabel === "function" ? window.dayLabel(day) : (day?.label || day?.[1] || "");
  return eventsOn(ds).map((ev) => {
    const name = String(ev?.name || "");
    // Day/session already names this event (or is the woven event day) — week ★ badge is enough.
    if (kind === "event" || kind === "race") return "";
    if (name && String(label).includes(name)) return "";
    const conflict = eventConflict(week, dayIndex, ev);
    const multi = !!(ev.end_date && ev.end_date > ev.date);
    const distBit = multi || !(Number(ev.km) >= 1) ? "" : ` · ${fmtDistWithUnit(ev.km)}`;
    return `
      <div class="event-note">★ ${esc(ev.name)}${distBit} · ${effortLabel(ev.effort)}${ev.note ? ` — ${esc(ev.note)}` : ""}</div>
      ${conflict ? `<div class="event-warn">${conflict}</div>` : ""}`;
  }).join("");
}

// ---------- Feedback & day details ----------

let FEEDBACK = { weeks: {}, activities: {} };
let BUSY = {};
let CHANGES = [];
let GEAR = { items: [], assignments: {} };

async function loadBusy() {
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) {
    return { ...(window.VIEW_AS?.busy || {}) };
  }
  if (!CURRENT_USER_ID) return {};
  const { data, error } = await sb.from("busy_days").select("*").eq("user_id", CURRENT_USER_ID);
  if (error) return {};
  return Object.fromEntries((data || []).map((r) => [r.date, { reason: r.reason, session: r.session }]));
}
async function loadChanges() {
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) {
    return Array.isArray(window.VIEW_AS?.changes) ? window.VIEW_AS.changes.slice() : [];
  }
  if (!CURRENT_USER_ID) return [];
  const { data, error } = await sb.from("changes").select("*").eq("user_id", CURRENT_USER_ID).order("created_at", { ascending: false });
  if (error) return [];
  return (data || []).map((c) => ({ ...c, createdAt: c.created_at }));
}

async function loadFeedback() {
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) {
    const fb = window.VIEW_AS?.feedback;
    return fb
      ? { weeks: { ...(fb.weeks || {}) }, activities: { ...(fb.activities || {}) } }
      : { weeks: {}, activities: {} };
  }
  if (!CURRENT_USER_ID) return { weeks: {}, activities: {} };
  const [{ data: weeks }, { data: acts }] = await Promise.all([
    sb.from("week_feedback").select("week,text").eq("user_id", CURRENT_USER_ID),
    sb.from("activity_feedback").select("started_at,text").eq("user_id", CURRENT_USER_ID),
  ]);
  const weekMap = {};
  for (const row of weeks || []) weekMap[String(row.week)] = row.text;
  const actMap = {};
  for (const row of acts || []) actMap[formatStarted(row.started_at)] = row.text;
  return { weeks: weekMap, activities: actMap };
}

function hasPlan() {
  return !!(window.CURRENT_PLAN && Array.isArray(window.WEEKS) && window.WEEKS.length && window.PLAN_START);
}

function weekRunKm(week, acts) {
  const from = ymd(weekStart(week.wk)), to = ymd(addDays(weekStart(week.wk), 6));
  return acts.filter((a) => a.cat === "run" && a.date >= from && a.date <= to).reduce((s, a) => s + (a.dist || 0), 0);
}

function mondayOf(date) {
  return addDays(date, -((date.getDay() + 6) % 7));
}

function planFor(ds) {
  if (!hasPlan()) return null;
  const date = parseDate(ds);
  if (Number.isNaN(date.getTime())) return null;
  const wk = weekOf(date);
  const week = WEEKS[wk - 1];
  if (!week || date < START) return null;
  const i = daysBetween(weekStart(wk), date);
  const day = week.days?.[i];
  if (!day) return null;
  const kind = typeof window.dayKind === "function" ? window.dayKind(day) : (day.kind || day[0]);
  const label = typeof window.dayLabel === "function" ? window.dayLabel(day) : (day.label || day[1] || "");
  const km = typeof window.dayKm === "function" ? window.dayKm(day) : (Number(day.km ?? day[2]) || null);
  const hours = typeof window.dayHours === "function" ? window.dayHours(day) : (Number(day.hours) || null);
  const legs = typeof window.dayLegs === "function" ? window.dayLegs(day) : (day.legs || null);
  return {
    week,
    i,
    kind,
    label: fmtPlanLabel(label),
    km: km > 0 ? km : null,
    hours: hours > 0 ? hours : null,
    legs: legs?.length ? legs : null,
    day,
  };
}

// The week to review: this week once something is logged in it, otherwise last week.
function reviewWeek(acts, now) {
  const wk = weekOf(now);
  const cur = WEEKS[wk - 1];
  if (!cur) return null;
  const s = ymd(weekStart(wk));
  const hasActs = acts.some((a) => a.date >= s && a.date <= ymd(now) && a.cat !== "walk");
  return hasActs || wk === 1 ? cur : WEEKS[wk - 2];
}

function reviewWeekActs(week, acts) {
  if (!week) return [];
  const from = ymd(weekStart(week.wk));
  const to = ymd(addDays(weekStart(week.wk), 6));
  return (acts || []).filter((a) => a.date >= from && a.date <= to && a.cat !== "walk");
}

function feedbackFingerprint(week, acts = ACTS) {
  const rows = reviewWeekActs(week, acts)
    .map((a) => `${a.datetime}|${a.cat}|${a.dist ?? ""}|${a.time || ""}|${a.pace || ""}|${a.hr || ""}`)
    .sort();
  return hashText([week.wk, ...rows].join("\n"));
}

function feedbackIsCurrent(week, acts = ACTS) {
  if (!week || !WEEK_FEEDBACK_STAMP) return false;
  return WEEK_FEEDBACK_STAMP.week === week.wk
    && WEEK_FEEDBACK_STAMP.fingerprint === feedbackFingerprint(week, acts);
}

function reviewBlock(week, acts, now) {
  const note = FEEDBACK.weeks[String(week.wk)];
  return `
    ${note ? `<p class="coach-text">${esc(note)}</p>` : ""}
    <p class="auto-text">${esc(weekFeedback(week, acts, now))}</p>`;
}

function reviewCard(acts, now, opts = {}) {
  const week = reviewWeek(acts, now);
  if (!week) return "";
  const isCurrent = week.wk === weekOf(now);
  const sessions = reviewWeekActs(week, acts);
  const aiActs = actsForCoach(acts);
  const aiSessions = reviewWeekActs(week, aiActs);
  const writing = FEEDBACK_STATUS === "writing";
  const hasNote = !!FEEDBACK.weeks[String(week.wk)];
  const planNote = opts.includePlanNote ? String(week.note || "").trim() : "";
  const current = aiSessions.length > 0 && feedbackIsCurrent(week, aiActs);
  const showButton = writing || (aiSessions.length > 0 && !current);
  const label = writing ? "Writing…" : hasNote ? "Update feedback" : "Request feedback";
  const stamped = WEEK_FEEDBACK_STAMP?.week === week.wk && !!WEEK_FEEDBACK_STAMP.fingerprint;
  const hiddenStrava = sessions.length > aiSessions.length;
  const hintParts = [];
  if (writing) hintParts.push("Writing feedback from this week's sessions.");
  else if (hasNote && stamped && !current) hintParts.push("New sessions since this coach note.");
  if (hiddenStrava) hintParts.push("Strava sessions stay in your log. Allow AI coach sharing on Connections to include them.");
  const hint = hintParts.join(" ");
  return `
    <section class="card review">
      <div class="card-head">
        <div>
          <div class="eyebrow">${isCurrent ? tt("home.thisWeekReview") : tt("home.lastWeekReview")}</div>
          <h2>${tt("home.weekFeedbackTitle", { week: week.wk })}</h2>
        </div>
        ${showButton ? `<button type="button" class="button ghost small" data-action="request-feedback"${writing ? " disabled" : ""}>${label}</button>` : ""}
      </div>
      ${reviewBlock(week, acts, now)}
      ${planNote ? `<p class="week-review-note">${esc(planNote)}</p>` : ""}
      ${hint ? `<p class="muted small-text">${hint}</p>` : ""}
    </section>`;
}

const STAT_FIELDS = {
  run: [
    ["Distance", "Distance", distSuffix("run")], ["Time", "Time"], ["Moving time", "Moving Time"], ["Avg pace", "Avg Pace", paceSuffix("run")],
    ["Best pace", "Best Pace", paceSuffix("run")], ["Grade-adj. pace", "Avg GAP", paceSuffix("run")], ["Avg HR", "Avg HR", " bpm"], ["Max HR", "Max HR", " bpm"],
    ["Aerobic TE", "Aerobic TE"], ["Effect", "TE Label"], ["Cadence", "Avg Run Cadence", " spm"], ["Stride length", "Avg Stride Length", " m"],
    ["Ground contact", "Avg Ground Contact Time", " ms"], ["Vertical ratio", "Avg Vertical Ratio", " %"], ["Vertical osc.", "Avg Vertical Oscillation", " cm"],
    ["Avg power", "Avg Power", " W"], ["Ascent", "Total Ascent", " m"], ["Calories", "Calories", " kcal"], ["Steps", "Steps"],
    ["Laps", "Number of Laps"], ["Body Battery", "Body Battery Drain"],
  ],
  swim: [
    ["Distance", "Distance", " m"], ["Time", "Time"], ["Moving time", "Moving Time"], ["Avg pace", "Avg Pace", " /100m"],
    ["Best pace", "Best Pace", " /100m"], ["Avg HR", "Avg HR", " bpm"], ["Max HR", "Max HR", " bpm"], ["Aerobic TE", "Aerobic TE"],
    ["Total strokes", "Total Strokes"], ["Swolf", "Avg. Swolf"], ["Stroke rate", "Avg Stroke Rate", " /min"], ["Lengths", "Number of Laps"],
    ["Calories", "Calories", " kcal"],
  ],
  bike: [
    ["Distance", "Distance", distSuffix("bike")], ["Time", "Time"], ["Moving time", "Moving Time"], ["Avg speed", "Avg Pace", paceSuffix("bike")],
    ["Max speed", "Best Pace", paceSuffix("bike")], ["Avg HR", "Avg HR", " bpm"], ["Max HR", "Max HR", " bpm"], ["Aerobic TE", "Aerobic TE"],
    ["Ascent", "Total Ascent", " m"], ["Calories", "Calories", " kcal"], ["Body Battery", "Body Battery Drain"],
  ],
  ebike: [
    ["Distance", "Distance", distSuffix("ebike")], ["Time", "Time"], ["Moving time", "Moving Time"], ["Avg speed", "Avg Pace", paceSuffix("ebike")],
    ["Max speed", "Best Pace", paceSuffix("ebike")], ["Avg HR", "Avg HR", " bpm"], ["Max HR", "Max HR", " bpm"], ["Aerobic TE", "Aerobic TE"],
    ["Ascent", "Total Ascent", " m"], ["Calories", "Calories", " kcal"], ["Body Battery", "Body Battery Drain"],
  ],
  walk: [
    ["Distance", "Distance", distSuffix("walk")], ["Time", "Time"], ["Avg HR", "Avg HR", " bpm"], ["Steps", "Steps"], ["Calories", "Calories", " kcal"],
  ],
  ski: [
    ["Distance", "Distance", distSuffix("ski")], ["Time", "Time"], ["Moving time", "Moving Time"], ["Avg speed", "Avg Pace", paceSuffix("bike")],
    ["Avg HR", "Avg HR", " bpm"], ["Max HR", "Max HR", " bpm"], ["Ascent", "Total Ascent", " m"], ["Calories", "Calories", " kcal"],
  ],
  strength: [
    ["Time", "Time"], ["Avg HR", "Avg HR", " bpm"], ["Max HR", "Max HR", " bpm"], ["Calories", "Calories", " kcal"],
    ["Aerobic TE", "Aerobic TE"], ["Body Battery", "Body Battery Drain"],
  ],
  water: [
    ["Distance", "Distance", distSuffix("bike")], ["Time", "Time"], ["Moving time", "Moving Time"], ["Avg speed", "Avg Pace", paceSuffix("bike")],
    ["Avg HR", "Avg HR", " bpm"], ["Max HR", "Max HR", " bpm"], ["Calories", "Calories", " kcal"],
  ],
  other: [
    ["Time", "Time"], ["Avg HR", "Avg HR", " bpm"], ["Max HR", "Max HR", " bpm"], ["Calories", "Calories", " kcal"],
  ],
};

function formatTeLabel(raw) {
  const text = String(raw || "").trim();
  if (!text || text === "--") return "";
  return text
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatStatValue(a, key, raw) {
  let v = String(raw || "").replace(/^'/, "");
  if (/^\d\d:\d\d:\d\d$/.test(v) && v.startsWith("00:")) v = v.slice(3);
  if (key === "TE Label") return formatTeLabel(v) || v;
  if (key === "Aerobic TE" || key === "Anaerobic TE") {
    const n = Number(v);
    if (Number.isFinite(n)) return fmtNum(n, 1);
  }
  if (key === "Avg Run Cadence" || key === "Avg Stroke Rate" || key === "Avg Power" || key === "Avg. Swolf") {
    const n = Number(v);
    if (Number.isFinite(n)) return fmtNum(n, n >= 50 ? 0 : 1);
  }
  if (key === "Distance") {
    const n = Number(v);
    if (Number.isFinite(n)) return isImperial() && a.cat !== "swim" ? fmtDist(n) : v;
  }
  if (!isImperial() || a.cat === "swim") return v;
  if (a.cat === "run" && (key === "Avg Pace" || key === "Best Pace" || key === "Avg GAP")) {
    const sec = parsePaceToSec(v);
    if (sec != null) return fmtPaceSec(sec * KM_PER_MILE);
  }
  if ((a.cat === "bike" || a.cat === "ebike") && (key === "Avg Pace" || key === "Best Pace")) {
    const n = Number(v);
    if (Number.isFinite(n)) return fmtNum(n / KM_PER_MILE, 1);
  }
  return v;
}

function statGrid(a, { omit = [] } = {}) {
  const skip = new Set(omit);
  const fields = STAT_FIELDS[a.cat] || STAT_FIELDS.other;
  const cells = fields
    .map(([label, key, unit = ""]) => {
      if (skip.has(key)) return "";
      let v = a.raw[key];
      if (!v || v === "--" || v === "0.0") return "";
      v = formatStatValue(a, key, v);
      return `<div><span>${label}</span><strong>${esc(v)}${unit}</strong></div>`;
    })
    .join("");
  return cells ? `<div class="stats">${cells}</div>` : "";
}

function guideBlock(g) {
  const sets = Array.isArray(g.sets) && g.sets.length
    ? `<div class="set-structure">${g.sets.map(([name, detail]) => `
        <div><span>${esc(name)}</span><strong>${esc(detail)}</strong></div>`).join("")}</div>`
    : "";
  const tip = g.tip ? `<p class="guide-tip">${esc(g.tip)}</p>` : "";
  return `
    <section class="guide">
      <h3>${esc(g.title)}</h3>
      <p>${esc(g.why)}</p>
      ${sets}
      ${g.how.length ? `<ol>${g.how.map((h) => `<li>${esc(h)}</li>`).join("")}</ol>` : ""}
      ${tip}
      ${g.targets.length ? `<div class="stats compact">${g.targets.map(([k, v]) => `<div><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join("")}</div>` : ""}
    </section>`;
}

function effortChoices(selected) {
  return [["easy", "Easy"], ["race", "Race pace"], ["other", "Something else"]].map(([value, label]) =>
    `<button class="choice-btn${selected === value ? " active" : ""}" type="button" data-action="pick-effort" data-effort="${value}" aria-pressed="${selected === value ? "true" : "false"}">${label}</button>`
  ).join("");
}

function eventPersonalForm(ev, { lead = false, sheet = false } = {}) {
  const goal = isGoalRace(ev);
  const shared = eventSharesPublicly(ev);
  // Private create already has a note on step 1 — don't ask again on follow-up.
  const showNote = !lead || shared;
  const draft = lead && eventPersonalDraft && String(eventPersonalDraft.id) === String(ev.id)
    ? eventPersonalDraft
    : null;
  const selectedRaw = draft?.effort
    || (lead ? "" : (ev.effort === "steady" ? "other" : (ev.effort || "")));
  const selected = selectedRaw === "steady" ? "other" : selectedRaw;
  const known = selected === "easy" || selected === "race" || selected === "other";
  const noteValue = draft?.note != null ? draft.note : (lead ? "" : (ev.note || ""));
  const leadText = sheet && lead
    ? "How hard is this for you?"
    : `How hard is ${esc(ev.name)} for you?`;
  return `
    <form class="event-personal${lead ? " is-followup" : " in-dialog"}" data-id="${esc(ev.id)}">
      <p class="personal-lead">${leadText}</p>
      <fieldset class="effort-field">
        <legend class="visually-hidden">Effort</legend>
        <div class="choice-row">${effortChoices(known ? selected : "")}</div>
      </fieldset>
      <input type="hidden" name="effort" value="${known ? esc(selected) : ""}" />
      ${showNote ? `
      <label class="full">Personal note <span class="muted">(optional, only you)</span>
        <input type="text" name="note" maxlength="140" placeholder="${selected === "other" ? "What kind of effort? Only you see this." : "e.g. wave B, jog it with friends"}" value="${esc(noteValue)}" />
      </label>` : ""}
      <div class="plan-offer">
        ${goal
          ? `<p class="muted small-text">${esc(tt("events.alreadyPrimary"))}</p>`
          : hasPlan()
            ? `<p class="muted small-text">${esc(tt("events.supportingLead"))}</p>
               <button class="button ghost small" type="button" data-action="plan-for-event">${esc(tt("events.switchPrimary"))}</button>`
            : `<p>${esc(tt("events.wantPlanLead"))}</p>
               <button class="button" type="button" data-action="plan-for-event">${esc(tt("events.createPlanForEvent"))}</button>`}
      </div>
      <div class="form-actions">
        <span class="form-error"></span>
        <button class="button ghost" type="button" data-action="skip-event-personal">${esc(tt("common.cancel"))}</button>
        <button class="button${lead ? "" : " small"}" type="submit">${esc(tt("common.save"))}</button>
      </div>
    </form>`;
}

function eventDayEntryFor(ev, ds) {
  const day = String(ds || "").slice(0, 10);
  if (!ev || !day) return null;
  const entries = typeof window.expandEventToDayEntries === "function"
    ? window.expandEventToDayEntries(ev)
    : [];
  return entries.find((e) => e.date === day) || null;
}

function formatEventDayItem(it) {
  const label = typeof window.sportLabel === "function" ? window.sportLabel(it.sport) : it.sport;
  if (!(Number(it.km) > 0)) return label;
  if (it.sport === "swim") return `${label} · ${Math.round(it.km * 1000)} m`;
  return `${label} · ${fmtDistWithUnit(it.km)}`;
}

/** Game plan for one calendar day of an agenda event (disciplines + how-to). */
function eventDayGamePlan(ev, entry) {
  const items = entry?.items || [];
  const soft = !!(entry?.soft || (typeof window.eventIsSoftKind === "function" && window.eventIsSoftKind(ev?.kind)));
  const stage = entry?.stageNum;
  const heading = stage != null
    ? `${ev.name} · day ${stage}`
    : (ev.name || "Event day");
  const effort = effortLabel(ev?.effort || entry?.effort || (soft ? "easy" : "race"));

  if (!items.length) {
    return {
      title: `Game plan · ${heading}`,
      why: "Rest or transfer inside the event window — keep legs ready for the next day.",
      sets: [],
      how: [
        "Normal walking is fine; skip make-up training.",
        "Sleep, eat well, hydrate.",
        "The event schedule is the plan for this day.",
      ],
      targets: [["Effort", "Rest"]],
    };
  }

  const sets = items.map((it) => {
    const label = typeof window.sportLabel === "function" ? window.sportLabel(it.sport) : it.sport;
    if (!(Number(it.km) > 0)) return [label, "As listed"];
    if (it.sport === "swim") return [label, `${Math.round(it.km * 1000)} m`];
    return [label, fmtDistWithUnit(it.km)];
  });
  const sports = items.map((it) => it.sport);
  const multi = sports.length > 1;
  const hasTriStack = sports.includes("swim") && sports.includes("bike") && sports.includes("run");

  if (hasTriStack) {
    return {
      title: `Game plan · ${heading}`,
      why: soft
        ? "Multi-sport day on the schedule — controlled, in order."
        : "Swim controlled, bike steady, run patient. Trust the taper and brick rehearsals.",
      sets,
      how: soft
        ? [
            "Do the sports in order: swim → bike → run.",
            "Start each leg easy and settle; save hard effort for a true race day.",
            "Short transitions; drink and snack if the day is long.",
            "Stop if something feels sharp — finish the day happy.",
          ]
        : [
            "Swim: settle in 200–400 m; sight often; do not race the first buoy.",
            "T1 calm. Bike: first 20–30 minutes easier than goal; then hold race effort.",
            "Fuel on the bike so the run starts topped up. T2: shoes on, start easy.",
            "Run: first 2–3 km settle; then goal effort. Walk aid stations if that is your plan.",
          ],
      targets: [["Effort", effort], ["Order", "Swim → bike → run"]],
    };
  }

  if (multi) {
    const order = sports.map((s) => (typeof window.sportLabel === "function" ? window.sportLabel(s) : s)).join(" → ");
    return {
      title: `Game plan · ${heading}`,
      why: soft
        ? "Several sessions today — spread effort across them."
        : "Key event day with more than one sport. Stay disciplined early.",
      sets,
      how: [
        `Complete each activity in order: ${order}.`,
        soft
          ? "Keep the whole day conversational unless a stage is meant to be harder."
          : "Controlled start, settle into goal effort, finish strong but not broken.",
        "Fuel and hydrate between sports on longer days.",
        "Log each sport when you finish so the day can match the plan.",
      ],
      targets: [["Effort", effort]],
    };
  }

  const sport = sports[0];
  const singleWhy = soft
    ? "A scheduled event session — treat it as training at your planned effort."
    : sport === "swim"
      ? "Settle early, hold form, and keep turns honest."
      : sport === "bike"
        ? "Steady endurance on the event day — fuel and cadence matter more than hero watts."
        : sport === "walk" || sport === "ski"
          ? "This is the day’s sport. Don’t stack a hard run on top."
          : "Everything comes together. Pace targets come from your build.";
  const singleHow = soft
    ? [
        "Start easier than the pack and settle into your planned effort.",
        "On trails, shorten your stride on technical parts and walk steep climbs.",
        "Water at aid stations; keep fueling simple unless the day is long.",
        "If extra km are planned around the event, keep them easy.",
      ]
    : sport === "swim"
      ? [
          "Warm up with easy lengths or open-water sighting.",
          "Hold a sustainable stroke; breathe early if you feel rushed.",
          "Finish strong but leave room to walk away healthy.",
        ]
      : sport === "bike"
        ? [
            "First 20–30 minutes easier than goal effort.",
            "Eat and drink before you feel empty.",
            "Stay smooth on climbs; no mid-ride heroics unless that was the plan.",
          ]
        : [
            "First kilometres slightly easier than goal; let the crowd go.",
            "Settle only if the build confirmed the pace.",
            "Fuel from 30–40 minutes on longer efforts; water at stations.",
            "Late race: hold form, run the kilometre you’re in.",
          ];
  return {
    title: `Game plan · ${heading}`,
    why: singleWhy,
    sets,
    how: singleHow,
    targets: [["Effort", effort]],
  };
}

/** Compact day-dialog event view: name, today’s disciplines, game plan. Edits live on Events. */
function eventDetailBlock(ev, ds) {
  const day = String(ds || ev?.date || "").slice(0, 10);
  const entry = eventDayEntryFor(ev, day);
  const items = entry?.items || [];
  const stage = entry?.stageNum;
  const meta = [
    ev.kind && ev.kind !== "race" ? ev.kind : "",
    stage != null ? `day ${stage}` : "",
    ev.location || "",
  ].filter(Boolean).join(" · ");

  const activityRows = items.length
    ? `<ul class="event-day-acts">${items.map((it) => `
        <li>
          <span class="chip k-${esc(it.sport)}">${esc(KIND_LABEL(it.sport) || it.sport)}</span>
          <span class="label">${esc(formatEventDayItem(it))}</span>
        </li>`).join("")}</ul>`
    : `<p class="muted small-text event-day-rest">Rest / transfer — no sessions today.</p>`;

  const guide = eventDayGamePlan(ev, entry || { items: [], soft: true, stageNum: null });
  const notes = [
    ev.event_note ? `<p class="muted small-text">${esc(ev.event_note)}</p>` : "",
    ev.note ? `<p class="muted small-text">Personal · ${esc(ev.note)}</p>` : "",
  ].join("");

  return `
    <section class="event-day-card">
      <div class="event-day-head">
        <div class="eyebrow">Event</div>
        <h3>${esc(ev.name)}</h3>
        ${meta ? `<p class="muted small-text">${esc(meta)}</p>` : ""}
      </div>
      ${activityRows}
      ${notes}
      ${guideBlock(guide)}
      <div class="event-day-actions">
        <button class="button ghost small" type="button" data-action="event-ics" data-id="${esc(ev.id)}">${tt("events.calendar")}</button>
        <button class="button ghost small" type="button" data-action="edit-event" data-id="${esc(ev.id)}">${tt("events.edit")}</button>
        <button class="button ghost small" type="button" data-action="delete-event" data-id="${esc(ev.id)}">${tt("events.remove")}</button>
      </div>
    </section>`;
}

window.WELLNESS = window.WELLNESS || {};
window.TRAINING_METRICS = window.TRAINING_METRICS || null;

function metricsKey() {
  return `training-metrics:${CURRENT_USER_ID || "anon"}`;
}
function wellnessKey() {
  return `wellness-days:${CURRENT_USER_ID || "anon"}`;
}

function readStoredContext() {
  try {
    const metrics = JSON.parse(localStorage.getItem(metricsKey()) || "null");
    const days = JSON.parse(localStorage.getItem(wellnessKey()) || "{}");
    if (metrics) window.TRAINING_METRICS = metrics;
    if (days && typeof days === "object") window.WELLNESS = days;
  } catch {
    window.WELLNESS = window.WELLNESS || {};
  }
}

function applyGarminContext(data) {
  if (!data) return;
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) return;
  if (data.metrics) {
    window.TRAINING_METRICS = data.metrics;
    try { localStorage.setItem(metricsKey(), JSON.stringify(data.metrics)); } catch { /* ignore */ }
  }
  if (Array.isArray(data.wellness) && data.wellness.length) {
    const map = { ...(window.WELLNESS || {}) };
    data.wellness.forEach((row) => { if (row && row.day) map[row.day] = row; });
    window.WELLNESS = map;
    try { localStorage.setItem(wellnessKey(), JSON.stringify(map)); } catch { /* ignore */ }
  }
}

async function loadWellness() {
  // View-as overlays another athlete. CURRENT_USER_ID stays the admin, so a
  // reload here would put the signed-in Garmin recovery back on their calendar.
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) return;
  readStoredContext();
  if (!CURRENT_USER_ID) return;
  const from = ymd(addDays(today(), -21));
  try {
    const [days, metrics] = await Promise.all([
      sb.from("wellness_days").select("*").eq("user_id", CURRENT_USER_ID).gte("day", from),
      sb.from("training_metrics").select("*").eq("user_id", CURRENT_USER_ID).maybeSingle(),
    ]);
    if (!days.error && Array.isArray(days.data)) {
      const map = { ...(window.WELLNESS || {}) };
      days.data.forEach((row) => { if (row.day) map[row.day] = row; });
      window.WELLNESS = map;
    }
    if (!metrics.error && metrics.data) window.TRAINING_METRICS = metrics.data;
  } catch { /* table may not exist until the migration is applied */ }
}

function wellnessRow(ds) {
  return (window.WELLNESS || {})[ds] || null;
}

const RECOVERY_HARD_KINDS = new Set(["quality", "long", "brick", "race", "event"]);

function recoveryBand(score) {
  if (score >= 80) return "green";
  if (score >= 60) return "amber";
  return "red";
}

function recoveryFor(ds) {
  const todayRow = wellnessRow(ds);
  const yday = wellnessRow(ymd(addDays(parseDate(ds), -1)));
  // Sleep and HRV are overnight. Garmin sometimes stamps them on wake day, sometimes on the prior date.
  const sleepRow = (todayRow?.sleep_score > 0 || todayRow?.sleep_sec > 0) ? todayRow
    : (yday?.sleep_score > 0 || yday?.sleep_sec > 0) ? yday
      : todayRow;
  const hrvRow = todayRow?.hrv_night > 0 ? todayRow : (yday?.hrv_night > 0 ? yday : todayRow);
  const liveRow = todayRow || yday;
  if (!sleepRow && !hrvRow && !liveRow) return null;
  const parts = [];
  const metrics = { sleep: null, battery: null, stress: null, hrv: null };
  if (sleepRow?.sleep_score > 0) {
    const value = Math.round(sleepRow.sleep_score);
    metrics.sleep = { value, text: String(value), score: Number(sleepRow.sleep_score) };
    parts.push({ key: "Sleep", text: metrics.sleep.text, score: metrics.sleep.score, weight: 0.34 });
  } else if (sleepRow?.sleep_sec > 0) {
    const hours = sleepRow.sleep_sec / 3600;
    const score = Math.max(0, Math.min(100, (hours / 8) * 100));
    metrics.sleep = { value: Math.round(score), text: `${hours.toFixed(1)} h`, score };
    parts.push({ key: "Sleep", text: metrics.sleep.text, score, weight: 0.34 });
  }
  if (hrvRow?.hrv_night > 0) {
    let score = 85;
    if (hrvRow.hrv_low > 0 && hrvRow.hrv_high > hrvRow.hrv_low) {
      if (hrvRow.hrv_night < hrvRow.hrv_low) score = Math.max(20, 100 * (hrvRow.hrv_night / hrvRow.hrv_low));
      else if (hrvRow.hrv_night > hrvRow.hrv_high) score = 88;
      else score = 100;
    }
    const band = hrvRow.hrv_low && hrvRow.hrv_high ? ` · band ${Math.round(hrvRow.hrv_low)}–${Math.round(hrvRow.hrv_high)}` : "";
    const text = `${Math.round(hrvRow.hrv_night)} ms${band}`;
    metrics.hrv = { value: Math.round(hrvRow.hrv_night), text, score };
    parts.push({ key: "HRV", text, score, weight: 0.3 });
  }
  const battery = liveRow?.battery_morning != null ? liveRow.battery_morning : liveRow?.battery_latest;
  if (battery != null && battery >= 0 && battery <= 100) {
    const value = Math.round(battery);
    metrics.battery = { value, text: String(value), score: Number(battery) };
    parts.push({ key: "Body Battery", text: metrics.battery.text, score: metrics.battery.score, weight: 0.24 });
  }
  if (liveRow?.stress_avg != null && liveRow.stress_avg >= 0 && liveRow.stress_avg <= 100) {
    const value = Math.round(liveRow.stress_avg);
    const score = Math.max(0, 100 - Number(liveRow.stress_avg));
    metrics.stress = { value, text: String(value), score };
    parts.push({ key: "Stress", text: metrics.stress.text, score, weight: 0.12 });
  }
  if (!parts.length) return null;
  const weight = parts.reduce((sum, part) => sum + part.weight, 0);
  const score = Math.round(parts.reduce((sum, part) => sum + part.score * part.weight, 0) / weight);
  return { score, band: recoveryBand(score), parts, metrics };
}
window.recoveryFor = recoveryFor;
window.recoveryBand = recoveryBand;

function recoveryDayLabel(band) {
  if (band === "green") return tt("rec.dayGreen");
  if (band === "amber") return tt("rec.dayAmber");
  return tt("rec.dayRed");
}

function recoveryActionLabel(band) {
  if (band === "green") return tt("rec.actionGo");
  if (band === "amber") return tt("rec.actionCaution");
  return tt("rec.actionEase");
}
window.recoveryDayLabel = recoveryDayLabel;
window.recoveryActionLabel = recoveryActionLabel;

function recoveryAdvice(rec, plan) {
  const kind = plan?.kind || "";
  const rawName = plan?.label || "";
  const name = plan && typeof planLabelWithEstimate === "function"
    ? planLabelWithEstimate(plan.kind, rawName, plan.km)
    : (rawName || tt("rec.todaysSession"));
  const band = typeof rec === "object" ? rec.band : recoveryBand(rec);
  if (band === "green") {
    if (kind === "quality") return tt("rec.adviceGreenQuality", { name });
    if (kind === "long") return tt("rec.adviceGreenLong", { name });
    if (kind === "brick") return tt("rec.adviceGreenBrick", { name });
    return tt("rec.adviceGreenEasy", { name });
  }
  if (band === "amber") {
    if (kind === "quality") return tt("rec.adviceAmberQuality", { name });
    if (kind === "long" || kind === "brick") return tt("rec.adviceAmberKey", { name });
    return tt("rec.adviceAmberEasy", { name });
  }
  if (kind === "quality") return tt("rec.adviceRedQuality", { name });
  if (kind === "long" || kind === "brick") return tt("rec.adviceRedKey", { name });
  return tt("rec.adviceRedEasy", { name });
}

function recoverySleepPoor(rec) {
  if (!rec?.metrics?.sleep) return false;
  return rec.metrics.sleep.score < 60;
}

function recoveryTrend(ds, rec) {
  const base = parseDate(ds);
  let hardDays = 0;
  let scoredDays = 0;
  let scoreSum = 0;
  for (let i = 1; i <= 3; i++) {
    const past = ymd(addDays(base, -i));
    const plan = typeof planFor === "function" ? planFor(past) : null;
    if (plan && RECOVERY_HARD_KINDS.has(plan.kind)) hardDays += 1;
    const pastRec = recoveryFor(past);
    if (!pastRec) continue;
    scoredDays += 1;
    scoreSum += pastRec.score;
  }
  const tomorrow = typeof planFor === "function" ? planFor(ymd(addDays(base, 1))) : null;
  const tomorrowHard = !!(tomorrow && RECOVERY_HARD_KINDS.has(tomorrow.kind));
  const sleepPoor = recoverySleepPoor(rec) || rec.band === "red";
  const avgRecent = scoredDays ? scoreSum / scoredDays : null;

  if (hardDays >= 2 && sleepPoor) {
    return tomorrowHard ? tt("rec.trendHardSleepEaseTomorrow") : tt("rec.trendHardSleepEase");
  }
  if (hardDays >= 2 && tomorrowHard && (rec.band === "amber" || (avgRecent != null && avgRecent < 70))) {
    return tt("rec.trendHardStackEaseTomorrow");
  }
  if (sleepPoor && tomorrowHard) return tt("rec.trendBadSleepEaseTomorrow");
  if (rec.band === "green" && hardDays >= 2) return tt("rec.trendHoldingAfterHard");
  if (rec.band === "green") return tt("rec.trendSupportive");
  if (rec.band === "amber") return tt("rec.trendMixed");
  return tt("rec.trendProtect");
}

function recoveryMetricCells(rec) {
  const cells = [
    { key: "sleep", label: tt("rec.metricSleep"), metric: rec.metrics.sleep },
    { key: "battery", label: tt("rec.metricBattery"), metric: rec.metrics.battery },
    { key: "stress", label: tt("rec.metricStress"), metric: rec.metrics.stress },
  ].filter((cell) => cell.metric);
  if (!cells.length) return "";
  return `<div class="recovery-metrics">${cells.map((cell) => `
    <div class="recovery-metric" data-metric="${cell.key}">
      <em>${esc(cell.label)}</em>
      <strong>${esc(cell.metric.text)}</strong>
    </div>`).join("")}</div>`;
}

function recoveryBlock(ds, plan) {
  const rec = recoveryFor(ds);
  if (!rec) {
    if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) return "";
    if (!GARMIN.connected || ds !== ymd(today())) return "";
    return `
      <section class="recovery is-empty">
        <div class="eyebrow">${esc(tt("day.recovery"))}</div>
        <p class="muted recovery-empty">${esc(tt("rec.syncGarmin"))}</p>
      </section>`;
  }
  const band = rec.band;
  const trend = recoveryTrend(ds, rec);
  const hrv = rec.metrics.hrv
    ? `<div class="recovery-bits"><span><em>${esc(tt("rec.metricHrv"))}</em> ${esc(rec.metrics.hrv.text)}</span></div>`
    : "";
  return `
    <section class="recovery lvl-${band}" data-band="${band}">
      <div class="recovery-top">
        <div>
          <div class="eyebrow">${esc(tt("day.recovery"))} · ${esc(recoveryDayLabel(band))}</div>
          <p class="recovery-advice">${esc(recoveryAdvice(rec, plan))}</p>
          <p class="recovery-trend">${esc(trend)}</p>
        </div>
        <div class="recovery-signal" aria-label="${esc(tt("rec.signalAria", { day: recoveryDayLabel(band), score: rec.score }))}">
          <span class="recovery-dot" aria-hidden="true"></span>
          <strong>${esc(recoveryActionLabel(band))}</strong>
          <span class="recovery-score">${rec.score}</span>
        </div>
      </div>
      <div class="recovery-bar" role="meter" aria-valuenow="${rec.score}" aria-valuemin="0" aria-valuemax="100"><span style="width:${Math.max(0, Math.min(100, rec.score))}%"></span></div>
      ${recoveryMetricCells(rec)}
      ${hrv}
    </section>`;
}
window.recoveryBlock = recoveryBlock;


function estimateSessionTotals(segs, pace) {
  let km = 0;
  let sec = 0;
  (segs || []).forEach((s) => {
    const skm = Number(s.km) || 0;
    km += skm;
    if (s.minutes != null && Number(s.minutes) > 0) {
      sec += Number(s.minutes) * 60;
      return;
    }
    const zoneSec = pace?.[s.zone]?.sec;
    if (skm > 0 && zoneSec > 0) sec += skm * zoneSec;
  });
  return {
    km: Math.round(km * 10) / 10,
    sec: Math.round(sec / 60) * 60, // nearest minute
  };
}

function formatSessionEstimate(totals) {
  if (!totals?.km && !totals?.sec) return "";
  const dist = totals.km > 0
    ? (typeof fmtDistWithUnit === "function" ? `~${fmtDistWithUnit(totals.km, 1)}` : `~${totals.km} km`)
    : "";
  let time = "";
  if (totals.sec > 0) {
    const mins = Math.round(totals.sec / 60);
    if (mins >= 60) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      time = m ? `~${h} h ${m} min` : `~${h} h`;
    } else {
      time = `~${mins} min`;
    }
  }
  return [dist, time].filter(Boolean).join(" · ");
}

function paceGraph(plan) {
  const profile = typeof sessionProfile === "function" ? sessionProfile(plan.kind, plan.label, plan.km) : null;
  if (!profile) return "";
  const segs = profile.segments;
  const zones = [...new Set(segs.map((s) => s.zone))];
  if (zones.length < 2) return "";
  const pace = typeof paceZones === "function" ? paceZones() : {};
  if (zones.some((z) => !pace[z])) return "";

  const totalKm = segs.reduce((s, x) => s + x.km, 0);
  if (!(totalKm > 0)) return "";
  const estimate = formatSessionEstimate(estimateSessionTotals(segs, pace));
  const W = 640, H = 196, padL = 46, padR = 10, padT = 18, padB = 44;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const minPace = 270, maxPace = 460;
  const xAt = (km) => padL + (km / totalKm) * plotW;
  const yAt = (sec) => padT + ((sec - minPace) / (maxPace - minPace)) * plotH;
  const ticks = [300, 360, 390, 420, 450];
  const axisY = H - padB;

  let km = 0;
  const points = [];
  const areas = [];
  segs.forEach((s) => {
    const y = yAt(pace[s.zone].sec);
    const x0 = xAt(km), x1 = xAt(km + s.km);
    points.push(`${x0},${y}`, `${x1},${y}`);
    areas.push(`<rect class="z-${s.zone}" x="${x0}" y="${y}" width="${Math.max(0.8, x1 - x0)}" height="${Math.max(0, axisY - y)}"></rect>`);
    km += s.km;
  });

  const grid = ticks.map((sec) => {
    const y = yAt(sec);
    return `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}"></line><text class="axis" x="${padL - 6}" y="${y + 4}" text-anchor="end">${fmtPace(sec)}</text>`;
  }).join("");

  // X-axis: segment lengths (time or distance) so the graph shows how long each part is.
  let markKm = 0;
  const xLabels = segs.map((s) => {
    const share = s.km / totalKm;
    const mid = xAt(markKm + s.km / 2);
    const x0 = xAt(markKm);
    markKm += s.km;
    const len = typeof formatSegLength === "function" ? formatSegLength(s) : "";
    if (!len || share < 0.035) return `<line class="axis-tick" x1="${x0}" x2="${x0}" y1="${axisY}" y2="${axisY + 4}"></line>`;
    const name = s.name && share > 0.12 ? `<text class="axis-name" x="${mid}" y="${H - 6}" text-anchor="middle">${esc(s.name)}</text>` : "";
    return `
      <line class="axis-tick" x1="${x0}" x2="${x0}" y1="${axisY}" y2="${axisY + 4}"></line>
      <text class="axis-len" x="${mid}" y="${axisY + 14}" text-anchor="middle">${esc(len)}</text>
      ${name}`;
  }).join("") + `<line class="axis-tick" x1="${xAt(totalKm)}" x2="${xAt(totalKm)}" y1="${axisY}" y2="${axisY + 4}"></line>`;

  const axisBase = `<line class="axis-base" x1="${padL}" x2="${W - padR}" y1="${axisY}" y2="${axisY}"></line>`;

  const strip = segs.map((s) => {
    const share = s.km / totalKm;
    const len = typeof formatSegLength === "function" ? formatSegLength(s) : "";
    const show = (s.name && share > 0.07) || (len && share > 0.05);
    const text = s.name && share > 0.1 ? s.name : (len || "");
    return `<span class="z-${s.zone}" style="flex:${s.km}">${show ? esc(text) : ""}</span>`;
  }).join("");

  const legend = zones.map((z) => {
    const zone = pace[z];
    return `<span><i class="z-${z}"></i>${zone.label} · ${zone.range}</span>`;
  }).join("");

  const exportAttrs = `data-kind="${esc(plan.kind || "")}" data-label="${esc(plan.label || "")}" data-km="${esc(plan.km ?? "")}" data-hours="${esc(plan.hours ?? "")}"`;
  const watch = typeof todayWatchPanelHtml === "function"
    ? todayWatchPanelHtml(plan, "", exportAttrs)
    : { canWatch: false, button: "" };
  const exportBtns = watch.canWatch
    ? `<div class="pace-export">${watch.button}</div>`
    : "";

  const titleKm = Math.round(totalKm * 10) / 10;
  const titleKmTxt = typeof fmtDist === "function" ? fmtDist(titleKm, 1) : String(titleKm);
  return `
    <section class="pace-card">
      <div class="pace-head">
        <div>
          <h3>${esc(profile.title)} · ~${esc(titleKmTxt)} ${esc(typeof distUnit === "function" ? distUnit() : "km")}</h3>
          <p class="muted">${esc(tt("pace.overviewLead"))}</p>
          ${estimate ? `<p class="pace-estimate">${esc(tt("pace.estimate", { summary: estimate }))}</p>` : ""}
        </div>
        ${exportBtns}
      </div>
      <div class="pace-chart-wrap">
        <svg class="pace-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(profile.title)}">
          ${grid}
          ${areas.join("")}
          <polyline class="pace-line" points="${points.join(" ")}" fill="none"></polyline>
          ${axisBase}
          ${xLabels}
        </svg>
      </div>
      <div class="pace-strip">${strip}</div>
      <div class="legend pace-legend">${legend}</div>
    </section>`;
}

function dedupeRepeatedSplitBlocks(rows) {
  if (!Array.isArray(rows) || rows.length < 4) return rows;
  const keyOf = (r) => `${Math.round(r.m)}|${Math.round(r.sec)}|${r.hr != null ? Math.round(r.hr) : ""}`;
  const keys = rows.map(keyOf);
  for (let len = Math.floor(keys.length / 2); len >= 3; len -= 1) {
    for (let i = 0; i + len <= keys.length; i += 1) {
      const block = keys.slice(i, i + len).join("||");
      for (let j = i + len; j + len <= keys.length; j += 1) {
        if (keys.slice(j, j + len).join("||") === block) {
          return dedupeRepeatedSplitBlocks([...rows.slice(0, j), ...rows.slice(j + len)]);
        }
      }
    }
  }
  return rows;
}

function activitySplitRows(a, key = "splits") {
  const rows = a?.raw?.[key];
  if (!Array.isArray(rows)) return [];
  const mapped = rows.map((row) => ({
    m: Number(row?.m),
    sec: Number(row?.sec),
    hr: Number(row?.hr) || null,
    kind: String(row?.kind || "") || null,
  })).filter((row) => {
    const minM = row.kind === "recovery" ? 80 : 200;
    return row.m >= minM && row.sec >= 20;
  });
  // FIT can emit the same interval block twice (split + lap messages).
  return key === "work" ? dedupeRepeatedSplitBlocks(mapped) : mapped;
}

function activityWorkLabel(row, activeN) {
  if (row.kind === "warmup") return tt("pace.warmup");
  if (row.kind === "cooldown") return tt("pace.cooldown");
  if (row.kind === "recovery") return tt("pace.recovery");
  if (row.kind === "active" || activeN != null) return tt("pace.repN", { n: activeN });
  return tt("pace.repN", { n: activeN || 1 });
}

function formatActivityPaceValue(a, secPerKmOrKmh, { bike = false } = {}) {
  if (!(secPerKmOrKmh > 0) || !Number.isFinite(secPerKmOrKmh)) return "";
  if (bike) {
    if (!isImperial()) return `${fmtNum(secPerKmOrKmh, 1)} km/h`;
    return `${fmtNum(secPerKmOrKmh / KM_PER_MILE, 1)} mph`;
  }
  if (!isImperial()) return `${fmtPaceSec(secPerKmOrKmh)}/km`;
  return `${fmtPaceSec(secPerKmOrKmh * KM_PER_MILE)}/mi`;
}

function activityHighlightStats(a) {
  if (!a) return "";
  const raw = a.raw || {};
  const isBike = a.cat === "bike" || a.cat === "ebike";
  const dist = a.cat === "swim"
    ? (a.dist > 0 ? `${Math.round(a.dist)} m` : "")
    : (a.dist > 0 ? fmtDistWithUnit(a.dist) : "");
  let time = String(raw["Moving Time"] || raw.Time || a.time || "").replace(/^'/, "");
  if (/^\d\d:\d\d:\d\d$/.test(time) && time.startsWith("00:")) time = time.slice(3);
  if (time === "--") time = "";
  const paceRaw = raw["Avg Pace"] && raw["Avg Pace"] !== "--" ? raw["Avg Pace"] : a.pace;
  const pace = isBike
    ? (paceRaw ? formatActivityPaceValue(a, Number(paceRaw), { bike: true }) : "")
    : (paceRaw ? (a.cat === "swim" ? `${paceRaw}/100m` : fmtRunPace(paceRaw)) : "");
  const hr = raw["Avg HR"] && raw["Avg HR"] !== "--" ? `${raw["Avg HR"]} bpm` : (a.hr ? `${a.hr} bpm` : "");
  const ascent = raw["Total Ascent"] && raw["Total Ascent"] !== "--" ? `${formatStatValue(a, "Total Ascent", raw["Total Ascent"])} m` : "";
  const te = raw["TE Label"] && raw["TE Label"] !== "--" ? formatTeLabel(raw["TE Label"]) : "";
  const cells = [
    dist && [tt("act.statDistance"), dist],
    time && [tt("act.statTime"), time],
    pace && [isBike ? tt("act.statSpeed") : tt("act.statPace"), pace],
    hr && [tt("act.statHr"), hr],
    ascent && [tt("act.statAscent"), ascent],
    te && [tt("act.statEffect"), te],
  ].filter(Boolean);
  if (!cells.length) return "";
  return `
    <div class="stats activity-highlight">
      ${cells.map(([label, value]) => `<div><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join("")}
    </div>`;
}

function activitySplitsPanel(a) {
  const splitRows = activitySplitRows(a, "splits");
  const workRows = activitySplitRows(a, "work");
  const isBike = a.cat === "bike" || a.cat === "ebike" || a.cat === "water" || a.cat === "ski";
  const isRun = a.cat === "run" || a.cat === "walk";
  if (!isBike && !isRun) return "";
  // Interval table only when we have real reps + recovery/warmup (not mislabeled autolaps).
  const workActives = workRows.filter((r) => r.kind === "active").length;
  const workPhases = workRows.filter((r) => r.kind === "warmup" || r.kind === "cooldown" || r.kind === "recovery").length;
  const workRecoveries = workRows.filter((r) => r.kind === "recovery").length;
  const workStructured = workActives >= 2 && workPhases >= 1 && workRecoveries <= workActives + 2;
  const useWork = isRun && workStructured && workRows.length >= 2;
  const rows = useWork ? workRows : splitRows;
  if (rows.length < 3 && !(useWork && rows.length >= 2)) return "";

  const imperial = isImperial();
  const unitKm = imperial ? KM_PER_MILE : 1;
  const distLabel = imperial ? "mi" : "km";
  let activeN = 0;
  const points = rows.map((row, i) => {
    const km = row.m / 1000;
    if (!(km > 0)) return null;
    const secPerKm = row.sec / km;
    const kmh = (km / row.sec) * 3600;
    const chartV = isBike
      ? (imperial ? kmh / KM_PER_MILE : kmh)
      : (imperial ? secPerKm * KM_PER_MILE : secPerKm);
    if (!(chartV > 0) || !Number.isFinite(chartV)) return null;
    const isActive = !row.kind || row.kind === "active";
    if (useWork && isActive) activeN += 1;
    return {
      i,
      m: row.m,
      sec: row.sec,
      hr: row.hr,
      kind: row.kind || null,
      isActive,
      activeN: isActive ? activeN : null,
      secPerKm,
      kmh,
      v: chartV,
      label: formatActivityPaceValue(a, isBike ? kmh : secPerKm, { bike: isBike }),
    };
  }).filter(Boolean);
  if (points.length < (useWork ? 2 : 3)) return "";

  const values = points.map((p) => p.v);
  const W = 640, H = 176, padL = 46, padR = 10, padT = 16, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const axisY = H - padB;
  const n = points.length;
  const bw = plotW / n;
  let minVal;
  let maxVal;
  if (isBike) {
    minVal = Math.max(0, Math.min(...values) * 0.85);
    maxVal = Math.max(...values) * 1.08;
    if (!(maxVal > minVal)) maxVal = minVal + 1;
  } else {
    minVal = Math.min(...values) * 0.94;
    maxVal = Math.max(...values) * 1.06;
    if (!(maxVal > minVal)) maxVal = minVal + 30;
  }
  const yAt = (v) => {
    if (isBike) return padT + ((maxVal - v) / (maxVal - minVal)) * plotH;
    return padT + ((v - minVal) / (maxVal - minVal)) * plotH;
  };
  const fmtTick = (v) => (isBike ? fmtNum(v, v >= 20 ? 0 : 1) : fmtPaceSec(v));
  const ticks = [];
  for (let i = 0; i < 4; i += 1) ticks.push(minVal + ((maxVal - minVal) * i) / 3);
  const grid = ticks.map((v) => {
    const y = yAt(v);
    return `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}"></line><text class="axis" x="${padL - 6}" y="${y + 4}" text-anchor="end">${fmtTick(v)}</text>`;
  }).join("");
  // For structured workouts, judge best/slowest on hard reps only (not recoveries).
  const rankIdx = points
    .map((p, i) => ({ i, v: p.v, ok: !useWork || p.isActive }))
    .filter((p) => p.ok);
  const bestIdx = rankIdx.length
    ? (isBike
      ? rankIdx.reduce((b, p) => (p.v > b.v ? p : b)).i
      : rankIdx.reduce((b, p) => (p.v < b.v ? p : b)).i)
    : (isBike ? values.indexOf(Math.max(...values)) : values.indexOf(Math.min(...values)));
  const bars = points.map((p, i) => {
    const y = yAt(p.v);
    const h = Math.max(1.5, axisY - y);
    const soft = useWork && p.kind && p.kind !== "active" ? " is-soft" : "";
    return `<rect class="actual-pace-bar${i === bestIdx ? " is-best" : ""}${soft}" x="${padL + i * bw + 1}" y="${y}" width="${Math.max(1.5, bw - 2)}" height="${h}" rx="1.5"></rect>`;
  }).join("");
  const labelEvery = n > 18 ? 5 : n > 12 ? 2 : 1;
  let cumM = 0;
  const xLabels = points.map((p, i) => {
    cumM += p.m;
    if ((i + 1) % labelEvery !== 0 && i !== n - 1) return "";
    const x = padL + i * bw + bw / 2;
    const dist = (cumM / 1000) / unitKm;
    const label = Number.isFinite(dist) ? (dist >= 10 ? String(Math.round(dist)) : fmtNum(dist, 1)) : String(i + 1);
    return `<text class="axis-len" x="${x}" y="${H - 8}" text-anchor="middle">${esc(label)}</text>`;
  }).join("");

  const totalM = points.reduce((s, p) => s + p.m, 0);
  const totalSec = points.reduce((s, p) => s + p.sec, 0);
  const avgSecPerKm = totalM > 0 ? totalSec / (totalM / 1000) : 0;
  const avgKmh = totalSec > 0 ? (totalM / 1000) / totalSec * 3600 : 0;
  const best = points[bestIdx];
  const worstIdx = rankIdx.length
    ? (isBike
      ? rankIdx.reduce((b, p) => (p.v < b.v ? p : b)).i
      : rankIdx.reduce((b, p) => (p.v > b.v ? p : b)).i)
    : (isBike ? values.indexOf(Math.min(...values)) : values.indexOf(Math.max(...values)));
  const worst = points[worstIdx];
  const activePoints = useWork ? points.filter((p) => p.isActive) : points;
  const hrs = activePoints.map((p) => p.hr).filter((h) => h >= 40);
  const avgHr = hrs.length
    ? Math.round(hrs.reduce((s, h) => s + h, 0) / hrs.length)
    : null;
  const activeM = activePoints.reduce((s, p) => s + p.m, 0);
  const activeSec = activePoints.reduce((s, p) => s + p.sec, 0);
  const avgSecPerKmActive = activeM > 0 ? activeSec / (activeM / 1000) : avgSecPerKm;
  const spreadSec = !isBike && best && worst ? Math.abs(worst.secPerKm - best.secPerKm) : null;
  const summary = [
    !isBike && avgSecPerKmActive ? [tt("pace.splitAvg"), formatActivityPaceValue(a, avgSecPerKmActive)] : null,
    isBike && avgKmh ? [tt("pace.splitAvg"), formatActivityPaceValue(a, avgKmh, { bike: true })] : null,
    best ? [tt("pace.splitBest"), best.label] : null,
    worst && worstIdx !== bestIdx ? [tt("pace.splitSlowest"), worst.label] : null,
    avgHr ? [tt("pace.splitAvgHr"), `${avgHr} bpm`] : null,
    spreadSec != null ? [tt("pace.splitSpread"), `${spreadSec < 60 ? Math.round(spreadSec) + "s" : fmtPaceSec(spreadSec)}`] : null,
  ].filter(Boolean);

  const source = String(a.raw?.Source || "");
  const sourceHint = /garmin/i.test(source)
    ? tt("pace.actualFromGarmin")
    : /strava/i.test(source)
      ? tt("pace.actualFromStrava")
      : tt("pace.actualLead");
  const title = useWork
    ? tt("pace.workSplits")
    : (isBike ? tt("pace.actualSpeed") : tt("pace.actualPace"));
  const hasKinds = useWork && points.some((p) => p.kind);

  const fmtSplitTime = (sec) => {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m ? `${m}:${String(r).padStart(2, "0")}` : `${r}s`;
  };
  let running = 0;
  const tableRows = points.map((p, i) => {
    running += p.m;
    const dist = ((running / 1000) / unitKm);
    const mark = useWork
      ? activityWorkLabel(p, p.activeN || i + 1)
      : (Number.isFinite(dist) ? `${fmtNum(dist, dist >= 10 ? 0 : 1)} ${distLabel}` : String(i + 1));
    return `
      <tr class="${i === bestIdx ? "is-best" : ""}${useWork && p.kind && p.kind !== "active" ? " is-soft" : ""}">
        <td>${esc(mark)}</td>
        <td>${esc(p.label)}</td>
        <td>${p.hr ? esc(String(p.hr)) : "—"}</td>
        <td>${esc(fmtSplitTime(p.sec))}</td>
      </tr>`;
  }).join("");

  const activeCount = useWork ? points.filter((p) => p.isActive).length : points.length;
  const tableHint = useWork
    ? tt("pace.collapseWorkHint", { n: activeCount })
    : tt("pace.collapseSplitHint", { n: points.length });

  return `
    <section class="pace-card actual-pace-card">
      <div class="pace-head">
        <div>
          <h3>${esc(title)}</h3>
          <p class="muted">${esc(sourceHint)}</p>
        </div>
      </div>
      ${summary.length ? `
        <div class="stats compact activity-split-summary">
          ${summary.map(([label, value]) => `<div><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join("")}
        </div>` : ""}
      <div class="pace-chart-wrap">
        <svg class="pace-chart actual-pace-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
          ${grid}
          ${bars}
          <line class="axis-base" x1="${padL}" x2="${W - padR}" y1="${axisY}" y2="${axisY}"></line>
          ${xLabels}
        </svg>
      </div>
      <details class="pace-fold split-table-fold">
        <summary class="pace-fold-summary">
          <span class="pace-fold-copy">
            <strong>${esc(useWork ? (hasKinds ? tt("pace.colInterval") : tt("pace.colRep")) : tt("pace.colSplit"))}</strong>
            <span class="muted">${esc(tableHint)}</span>
          </span>
        </summary>
        <div class="pace-fold-body">
          <div class="split-table-wrap">
            <table class="split-table">
              <thead>
                <tr>
                  <th>${esc(useWork ? (hasKinds ? tt("pace.colInterval") : tt("pace.colRep")) : tt("pace.colSplit"))}</th>
                  <th>${esc(isBike ? tt("pace.colSpeed") : tt("pace.colPace"))}</th>
                  <th>${esc(tt("pace.colHr"))}</th>
                  <th>${esc(tt("pace.colTime"))}</th>
                </tr>
              </thead>
              <tbody>${tableRows}</tbody>
            </table>
          </div>
        </div>
      </details>
    </section>`;
}

function activityPaceGraph(a) {
  return activitySplitsPanel(a);
}
window.activityPaceGraph = activityPaceGraph;
window.activityHighlightStats = activityHighlightStats;

function normalizeUsername(raw) {
  return String(raw || "").trim().replace(/\s+/g, " ");
}
window.normalizeUsername = normalizeUsername;

function usernameError(name) {
  if (!name) return tt("username.enter");
  if (name.length < 2 || name.length > 40) return tt("username.length");
  // Display name: letters, spaces, hyphens, apostrophes, periods.
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ](?:[A-Za-zÀ-ÖØ-öø-ÿ'’.\- ]*[A-Za-zÀ-ÖØ-öø-ÿ])?$/.test(name) || name.length < 2) {
    return tt("username.chars");
  }
  return "";
}
window.usernameError = usernameError;

function profileLanguage() {
  const normalize = window.I18N?.normalizeLang || ((v) => (v === "nl" ? "nl" : "en"));
  return normalize(window.CURRENT_PROFILE?.language || window.I18N?.language || "en");
}

function profilePrefsPayload(extra = {}) {
  return {
    user_id: CURRENT_USER_ID,
    username: window.CURRENT_PROFILE?.username || null,
    units: normalizeUnits(window.CURRENT_PROFILE?.units || guessUnitsFromLocale()),
    language: profileLanguage(),
    updated_at: new Date().toISOString(),
    ...extra,
  };
}

/** Insert-or-update prefs. Avoid upsert: column-level grants + ON CONFLICT DO UPDATE fail under PostgREST. */
async function saveProfilePrefs(extra = {}) {
  if (typeof window.guardViewAsWrite === "function" && window.guardViewAsWrite("save profile")) {
    throw new Error("Read-only while viewing as another user.");
  }
  const payload = profilePrefsPayload(extra);
  const userId = payload.user_id;
  if (!userId) throw new Error("Sign in required");
  const patch = {
    username: payload.username,
    units: payload.units,
    language: payload.language,
    updated_at: payload.updated_at,
  };
  const { data, error } = await sb.from("profiles").update(patch).eq("user_id", userId).select("user_id").maybeSingle();
  if (error) throw error;
  if (data) return payload;
  const { error: insErr } = await sb.from("profiles").insert(payload);
  if (!insErr) return payload;
  if (insErr.code === "23505") {
    const { error: retryErr } = await sb.from("profiles").update(patch).eq("user_id", userId);
    if (retryErr) throw retryErr;
    return payload;
  }
  throw insErr;
}

async function saveUsernameQuiet(username) {
  const normalized = normalizeUsername(username);
  const current = window.CURRENT_PROFILE?.username || "";
  if (normalized === current) return normalized;
  const invalid = usernameError(normalized);
  if (invalid) throw new Error(invalid);
  try {
    await saveProfilePrefs({ username: normalized });
  } catch (error) {
    if (error?.code === "23505") throw new Error(tt("username.taken"));
    if (error?.code === "23514") throw new Error(tt("username.chars"));
    throw error;
  }
  window.CURRENT_PROFILE = { ...(window.CURRENT_PROFILE || {}), username: normalized };
  if (typeof window.showUser === "function") {
    const { data: { user } } = await sb.auth.getUser();
    window.showUser(user);
  }
  return normalized;
}
window.saveUsernameQuiet = saveUsernameQuiet;

async function saveUnitsQuiet(unitsRaw) {
  if (typeof window.guardViewAsWrite === "function" && window.guardViewAsWrite("save units")) {
    throw new Error("Read-only while viewing as another user.");
  }
  const units = normalizeUnits(unitsRaw);
  const current = normalizeUnits(window.CURRENT_PROFILE?.units);
  if (units === current && window.CURRENT_PROFILE?.units) {
    window.CURRENT_PROFILE = { ...(window.CURRENT_PROFILE || {}), units };
    return units;
  }
  await saveProfilePrefs({ units });
  window.CURRENT_PROFILE = { ...(window.CURRENT_PROFILE || {}), units };
  return units;
}
window.saveUnitsQuiet = saveUnitsQuiet;

async function saveLanguageQuiet(langRaw) {
  if (typeof window.guardViewAsWrite === "function" && window.guardViewAsWrite("save language")) {
    throw new Error("Read-only while viewing as another user.");
  }
  const normalize = window.I18N?.normalizeLang || ((v) => (v === "nl" ? "nl" : "en"));
  const language = normalize(langRaw);
  const current = profileLanguage();
  if (typeof window.setLanguage === "function") {
    window.setLanguage(language, { persist: true, silent: true });
  }
  if (language === current && window.CURRENT_PROFILE?.language) {
    window.CURRENT_PROFILE = { ...(window.CURRENT_PROFILE || {}), language };
    return language;
  }
  if (!CURRENT_USER_ID) {
    window.CURRENT_PROFILE = { ...(window.CURRENT_PROFILE || {}), language };
    return language;
  }
  await saveProfilePrefs({ language });
  window.CURRENT_PROFILE = { ...(window.CURRENT_PROFILE || {}), language };
  return language;
}
window.saveLanguageQuiet = saveLanguageQuiet;

function unitsChoiceRow(selected = profileUnits()) {
  const metricOn = selected === "metric" ? " is-on" : "";
  const imperialOn = selected === "imperial" ? " is-on" : "";
  return `
    <div class="choice-row units-choice">
      <button class="choice-btn${metricOn}" type="button" data-units="metric">${tt("settings.unitsMetric")}</button>
      <button class="choice-btn${imperialOn}" type="button" data-units="imperial">${tt("settings.unitsImperial")}</button>
    </div>
    <input type="hidden" name="units" value="${esc(selected)}" />`;
}
window.unitsChoiceRow = unitsChoiceRow;


let GARMIN = { connected: false, lastSyncAt: null, lastSyncStatus: null, lastError: null, loaded: false };
let STRAVA = { connected: false, shareWithCoach: false, lastSyncAt: null, lastSyncStatus: null, lastError: null, needsReconnectForZones: false, loaded: false };
let STRAVA_CALLBACK_HANDLED = false;


function closeAccountMenu() {
  const menu = document.querySelector(".account-menu");
  const panel = document.getElementById("account-menu-panel");
  const btn = document.querySelector("[data-action=account-menu]");
  if (menu) menu.classList.remove("open");
  if (panel) panel.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function toggleAccountMenu() {
  const menu = document.querySelector(".account-menu");
  const panel = document.getElementById("account-menu-panel");
  const btn = document.querySelector("[data-action=account-menu]");
  if (!menu || !panel || !btn) return;
  closeNavMoreMenu();
  const open = panel.hidden;
  panel.hidden = !open;
  menu.classList.toggle("open", open);
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function closeNavMoreMenu() {
  const menu = document.querySelector(".nav-more");
  const panel = document.getElementById("nav-more-panel");
  const btn = document.querySelector("[data-action=nav-more]");
  if (menu) menu.classList.remove("open");
  if (panel) panel.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function toggleNavMoreMenu() {
  const menu = document.querySelector(".nav-more");
  const panel = document.getElementById("nav-more-panel");
  const btn = document.querySelector("[data-action=nav-more]");
  if (!menu || !panel || !btn) return;
  closeAccountMenu();
  const open = panel.hidden;
  panel.hidden = !open;
  menu.classList.toggle("open", open);
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}


function isStandaloneDisplay() {
  try {
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
    if (window.matchMedia?.("(display-mode: fullscreen)").matches) return true;
    if (typeof navigator !== "undefined" && navigator.standalone) return true;
  } catch { /* ignore */ }
  return false;
}

function isIosDevice() {
  const ua = String(navigator.userAgent || "");
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function syncStandaloneClass() {
  document.documentElement.classList.toggle("standalone", isStandaloneDisplay());
  document.body.classList.toggle("is-standalone", isStandaloneDisplay());
}

let DEFERRED_INSTALL_PROMPT = null;

function installHintDismissed() {
  try { return localStorage.getItem("tp-install-hint") === "1"; } catch { return false; }
}

function dismissInstallHint() {
  try { localStorage.setItem("tp-install-hint", "1"); } catch { /* ignore */ }
}

function installPromptBanner() {
  if (isStandaloneDisplay() || installHintDismissed()) return "";
  const canInstall = !!DEFERRED_INSTALL_PROMPT;
  const ios = isIosDevice();
  if (!canInstall && !ios) return "";
  const lead = canInstall
    ? tt("install.bannerLead")
    : tt("install.bannerIos");
  const action = canInstall
    ? `<button class="button small" type="button" data-action="install-app">${tt("install.action")}</button>`
    : "";
  return `
    <aside class="install-banner" role="note">
      <div>
        <strong>${tt("install.bannerTitle")}</strong>
        <p class="muted small-text">${lead}</p>
      </div>
      <div class="install-banner-actions">
        ${action}
        <button class="button ghost small" type="button" data-action="dismiss-install">${tt("install.dismiss")}</button>
      </div>
    </aside>`;
}

function installSettingsCard() {
  if (isStandaloneDisplay()) {
    return `
      <section class="card">
        <div class="card-head">
          <div>
            <div class="eyebrow">${tt("install.eyebrow")}</div>
            <h2>${tt("install.installedTitle")}</h2>
            <p class="muted" style="margin:6px 0 0">${tt("install.installedHelp")}</p>
          </div>
        </div>
      </section>`;
  }
  const canInstall = !!DEFERRED_INSTALL_PROMPT;
  const body = canInstall
    ? `<p class="muted" style="margin:0 0 12px">${tt("install.settingsLead")}</p>
       <button class="button" type="button" data-action="install-app">${tt("install.action")}</button>`
    : isIosDevice()
      ? `<p class="muted" style="margin:0">${tt("install.settingsIos")}</p>`
      : `<p class="muted" style="margin:0">${tt("install.settingsBrowser")}</p>`;
  return `
    <section class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">${tt("install.eyebrow")}</div>
          <h2>${tt("install.settingsTitle")}</h2>
        </div>
      </div>
      ${body}
    </section>`;
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  DEFERRED_INSTALL_PROMPT = e;
  syncStandaloneClass();
  if (APP_READY && (currentRoute() === "home" || currentRoute() === "settings")) render(true);
});

window.addEventListener("appinstalled", () => {
  DEFERRED_INSTALL_PROMPT = null;
  dismissInstallHint();
  syncStandaloneClass();
  toast(tt("install.done"));
  if (APP_READY) render(true);
});

syncStandaloneClass();

function renderSettings() {
  const username = window.CURRENT_PROFILE?.username || "";
  const email = window.CURRENT_USER_EMAIL || "";
  const units = profileUnits();
  const language = profileLanguage();
  const langRow = typeof window.languageChoiceRow === "function"
    ? window.languageChoiceRow(language)
    : "";
  const rules = typeof window.passwordRulesHtml === "function"
    ? window.passwordRulesHtml({ hidden: false, id: "settings-password-rules" })
    : "";
  return `
    <section class="hero compact">
      <div>
        <div class="eyebrow">${tt("settings.eyebrow")}</div>
        <h1>${tt("settings.title")}</h1>
        <p class="muted">${tt("settings.lead")}</p>
      </div>
    </section>
    <div class="settings-stack">
      ${installSettingsCard()}
      <section class="card">
        <div class="card-head">
          <div>
            <div class="eyebrow">${tt("settings.profileEyebrow")}</div>
            <h2>${tt("settings.nameTitle")}</h2>
            <p class="muted" style="margin:6px 0 0">${tt("settings.nameHelp")}</p>
          </div>
        </div>
        <form class="settings-form" data-settings="username" novalidate>
          <label>${tt("settings.nameLabel")}
            <input type="text" name="username" maxlength="40" autocomplete="name" spellcheck="false" value="${esc(username)}" placeholder="${esc(tt("settings.namePlaceholder"))}" required />
          </label>
          ${email ? `<p class="muted small-text">${esc(email)}</p>` : ""}
          <p class="form-error" role="alert"></p>
          <p class="form-note" role="status"></p>
          <button class="button" type="submit">${tt("settings.saveName")}</button>
        </form>
      </section>
      <section class="card">
        <div class="card-head">
          <div>
            <div class="eyebrow">${tt("settings.prefsEyebrow")}</div>
            <h2>${tt("settings.languageTitle")}</h2>
            <p class="muted" style="margin:6px 0 0">${tt("settings.languageHelp")}</p>
          </div>
        </div>
        <form class="settings-form" data-settings="language" novalidate>
          ${langRow}
          <p class="form-error" role="alert"></p>
          <p class="form-note" role="status"></p>
          <button class="button" type="submit">${tt("settings.saveLanguage")}</button>
        </form>
      </section>
      <section class="card">
        <div class="card-head">
          <div>
            <div class="eyebrow">${tt("settings.prefsEyebrow")}</div>
            <h2>${tt("settings.unitsTitle")}</h2>
            <p class="muted" style="margin:6px 0 0">${tt("settings.unitsHelp")}</p>
          </div>
        </div>
        <form class="settings-form" data-settings="units" novalidate>
          ${unitsChoiceRow(units)}
          <p class="form-error" role="alert"></p>
          <p class="form-note" role="status"></p>
          <button class="button" type="submit">${tt("settings.saveUnits")}</button>
        </form>
      </section>
      <section class="card">
        <div class="card-head">
          <div>
            <div class="eyebrow">${tt("settings.prefsEyebrow")}</div>
            <h2>${tt("settings.themeTitle")}</h2>
            <p class="muted" style="margin:6px 0 0">${tt("settings.themeHelp")}</p>
          </div>
        </div>
        <form class="settings-form" data-settings="theme" novalidate>
          <div class="home-zone-toggle setup-goal-toggle" role="tablist" aria-label="${esc(tt("settings.themeTitle"))}">
            ${["system", "light", "dark"].map((mode) => {
              const cur = typeof window.getThemePreference === "function" ? window.getThemePreference() : "system";
              const label = mode === "system" ? tt("settings.themeSystem")
                : mode === "light" ? tt("settings.themeLight") : tt("settings.themeDark");
              const on = cur === mode;
              return `<button class="home-zone-btn${on ? " active" : ""}" type="button" role="tab" aria-selected="${on ? "true" : "false"}" data-theme-pref="${mode}">${label}</button>`;
            }).join("")}
          </div>
          <input type="hidden" name="theme" value="${esc(typeof window.getThemePreference === "function" ? window.getThemePreference() : "system")}" />
          <p class="form-note" role="status"></p>
        </form>
      </section>
      <section class="card">
        <div class="card-head">
          <div>
            <div class="eyebrow">${tt("settings.securityEyebrow")}</div>
            <h2>${tt("settings.passwordTitle")}</h2>
            <p class="muted" style="margin:6px 0 0">${tt("settings.passwordHelp")}</p>
          </div>
        </div>
        <form class="settings-form" data-settings="password" novalidate>
          <label>${tt("settings.currentPassword")}
            <input type="password" name="current" required autocomplete="current-password" />
          </label>
          <label>${tt("settings.newPassword")}
            <input type="password" name="password" required autocomplete="new-password" aria-describedby="settings-password-rules" />
          </label>
          <label>${tt("settings.confirmNewPassword")}
            <input type="password" name="confirm" required autocomplete="new-password" />
          </label>
          ${rules}
          <p class="form-error" role="alert"></p>
          <p class="form-note" role="status"></p>
          <button class="button" type="submit">${tt("settings.changePassword")}</button>
        </form>
      </section>
    </div>`;
}
window.renderSettings = renderSettings;

function renderProfile(acts, now) {
  const userEmail = window.CURRENT_USER_EMAIL || "";
  const username = window.CURRENT_PROFILE?.username || "";
  const letter = (username || userEmail || "?").slice(0, 1).toUpperCase();
  const panel = typeof window.profilePanel === "function" ? window.profilePanel() : "hub";
  const body = typeof window.renderProfilePanel === "function"
    ? window.renderProfilePanel(acts, now)
    : `${typeof window.renderRecapEntry === "function" ? window.renderRecapEntry(acts, now) : ""}
       ${renderPlanProgress(acts, now)}
       ${renderYearStats(acts, now)}
       ${renderStreak(acts, now)}`;
  const showIdent = panel === "hub";
  const danger = panel === "hub"
    ? `<section class="danger-zone" aria-labelledby="account-danger-heading">
        <h2 id="account-danger-heading">${tt("settings.dangerZone")}</h2>
        <p class="muted small-text">${tt("settings.deleteLead")}</p>
        <button class="button small danger" type="button" data-action="delete-account">${tt("settings.deleteAccount")}</button>
      </section>`
    : "";
  return `
    ${showIdent ? `
    <section class="hero compact profile-hero">
      <div class="profile-ident">
        <span class="profile-avatar" aria-hidden="true">${esc(letter)}</span>
        <div>
          <div class="eyebrow">${tt("profile.eyebrow")}</div>
          <h1>${esc(username || tt("profile.title"))}</h1>
          <p class="muted">${userEmail ? esc(userEmail) : tt("settings.nameHelp")}</p>
        </div>
      </div>
    </section>` : ""}
    ${body}
    ${danger}`;
}
window.renderProfile = renderProfile;


// ---------- Views ----------


function eventSportCats(ev) {
  const sport = String(ev?.sport || "run").toLowerCase();
  if (sport === "triathlon" || sport === "tri") return ["run", "swim", "bike"];
  if (["swim", "bike", "run", "walk", "ski"].includes(sport)) return [sport];
  if (Array.isArray(ev?.legs)) {
    const cats = new Set();
    ev.legs.forEach((leg) => (leg.items || []).forEach((it) => {
      if (["swim", "bike", "run", "walk", "ski"].includes(it.sport)) cats.add(it.sport);
    }));
    if (cats.size) return [...cats];
  }
  return ["run"];
}

function eventIsDone(ev, acts = ACTS) {
  const start = eventDay(ev);
  if (!start) return false;
  const end = typeof window.eventEndYmd === "function" ? window.eventEndYmd(ev) : start;
  const wanted = eventSportCats(ev);
  // Multi-day: done when every active leg day has a matching activity (rest days ignored).
  const days = typeof window.expandEventToDayEntries === "function"
    ? window.expandEventToDayEntries(ev)
    : [{ date: start, items: [{ sport: ev.sport, km: ev.km }] }];
  const active = days.filter((d) => (d.items || []).length);
  if (!active.length) {
    return acts.some((a) => a.date >= start && a.date <= end && wanted.includes(a.cat));
  }
  return active.every((d) => {
    const want = (d.items || []).map((it) => it.sport);
    return acts.some((a) => a.date === d.date && want.includes(a.cat));
  });
}

function eventIsPast(ev, now, acts = ACTS) {
  const endStr = typeof window.eventEndYmd === "function" ? window.eventEndYmd(ev) : eventDay(ev);
  const d = parseDate(endStr);
  if (Number.isNaN(d.getTime())) return false;
  if (d < now) return true;
  return d.getTime() === now.getTime() && eventIsDone(ev, acts);
}

function pastEventsList(now, acts = ACTS) {
  return EVENTS
    .filter((e) => eventIsPast(e, now, acts))
    .sort((a, b) => eventDay(b).localeCompare(eventDay(a)));
}

function upcomingEventsList(now, acts = ACTS) {
  return EVENTS.filter((e) => !eventIsPast(e, now, acts));
}

function icsEscape(text) {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function downloadEventIcs(ev) {
  const start = eventDay(ev);
  if (!start) throw new Error(tt("events.calendarFail"));
  const endInclusive = typeof window.eventEndYmd === "function" ? window.eventEndYmd(ev) : start;
  const startDay = start.replace(/-/g, "");
  const endDay = ymd(addDays(parseDate(endInclusive), 1)).replace(/-/g, "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const title = ev.name || "Event";
  const multi = endInclusive && endInclusive !== start;
  const dist = multi && typeof window.eventRangeSummary === "function"
    ? window.eventRangeSummary(ev)
    : (typeof fmtDistWithUnit === "function" ? fmtDistWithUnit(ev.km) : "");
  const desc = [
    dist,
    ev.kind && ev.kind !== "race" ? ev.kind : "",
    ev.event_note || "",
    ev.note || "",
    "Training Pal",
  ].filter(Boolean).join("\n");
  const uid = `event-${String(ev.id || startDay).replace(/[^a-zA-Z0-9_-]/g, "")}@training-pal`;
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Training Pal//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${startDay}`,
    `DTEND;VALUE=DATE:${endDay}`,
    `SUMMARY:${icsEscape(title)}`,
    ev.location ? `LOCATION:${icsEscape(ev.location)}` : "",
    `DESCRIPTION:${icsEscape(desc)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `training-pal-event-${start}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function eventListItem(e, now, { past = false } = {}) {
  const ds = eventDay(e);
  const d = parseDate(ds);
  const endStr = typeof window.eventEndYmd === "function" ? window.eventEndYmd(e) : ds;
  const multi = endStr && endStr !== ds;
  const wk = hasPlan() ? weekOf(d) : 0;
  const weekBit = wk >= 1 && wk <= WEEKS.length ? ` · week ${wk}` : "";
  const anchor = past ? parseDate(endStr) : d;
  const n = past ? daysBetween(anchor, now) : daysBetween(now, d);
  const when = past
    ? (n === 0 ? "today" : `${n} day${n === 1 ? "" : "s"} ago`)
    : (n === 0 ? "today" : `in ${n} days`);
  const rangeBit = multi && typeof window.eventRangeSummary === "function"
    ? window.eventRangeSummary(e)
    : "";
  const distBit = multi && rangeBit
    ? rangeBit
    : fmtDistWithUnit(e.km);
  const dateLabel = multi
    ? `<strong>${fmt(d, { day: "numeric" })}–${fmt(parseDate(endStr), { day: "numeric" })}</strong><span>${fmt(d, { month: "short" })}</span>`
    : `<strong>${fmt(d, { day: "numeric" })}</strong><span>${fmt(d, { month: "short" })}</span>`;
  const meta = `· ${effortLabel(e.effort)}${e.kind && e.kind !== "race" ? ` · ${esc(e.kind)}` : ""}${weekBit} · ${when}${e.location ? ` · ${esc(e.location)}` : ""}${e.is_public ? " · public" : ""}`;
  const openBtn = `
    <button type="button" class="ev-open" data-action="open-day" data-date="${esc(ds)}" title="View ${esc(e.name)}">
      <span class="ev-date">${dateLabel}</span>
      <span class="ev-main">
        <span class="ev-name">${esc(e.name)} · ${esc(distBit)} <span class="muted">${meta}</span></span>
        ${e.note ? `<span class="ev-personal">${esc(e.note)}</span>` : ""}
      </span>
      <span class="day-open" aria-hidden="true">›</span>
    </button>`;
  const canPlan = !past && !isGoalRace(e);
  const actionBtns = (cls, extras = {}) => `
    <button class="${cls}${extras.cal || ""}" type="button" data-action="event-ics" data-id="${esc(e.id)}">${tt("events.calendar")}</button>
    <button class="${cls}" type="button" data-action="edit-event" data-id="${esc(e.id)}">${tt("events.edit")}</button>
    ${canPlan ? `<button class="${cls}" type="button" data-action="plan-for-agenda-event" data-id="${esc(e.id)}">${hasPlan() ? tt("events.switchPrimary") : tt("events.createPlanForEvent")}</button>` : ""}
    <button class="${cls}${extras.danger || ""}" type="button" data-action="delete-event" data-id="${esc(e.id)}">${tt("events.remove")}</button>`;
  return `<li class="event-item ${e.race ? "race" : ""}${past ? " past" : ""}${multi ? " multi-day" : ""}">
    <div class="ev-row">
      <div class="ev-actions-reveal">
        ${actionBtns("ev-swipe-btn", { cal: " is-cal", danger: " is-danger" })}
      </div>
      <div class="ev-front">
        ${openBtn}
      </div>
    </div>
    <div class="ev-actions-desktop">
      ${actionBtns("button ghost small")}
    </div>
  </li>`;
}

function followUpEvent() {
  if (!eventFollowUpId) return null;
  return EVENTS.find((e) => String(e.id) === String(eventFollowUpId)) || null;
}

const EV_SWIPE_W = 222;
let evSwipeDrag = null;

const PTR_THRESHOLD = 72;
const PTR_MAX = 120;
let ptrDrag = null;

function eventSwipeEnabled() {
  return typeof window.matchMedia === "function"
    && window.matchMedia("(max-width: 719px)").matches;
}

function ptrEnabled() {
  if (ptrDrag?.refreshing) return false;
  if (typeof APP_READY !== "undefined" && !APP_READY) return false;
  if (typeof window.matchMedia === "function"
    && !window.matchMedia("(max-width: 700px), (pointer: coarse)").matches) {
    return false;
  }
  const route = typeof currentRoute === "function" ? currentRoute() : "";
  if (route === "setup" || route === "create-plan") return false;
  if (document.body.classList.contains("onboarding")) return false;
  if (document.body.classList.contains("coach-chat-sheet-open")) return false;
  if (document.body.classList.contains("recap-open")) return false;
  if (document.querySelector("dialog[open]")) return false;
  return true;
}

function ensurePtrIndicator() {
  let el = document.getElementById("ptr-indicator");
  if (el) return el;
  el = document.createElement("div");
  el.id = "ptr-indicator";
  el.className = "ptr-indicator";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = typeof syncIconSvg === "function"
    ? syncIconSvg()
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-15.5-6.4"/><path d="M3 4.5v5h5"/><path d="M3 12a9 9 0 0 0 15.5 6.4"/><path d="M21 19.5v-5h-5"/></svg>`;
  document.body.appendChild(el);
  return el;
}

function setPtrProgress(dy, refreshing = false) {
  const el = ensurePtrIndicator();
  const pull = Math.max(0, dy);
  const progress = Math.min(1, pull / PTR_THRESHOLD);
  const y = Math.min(PTR_MAX, pull * 0.5);
  const visible = refreshing || pull > 8;
  el.classList.toggle("is-visible", visible);
  el.classList.toggle("is-armed", !refreshing && pull >= PTR_THRESHOLD);
  el.classList.toggle("is-refreshing", !!refreshing);
  el.style.opacity = refreshing ? "1" : String(Math.min(1, progress * 1.25));
  el.style.transform = `translateY(${y}px) scale(${0.86 + progress * 0.14})`;
  const svg = el.querySelector("svg");
  if (svg) {
    svg.style.transform = refreshing ? "" : `rotate(${Math.min(180, progress * 180)}deg)`;
  }
}

function resetPtrIndicator() {
  const el = document.getElementById("ptr-indicator");
  if (!el) return;
  el.classList.remove("is-visible", "is-armed", "is-refreshing");
  el.style.opacity = "";
  el.style.transform = "";
  const svg = el.querySelector("svg");
  if (svg) svg.style.transform = "";
}

function cancelPullToRefresh() {
  if (ptrDrag?.refreshing) return;
  ptrDrag = null;
  resetPtrIndicator();
}
window.cancelPullToRefresh = cancelPullToRefresh;

async function finishPtrRefresh() {
  setPtrProgress(PTR_THRESHOLD, true);
  try {
    if (typeof window.runPullToRefresh === "function") await window.runPullToRefresh();
  } finally {
    ptrDrag = null;
    resetPtrIndicator();
  }
}

function closeAllEventSwipes(except = null) {
  document.querySelectorAll(".event-item.is-swiped").forEach((li) => {
    if (except && li === except) return;
    li.classList.remove("is-swiped");
    const front = li.querySelector(".ev-front");
    if (!front) return;
    front.style.transition = "transform 0.2s ease";
    front.style.transform = "translateX(0)";
  });
}

function endEventSwipeDrag(e) {
  if (!evSwipeDrag || (e && e.pointerId != null && e.pointerId !== evSwipeDrag.id)) return;
  const { li, front, startTx, moved } = evSwipeDrag;
  const match = /translateX\((-?\d+(?:\.\d+)?)px\)/.exec(front.style.transform || "");
  const cur = match ? Number(match[1]) : startTx;
  const open = cur <= -EV_SWIPE_W * 0.45;
  front.style.transition = "transform 0.2s ease";
  if (open) {
    li.classList.add("is-swiped");
    front.style.transform = `translateX(${-EV_SWIPE_W}px)`;
  } else {
    li.classList.remove("is-swiped");
    front.style.transform = "translateX(0)";
  }
  if (moved) {
    li.dataset.swipeSuppressClick = "1";
    setTimeout(() => {
      if (li.dataset.swipeSuppressClick === "1") delete li.dataset.swipeSuppressClick;
    }, 300);
  }
  try { front.releasePointerCapture?.(evSwipeDrag.id); } catch { /* ignore */ }
  evSwipeDrag = null;
}


function parseJsonSafe(raw, fallback) {
  try {
    const v = JSON.parse(raw || "");
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}

function fieldsIsMultiDay(fields = {}) {
  if (fields.multi_day === "yes") return true;
  if (fields.multi_day === "no") return false;
  const start = String(fields.date || "").slice(0, 10);
  const end = String(fields.end_date || "").slice(0, 10);
  return !!(start && end && end > start);
}

function formIsMultiDay(form) {
  const flag = form?.querySelector?.("[name=multi_day]")?.value;
  if (flag === "yes") return true;
  if (flag === "no") return false;
  const { start, end } = eventFormRange(form);
  return !!(start && end && end > start);
}

window.presetToLegItems = function presetToLegItems(sport, presetId) {
  const s = sport || "run";
  const preset = ((window.EVENT_PRESETS || {})[s] || []).find((p) => p.id === presetId);
  if (!preset || presetId === "custom") {
    if (window.isMultiDisciplineSport?.(s)) {
      return (window.eventDisciplineSlots(s) || []).map((slot) => ({ sport: slot.sport }));
    }
    return [{ sport: s }];
  }
  if (s === "triathlon" || s === "aquathlon") {
    const items = [];
    if (preset.swim) items.push({ sport: "swim", km: preset.swim / 1000 });
    if (preset.bike) items.push({ sport: "bike", km: preset.bike });
    if (preset.run) items.push({ sport: "run", km: preset.run });
    return items.length ? items : [{ sport: "run" }];
  }
  if (s === "duathlon") {
    const items = [];
    if (preset.run) items.push({ sport: "run", km: preset.run });
    if (preset.bike) items.push({ sport: "bike", km: preset.bike });
    if (preset.run2) items.push({ sport: "run", km: preset.run2 });
    return items.length ? items : [{ sport: "run" }];
  }
  if (s === "swim") return [{ sport: "swim", km: (preset.swim || 0) / 1000 }];
  if (s === "bike" || s === "ski") return [{ sport: s, km: preset.bike }];
  return [{ sport: s === "walk" ? "walk" : "run", km: preset.run }];
};

function itemsFromEventSummary(ev = {}) {
  const sport = ev.sport || "run";
  if (window.isMultiDisciplineSport?.(sport) || Array.isArray(ev.legs) && ev.legs[0]?.items?.length > 1) {
    if (Array.isArray(ev.legs) && ev.legs[0]?.items?.length) {
      return ev.legs[0].items.map((it) => ({ ...it }));
    }
    const items = [];
    if (Number(ev.swim_m) > 0) items.push({ sport: "swim", km: Number(ev.swim_m) / 1000 });
    if (Number(ev.bike_km) > 0) items.push({ sport: "bike", km: Number(ev.bike_km) });
    if (Number(ev.km) > 0) items.push({ sport: "run", km: Number(ev.km) });
    if (items.length) return items;
    return (window.eventDisciplineSlots?.(sport) || []).map((slot) => ({ sport: slot.sport }));
  }
  if (sport === "swim" && Number(ev.swim_m) > 0) {
    return [{ sport: "swim", km: Number(ev.swim_m) / 1000 }];
  }
  if ((sport === "bike" || sport === "ski") && Number(ev.bike_km || ev.km) > 0) {
    return [{ sport, km: Number(ev.bike_km || ev.km) }];
  }
  if (Number(ev.km) > 0) return [{ sport, km: Number(ev.km) }];
  return [{ sport }];
}

function matchSportPresetId(sport, km) {
  const presets = (window.EVENT_PRESETS || {})[sport] || [];
  const n = Number(km);
  if (!(n > 0)) return "";
  for (const p of presets) {
    if (p.id === "custom") continue;
    if (sport === "swim" && Math.abs((p.swim || 0) / 1000 - n) < 0.05) return p.id;
    if ((sport === "bike" || sport === "ski") && Math.abs((p.bike || 0) - n) < 0.35) return p.id;
    if (p.run != null && Math.abs((p.run || 0) - n) < 0.35) return p.id;
  }
  return "custom";
}

function presetDistanceKm(sport, presetId) {
  const preset = ((window.EVENT_PRESETS || {})[sport] || []).find((p) => p.id === presetId);
  if (!preset || presetId === "custom") return null;
  if (sport === "swim") return (preset.swim || 0) / 1000;
  if (sport === "bike" || sport === "ski") return preset.bike ?? null;
  return preset.run ?? null;
}

function disciplineFieldLabel(key) {
  const map = {
    swim: "events.disciplineSwim",
    bike: "events.disciplineBike",
    run: "events.disciplineRun",
    run1: "events.disciplineRun1",
    run2: "events.disciplineRun2",
  };
  return tt(map[key] || key);
}

function sportDistanceOptionsHtml(sport, selectedId = "") {
  const presets = (window.EVENT_PRESETS || {})[sport] || [];
  return [
    `<option value="">${esc(tt("events.pickDistance"))}</option>`,
    ...presets.map((p) => `<option value="${esc(p.id)}"${p.id === selectedId ? " selected" : ""}>${esc(p.label)}</option>`),
  ].join("");
}

function agendaLegsFromFields(fields = {}) {
  const start = String(fields.date || "").slice(0, 10);
  const multi = fieldsIsMultiDay(fields);
  const end = multi ? String(fields.end_date || start).slice(0, 10) : start;
  let legs = Array.isArray(fields.legs) ? fields.legs : parseJsonSafe(fields.legs_json, []);
  if (!start) return [];
  const normalized = typeof window.normalizeEventLegs === "function"
    ? window.normalizeEventLegs(start, end || start, legs)
    : [{ date: start, items: [] }];
  if (!normalized.some((leg) => (leg.items || []).length)) {
    const seed = itemsFromEventSummary(fields);
    return normalized.map((leg, i) => (i === 0 ? { date: leg.date, items: seed } : leg));
  }
  return normalized;
}

function eventDurationChoicesHtml(multi = false) {
  return `
    <button class="choice-btn${!multi ? " active" : ""}" type="button" data-event-multi="no">${esc(tt("events.singleDay"))}</button>
    <button class="choice-btn${multi ? " active" : ""}" type="button" data-event-multi="yes">${esc(tt("events.multiDay"))}</button>`;
}

function eventKindLabel(kind) {
  return ({
    race: tt("events.kindRace"),
    stage: tt("events.kindStage"),
    camp: tt("events.kindCamp"),
    holiday: tt("events.kindHoliday"),
  })[kind] || kind;
}

function eventKindSelectHtml(selected = "stage", { multi = false } = {}) {
  const kinds = multi
    ? (window.MULTI_DAY_KINDS || ["stage", "camp", "holiday"])
    : (window.EVENT_KINDS || ["race", "stage", "camp", "holiday"]);
  const value = kinds.includes(selected) ? selected : (multi ? "stage" : "race");
  return `
    <label class="full event-kind-field">${tt("events.kind")}
      <select name="kind">
        ${kinds.map((k) => `<option value="${esc(k)}"${k === value ? " selected" : ""}>${esc(eventKindLabel(k))}</option>`).join("")}
      </select>
    </label>`;
}

function eventSportSelectHtml(selected = "run") {
  const sports = AGENDA_EVENT_SPORTS();
  const value = sports.includes(selected) ? selected : "run";
  return `
    <label class="full event-sport-field">${tt("setup.eventType")}
      <select name="sport">
        ${sports.map((s) => `<option value="${esc(s)}"${s === value ? " selected" : ""}>${esc(typeof window.sportLabel === "function" ? window.sportLabel(s) : s)}</option>`).join("")}
      </select>
    </label>`;
}

function eventSingleDistanceHtml(sport, fields = {}) {
  const preset = fields.preset || "";
  const multiDisc = !!window.isMultiDisciplineSport?.(sport);
  const customOpen = preset === "custom";
  if (!multiDisc) {
    return `
      <label class="full event-distance-field">Distance
        <select name="preset">${sportDistanceOptionsHtml(sport, preset)}</select>
      </label>
      <label class="full event-custom-km"${customOpen ? "" : " hidden"}>${tt("events.customDistance")} (${distUnit()})
        <input type="number" name="km" min="0.1" step="0.1" placeholder="${isImperial() ? "6.2" : "10"}" value="${fields.km ? esc(displayDistValue(fields.km)) : ""}" />
      </label>`;
  }
  const slots = window.eventDisciplineSlots(sport) || [];
  const fromMain = preset && preset !== "custom"
    ? presetToLegItems(sport, preset)
    : itemsFromEventSummary(fields);
  const isCustom = preset === "custom";
  let disciplineBlock = "";
  if (preset && !isCustom) {
    const bits = slots.map((slot, idx) => {
      const item = fromMain[idx] || { sport: slot.sport };
      const km = Number(item.km) || 0;
      const dist = km > 0
        ? (slot.sport === "swim" ? `${Math.round(km * 1000)} m` : `${legDistDisplay(slot.sport, km)} ${legDistUnit(slot.sport)}`)
        : "—";
      return `<span class="event-discipline-chip"><em>${esc(disciplineFieldLabel(slot.key))}</em><strong>${esc(dist)}</strong></span>`;
    }).join("");
    disciplineBlock = `<div class="full event-discipline-summary" data-cols="${slots.length}" aria-label="${esc(tt("events.daySports"))}">${bits}</div>`;
  } else if (isCustom) {
    const cols = slots.map((slot, idx) => {
      const item = fromMain[idx] || { sport: slot.sport };
      const km = Number(item.km) || 0;
      const swim = slot.sport === "swim";
      return `
        <label class="event-discipline-chip event-discipline-chip-edit" data-disc-key="${esc(slot.key)}" data-disc-sport="${esc(slot.sport)}">
          <em>${esc(disciplineFieldLabel(slot.key))}</em>
          <span class="event-disc-input">
            <input type="number" name="disc_km_${esc(slot.key)}" min="${swim ? "25" : "0.1"}" step="${swim ? "25" : "0.1"}" value="${km > 0 ? esc(legDistDisplay(slot.sport, km)) : ""}" placeholder="${swim ? "1500" : "10"}" inputmode="decimal" />
            <span class="event-leg-unit">${esc(legDistUnit(slot.sport))}</span>
          </span>
        </label>`;
    }).join("");
    disciplineBlock = `<div class="full event-discipline-summary event-discipline-summary-edit" data-cols="${slots.length}" aria-label="${esc(tt("events.daySports"))}">${cols}</div>`;
  }
  return `
    <label class="full event-distance-field">Distance
      <select name="preset">${sportDistanceOptionsHtml(sport, preset)}</select>
    </label>
    ${disciplineBlock}
    <input type="hidden" name="km" value="${fields.km ? esc(displayDistValue(fields.km)) : ""}" />`;
}

function legDistUnit(sport) {
  return sport === "swim" ? "m" : distUnit();
}

function legDistDisplay(sport, km) {
  const n = Number(km);
  if (!(n > 0)) return "";
  if (sport === "swim") return String(Math.round(n * 1000));
  return displayDistValue(n, 1);
}

function legDistParse(sport, raw) {
  if (sport === "swim") {
    const m = Number(raw);
    return m > 0 ? m / 1000 : 0;
  }
  return typeof parseDistInput === "function" ? parseDistInput(raw) : Number(raw);
}

function defaultLegItem(form) {
  return { sport: defaultLegSport(form) };
}

function legDayHeading(dateStr) {
  const d = typeof parseDate === "function" ? parseDate(dateStr) : new Date(`${dateStr}T12:00:00`);
  if (!d || Number.isNaN(d.getTime())) return String(dateStr || "");
  return fmt(d, { weekday: "long", day: "numeric", month: "long" });
}

window.eventLegsEditorHtml = function eventLegsEditorHtml(legs, { locked = false } = {}) {
  if (!legs.length) return "";
  const sports = LEG_SPORTS();
  const rows = legs.map((leg, idx) => {
    const items = Array.isArray(leg.items) ? leg.items : [];
    const rest = !items.length;
    const itemRows = (rest ? [] : items).map((it, j) => {
      const sport = it.sport || "run";
      const swim = sport === "swim";
      const matched = matchSportPresetId(sport, it.km) || "";
      const presetId = matched === "custom" || (Number(it.km) > 0 && !matched) ? "custom" : matched;
      const custom = presetId === "custom";
      return `
      <div class="event-leg-item" data-leg="${idx}" data-item="${j}" data-sport="${esc(sport)}">
        <select name="leg_sport_${idx}_${j}" ${locked ? "disabled" : ""}>
          ${sports.map((s) => `<option value="${s}"${s === sport ? " selected" : ""}>${esc(typeof window.sportLabel === "function" ? window.sportLabel(s) : s)}</option>`).join("")}
        </select>
        <select name="leg_preset_${idx}_${j}" data-leg-dist-preset ${locked ? "disabled" : ""}>
          ${sportDistanceOptionsHtml(sport, presetId)}
        </select>
        <label class="event-leg-custom"${custom ? "" : " hidden"}>
          <input type="number" name="leg_km_${idx}_${j}" min="${swim ? "25" : "0.1"}" step="${swim ? "25" : "0.1"}" value="${custom ? esc(legDistDisplay(sport, it.km)) : ""}" placeholder="${esc(tt("events.customDistance"))}" ${locked ? "readonly" : ""} aria-label="${esc(tt("events.customDistance"))}" />
          <span class="event-leg-unit" data-leg-unit>${esc(legDistUnit(sport))}</span>
        </label>
        ${locked || (items.length <= 1 && !rest) ? "" : `<button class="button ghost small" type="button" data-action="leg-remove-sport" data-leg="${idx}" data-item="${j}">×</button>`}
      </div>`;
    }).join("");
    return `
      <div class="event-leg-day" data-leg="${idx}" data-date="${esc(leg.date)}">
        <div class="event-leg-day-head">
          <strong>${esc(legDayHeading(leg.date))}</strong>
          <label class="event-leg-rest"><input type="checkbox" data-action="leg-rest" data-leg="${idx}" ${rest ? "checked" : ""} ${locked ? "disabled" : ""} /> ${esc(tt("events.restDay"))}</label>
          ${locked || idx === 0 ? "" : `<button class="button ghost small" type="button" data-action="leg-copy-prev" data-leg="${idx}">${esc(tt("events.copyPrevDay"))}</button>`}
        </div>
        <div class="event-leg-items"${rest ? " hidden" : ""}>${itemRows}</div>
        ${locked || rest ? "" : `<button class="button ghost small" type="button" data-action="leg-add-sport" data-leg="${idx}">${esc(tt("events.addSport"))}</button>`}
      </div>`;
  }).join("");
  return `
    <fieldset class="full event-legs-field">
      <legend>${esc(tt("events.dayLegs"))}</legend>
      <div class="event-legs-editor">${rows}</div>
      <input type="hidden" name="legs_json" value="${esc(JSON.stringify(legs))}" />
    </fieldset>`;
}

function eventFormRange(form) {
  const start = form?.date?.value
    || form?.querySelector?.("[name=date], [name=event_date]")?.value
    || "";
  const end = form?.end_date?.value
    || form?.querySelector?.("[name=end_date], [name=event_end_date]")?.value
    || start;
  return { start, end };
}

function legsJsonInput(form) {
  return form?.querySelector?.("[name=legs_json], [name=event_legs_json]") || null;
}

function defaultLegSport(form) {
  const sport = form?.sport?.value || form?.querySelector?.("[name=sport]")?.value || "run";
  return sport && sport !== "triathlon" ? sport : "run";
}

window.readLegsFromEditor = function readLegsFromEditor(form) {
  const { start, end } = eventFormRange(form);
  if (!start) return [];
  const days = [];
  form.querySelectorAll(".event-leg-day").forEach((row) => {
    const date = row.dataset.date || "";
    const rest = row.querySelector("[data-action=leg-rest]")?.checked;
    const items = [];
    if (!rest) {
      row.querySelectorAll(".event-leg-item").forEach((item) => {
        const sport = item.querySelector(`select[name^="leg_sport_"]`)?.value || item.dataset.sport || "run";
        const presetId = item.querySelector("[data-leg-dist-preset]")?.value || "";
        let km = 0;
        if (presetId && presetId !== "custom") {
          km = Number(presetDistanceKm(sport, presetId)) || 0;
        } else if (presetId === "custom") {
          const raw = item.querySelector(`input[name^="leg_km_"]`)?.value;
          km = legDistParse(sport, raw);
        }
        if (km > 0) items.push({ sport, km });
        else items.push({ sport });
      });
    }
    days.push({ date, items });
  });
  if (!days.length) {
    return typeof window.normalizeEventLegs === "function"
      ? window.normalizeEventLegs(start, end, [])
      : [];
  }
  return typeof window.normalizeEventLegs === "function"
    ? window.normalizeEventLegs(start, end, days)
    : days;
}

function syncLegsJson(form) {
  const hidden = legsJsonInput(form);
  if (!hidden) return;
  const legs = readLegsFromEditor(form);
  hidden.value = JSON.stringify(legs);
  if (form.classList.contains("setup-form")) form.dataset.eventLegsJson = hidden.value;
  return legs;
}

function syncEventKmConstraint(form) {
  const kmInput = form?.querySelector?.(".event-single-fields [name=km], [name=km]");
  if (!kmInput) return;
  const multi = formIsMultiDay(form);
  const sport = form?.sport?.value || "run";
  const preset = form?.querySelector?.(".event-single-fields [name=preset], [name=preset]")?.value || "";
  const needsCustom = !multi && !window.isMultiDisciplineSport?.(sport) && preset === "custom";
  kmInput.required = needsCustom;
  // Keep enabled so FormData includes the value.
  kmInput.disabled = false;
}

function syncEventDurationUi(form, multi) {
  if (!form) return;
  const flag = multi ? "yes" : "no";
  const hidden = form.querySelector("[name=multi_day]");
  if (hidden) hidden.value = flag;
  form.querySelectorAll("[data-event-multi]").forEach((b) => {
    b.classList.toggle("active", b.dataset.eventMulti === flag);
  });
  form.querySelectorAll(".event-end-wrap").forEach((el) => {
    el.toggleAttribute("hidden", !multi);
  });
  form.querySelector(".event-single-fields")?.toggleAttribute("hidden", multi);
  form.querySelector(".event-multi-fields")?.toggleAttribute("hidden", !multi);
  form.querySelectorAll(".event-single-fields input, .event-single-fields select").forEach((el) => {
    el.disabled = !!multi;
  });
  form.querySelectorAll(".event-multi-fields input, .event-multi-fields select, .event-multi-fields button").forEach((el) => {
    el.disabled = !multi;
  });
  const singleKind = form.querySelector(".event-single-fields [name=kind]");
  if (singleKind && !multi) singleKind.value = "race";
  const multiKind = form.querySelector(".event-multi-fields [name=kind]");
  if (multiKind && multi) {
    const allowed = window.MULTI_DAY_KINDS || ["stage", "camp", "holiday"];
    if (!allowed.includes(multiKind.value)) multiKind.value = "stage";
  }
  const { start } = eventFormRange(form);
  const endEl = form.querySelector("[name=end_date], [name=event_end_date]");
  if (!endEl || !start) return;
  endEl.min = start;
  if (!multi) {
    endEl.value = start;
    return;
  }
  const end = String(endEl.value || "").slice(0, 10);
  if (!end || end <= start) {
    const d = parseDate(start);
    if (!Number.isNaN(d.getTime())) endEl.value = ymd(addDays(d, 1));
  }
}

function paintAgendaSingleDistance(form, { keepPreset = false } = {}) {
  const host = form?.querySelector?.(".event-single-distance-host");
  if (!host) return;
  const sport = form.sport?.value || "run";
  const preset = keepPreset ? (form.preset?.value || "") : "";
  const fields = {
    preset,
    km: keepPreset ? (form.km?.value || "") : "",
    swim_m: form.swim_m?.value || "",
    bike_km: form.bike_km?.value || "",
    sport,
  };
  if (keepPreset && window.isMultiDisciplineSport?.(sport)) {
    fields.legs = [{ date: form.date?.value || "", items: readDisciplineItemsFromForm(form) }];
  }
  host.innerHTML = eventSingleDistanceHtml(sport, fields);
  if (!keepPreset && form.swim_m) form.swim_m.value = "";
  if (!keepPreset && form.bike_km) form.bike_km.value = "";
}

function readDisciplineItemsFromForm(form) {
  const sport = form?.sport?.value || "run";
  const slots = window.eventDisciplineSlots?.(sport) || [];
  if (!slots.length) return [];
  const mainPreset = form.preset?.value || "";
  if (mainPreset && mainPreset !== "custom") {
    return presetToLegItems(sport, mainPreset);
  }
  return slots.map((slot) => {
    const row = form.querySelector(
      `.event-discipline-chip-edit[data-disc-key="${slot.key}"], .event-discipline-col[data-disc-key="${slot.key}"], .event-discipline-row[data-disc-key="${slot.key}"]`
    );
    const discSport = row?.dataset.discSport || slot.sport;
    const km = legDistParse(discSport, row?.querySelector(`input[name="disc_km_${slot.key}"]`)?.value);
    return km > 0 ? { sport: discSport, km } : { sport: discSport };
  });
}

function applyAgendaMainPreset(form) {
  const sport = form.sport?.value || "run";
  const presetId = form.preset?.value || "";
  const isCustom = presetId === "custom";
  if (window.isMultiDisciplineSport?.(sport)) {
    paintAgendaSingleDistance(form, { keepPreset: true });
    if (!isCustom && presetId) {
      const items = presetToLegItems(sport, presetId);
      const sum = typeof window.summarizeEventLegs === "function"
        ? window.summarizeEventLegs([{ date: form.date?.value || "", items }])
        : null;
      if (form.km && sum) form.km.value = displayDistValue(sum.km);
      if (form.swim_m) form.swim_m.value = sum?.swim_m || "";
      if (form.bike_km) form.bike_km.value = sum?.bike_km || "";
    }
    return;
  }
  const customWrap = form.querySelector(".event-custom-km");
  if (customWrap) customWrap.hidden = !isCustom;
  if (form.km) {
    if (isCustom) {
      form.km.required = true;
    } else {
      form.km.required = false;
      if (presetId) {
        const km = eventPresetKm(sport, presetId);
        form.km.value = km != null ? displayDistValue(km) : "";
      } else {
        form.km.value = "";
      }
    }
  }
  if (form.swim_m) form.swim_m.value = "";
  if (form.bike_km) form.bike_km.value = "";
}

function rebuildEventLegsEditor(form, legsOverride = null) {
  if (!form || form.classList.contains("from-public")) return;
  if (form.classList.contains("setup-form")) {
    if (legsOverride) {
      form.dataset.eventLegsJson = JSON.stringify(legsOverride);
      const hidden = legsJsonInput(form);
      if (hidden) hidden.value = JSON.stringify(legsOverride);
    } else {
      syncLegsJson(form);
    }
    if (typeof window.paintSetupEventLegs === "function") window.paintSetupEventLegs(form);
    return;
  }
  const multi = formIsMultiDay(form);
  syncEventDurationUi(form, multi);
  syncEventKmConstraint(form);
  if (!multi) {
    form.querySelector(".event-legs-field")?.remove();
    const multiHost = form.querySelector(".event-multi-fields");
    if (multiHost && !legsJsonInput(form)) {
      multiHost.insertAdjacentHTML("beforeend", `<input type="hidden" name="legs_json" value="[]" />`);
    }
    return;
  }
  const { start } = eventFormRange(form);
  const end = form.querySelector("[name=end_date]")?.value || start;
  let host = form.querySelector(".event-legs-field");
  if (!start) {
    if (host) host.remove();
    const legsInput = legsJsonInput(form);
    if (legsInput) legsInput.value = "[]";
    return;
  }
  const existing = Array.isArray(legsOverride)
    ? legsOverride
    : parseJsonSafe(legsJsonInput(form)?.value, []);
  let legs = typeof window.normalizeEventLegs === "function"
    ? window.normalizeEventLegs(start, end, existing)
    : existing;
  if (!Array.isArray(legsOverride) && !legs.some((leg) => (leg.items || []).length)) {
    legs = legs.map((leg, i) => (i === 0 ? { date: leg.date, items: [defaultLegItem(form)] } : leg));
  }
  const html = eventLegsEditorHtml(legs, { locked: false });
  if (host) host.outerHTML = html;
  else {
    const multiHost = form.querySelector(".event-multi-fields");
    const kindField = multiHost?.querySelector(".event-kind-field");
    if (kindField) kindField.insertAdjacentHTML("afterend", html);
    else multiHost?.insertAdjacentHTML("beforeend", html);
  }
  const legsInput = legsJsonInput(form);
  if (legsInput) legsInput.value = JSON.stringify(legs);
  // Re-enable newly injected controls after sync disabled the multi block.
  syncEventDurationUi(form, true);
}

function deriveEventSummaryFromForm(form, data) {
  const start = data.date;
  const multi = data.multi_day === "yes" || (data.end_date && start && data.end_date > start);
  const end = multi ? (data.end_date || start) : start;
  const legs = Array.isArray(data.legs) ? data.legs : parseJsonSafe(data.legs_json, []);
  const normalized = typeof window.normalizeEventLegs === "function"
    ? window.normalizeEventLegs(start, end, legs)
    : legs;
  if (!normalized.some((leg) => (leg.items || []).length)) return data;
  const sum = typeof window.summarizeEventLegs === "function"
    ? window.summarizeEventLegs(normalized)
    : { sport: data.sport || "run", km: Number(data.km) || 0.1, swim_m: null, bike_km: null };
  data.legs = normalized;
  data.sport = sum.sport || data.sport || "run";
  data.km = sum.km || 0.1;
  data.swim_m = sum.swim_m;
  data.bike_km = sum.bike_km;
  if (!multi) data.end_date = start;
  return data;
}


function eventDistanceChoicesHtml(sport, selectedPreset = "") {
  const presets = (window.EVENT_PRESETS && window.EVENT_PRESETS[sport]) || [];
  if (!presets.length) return `<p class="muted">Pick an event type first.</p>`;
  return presets.map((p) => `
    <button class="choice-btn${p.id === selectedPreset ? " active" : ""}" type="button" data-event-preset="${esc(p.id)}">${esc(p.label)}</button>`).join("");
}

function eventsCard(now, upcoming, opts = {}) {
  const past = pastEventsList(now, opts.acts || ACTS);
  const latestPast = past[0];
  const follow = followUpEvent();
  const fields = eventFormDraft?.fields || {};
  const open = !!eventFormDraft?.open && !follow;
  const locked = !!eventFormDraft?.locked;
  const editId = eventFormDraft?.editId || eventEditingId || "";
  const ownEvent = !!eventFormDraft?.ownEvent || (!!editId && !locked);
  const showFields = ownEvent || locked || !!editId;
  const sport = fields.sport || "run";
  const endDate = fields.end_date || fields.date || "";
  const multiDay = fieldsIsMultiDay({ ...fields, end_date: endDate });
  const multiKinds = window.MULTI_DAY_KINDS || ["stage", "camp", "holiday"];
  const kind = multiDay
    ? (multiKinds.includes(fields.kind) ? fields.kind : "stage")
    : "race";
  const isPublic = fields.is_public === "yes" ? "yes" : "no";
  const field = (name) => esc(fields[name] || "");
  const draftLegs = multiDay
    ? agendaLegsFromFields({ ...fields, multi_day: "yes", end_date: endDate })
    : [];
  const noteLabel = isPublic === "yes"
    ? `Event note <span class="muted">(optional, public if you share)</span>`
    : `Note <span class="muted">(optional)</span>`;
  const nextStepHint = isPublic === "yes"
    ? `Next: your effort and a private note — those stay only on your agenda.`
    : `Next: how hard this is for you.`;
  const formOrFollowOpen = open || !!follow;
  return `
    <section class="card" id="events">
      <div class="card-head">
        <h2>${tt("home.upcomingEvents")}</h2>
        <button class="button small${formOrFollowOpen ? " ghost" : ""}" type="button" data-action="toggle-form">${formOrFollowOpen ? "Cancel" : tt("home.addEvent")}</button>
      </div>
      <form class="event-form${locked ? " from-public" : ""}"${open ? "" : " hidden"}${editId ? ` data-edit-id="${esc(editId)}"` : ""}${ownEvent ? ` data-own-event="1"` : ""}>
        <div class="event-entry full"${showFields ? " hidden" : ""}>
          <label class="full">${tt("events.searchPublic")}
            <input type="search" name="event_search" placeholder="e.g. Gent Marathon, Samson 10K" autocomplete="off" value="${field("event_search")}" />
          </label>
          <ul class="search-results full" hidden></ul>
          <button class="button ghost" type="button" data-action="agenda-create-event">${tt("events.createEvent")}</button>
        </div>
        <button class="button ghost full" type="button" data-action="agenda-back-search"${ownEvent && !locked && !editId ? "" : " hidden"}>${tt("events.backToSearch")}</button>
        <div class="event-own-fields"${showFields ? "" : " hidden"}>
        <fieldset class="full event-duration-field">
          <legend>${tt("events.duration")}</legend>
          <div class="choice-row">${eventDurationChoicesHtml(multiDay)}</div>
          <input type="hidden" name="multi_day" value="${multiDay ? "yes" : "no"}" />
        </fieldset>
        <label>Date<input type="date" name="date" ${showFields ? "required" : ""} value="${field("date")}" /></label>
        <label class="event-end-wrap"${multiDay ? "" : " hidden"}>${tt("events.endDate")}<input type="date" name="end_date" value="${esc(multiDay ? endDate : (fields.date || ""))}" /></label>
        <label class="grow">Name<input type="text" name="name" ${showFields ? "required" : ""} placeholder="e.g. Kerstcorrida Gent" value="${field("name")}" /></label>
        <label class="full">Location
          <input type="text" name="location" maxlength="80" placeholder="e.g. Gent, Belgium" value="${field("location")}" />
        </label>
        <div class="event-single-fields"${multiDay ? " hidden" : ""}>
          ${eventSportSelectHtml(sport)}
          <div class="event-single-distance-host full">${eventSingleDistanceHtml(sport, fields)}</div>
          <input type="hidden" name="kind" value="race" />
        </div>
        <div class="event-multi-fields"${multiDay ? "" : " hidden"}>
          ${eventKindSelectHtml(kind, { multi: true })}
          ${draftLegs.length ? eventLegsEditorHtml(draftLegs, { locked }) : `<input type="hidden" name="legs_json" value="[]" />`}
        </div>
        <label class="full event-note-field">${noteLabel}
          <input type="text" name="event_note" maxlength="140" placeholder="e.g. chip start 9:30, city centre" value="${field("event_note")}" />
        </label>
        <fieldset class="full">
          <legend>Share this event</legend>
          <div class="choice-row">
            <button class="choice-btn${isPublic === "no" ? " active" : ""}" type="button" data-event-public="no">Private</button>
            <button class="choice-btn${isPublic === "yes" ? " active" : ""}" type="button" data-event-public="yes">Public</button>
          </div>
          <input type="hidden" name="is_public" value="${isPublic}" />
          <p class="muted small-text">Public shares name, date, distance and location only.</p>
        </fieldset>
        <div class="similar-event full" hidden></div>
        <p class="muted small-text full event-next-hint">${nextStepHint}</p>
        <input type="hidden" name="source_id" value="${field("source_id")}" />
        <input type="hidden" name="swim_m" value="${field("swim_m")}" />
        <input type="hidden" name="bike_km" value="${field("bike_km")}" />
        <div class="form-actions full">
          <span class="form-error"></span>
          <button class="button ghost" type="button" data-action="toggle-form">Cancel</button>
          <button class="button" type="submit">Save and continue</button>
        </div>
        </div>
      </form>
      ${follow ? eventPersonalForm(follow, { lead: true }) : ""}
      <ul class="events">
        ${upcoming.map((e) => eventListItem(e, now)).join("") || `<li class="muted">No upcoming events. Search a public one or create your own.</li>`}
      </ul>
      ${latestPast ? `
        <div class="past-events">
          <div class="card-head past-events-head">
            <h2>Past events</h2>
            ${past.length > 1 ? `<a class="button ghost small" href="/events">All past events →</a>` : ""}
          </div>
          <ul class="events">
            ${eventListItem(latestPast, now, { past: true })}
          </ul>
        </div>` : ""}
    </section>`;
}

function catalogDistanceExtent(sport = "all") {
  const rows = window.EVENT_CATALOG || [];
  let max = 0;
  for (const row of rows) {
    if (sport && sport !== "all" && row.sport !== sport) continue;
    const km = Number(row.km);
    if (km > max) max = km;
  }
  if (!(max > 0)) max = sport === "bike" ? 200 : sport === "triathlon" ? 50 : 50;
  const step = sport === "bike" || sport === "all" ? 5 : 1;
  const ceiling = Math.max(step, Math.ceil(max / step) * step);
  return { min: 0, max: ceiling, step };
}

function catalogRangeValues(sport = catalogFilters.sport || "all") {
  const extent = catalogDistanceExtent(sport);
  let minKm = Number(catalogFilters.minKm);
  let maxKm = catalogFilters.maxKm == null ? extent.max : Number(catalogFilters.maxKm);
  if (!Number.isFinite(minKm) || minKm < extent.min) minKm = extent.min;
  if (!Number.isFinite(maxKm) || maxKm > extent.max) maxKm = extent.max;
  if (minKm > maxKm) minKm = maxKm;
  return { ...extent, minKm, maxKm, isFull: minKm <= extent.min && maxKm >= extent.max };
}

function catalogActiveDistBounds(sport = catalogFilters.sport || "all") {
  const range = catalogRangeValues(sport);
  if (range.isFull) return { minKm: null, maxKm: null };
  return { minKm: range.minKm, maxKm: range.maxKm };
}

function catalogRangeLabelText(range = catalogRangeValues()) {
  const unit = typeof distUnit === "function" ? distUnit() : "km";
  if (range.isFull) return tt("events.distAny");
  return tt("events.distRangeValue", { min: range.minKm, max: range.maxKm, unit });
}

function catalogExtraFilterCount() {
  const range = catalogRangeValues(catalogFilters.sport || "all");
  let n = 0;
  if (!range.isFull) n += 1;
  if (String(catalogFilters.q || "").trim()) n += 1;
  return n;
}

function catalogRangeSliderHtml(sport) {
  const range = catalogRangeValues(sport);
  const minPct = ((range.minKm - range.min) / (range.max - range.min || 1)) * 100;
  const maxPct = ((range.maxKm - range.min) / (range.max - range.min || 1)) * 100;
  const hint = sport === "triathlon" ? tt("events.distRangeTriHint") : tt("events.distRangeHint");
  return `
    <div class="catalog-range" data-catalog-range>
      <div class="catalog-range-head">
        <div>
          <span class="catalog-range-title">${esc(tt("events.distRange"))}</span>
          <span class="muted small-text catalog-range-hint">${esc(hint)}</span>
        </div>
        <strong class="catalog-range-value">${esc(catalogRangeLabelText(range))}</strong>
      </div>
      <div class="catalog-range-sliders" style="--range-min:${minPct}%;--range-max:${maxPct}%;">
        <input type="range" name="catalog_min_km" min="${range.min}" max="${range.max}" step="${range.step}" value="${range.minKm}" aria-label="${esc(tt("events.distMin"))}" />
        <input type="range" name="catalog_max_km" min="${range.min}" max="${range.max}" step="${range.step}" value="${range.maxKm}" aria-label="${esc(tt("events.distMax"))}" />
      </div>
      <div class="catalog-range-scale">
        <span>0</span>
        <span>${range.max} ${esc(typeof distUnit === "function" ? distUnit() : "km")}</span>
      </div>
    </div>`;
}

function catalogFilterButtonsHtml() {
  const open = !!catalogFiltersOpen;
  const active = catalogExtraFilterCount();
  return `
    <span class="catalog-legend-sep" aria-hidden="true"></span>
    <button type="button" class="button ghost small catalog-filter-btn${open ? " is-open" : ""}${active ? " has-filters" : ""}" data-action="catalog-filters-toggle" aria-expanded="${open ? "true" : "false"}" aria-controls="catalog-filters-panel">
      ${esc(tt("events.filters"))}${active ? ` <span class="catalog-filter-badge">${active}</span>` : ""}
    </button>
    ${active ? `<button type="button" class="button ghost small" data-action="catalog-filters-clear">${esc(tt("events.filtersClear"))}</button>` : ""}`;
}

function catalogSearchBarHtml(q) {
  return `
    <label class="catalog-search catalog-search-bar">
      <span class="catalog-range-title">${esc(tt("events.calendarSearch"))}</span>
      <input type="search" name="catalog_q" value="${esc(q)}" placeholder="${esc(tt("events.calendarSearchPh"))}" autocomplete="off" />
    </label>`;
}

function catalogFiltersPanelHtml(sport) {
  const open = !!catalogFiltersOpen;
  return `
    <div class="catalog-filters-panel" id="catalog-filters-panel" ${open ? "" : "hidden"}>
      ${catalogRangeSliderHtml(sport)}
    </div>`;
}

function catalogSearchResultsHtml(groups) {
  if (!groups.length) {
    return `<p class="muted" style="margin:10px 0 0">${esc(tt("events.calendarSearchEmpty"))}</p>`;
  }
  const months = [];
  const byMonth = new Map();
  for (const g of groups) {
    const key = String(g.date || "").slice(0, 7);
    if (!key) continue;
    if (!byMonth.has(key)) {
      byMonth.set(key, []);
      months.push(key);
    }
    byMonth.get(key).push(g);
  }
  return months.map((monthKey) => {
    const monthGroups = byMonth.get(monthKey);
    const label = fmt(parseDate(`${monthKey}-01`), { month: "long", year: "numeric" });
    return `
      <section class="catalog-search-month">
        <div class="act-month-head catalog-list-head">
          <h2>${esc(label)}</h2>
          <span class="muted">${monthGroups.length}</span>
        </div>
        <ul class="events catalog-list">
          ${monthGroups.map(catalogListItem).join("")}
        </ul>
      </section>`;
  }).join("");
}

function applyCatalogRangeFromInput(input) {
  if (!input) return catalogRangeValues();
  const sport = catalogFilters.sport || "all";
  const extent = catalogDistanceExtent(sport);
  const range = catalogRangeValues(sport);
  let minKm = range.minKm;
  let maxKm = range.maxKm;
  const value = Number(input.value);
  if (input.name === "catalog_min_km") {
    minKm = Math.min(Math.max(extent.min, value), maxKm);
    input.value = String(minKm);
  } else if (input.name === "catalog_max_km") {
    maxKm = Math.max(Math.min(extent.max, value), minKm);
    input.value = String(maxKm);
  }
  catalogFilters = {
    ...catalogFilters,
    minKm,
    maxKm: maxKm >= extent.max && minKm <= extent.min ? null : maxKm,
  };
  if (minKm <= extent.min && (catalogFilters.maxKm == null || maxKm >= extent.max)) {
    catalogFilters = { ...catalogFilters, minKm: 0, maxKm: null };
  }
  return catalogRangeValues(sport);
}

function syncCatalogRangeUi(range) {
  const root = document.querySelector("[data-catalog-range]");
  if (!root || !range) return;
  const valueEl = root.querySelector(".catalog-range-value");
  if (valueEl) valueEl.textContent = catalogRangeLabelText(range);
  const track = root.querySelector(".catalog-range-sliders");
  if (track) {
    const minPct = ((range.minKm - range.min) / (range.max - range.min || 1)) * 100;
    const maxPct = ((range.maxKm - range.min) / (range.max - range.min || 1)) * 100;
    track.style.setProperty("--range-min", `${minPct}%`);
    track.style.setProperty("--range-max", `${maxPct}%`);
  }
  const minInput = root.querySelector("input[name=catalog_min_km]");
  const maxInput = root.querySelector("input[name=catalog_max_km]");
  if (minInput) minInput.value = String(range.minKm);
  if (maxInput) maxInput.value = String(range.maxKm);
}

/** Strip distance suffixes so multi-distance events share one catalog entry. */
function catalogBaseName(name) {
  const raw = String(name || "").trim();
  if (!raw) return raw;
  // Order matters: longer phrases before shorter (Half Marathon before Marathon, 10 Miles before Mile).
  const dist = String.raw`Half\s+Marathon|Marathon|Ultra|\d+(?:\.\d+)?\s*Miles?|\d+(?:\.\d+)?\s*Mile|\d+(?:\.\d+)?\s*K|\d+(?:\.\d+)?\s*km|\d+(?:\.\d+)?\s*m`;
  const stripped = raw
    .replace(new RegExp(String.raw`\s*[–—-]\s*(?:${dist})\s*$`, "i"), "")
    .replace(new RegExp(String.raw`\s+(?:${dist})\s*$`, "i"), "")
    .replace(/\s+Half\s*$/i, "")
    .trim();
  return stripped || raw;
}

function catalogEventGroups(rows) {
  const map = new Map();
  for (const row of rows) {
    const base = catalogBaseName(row.name);
    const key = `${row.date}|${base}|${row.sport}|${row.location || ""}`;
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        name: base,
        date: row.date,
        end_date: row.end_date,
        sport: row.sport,
        location: row.location,
        region: row.region,
        tbd: !!row.tbd,
        formats: row.formats,
        options: [],
      };
      map.set(key, g);
    }
    g.tbd = g.tbd || !!row.tbd;
    g.options.push(row);
    // Prefer a longer end_date / richer formats from any option.
    if (row.end_date && (!g.end_date || row.end_date > g.end_date)) g.end_date = row.end_date;
    if (row.formats && !g.formats) g.formats = row.formats;
  }
  // Stable distance order within each group.
  for (const g of map.values()) {
    g.options.sort((a, b) => (Number(a.km) || 0) - (Number(b.km) || 0));
  }
  return [...map.values()];
}

function catalogSportLabel(sport) {
  return (window.SPORT_LABEL && window.SPORT_LABEL[sport]) || sport || "";
}

function catalogFriendlyRunLabel(km) {
  const n = Number(km);
  if (!(n > 0)) return "";
  if (Math.abs(n - 1.6) < 0.2) return "1 Mile";
  if (Math.abs(n - 5) < 0.3) return "5K";
  if (Math.abs(n - 6) < 0.35) return "5 Miles";
  if (Math.abs(n - 10) < 0.4) return "10K";
  if (Math.abs(n - 16.1) < 0.5) return "10 Miles";
  if (Math.abs(n - 20) < 0.6) return "20K";
  if (Math.abs(n - 21.1) < 0.6) return "Half marathon";
  if (Math.abs(n - 42.2) < 0.8) return "Marathon";
  return "";
}

function catalogDistLabel(row) {
  if (row.sport === "run" || row.sport === "walk" || !row.sport) {
    const friendly = catalogFriendlyRunLabel(row.km);
    if (friendly) return friendly;
  }
  if (row.distance_label) {
    // Prefer “Half marathon” over awkward “Marathon half” / raw km when we can.
    const fixed = String(row.distance_label).replace(/\bMarathon\s+Half\b/gi, "Half marathon");
    if (fixed && fixed !== "21.1 km") return fixed;
    const fromKm = catalogFriendlyRunLabel(row.km);
    if (fromKm) return fromKm;
    return fixed;
  }
  if (row.sport === "triathlon" && (row.swim_m || row.bike_km)) {
    const swim = row.swim_m != null
      ? (row.swim_m >= 1000 ? `${(row.swim_m / 1000).toFixed(row.swim_m % 1000 ? 2 : 0)}` : `${row.swim_m} m`)
      : "–";
    const bike = row.bike_km != null ? row.bike_km : "–";
    const run = row.km != null ? row.km : "–";
    return row.swim_m == null ? `${run} / ${bike} / ${run}` : `${swim} / ${bike} / ${run} km`;
  }
  return row.km != null ? fmtDistWithUnit(row.km) : "—";
}

function catalogShiftMonth(monthKey, delta) {
  const [y, m] = String(monthKey || "2027-01").split("-").map(Number);
  const d = new Date(y, (m - 1) + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function catalogDefaultMonth(groups) {
  const nowKey = ymd(today()).slice(0, 7);
  if (groups.some((g) => String(g.date || "").slice(0, 7) === nowKey)) return nowKey;
  const upcoming = groups.find((g) => String(g.date || "").slice(0, 7) >= nowKey);
  if (upcoming) return String(upcoming.date).slice(0, 7);
  if (groups.length) return String(groups[0].date).slice(0, 7);
  return nowKey < "2027-01" ? "2027-01" : nowKey;
}

function ensureCatalogMonth(groups) {
  if (!catalogMonth || !/^\d{4}-\d{2}$/.test(catalogMonth)) {
    catalogMonth = catalogDefaultMonth(groups);
  }
  if (catalogSelectedDay && catalogSelectedDay.slice(0, 7) !== catalogMonth) {
    catalogSelectedDay = null;
  }
  return catalogMonth;
}

function catalogCoversDay(g, dayStr) {
  const start = String(g.date || "").slice(0, 10);
  if (!start || !dayStr) return false;
  const end = String(g.end_date || g.date || "").slice(0, 10);
  return dayStr >= start && dayStr <= end;
}

function catalogInMonth(g, monthKey) {
  const start = String(g.date || "").slice(0, 10);
  const end = String(g.end_date || g.date || "").slice(0, 10);
  if (!start || !monthKey) return false;
  const monthStart = `${monthKey}-01`;
  const last = new Date(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)), 0).getDate();
  const monthEnd = `${monthKey}-${String(last).padStart(2, "0")}`;
  return start <= monthEnd && end >= monthStart;
}

function catalogDayMarks(groups, monthKey) {
  const marks = {};
  for (const g of groups) {
    if (!catalogInMonth(g, monthKey)) continue;
    const start = String(g.date || "").slice(0, 10);
    const end = String(g.end_date || g.date || "").slice(0, 10);
    let cur = parseDate(start);
    const stop = parseDate(end);
    // Clamp iteration to visible month for multi-day events
    const monthStart = parseDate(`${monthKey}-01`);
    const last = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0);
    if (cur < monthStart) cur = monthStart;
    const limit = stop > last ? last : stop;
    while (cur <= limit) {
      const key = ymd(cur);
      if (!marks[key]) marks[key] = { count: 0, sports: new Set(), tbd: false };
      marks[key].count += 1;
      marks[key].sports.add(g.sport);
      marks[key].tbd = marks[key].tbd || !!g.tbd;
      cur = addDays(cur, 1);
    }
  }
  return marks;
}

function catalogMonthGridHtml(monthKey, marks) {
  const monthStart = parseDate(`${monthKey}-01`);
  const label = fmt(monthStart, { month: "long", year: "numeric" });
  const startPad = (monthStart.getDay() + 6) % 7; // Monday-first
  const daysInMonth = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
  const todayStr = ymd(today());
  const selected = catalogSelectedDay;
  const dow = DAY_NAMES().map((n) => n.slice(0, 2));
  const cells = [];
  for (let i = 0; i < startPad; i++) cells.push(`<div class="cal-cell is-empty" aria-hidden="true"></div>`);
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${monthKey}-${String(day).padStart(2, "0")}`;
    const mark = marks[dateStr];
    const has = !!mark?.count;
    const sports = mark ? [...mark.sports] : [];
    const classes = [
      "cal-cell",
      has ? "has-events" : "",
      dateStr === todayStr ? "is-today" : "",
      dateStr === selected ? "is-selected" : "",
      mark?.tbd ? "is-tbd" : "",
    ].filter(Boolean).join(" ");
    const dots = sports.slice(0, 3).map((s) => `<span class="cal-dot sport-${esc(s)}"></span>`).join("");
    const title = has
      ? tt(mark.count === 1 ? "events.dayCountOne" : "events.dayCount", { count: mark.count })
      : "";
    cells.push(`
      <button type="button" class="${classes}" data-action="catalog-day" data-date="${esc(dateStr)}" ${has ? "" : "disabled"} title="${esc(title)}" aria-pressed="${dateStr === selected ? "true" : "false"}">
        <span class="cal-daynum">${day}</span>
        ${has ? `<span class="cal-dots" aria-hidden="true">${dots}</span>` : ""}
      </button>`);
  }
  while (cells.length % 7) cells.push(`<div class="cal-cell is-empty" aria-hidden="true"></div>`);
  return `
    <div class="catalog-month-nav">
      <button type="button" class="button ghost small" data-action="catalog-month-prev" aria-label="${esc(tt("events.prevMonth"))}">‹</button>
      <h3 class="catalog-month-label">${esc(label)}</h3>
      <button type="button" class="button ghost small" data-action="catalog-month-next" aria-label="${esc(tt("events.nextMonth"))}">›</button>
    </div>
    <div class="catalog-cal" role="grid" aria-label="${esc(label)}">
      <div class="cal-weekdays" aria-hidden="true">${dow.map((d) => `<span>${esc(d)}</span>`).join("")}</div>
      <div class="cal-grid">${cells.join("")}</div>
      ${catalogSportLegendHtml(catalogFilters.sport || "all")}
    </div>`;
}

function catalogSportChip(sport, { interactive = false, active = false } = {}) {
  const id = sport || "run";
  const label = id === "all" ? tt("common.all") : catalogSportLabel(id);
  const classes = [
    "catalog-sport",
    `sport-${esc(id)}`,
    interactive ? "is-filter" : "",
    interactive && active ? "is-active" : "",
  ].filter(Boolean).join(" ");
  const dot = id === "all"
    ? `<i class="cal-dot sport-all" aria-hidden="true"></i>`
    : `<i class="cal-dot sport-${esc(id)}" aria-hidden="true"></i>`;
  if (!interactive) {
    return `<span class="${classes}">${dot}${esc(label)}</span>`;
  }
  return `
    <button type="button" class="${classes}" data-action="catalog-sport" data-sport="${esc(id)}" aria-pressed="${active ? "true" : "false"}"${active ? ' aria-current="true"' : ""}>
      ${dot}${esc(label)}
    </button>`;
}

function catalogSportLegendHtml(activeSport = "all") {
  const selected = activeSport || "all";
  const sports = ["all", "bike", "triathlon", "run"];
  return `
    <div class="catalog-legend" role="group" aria-label="${esc(tt("events.sportLegend"))}">
      ${sports.map((s) => catalogSportChip(s, { interactive: true, active: selected === s })).join("")}
      ${catalogFilterButtonsHtml()}
    </div>`;
}

function catalogListItem(g) {
  const d = parseDate(g.date);
  const endStr = g.end_date && g.end_date !== g.date ? g.end_date : "";
  const dateLabel = endStr
    ? `<strong>${fmt(d, { day: "numeric" })}–${fmt(parseDate(endStr), { day: "numeric" })}</strong><span>${fmt(d, { month: "short" })}</span>`
    : `<strong>${fmt(d, { day: "numeric" })}</strong><span>${fmt(d, { month: "short" })}</span>`;
  const opts = g.options.filter((o) => o.km != null || o.distance_label).length
    ? g.options
    : g.options.slice(0, 1);
  const allOnAgenda = opts.length > 0 && opts.every((o) => agendaHasCatalogEvent(o));
  const pills = opts.map((o) => {
    const onAgenda = agendaHasCatalogEvent(o);
    const dist = catalogDistLabel(o);
    return `<span class="catalog-pill-dist${onAgenda ? " is-added" : ""}">${esc(dist)}${onAgenda ? ` · ${esc(tt("events.onAgenda"))}` : ""}</span>`;
  }).join("");
  const sport = g.sport || "run";
  const multi = opts.length > 1;
  const addAction = multi ? "catalog-pick-distance" : "catalog-add";
  const addId = multi ? esc(g.key) : esc(opts[0]?.id || "");
  return `
    <li class="catalog-item sport-${esc(sport)}${g.tbd ? " is-tbd" : ""}">
      <div class="ev-date">${dateLabel}</div>
      <div class="ev-main">
        <span class="ev-name">${esc(g.name)}${g.tbd ? ` <span class="tbd-badge">${esc(tt("events.tbd"))}</span>` : ""}</span>
        <span class="ev-personal catalog-meta">
          ${catalogSportChip(sport)}${g.location ? `<span class="catalog-meta-sep">·</span><span>${esc(g.location)}</span>` : ""}${g.formats ? `<span class="catalog-meta-sep">·</span><span>${esc(g.formats)}</span>` : ""}
        </span>
        <div class="catalog-pills">
          ${pills || `<span class="muted">${esc(tt("events.distUnknown"))}</span>`}
          ${allOnAgenda
            ? ""
            : `<button type="button" class="catalog-pill catalog-pill-cta" data-action="${addAction}" data-catalog-id="${addId}" data-catalog-key="${esc(g.key)}" aria-label="${esc(tt("events.addShort"))}">
                <span class="catalog-pill-add">${esc(tt("events.addShort"))}</span>
              </button>`}
        </div>
      </div>
    </li>`;
}

function eventsCalendarCard() {
  const sport = catalogFilters.sport || "all";
  const q = catalogFilters.q || "";
  const bounds = catalogActiveDistBounds(sport);
  const rows = typeof window.filterEventCatalog === "function"
    ? window.filterEventCatalog({
      sport,
      minKm: bounds.minKm,
      maxKm: bounds.maxKm,
      q,
      includePast: true,
    })
    : [];
  const groups = catalogEventGroups(rows);
  const monthKey = ensureCatalogMonth(groups);
  const monthGroups = groups.filter((g) => catalogInMonth(g, monthKey));
  const activeMonth = monthKey;
  const marks = catalogDayMarks(groups, activeMonth);
  const selected = catalogSelectedDay;
  const listGroups = selected
    ? monthGroups.filter((g) => catalogCoversDay(g, selected))
    : monthGroups;
  const listTitle = selected
    ? tt("events.listDay", { date: fmt(parseDate(selected), { weekday: "short", day: "numeric", month: "short" }) })
    : tt("events.listMonth", { month: fmt(parseDate(`${activeMonth}-01`), { month: "long", year: "numeric" }) });
  const searching = !!String(q).trim();
  return `
    <section class="card catalog-card${searching ? " is-searching" : ""}" id="event-calendar">
      <div class="card-head">
        <div>
          <div class="eyebrow">${tt("events.calendarEyebrow")}</div>
          <h2>${tt("events.calendarTitle")}</h2>
        </div>
      </div>
      ${catalogSearchBarHtml(q)}
      ${searching ? `
        ${catalogSportLegendHtml(sport)}
        ${catalogFiltersPanelHtml(sport)}
        <div class="catalog-search-results" aria-live="polite">
          <div class="act-month-head catalog-list-head">
            <h2>${esc(tt("events.calendarSearchResults"))}</h2>
            <span class="muted">${groups.length}</span>
          </div>
          ${catalogSearchResultsHtml(groups)}
        </div>` : `
        ${catalogMonthGridHtml(activeMonth, marks)}
        ${catalogFiltersPanelHtml(sport)}
        <div class="catalog-month-list">
          <div class="act-month-head catalog-list-head">
            <h2>${esc(listTitle)}</h2>
            <div class="catalog-list-meta">
              <span class="muted">${listGroups.length}</span>
              ${selected ? `<button type="button" class="button ghost small" data-action="catalog-day-clear">${esc(tt("events.showMonth"))}</button>` : ""}
            </div>
          </div>
          ${listGroups.length ? `
            <ul class="events catalog-list">
              ${listGroups.map(catalogListItem).join("")}
            </ul>` : `
            <p class="muted" style="margin:10px 0 0">${selected ? tt("events.calendarDayEmpty") : tt("events.calendarEmpty")}</p>`}
        </div>`}
      <p class="muted small-text catalog-foot">${tt(searching ? "events.calendarSearchFoot" : "events.calendarFoot")}</p>
    </section>`;
}

function agendaHasCatalogEvent(ev) {
  if (!ev) return false;
  const date = String(ev.date || "").slice(0, 10);
  const name = String(ev.name || "").trim().toLowerCase();
  if (!date || !name) return false;
  const km = Number(ev.km);
  const end = String(ev.end_date || "").slice(0, 10);
  return EVENTS.some((e) => {
    if (String(e.date || "").slice(0, 10) !== date) return false;
    if (String(e.name || "").trim().toLowerCase() !== name) return false;
    const eEnd = String(e.end_date || "").slice(0, 10);
    if ((end || "") !== (eEnd || "")) return false;
    if (Number.isFinite(km) && km > 0 && Number(e.km) > 0 && Math.abs(Number(e.km) - km) > 0.05) {
      return false;
    }
    return true;
  });
}

function publicEventSourceId(ev) {
  if (!ev?.id) return null;
  // Local catalog ids are not race_catalog UUIDs — leave empty so save works.
  return isCatalogSourceId(ev.id) ? null : String(ev.id);
}

async function addPublicEventToAgenda(ev, { askEffort = true, quiet = false } = {}) {
  if (!ev) return null;
  if (!CURRENT_USER_ID) throw new Error(tt("events.addFail"));
  if (agendaHasCatalogEvent(ev)) {
    toast(tt("events.alreadyOnAgenda"));
    return null;
  }
  const start = String(ev.date || "").slice(0, 10);
  if (!start || !ev.name) throw new Error(tt("events.addFail"));
  const end = String(ev.end_date || ev.date || "").slice(0, 10);
  const multi = !!(start && end && end > start);
  const body = {
    date: start,
    end_date: multi ? end : start,
    name: ev.name,
    location: ev.location || "",
    sport: ev.sport || (typeof window.inferSportFromEvent === "function" ? window.inferSportFromEvent(ev) : "run"),
    kind: multi ? "stage" : "race",
    km: Number(ev.km) > 0 ? Number(ev.km) : 0.1,
    swim_m: ev.swim_m || null,
    bike_km: ev.bike_km || null,
    is_public: true,
    event_note: ev.note || ev.event_note || "",
    source_id: publicEventSourceId(ev),
    legs: [],
  };
  const saved = await apiRequest("POST", "/api/events", body);
  eventFormDraft = null;
  eventEditingId = null;
  if (askEffort && saved?.id) {
    eventFollowUpId = saved.id;
    eventPersonalDraft = null;
  }
  await refreshEvents();
  // Quiet when effort sheet opens next — toast would interrupt the handoff.
  if (!quiet && !askEffort) {
    toast(hasPlan()
      ? tt("events.addedSupporting", { name: ev.name })
      : tt("events.addedToAgenda", { name: ev.name }));
  }
  if (saved && eventOverlapsPlan(saved)) {
    autoNotifyCoachOfEventChange(saved).catch(() => {});
  }
  return saved;
}

async function addCatalogEventToAgenda(ev) {
  return addPublicEventToAgenda(ev, { askEffort: true });
}
window.addPublicEventToAgenda = addPublicEventToAgenda;

let pendingCatalogEffortId = null; // cancel deletes this newly added event

function ensureEffortDialog() {
  let dialog = document.getElementById("effort-dialog");
  if (dialog && !dialog.querySelector("[data-effort-form]")) {
    dialog.remove();
    dialog = null;
  }
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.id = "effort-dialog";
  dialog.className = "app-sheet-dialog effort-dialog";
  dialog.innerHTML = `
    <div class="dialog-body" data-effort-body>
      <div class="dialog-head">
        <h2 data-effort-title></h2>
        <button class="icon-btn" type="button" data-action="skip-event-personal" aria-label="${esc(tt("common.cancel"))}">×</button>
      </div>
      <div data-effort-form></div>
    </div>`;
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    const cancelBtn = dialog.querySelector("[data-action=skip-event-personal]");
    if (cancelBtn) cancelBtn.click();
  });
  document.body.appendChild(dialog);
  return dialog;
}

async function openEffortDialog(ev, { pendingDeleteOnCancel = false } = {}) {
  if (!ev?.id) return;
  eventFollowUpId = String(ev.id);
  eventPersonalDraft = null;
  pendingCatalogEffortId = pendingDeleteOnCancel ? String(ev.id) : null;
  const dialog = ensureEffortDialog();
  const title = dialog.querySelector("[data-effort-title]");
  const formHost = dialog.querySelector("[data-effort-form]");
  if (title) title.textContent = ev.name || tt("events.edit");
  if (formHost) formHost.innerHTML = eventPersonalForm(ev, { lead: true, sheet: true });
  if (!dialog.open) {
    try { dialog.showModal(); } catch { dialog.setAttribute("open", ""); }
  }
}

function closeEffortDialog() {
  const dialog = document.getElementById("effort-dialog");
  if (!dialog) return;
  try { if (dialog.open) dialog.close(); } catch { /* ignore */ }
  const formHost = dialog.querySelector("[data-effort-form]");
  if (formHost) formHost.innerHTML = "";
}

async function openCatalogDistancePicker(group) {
  const opts = (group?.options || []).filter((o) => !agendaHasCatalogEvent(o));
  if (!opts.length) {
    toast(tt("events.alreadyOnAgenda"));
    return null;
  }
  if (opts.length === 1) return opts[0];
  const dialog = ensureConfirmDialog();
  const titleEl = dialog.querySelector(".confirm-dialog-title");
  const msgEl = dialog.querySelector(".confirm-dialog-message");
  const okBtn = dialog.querySelector("[data-confirm-ok]");
  const cancelBtns = dialog.querySelectorAll("[data-confirm-cancel]");
  if (titleEl) titleEl.textContent = group.name || tt("events.addShort");
  if (msgEl) {
    msgEl.hidden = false;
    msgEl.innerHTML = `
      <p class="muted small-text" style="margin:0 0 10px">${esc(tt("events.pickDistance"))}</p>
      <div class="choice-row catalog-distance-choices">
        ${opts.map((o) => `
          <button class="choice-btn" type="button" data-action="catalog-distance-choice" data-catalog-id="${esc(o.id)}">${esc(catalogDistLabel(o))}</button>
        `).join("")}
      </div>`;
  }
  if (okBtn) okBtn.hidden = true;
  cancelBtns.forEach((btn) => {
    if (btn.matches(".button")) btn.textContent = tt("common.cancel");
  });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      dialog.removeEventListener("cancel", onEsc);
      cancelBtns.forEach((btn) => btn.removeEventListener("click", onCancel));
      dialog.querySelectorAll("[data-action=catalog-distance-choice]").forEach((b) => b.removeEventListener("click", onPick));
      if (okBtn) okBtn.hidden = false;
      try { if (dialog.open) dialog.close(); } catch { /* ignore */ }
      resolve(value);
    };
    const onCancel = () => finish(null);
    const onEsc = (e) => { e.preventDefault(); finish(null); };
    const onPick = (e) => {
      const id = e.currentTarget?.dataset?.catalogId;
      const ev = opts.find((o) => String(o.id) === String(id));
      finish(ev || null);
    };
    cancelBtns.forEach((btn) => btn.addEventListener("click", onCancel));
    dialog.addEventListener("cancel", onEsc);
    queueMicrotask(() => {
      dialog.querySelectorAll("[data-action=catalog-distance-choice]").forEach((b) => b.addEventListener("click", onPick));
    });
    try { dialog.showModal(); } catch { finish(null); }
  });
}

function renderPastEvents(now) {
  const upcoming = upcomingEventsList(now, ACTS);
  const tab = eventsPageTab === "calendar" ? "calendar" : "agenda";
  return `
    <div class="home-zone-toggle events-tabs" role="tablist" aria-label="${esc(tt("nav.events"))}">
      <button type="button" class="home-zone-btn${tab === "agenda" ? " active" : ""}" role="tab" aria-selected="${tab === "agenda"}" data-action="events-tab" data-tab="agenda">${tt("events.tabAgenda")}</button>
      <button type="button" class="home-zone-btn${tab === "calendar" ? " active" : ""}" role="tab" aria-selected="${tab === "calendar"}" data-action="events-tab" data-tab="calendar">${tt("events.tabCalendar")}</button>
    </div>
    ${tab === "calendar" ? eventsCalendarCard() : eventsCard(now, upcoming, { acts: ACTS })}
  `;
}

function eventPresetKm(sport, presetId) {
  const preset = ((window.EVENT_PRESETS || {})[sport] || []).find((p) => p.id === presetId);
  if (!preset || presetId === "custom") return null;
  if (sport === "swim") return (preset.swim || 0) / 1000;
  if (sport === "bike" || sport === "ski") return preset.bike || null;
  if (sport === "triathlon") return preset.run || null;
  return preset.run || null;
}

function paintAgendaDistances(form, sport, keepPreset = false) {
  if (!form) return;
  if (form.sport && sport) form.sport.value = sport;
  paintAgendaSingleDistance(form, { keepPreset });
  applyAgendaMainPreset(form);
}

function applyAgendaPreset(form, presetId) {
  if (!form) return;
  const presetEl = form.querySelector(".event-single-fields [name=preset], [name=preset]");
  if (presetEl) presetEl.value = presetId || "";
  applyAgendaMainPreset(form);
  rememberEventForm(form);
}

function setAgendaPublic(form, value) {
  const next = value === "yes" ? "yes" : "no";
  if (form.is_public) form.is_public.value = next;
  form.querySelectorAll("[data-event-public]").forEach((b) => {
    b.classList.toggle("active", b.dataset.eventPublic === next);
  });
  const noteField = form.querySelector(".event-note-field");
  if (noteField) {
    const input = noteField.querySelector("input");
    noteField.innerHTML = next === "yes"
      ? `Event note <span class="muted">(optional, public if you share)</span>`
      : `Note <span class="muted">(optional)</span>`;
    if (input) noteField.appendChild(input);
  }
  const hint = form.querySelector(".event-next-hint");
  if (hint) {
    hint.textContent = next === "yes"
      ? "Next: your effort and a private note — those stay only on your agenda."
      : "Next: how hard this is for you.";
  }
  rememberEventForm(form);
}

window.applyPublicEventToAgenda = async function applyPublicEventToAgenda(form, ev) {
  // Existing public/catalog events: add immediately, then ask effort only.
  try {
    eventFormDraft = null;
    eventEditingId = null;
    if (form) {
      form.hidden = true;
      delete form.dataset.editId;
      delete form.dataset.ownEvent;
      setAgendaEventLocked(form, false);
      hideSimilarEventPrompt(form);
    }
    await addPublicEventToAgenda(ev, { askEffort: true });
    render(true);
    queueMicrotask(() => document.querySelector(".event-personal.is-followup")?.scrollIntoView({ block: "nearest" }));
  } catch (err) {
    toast(err.message || tt("events.addFail"), true);
  }
};

function setAgendaEventLocked(form, locked) {
  form.classList.toggle("from-public", locked);
  ["date", "name", "km", "location", "end_date"].forEach((n) => {
    if (form[n]) form[n].readOnly = locked;
  });
  form.querySelectorAll("[data-event-multi], .event-single-fields select, .event-single-fields input, .event-multi-fields select, .event-multi-fields input, .event-multi-fields button").forEach((b) => {
    b.disabled = locked;
  });
  let hint = form.querySelector(".picked-readonly");
  if (locked) {
    if (!hint) {
      hint = document.createElement("p");
      hint.className = "muted small-text picked-readonly full";
      hint.textContent = "This is a public event, so name, date, distance and location stay as listed.";
      form.querySelector("label.full")?.after(hint);
    }
    hint.hidden = false;
  } else if (hint) hint.hidden = true;
}

function normLocation(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function distanceNear(a, b) {
  const left = Number(a);
  const right = Number(b);
  if (!Number.isFinite(left) || !Number.isFinite(right) || left <= 0 || right <= 0) return false;
  const delta = Math.abs(left - right);
  return delta <= 0.3 || delta / Math.max(left, right) <= 0.03;
}

async function findSimilarPublicEvents({ date, km, location, sport }) {
  if (!date || !(Number(km) > 0)) return [];
  const loc = normLocation(location);
  const out = [];
  const seen = new Set();
  const push = (ev, source) => {
    if (!ev?.id || !distanceNear(ev.km, km)) return;
    if (String(ev.date) !== String(date)) return;
    if (loc) {
      const other = normLocation(ev.location);
      if (other && other !== loc && !other.includes(loc) && !loc.includes(other)) return;
    }
    const key = `${source}|${ev.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ ...ev, _source: source });
  };

  try {
    let query = sb.from("events")
      .select("id,name,date,km,location,sport,swim_m,bike_km,event_note")
      .eq("is_public", true)
      .eq("date", date)
      .limit(20);
    const { data, error } = await query;
    if (!error) (data || []).forEach((ev) => push(ev, "events"));
  } catch { /* ignore */ }

  try {
    const { data, error } = await sb.from("race_catalog")
      .select("id,name,date,km")
      .eq("date", date)
      .limit(20);
    if (!error) (data || []).forEach((ev) => push({ ...ev, location: "", sport: sport || "run" }, "catalog"));
  } catch { /* ignore */ }

  return out.slice(0, 5);
}

function hideSimilarEventPrompt(form) {
  const box = form?.querySelector(".similar-event");
  if (!box) return;
  box.hidden = true;
  box.innerHTML = "";
  delete form.dataset.skipSimilar;
}

function showSimilarEventPrompt(form, matches) {
  const box = form.querySelector(".similar-event");
  if (!box || !matches.length) return;
  const first = matches[0];
  const sportLabel = (window.SPORT_LABEL && window.SPORT_LABEL[first.sport]) || first.sport || "";
  const loc = first.location ? ` · ${esc(first.location)}` : "";
  box.hidden = false;
  box.innerHTML = `
    <div class="similar-event-card">
      <p><strong>Found a similar public event.</strong> Did you mean this one?</p>
      <p>${esc(first.name)} · ${esc(first.date)}${first.km != null ? ` · ${esc(fmtDistWithUnit(first.km))}` : ""}${sportLabel ? ` · ${esc(sportLabel)}` : ""}${loc}</p>
      <div class="form-actions">
        <button class="button" type="button" data-action="use-similar-event" data-similar-event="${esc(JSON.stringify({
          id: first.id,
          name: first.name,
          date: first.date,
          km: first.km,
          location: first.location || "",
          sport: first.sport || "run",
          swim_m: first.swim_m,
          bike_km: first.bike_km,
        }))}">Use this event</button>
        <button class="button ghost" type="button" data-action="keep-own-event">Keep mine</button>
      </div>
    </div>`;
}


function renderVolumeCard(acts, now) {
  const multi = typeof isMultiDisciplineSport === "function"
    && isMultiDisciplineSport(window.CURRENT_PLAN?.sport);
  return `
    <section class="card volume-card">
      <div class="card-head">
        <div>
          <div class="eyebrow">${tt("plan.load")}</div>
          <h2>${multi ? tt("plan.weeklyHours") : tt("plan.weeklyRun", { unit: distUnit() })}</h2>
        </div>
        <a class="button ghost small" href="/progress">${tt("plan.progressReport")}</a>
      </div>
      ${renderChart(acts, now)}
    </section>`;
}

function weekKmSummary(w, acts, now) {
  const s = weekStart(w.wk);
  const planned = typeof weekPlannedRunKm === "function" ? weekPlannedRunKm(w) : (Number(w.km) || 0);
  if (s > now) {
    return `<span class="km"><strong>${fmtDist(planned, planned % 1 ? 1 : 0)}</strong> ${distUnit()} planned · long ${fmtDist(w.long, 0)}</span>`;
  }
  const logged = weekRunKm(w, acts);
  const pct = planned > 0 ? Math.round((logged / planned) * 100) : 0;
  const inProgress = w.wk === weekOf(now) && ymd(now) !== ymd(addDays(s, 6));
  const level = inProgress ? "live" : pct >= 90 ? "good" : pct >= 60 ? "ok" : "low";
  return `
    <span class="km logged lvl-${level}" title="${fmtDist(logged, 1)} of ${fmtDist(planned, 1)} ${distUnit()} run${inProgress ? " (week in progress)" : ""}">
      <span class="km-nums"><strong>${fmtDist(logged, 1)}</strong> / ${fmtDist(planned, planned % 1 ? 1 : 0)} ${distUnit()} <em>${pct}%</em></span>
      <span class="km-bar"><span style="width:${Math.min(100, pct)}%"></span></span>
    </span>`;
}

function roadmapHeading() {
  const goal = eventLabel();
  const blob = JSON.stringify(ROADMAP_703);
  if (/70\.3/.test(blob)) return `After ${esc(goal)} → 70.3`;
  const last = ROADMAP_703.at(-1)?.[1] || "";
  const name = last.split(" · ")[0].replace(/\.$/, "").trim();
  if (name && name.length < 48 && !/recovery|build toward|taper/i.test(name)) return `After ${esc(goal)} → ${esc(name)}`;
  return `After ${esc(goal)}`;
}

let PLAN_OPEN_WEEKS = null;
let PLAN_FOCUS_WEEK = null;

function routePlanWeek() {
  if (currentRoute() !== "plan") return null;
  const wk = Number(String(routeExtra() || "").replace(/^w/i, ""));
  return Number.isFinite(wk) && wk > 0 ? wk : null;
}

function readOpenPlanWeeks() {
  const open = new Set();
  document.querySelectorAll("details.week[open]").forEach((el) => {
    const wk = Number((el.id.match(/^plan-w(\d+)$/) || [])[1]);
    if (wk) open.add(wk);
  });
  return open;
}

function rememberPlanWeek(wk, open = true) {
  if (!Number.isFinite(wk) || wk < 1) return;
  if (!PLAN_OPEN_WEEKS) PLAN_OPEN_WEEKS = new Set();
  if (open) {
    PLAN_OPEN_WEEKS.add(wk);
    PLAN_FOCUS_WEEK = wk;
  } else {
    PLAN_OPEN_WEEKS.delete(wk);
    if (PLAN_FOCUS_WEEK === wk) PLAN_FOCUS_WEEK = [...PLAN_OPEN_WEEKS].at(-1) || null;
  }
}

function syncPlanWeekPath(wk) {
  const next = wk ? `/plan/${wk}` : "/plan";
  if (location.pathname === next) return;
  history.replaceState(null, "", next + location.search);
}

function isPlanWeekOpen(wk, curWk) {
  if (routePlanWeek() === wk || PLAN_FOCUS_WEEK === wk) return true;
  if (PLAN_OPEN_WEEKS) return PLAN_OPEN_WEEKS.has(wk);
  return wk === curWk || wk === curWk + 1;
}

function eventsOverlappingWeek(weekStartDate, weekEndDate) {
  const ws = ymd(weekStartDate);
  const we = ymd(weekEndDate);
  return EVENTS.filter((ev) => {
    const start = String(ev?.date || "").slice(0, 10);
    if (!start) return false;
    const end = typeof window.eventEndYmd === "function" ? window.eventEndYmd(ev) : start;
    return start <= we && end >= ws;
  });
}

function renderPlan(acts, now) {
  const curWk = weekOf(now);
  const weekEntries = WEEKS.map((w) => {
    const s = weekStart(w.wk), e = addDays(s, 6);
    return { w, s, e, done: e < now };
  });
  // Current + upcoming first; completed weeks sit at the bottom, more muted.
  const ordered = [
    ...weekEntries.filter((entry) => !entry.done),
    ...weekEntries.filter((entry) => entry.done),
  ];
  const weeks = ordered.map(({ w, s, e, done }) => {
    const evs = eventsOverlappingWeek(s, e);
    return `
      <details id="plan-w${w.wk}" class="week ${w.wk === curWk ? "cur" : ""} ${done ? "done" : ""}" ${isPlanWeekOpen(w.wk, curWk) ? "open" : ""}>
        <summary>
          <span class="wk">W${w.wk}</span>
          <span class="dates">${short(s)} – ${short(e)}</span>
          <span class="pill p-${w.phase}">${w.phase}</span>
          ${weekKmSummary(w, acts, now)}
          <span class="focus">${w.focus}</span>
          ${evs.map((ev) => `<span class="ev-badge ${ev.race ? "race" : ""}">★ ${esc(ev.name)}</span>`).join("")}
        </summary>
        <div class="week-body">
          ${hasSportTarget(w, "swim") || hasSportTarget(w, "bike") ? `
          <div class="targets small">
            ${extraSportTargets(w)}
          </div>` : ""}
          ${s <= now ? `<div class="review inline"><div class="eyebrow">${tt("plan.weekFeedback")}</div>${reviewBlock(w, acts, now)}</div>` : ""}
          ${w.note ? `<p class="note">${w.note}</p>` : ""}
          <ul class="days">${w.days.map((_, i) => dayRow(w, i, acts, now)).join("")}</ul>
        </div>
      </details>`;
  }).join("");

  return `
    <section class="hero compact">
      <div>
        <div class="eyebrow">${tt("plan.weeksRange", { weeks: WEEKS.length, start: short(START), end: fmt(RACE, { day: "numeric", month: "short", year: "numeric" }) })}</div>
        <h1>${tt("plan.fullTitle", { event: esc(eventLabel()) })}</h1>
      </div>
    </section>

    ${renderVolumeCard(acts, now)}
    ${renderCoachReviewCard()}

    <div class="weeks">${weeks}</div>

    <div class="grid">
      <section class="card">
        <div class="card-head"><h2>${tt("plan.paceGuide")}</h2></div>
        <table class="table">
          <thead><tr><th>${tt("plan.effort")}</th><th>${tt("plan.pace", { unit: distUnit() === "mi" ? "mi" : "km" })}</th><th>${tt("plan.use")}</th></tr></thead>
          <tbody>${(typeof displayPlanPaces === "function" ? displayPlanPaces(PACES, ACTS) : PACES).map((p) => {
            const pace = typeof displayPaceRange === "function" ? displayPaceRange(p[1]) : p[1];
            return `<tr><td>${p[0]}</td><td><strong>${pace}</strong></td><td class="muted">${p[2]}</td></tr>`;
          }).join("")}</tbody>
        </table>
        <p class="muted small-text">${tt("plan.paceNote").replace(tt("plan.paceNoteLink"), `<a href="/gear">${tt("plan.paceNoteLink")}</a>`)}</p>
      </section>
      ${ROADMAP_703.length ? `
      <section class="card">
        <div class="card-head"><h2>${roadmapHeading()}</h2></div>
        <ul class="roadmap">${ROADMAP_703.map((r) => `<li><strong>${esc(r[0])}</strong><span>${esc(r[1])}</span></li>`).join("")}</ul>
      </section>` : ""}
    </div>
    ${planResearchFootnote()}

    <section class="danger-zone" aria-labelledby="plan-danger-heading">
      <h2 id="plan-danger-heading">${tt("plan.dangerZone")}</h2>
      <p class="muted small-text">${tt("plan.removeLead")}</p>
      <button class="button small danger" type="button" data-action="remove-plan">${tt("plan.remove")}</button>
    </section>
  `;
}

function planResearchSources(plan = window.CURRENT_PLAN) {
  if (Array.isArray(plan?.sources) && plan.sources.length) return plan.sources;
  if (typeof window.researchForSport === "function") {
    return window.researchForSport(plan?.sport || "run", plan?.goal_type || "race");
  }
  return [];
}

function planResearchTags(plan = window.CURRENT_PLAN) {
  const tags = [];
  const sport = plan?.sport || "run";
  const sportBit = typeof window.sportLabel === "function"
    ? window.sportLabel(sport)
    : (window.SPORT_LABEL && window.SPORT_LABEL[sport]) || sport;
  if (sportBit) tags.push(sportBit);

  const preset = String(plan?.distance_preset || "").toLowerCase();
  const presetLabel = {
    "5k": "5K",
    "10k": "10K",
    half: "Half marathon",
    marathon: "Marathon",
    "750": "750 m",
    "1500": "1500 m",
    "1900": "1900 m",
    "40": "40 km",
    "90": "90 km",
    "180": "180 km",
    kwart: "Olympic triathlon",
    halve: "70.3",
    volledige: "Ironman",
  }[preset];
  if (presetLabel) tags.push(presetLabel);
  else if (Number(plan?.run_km) >= 40) tags.push("Marathon");
  else if (Number(plan?.run_km) >= 20) tags.push("Half marathon");
  else if (Number(plan?.run_km) >= 15 && sport === "run") tags.push("10 miles");

  if (String(plan?.program || "").toLowerCase() === "start_to_run"
    || /^start to run$/i.test(String(plan?.event_name || ""))) {
    tags.push("Start to Run");
  }

  const sources = planResearchSources(plan);
  const blob = sources.map((s) => `${s.title || ""} ${s.used_for || ""}`).join(" ");
  if (/periodiz/i.test(blob)) tags.push("Periodization");
  if (sources.some((s) => s.race_only) || /taper/i.test(blob)) tags.push("Taper");
  if (sport === "triathlon" || /brick/i.test(blob)) tags.push("Bricks");
  if (/volume|load|10%/i.test(blob)) tags.push("Volume");
  return [...new Set(tags.filter(Boolean))];
}

function planResearchTagsHtml(plan = window.CURRENT_PLAN) {
  const tags = planResearchTags(plan);
  if (!tags.length) return "";
  return `<span class="research-tags">${tags.map((t) => `<span class="research-tag">${esc(t)}</span>`).join("")}</span>`;
}

function planResearchFootnote(plan = window.CURRENT_PLAN) {
  const sources = planResearchSources(plan);
  if (!sources.length) return "";
  return `
    <p class="footnote plan-research-foot">
      ${tt("plan.researchFoot")}
      <a href="/research">${tt("plan.seeResearch")}</a>
    </p>`;
}

function renderResearch() {
  const plan = window.CURRENT_PLAN;
  const sources = planResearchSources(plan);
  const tags = planResearchTagsHtml(plan);
  const back = hasPlan()
    ? `<a href="/plan">${tt("nav.plan")}</a>`
    : `<a href="/home">${tt("nav.home")}</a>`;
  return `
    <section class="hero compact">
      <div>
        <div class="eyebrow">${back} · ${tt("plan.research")}</div>
        <h1>${tt("plan.research")}</h1>
        <p class="muted">${tt("plan.researchLead")}</p>
        ${tags}
      </div>
    </section>
    <section class="card">
      ${sources.length ? `
        <ul class="roadmap research-list">${sources.map((s) => `
          <li>
            <strong><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></strong>
            <span>${esc(s.used_for || "")}${Array.isArray(s.sports) && s.sports.length
              ? ` · ${s.sports.map((sp) => esc(typeof window.sportLabel === "function" ? window.sportLabel(sp) : sp)).join(", ")}`
              : ""}</span>
          </li>`).join("")}</ul>`
        : `<p class="muted" style="margin:0">${tt("plan.researchEmpty")}</p>`}
    </section>
    <p class="footnote"><a href="${hasPlan() ? "/plan" : "/home"}">${tt("plan.researchBack")}</a></p>`;
}

// ---------- Plan changes for the AI coach ----------

const CHANGE_ICON = { busy: "⛔", event: "★", import: "⇪", note: "✎", adapt: "↻" };

function adaptAlreadyKnown(fingerprint) {
  if (!fingerprint) return false;
  return CHANGES.some((c) => c?.details?.fingerprint === fingerprint);
}

function coachSendableChanges() {
  return pendingChanges().filter((c) => c.type !== "adapt");
}

async function queueWeekAdaptations(now = today()) {
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) return false;
  if (!CURRENT_USER_ID || !hasPlan()) return false;
  if (typeof proposeWeekAdaptations !== "function") return false;
  const proposals = proposeWeekAdaptations(ACTS, now);
  let queued = false;
  for (const proposal of proposals) {
    if (adaptAlreadyKnown(proposal.fingerprint)) continue;
    const row = {
      user_id: CURRENT_USER_ID,
      id: newId(),
      type: "adapt",
      summary: proposal.summary,
      details: {
        mode: proposal.mode,
        week: proposal.week,
        rationale: proposal.rationale,
        days: proposal.days,
        km: proposal.km,
        note: proposal.note,
        actions: proposal.actions || [],
        fingerprint: proposal.fingerprint,
      },
      status: "pending",
    };
    const { error } = await sb.from("changes").insert(row);
    if (error) continue;
    CHANGES = [{ ...row, createdAt: new Date().toISOString() }, ...CHANGES];
    queued = true;
  }
  return queued;
}

async function queueNiggleAdaptation(now = today()) {
  if (typeof window.guardViewAsWrite === "function" && window.guardViewAsWrite("adapt plan")) {
    throw new Error("Read-only while viewing as another user.");
  }
  if (!CURRENT_USER_ID || !hasPlan()) throw new Error("Sign in with a plan first");
  const wk = weekOf(now);
  const week = WEEKS[wk - 1];
  const proposal = typeof buildNiggleProposal === "function" ? buildNiggleProposal(week, now) : null;
  if (!proposal) throw new Error("Nothing left this week to ease.");
  if (adaptAlreadyKnown(proposal.fingerprint)) throw new Error("Niggle mode is already proposed for this week.");
  const row = {
    user_id: CURRENT_USER_ID,
    id: newId(),
    type: "adapt",
    summary: proposal.summary,
    details: {
      mode: proposal.mode,
      week: proposal.week,
      rationale: proposal.rationale,
      days: proposal.days,
      km: proposal.km,
      note: proposal.note,
      actions: proposal.actions || [],
      fingerprint: proposal.fingerprint,
    },
    status: "pending",
  };
  const { error } = await sb.from("changes").insert(row);
  if (error) throw error;
  CHANGES = [{ ...row, createdAt: new Date().toISOString() }, ...CHANGES];
  return row;
}

async function applyAdaptationChange(changeId) {
  if (typeof window.guardViewAsWrite === "function" && window.guardViewAsWrite("apply adaptation")) {
    throw new Error("Read-only while viewing as another user.");
  }
  if (!CURRENT_USER_ID || !hasPlan()) throw new Error("Sign in with a plan first");
  const change = CHANGES.find((c) => c.id === changeId && c.type === "adapt");
  if (!change) throw new Error("Adaptation not found");
  const details = change.details || {};
  const weekNum = Number(details.week);
  const days = details.days;
  if (!Number.isInteger(weekNum) || weekNum < 1 || !Array.isArray(days) || days.length !== 7) {
    throw new Error("Adaptation is incomplete");
  }
  const weeks = typeof normalizePlanWeeks === "function"
    ? normalizePlanWeeks(WEEKS.map((w) => ({
      ...w,
      days: (w.days || []).map((d) => (typeof normalizePlanDay === "function" ? normalizePlanDay(d) : d)),
    })))
    : WEEKS.map((w) => ({ ...w, days: (w.days || []).map((d) => (Array.isArray(d) ? d.slice() : { ...d })) }));
  const idx = weeks.findIndex((w) => Number(w.wk) === weekNum);
  if (idx < 0) throw new Error("Week not found in plan");
  const nextNote = [weeks[idx].note, details.note].filter(Boolean).join(" ");
  weeks[idx] = {
    ...weeks[idx],
    days: typeof normalizePlanDay === "function" ? days.map((d) => normalizePlanDay(d)) : days,
    km: details.km != null ? details.km : weeks[idx].km,
    note: nextNote,
  };
  const normalizedWeeks = typeof normalizePlanWeeks === "function" ? normalizePlanWeeks(weeks) : weeks;
  const planId = window.CURRENT_PLAN?.id;
  let planUpd = sb.from("plans").update({ weeks: normalizedWeeks });
  planUpd = planId ? planUpd.eq("id", planId) : planUpd.eq("user_id", CURRENT_USER_ID).eq("active", true);
  const { error } = await planUpd;
  if (error) throw error;
  const { error: chErr } = await sb.from("changes").update({ status: "applied" }).eq("user_id", CURRENT_USER_ID).eq("id", changeId);
  if (chErr) throw chErr;
  window.WEEKS = normalizedWeeks;
  if (window.CURRENT_PLAN) window.CURRENT_PLAN.weeks = normalizedWeeks;
  CHANGES = CHANGES.map((c) => (c.id === changeId ? { ...c, status: "applied" } : c));
  return normalizedWeeks[idx];
}

async function dismissAdaptationChange(changeId) {
  if (typeof window.guardViewAsWrite === "function" && window.guardViewAsWrite("dismiss adaptation")) {
    throw new Error("Read-only while viewing as another user.");
  }
  if (!CURRENT_USER_ID) throw new Error("Sign in required");
  const { error } = await sb.from("changes").update({ status: "dismissed" }).eq("user_id", CURRENT_USER_ID).eq("id", changeId);
  if (error) throw error;
  CHANGES = CHANGES.map((c) => (c.id === changeId ? { ...c, status: "dismissed" } : c));
}

function longLabel(week) {
  const day = (week.days || []).find((d) => d && (typeof window.dayKind === "function" ? window.dayKind(d) : (d?.kind || d?.[0])) === "long");
  const label = day ? (typeof window.dayLabel === "function" ? window.dayLabel(day) : (day.label || day[1] || "")) : "";
  return `${label} ${week.focus || ""} ${week.note || ""}`;
}

function phaseBlocksForReview(weeks) {
  const listed = Array.isArray(window.PHASES) ? window.PHASES : [];
  if (listed.length) {
    return listed
      .map((p) => ({
        name: String(p.name || "").trim(),
        to: Number(p.to) || 0,
      }))
      .filter((p) => p.name && p.to > 0);
  }
  const ends = [];
  const rows = weeks || [];
  for (let i = 0; i < rows.length; i++) {
    const name = String(rows[i]?.phase || "").trim();
    const wk = Number(rows[i]?.wk) || 0;
    if (!name || !wk) continue;
    const next = String(rows[i + 1]?.phase || "").trim();
    if (name !== next) ends.push({ name, to: wk });
  }
  return ends;
}

function reviewStages(weeks) {
  const sport = String(window.CURRENT_PLAN?.sport || "run").toLowerCase();
  const preset = String(window.CURRENT_PLAN?.distance_preset || "").toLowerCase();
  const marathonLike = sport === "run" && (/marathon|42|full/.test(preset) || Number(window.CURRENT_PLAN?.run_km) >= 40);
  const stages = [];

  if (marathonLike) {
    const longs = (weeks || []).map((w) => {
      const blob = longLabel(w);
      return {
        wk: Number(w.wk),
        long: Number(w.long) || 0,
        mp: /@ ?mp|marathon pace/i.test(blob),
        phase: String(w.phase || ""),
      };
    }).filter((l) => l.wk > 0);
    const withMp = longs.filter((l) => l.mp && l.long >= 20);
    const first = withMp[0];
    const main = withMp.find((l) => l.long >= 26);
    const lock = [...withMp].reverse().find((l) => /peak/i.test(l.phase) && l.long >= 24);
    if (first) stages.push({ id: "first-mp-20", wk: first.wk, title: "first 20 km+ with marathon pace" });
    if (main && main.wk !== first?.wk) stages.push({ id: "main-mp", wk: main.wk, title: "main marathon-pace long" });
    if (lock && lock.wk !== main?.wk && lock.wk !== first?.wk) stages.push({ id: "lock-mp", wk: lock.wk, title: "lock race pace" });
  }

  // Re-check paces/volume when a training block ends (skip taper — freshen, don't retarget).
  for (const block of phaseBlocksForReview(weeks)) {
    if (/taper/i.test(block.name)) continue;
    const id = `end-${block.name.toLowerCase().replace(/\s+/g, "-")}`;
    if (stages.some((s) => s.id === id)) continue;
    stages.push({
      id,
      wk: block.to,
      title: `end of ${block.name} block`,
    });
  }

  return stages.sort((a, b) => a.wk - b.wk || String(a.id).localeCompare(String(b.id)));
}

function toastCoachResult(data, fallback) {
  toast(data?.summary || fallback);
  const alert = typeof data?.alert === "string" ? data.alert.trim() : "";
  if (alert) toast(alert, true);
}

/** Keep coach chat in sync after any coach job that may have written a message. */
async function refreshCoachAfterJob(opts = {}) {
  const previousNote = currentReviewNote();
  if (typeof window.runPullToRefresh === "function") await window.runPullToRefresh();
  else {
    const plan = typeof window.loadActivePlanRow === "function"
      ? await window.loadActivePlanRow(CURRENT_USER_ID)
      : null;
    if (plan) applyPlanRow(plan);
    [CHANGES, FEEDBACK, BUSY, COACH_MESSAGES] = await Promise.all([
      loadChanges(),
      loadFeedback(),
      loadBusy(),
      loadCoachMessages(),
    ]);
    if (typeof loadProgressReport === "function") {
      try { await loadProgressReport(); } catch { /* keep cached */ }
    }
    render(true);
  }
  maybeStampReviewFeedback(previousNote);
  if (opts.markUnread !== false) markCoachChatUnreadIfHidden();
  syncCoachChatUi();
  refreshOpenDay();
}

function storePlanReviewNote(data) {
  const text = String(data?.reply || data?.report || data?.summary || "").trim();
  if (!text) return;
  PLAN_REVIEW_NOTE = {
    text,
    summary: String(data?.summary || "").trim(),
    at: new Date().toISOString(),
    week: data?.week ?? null,
    kind: data?.kind || "review",
  };
  try {
    localStorage.setItem(
      `plan-review:${CURRENT_USER_ID || "anon"}`,
      JSON.stringify(PLAN_REVIEW_NOTE),
    );
  } catch { /* ignore */ }
}

function loadPlanReviewNote() {
  try {
    const raw = localStorage.getItem(`plan-review:${CURRENT_USER_ID || "anon"}`);
    PLAN_REVIEW_NOTE = raw ? JSON.parse(raw) : null;
  } catch {
    PLAN_REVIEW_NOTE = null;
  }
}

function renderCoachReviewCard() {
  const progressText = typeof progressReportText === "function"
    ? String(progressReportText() || "").trim()
    : String(PROGRESS_REPORT?.text || "").trim();
  const reviewText = String(PLAN_REVIEW_NOTE?.text || "").trim();
  const text = progressText || reviewText;
  if (!text) return "";
  const fromProgress = !!progressText;
  const whenRaw = fromProgress ? PROGRESS_REPORT?.at : PLAN_REVIEW_NOTE?.at;
  const when = whenRaw
    ? fmt(new Date(whenRaw), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "";
  const paragraphs = text.split(/\n\n+/).filter(Boolean)
    .map((p) => `<p class="coach-text">${esc(p)}</p>`).join("");
  return `
    <section class="card coach-review-card" id="coach-review">
      <div class="card-head">
        <div>
          <div class="eyebrow">${esc(tt("plan.coachReviewEyebrow"))}</div>
          <h2>${esc(tt("plan.coachReviewTitle"))}</h2>
        </div>
        <a class="button ghost small" href="/progress">${esc(tt("plan.progressReport"))}</a>
      </div>
      <div class="progress-copy">${paragraphs}</div>
      ${when ? `<p class="muted small-text">${esc(tt("progress.coachNote", { when }))}</p>` : ""}
      <p class="muted small-text">${esc(tt("plan.coachReviewChatHint"))}</p>
    </section>`;
}

function dueReviewStages(now) {
  const wk = weekOf(now);
  return reviewStages(window.WEEKS).filter((s) => wk === s.wk || wk === s.wk + 1);
}

function alreadyQueued(stage) {
  return CHANGES.some((c) => c.details && c.details.stage === stage.id);
}

async function queueStageReviews(now) {
  if (!CURRENT_USER_ID || !hasPlan()) return false;
  const due = dueReviewStages(now).filter((s) => !alreadyQueued(s));
  if (!due.length) return false;
  let queued = false;
  for (const stage of due) {
    const row = {
      user_id: CURRENT_USER_ID,
      id: newId(),
      type: "note",
      summary: tt("coach.stageReviewPending", { week: stage.wk, title: stage.title }),
      details: { stage: stage.id, week: stage.wk, auto: true },
      status: "pending",
    };
    const { error } = await sb.from("changes").insert(row);
    if (error) continue;
    CHANGES = [{ ...row, createdAt: new Date().toISOString() }, ...CHANGES];
    queued = true;
  }
  return queued;
}

let COACH_POLL = null;
let COACH_STATUS = "idle";
let FEEDBACK_POLL = null;
let FEEDBACK_STATUS = "idle";
let WEEK_FEEDBACK_STAMP = null;
let COACH_MESSAGES = [];
let COACH_CHAT_SHEET_OPEN = false;
let COACH_CHAT_UNREAD = false;
let PLAN_REVIEW_NOTE = null;
const COACH_CHAT_COLLAPSE_KEY = "coach-chat-collapsed";

function isCoachChatMobile() {
  return typeof window.matchMedia === "function" && window.matchMedia("(max-width: 700px)").matches;
}

function coachChatCollapsed() {
  try { return localStorage.getItem(COACH_CHAT_COLLAPSE_KEY) === "1"; } catch { return false; }
}

function setCoachChatCollapsed(collapsed) {
  try { localStorage.setItem(COACH_CHAT_COLLAPSE_KEY, collapsed ? "1" : "0"); } catch { /* ignore */ }
}

async function loadCoachMessages() {
  if (!CURRENT_USER_ID) return [];
  const { data, error } = await sb
    .from("coach_messages")
    .select("id, role, content, job_id, created_at")
    .eq("user_id", CURRENT_USER_ID)
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) return COACH_MESSAGES;
  return (data || []).map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    jobId: m.job_id,
    createdAt: m.created_at,
  }));
}

let COACH_THINKING_TIMER = null;
let COACH_THINKING_IDX = 0;

function coachThinkingVariants() {
  return [
    tt("coach.chatThinking"),
    tt("coach.chatThinkingAlt1"),
    tt("coach.chatThinkingAlt2"),
    tt("coach.chatThinkingAlt3"),
    tt("coach.chatThinkingAlt4"),
  ].filter(Boolean);
}

function coachThinkingLabel() {
  const variants = coachThinkingVariants();
  if (!variants.length) return tt("coach.chatThinking");
  return variants[COACH_THINKING_IDX % variants.length];
}

function coachTypingBubbleHtml() {
  return `
    <div class="coach-chat-bubble is-assistant is-typing" aria-live="polite" aria-busy="true">
      <div class="coach-chat-typing">
        <span class="coach-chat-typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="coach-chat-typing-text" data-coach-thinking-text>${esc(coachThinkingLabel())}</span>
      </div>
    </div>`;
}

function stopCoachThinkingAnimation() {
  if (COACH_THINKING_TIMER) clearInterval(COACH_THINKING_TIMER);
  COACH_THINKING_TIMER = null;
  COACH_THINKING_IDX = 0;
}

function startCoachThinkingAnimation() {
  if (COACH_THINKING_TIMER) return;
  COACH_THINKING_TIMER = setInterval(() => {
    if (COACH_STATUS !== "reviewing") {
      stopCoachThinkingAnimation();
      return;
    }
    const variants = coachThinkingVariants();
    if (variants.length < 2) return;
    COACH_THINKING_IDX = (COACH_THINKING_IDX + 1) % variants.length;
    const next = variants[COACH_THINKING_IDX];
    document.querySelectorAll("[data-coach-thinking-text]").forEach((el) => {
      el.classList.add("is-swapping");
      setTimeout(() => {
        el.textContent = next;
        el.classList.remove("is-swapping");
      }, 180);
    });
  }, 2800);
}

function syncCoachThinkingAnimation() {
  if (COACH_STATUS === "reviewing") startCoachThinkingAnimation();
  else stopCoachThinkingAnimation();
}

function coachChatThreadHtml() {
  const reviewing = COACH_STATUS === "reviewing";
  if (!COACH_MESSAGES.length && !reviewing) {
    return `<p class="coach-chat-empty muted small-text">${esc(tt("coach.chatEmpty"))}</p>`;
  }
  const bubbles = COACH_MESSAGES.map((m) => {
    const when = m.createdAt
      ? fmt(new Date(m.createdAt), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
      : "";
    return `
      <div class="coach-chat-bubble ${m.role === "user" ? "is-user" : "is-assistant"}">
        <div class="coach-chat-text">${esc(m.content)}</div>
        ${when ? `<div class="coach-chat-meta muted">${esc(when)}</div>` : ""}
      </div>`;
  }).join("");
  return bubbles + (reviewing ? coachTypingBubbleHtml() : "");
}

function coachChatComposerHtml() {
  const reviewing = COACH_STATUS === "reviewing";
  return `
    <form class="coach-chat-form">
      <textarea name="text" rows="2" maxlength="2000" required ${reviewing ? "disabled" : ""}
        placeholder="${esc(tt("coach.chatPlaceholder"))}"></textarea>
      <button class="button small" type="submit" ${reviewing ? "disabled" : ""}>${esc(tt("coach.chatSend"))}</button>
    </form>`;
}

function coachChatPendingHtml() {
  const items = pendingChanges();
  const sendable = coachSendableChanges();
  const reviewing = COACH_STATUS === "reviewing";
  if (!items.length && !sendable.length) return "";
  return `
    <div class="coach-chat-pending">
      <ul class="coach-chat-pending-list">
        ${items.map((c) => `
          <li class="${c.type === "adapt" ? "is-adapt" : ""}">
            <div class="coach-chat-pending-body">
              <span class="change-icon t-${c.type}">${CHANGE_ICON[c.type] || "•"}</span>
              ${c.type === "adapt" ? adaptChangeBody(c) : `<span class="change-text">${esc(c.summary)}</span>`}
            </div>
            <span class="coach-chat-pending-actions">
              ${c.type === "adapt" ? `<button class="button small" type="button" data-action="accept-adapt" data-id="${esc(c.id)}">${tt("coach.accept")}</button>` : ""}
              <button class="icon-button" type="button" data-action="delete-change" data-id="${esc(c.id)}" title="${esc(c.type === "adapt" ? tt("coach.dismiss") : tt("coach.removeFromList"))}">✕</button>
            </span>
          </li>`).join("")}
      </ul>
      ${sendable.length ? `
        <button class="button small" type="button" data-action="send-coach"${reviewing ? " disabled" : ""}>
          ${reviewing ? tt("coach.reviewing") : tt("coach.send")}
        </button>` : ""}
      ${items.some((c) => c.type === "adapt") ? `<p class="muted small-text">${esc(tt("coach.adaptHint"))}</p>` : ""}
    </div>`;
}

function coachChatPanelInner(variant) {
  return `
    <div class="coach-chat-head">
      <div>
        <div class="eyebrow">${esc(tt("coach.eyebrow"))}</div>
        <h2>${esc(tt("coach.chatTitle"))}</h2>
      </div>
      <div class="coach-chat-head-actions">
        <button class="button ghost small" type="button" data-action="niggle-mode" title="${esc(tt("coach.niggle"))}">${esc(tt("coach.niggle"))}</button>
        ${variant === "rail" ? `<button class="icon-button" type="button" data-action="coach-chat-collapse" title="${esc(tt("coach.chatCollapse"))}" aria-label="${esc(tt("coach.chatCollapse"))}">‹</button>` : ""}
        ${variant === "sheet" ? `<button class="icon-button" type="button" data-action="coach-chat-close" title="${esc(tt("common.close"))}" aria-label="${esc(tt("common.close"))}">✕</button>` : ""}
      </div>
    </div>
    ${coachChatPendingHtml()}
    <div class="coach-chat-thread" data-coach-thread>${coachChatThreadHtml()}</div>
    ${coachChatComposerHtml()}
  `;
}

function ensureCoachChatUi() {
  const header = document.getElementById("app-header");
  const nav = header?.querySelector("nav");
  if (nav && !nav.querySelector("[data-action=coach-chat-toggle]")) {
    const anchor = nav.querySelector(".nav-more") || nav.querySelector(".account-menu") || nav.querySelector(".nav-sep");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "nav-btn coach-chat-nav";
    btn.dataset.action = "coach-chat-toggle";
    btn.title = tt("coach.chatTitle");
    btn.setAttribute("aria-label", tt("coach.chatTitle"));
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6A2.5 2.5 0 0 1 16.5 15H12l-4 3.5V15H7.5A2.5 2.5 0 0 1 5 12.5z"/>
      </svg>
      <span class="nav-badge coach-chat-badge" hidden></span>`;
    if (anchor) nav.insertBefore(btn, anchor);
    else nav.appendChild(btn);
  }

  if (!document.getElementById("coach-chat-rail")) {
    const rail = document.createElement("aside");
    rail.id = "coach-chat-rail";
    rail.className = "coach-chat-rail";
    rail.hidden = true;
    rail.innerHTML = `<div class="coach-chat-panel">${coachChatPanelInner("rail")}</div>`;
    document.body.appendChild(rail);
  }

  if (!document.getElementById("coach-chat-sheet")) {
    const sheet = document.createElement("div");
    sheet.id = "coach-chat-sheet";
    sheet.className = "coach-chat-sheet";
    sheet.hidden = true;
    sheet.innerHTML = `
      <button class="coach-chat-backdrop" type="button" data-action="coach-chat-close" aria-label="Close"></button>
      <div class="coach-chat-panel" role="dialog" aria-modal="true">${coachChatPanelInner("sheet")}</div>`;
    document.body.appendChild(sheet);
  }

  if (!document.getElementById("coach-chat-fab")) {
    const fab = document.createElement("button");
    fab.type = "button";
    fab.id = "coach-chat-fab";
    fab.className = "coach-chat-fab";
    fab.dataset.action = "coach-chat-expand";
    fab.hidden = true;
    fab.setAttribute("aria-label", tt("coach.chatTitle"));
    fab.innerHTML = `<span>${esc(tt("coach.chatTitle"))}</span><span class="nav-badge coach-chat-badge" hidden></span>`;
    document.body.appendChild(fab);
  }
}

function refreshCoachChatPanels() {
  const railPanel = document.querySelector("#coach-chat-rail .coach-chat-panel");
  if (railPanel) railPanel.innerHTML = coachChatPanelInner("rail");
  const sheetPanel = document.querySelector("#coach-chat-sheet .coach-chat-panel");
  if (sheetPanel) sheetPanel.innerHTML = coachChatPanelInner("sheet");
  for (const thread of document.querySelectorAll("[data-coach-thread]")) {
    thread.scrollTop = thread.scrollHeight;
  }
}

function coachChatRoutes() {
  return ["home", "plan", "activities"];
}

function coachChatRouteAllowed(route = currentRoute()) {
  return hasPlan() && coachChatRoutes().includes(route);
}

function coachChatIsVisible() {
  if (!coachChatRouteAllowed()) return false;
  if (isCoachChatMobile()) return COACH_CHAT_SHEET_OPEN;
  return !coachChatCollapsed();
}

function markCoachChatUnreadIfHidden() {
  if (!coachChatIsVisible()) COACH_CHAT_UNREAD = true;
  else COACH_CHAT_UNREAD = false;
}

function syncCoachChatUi() {
  ensureCoachChatUi();
  const mobile = isCoachChatMobile();
  const onChatRoute = coachChatRouteAllowed();
  const collapsed = coachChatCollapsed();
  const rail = document.getElementById("coach-chat-rail");
  const sheet = document.getElementById("coach-chat-sheet");
  const fab = document.getElementById("coach-chat-fab");
  const navBtn = document.querySelector("[data-action=coach-chat-toggle]");

  document.body.classList.toggle("coach-chat-rail-open", !mobile && onChatRoute && !collapsed);
  document.body.classList.toggle("coach-chat-sheet-open", mobile && COACH_CHAT_SHEET_OPEN);

  if (rail) {
    const showRail = !mobile && onChatRoute && !collapsed;
    rail.hidden = !showRail;
  }
  if (fab) {
    fab.hidden = !(!mobile && onChatRoute && collapsed);
  }
  if (sheet) {
    sheet.hidden = !(mobile && COACH_CHAT_SHEET_OPEN);
  }
  if (navBtn) {
    navBtn.classList.toggle("mobile-only-chat", true);
    navBtn.hidden = !hasPlan();
    navBtn.classList.toggle("active", mobile && COACH_CHAT_SHEET_OPEN);
  }
  const showBadge = COACH_CHAT_UNREAD || COACH_STATUS === "reviewing";
  const badgeText = COACH_STATUS === "reviewing" ? "…" : "1";
  document.querySelectorAll(".coach-chat-badge").forEach((badge) => {
    badge.hidden = !showBadge;
    badge.textContent = badgeText;
  });

  refreshCoachChatPanels();
  syncCoachThinkingAnimation();
}

function focusCoachChatComposer(prefill = "") {
  const root = !document.getElementById("coach-chat-sheet")?.hidden
    ? document.getElementById("coach-chat-sheet")
    : document.getElementById("coach-chat-rail");
  const input = root?.querySelector(".coach-chat-form textarea, .coach-chat-form input");
  if (!input || input.disabled) return;
  if (prefill) {
    input.value = prefill;
    try { input.setSelectionRange(prefill.length, prefill.length); } catch { /* ignore */ }
  }
  input.focus();
}

async function openCoachChat(opts = {}) {
  const mobile = isCoachChatMobile();
  COACH_CHAT_UNREAD = false;
  if (mobile) {
    COACH_CHAT_SHEET_OPEN = true;
  } else {
    setCoachChatCollapsed(false);
    if (!coachChatRouteAllowed()) go("/plan");
  }
  syncCoachChatUi();
  const prefill = opts.prefill || "";
  requestAnimationFrame(() => focusCoachChatComposer(prefill));
}

function closeCoachChatSheet() {
  COACH_CHAT_SHEET_OPEN = false;
  COACH_CHAT_UNREAD = false;
  syncCoachChatUi();
}

async function sendCoachChat(text, opts = {}) {
  const content = String(text || "").trim().slice(0, 2000);
  if (!content) return null;
  if (!CURRENT_USER_ID) throw new Error("Sign in required");
  if (!hasPlan()) throw new Error("Create a plan first");
  if (COACH_STATUS === "reviewing") throw new Error(tt("coach.chatBusy"));

  const { data, error } = await sb.from("coach_messages").insert({
    user_id: CURRENT_USER_ID,
    role: "user",
    content,
  }).select("id, role, content, job_id, created_at").single();
  if (error) throw error;

  COACH_MESSAGES = [...COACH_MESSAGES, {
    id: data.id,
    role: data.role,
    content: data.content,
    jobId: data.job_id,
    createdAt: data.created_at,
  }];
  COACH_STATUS = "reviewing";
  syncCoachChatUi();
  if (coachChatRouteAllowed()) render(true);

  try {
    const result = await invokeCoach({ action: "chat" });
    if (result.status === "applied") {
      COACH_STATUS = "idle";
      if (!opts.silent) toastCoachResult(result, tt("coach.chatReplied"));
      const previousNote = currentReviewNote();
      if (typeof window.runPullToRefresh === "function") await window.runPullToRefresh();
      else {
        const plan = typeof window.loadActivePlanRow === "function"
          ? await window.loadActivePlanRow(CURRENT_USER_ID)
          : null;
        if (plan) applyPlanRow(plan);
        [CHANGES, FEEDBACK, BUSY, COACH_MESSAGES] = await Promise.all([
          loadChanges(),
          loadFeedback(),
          loadBusy(),
          loadCoachMessages(),
        ]);
        render(true);
      }
      maybeStampReviewFeedback(previousNote);
      markCoachChatUnreadIfHidden();
      syncCoachChatUi();
      refreshOpenDay();
      await flushPendingEventCoachNotify();
      return result;
    }
    if (result.jobId) pollCoachJob(result.jobId, { kind: "chat" });
    else {
      COACH_STATUS = "idle";
      syncCoachChatUi();
    }
    return result;
  } catch (err) {
    COACH_STATUS = "idle";
    syncCoachChatUi();
    throw err;
  }
}

/** When true, flush pending event changes into chat after the current coach job. */
let PENDING_EVENT_COACH_NOTIFY = false;

/** True when an agenda event overlaps the current plan window. */
function eventOverlapsPlan(ev) {
  if (!hasPlan() || !ev?.date) return false;
  const planStart = String(PLAN_START || (START && ymd(START)) || "").slice(0, 10);
  if (!planStart) return false;
  const planEnd = (Array.isArray(WEEKS) && WEEKS.length && START)
    ? ymd(addDays(START, WEEKS.length * 7 - 1))
    : String(MARATHON_DATE || (RACE && ymd(RACE)) || planStart).slice(0, 10);
  const start = String(ev.date).slice(0, 10);
  const end = typeof window.eventEndYmd === "function" ? window.eventEndYmd(ev) : start;
  return !!start && start <= planEnd && end >= planStart;
}

/** Agenda event add/remove → coach chat immediately (no plan-badge / manual Send). */
async function autoNotifyCoachOfEventChange(ev, { removed = false } = {}) {
  if (!ev || !hasPlan() || !CURRENT_USER_ID) return;
  if (!eventOverlapsPlan(ev)) return;
  const range = ev.end_date && ev.end_date !== ev.date ? `${ev.date}–${ev.end_date}` : ev.date;
  const dist = Number(ev.km) > 0 ? `, ${ev.km} km` : "";
  const kindBit = ev.kind && ev.kind !== "race" ? ` (${ev.kind})` : "";
  const text = removed
    ? `I removed the event “${ev.name}” (${range}${dist}${kindBit}) from my agenda. Please update my plan.`
    : `I added a new event: ${ev.name}${dist} on ${range}${kindBit}. Please update my plan around it.`;
  if (COACH_STATUS === "reviewing") {
    // Change is already queued; flush into chat when the current review finishes.
    PENDING_EVENT_COACH_NOTIFY = true;
    syncCoachChatUi();
    return;
  }
  try {
    await sendCoachChat(text, { silent: true });
  } catch (err) {
    console.warn("Could not auto-notify coach of event change", err);
  }
}

async function flushPendingEventCoachNotify() {
  if (!PENDING_EVENT_COACH_NOTIFY || !hasPlan() || COACH_STATUS === "reviewing") return;
  const sendable = coachSendableChanges().filter((c) => c.type === "event");
  if (!sendable.length) {
    PENDING_EVENT_COACH_NOTIFY = false;
    return;
  }
  PENDING_EVENT_COACH_NOTIFY = false;
  const lines = sendable.map((c) => c.summary).join("; ");
  try {
    await sendCoachChat(`Please update my plan for these agenda changes: ${lines}`, { silent: true });
  } catch (err) {
    PENDING_EVENT_COACH_NOTIFY = true;
    console.warn("Could not flush event coach notify", err);
  }
}

async function invokeCoach(body) {
  const { data, error } = await sb.functions.invoke("coach", { body });
  if (error) {
    let msg = error.message || "Coach request failed";
    try {
      const extra = error.context ? await error.context.json() : data;
      if (extra?.needsKey) msg = "Add CURSOR_API_KEY in Supabase Edge Function secrets. Create a key at cursor.com/dashboard → API Keys.";
      else if (extra?.error) msg = extra.error;
    } catch {}
    throw new Error(msg);
  }
  if (data?.error) {
    if (data.needsKey) throw new Error("Add CURSOR_API_KEY in Supabase Edge Function secrets. Create a key at cursor.com/dashboard → API Keys.");
    throw new Error(data.error);
  }
  return data;
}

async function sendCoachRequest(opts = {}) {
  const due = dueReviewStages(today());
  const stage = due.map((s) => s.id).join(", ") || null;
  try {
    const data = await invokeCoach({ action: "start", stage });
    if (data.status === "applied") {
      COACH_STATUS = "idle";
      storePlanReviewNote(data);
      toastCoachResult(data, tt("coach.reviewReady"));
      await refreshCoachAfterJob();
      await flushPendingEventCoachNotify();
      return data;
    }
    COACH_STATUS = data.jobId ? "reviewing" : "idle";
    syncCoachChatUi();
    if (!opts.silent) toast(data.existing ? "Coach is already reviewing." : "Coach request sent.");
    if (data.jobId) pollCoachJob(data.jobId, { kind: "review" });
    return data;
  } catch (err) {
    COACH_STATUS = "idle";
    syncCoachChatUi();
    if (!opts.silent) toast(err.message, true);
    return null;
  }
}

async function resumeCoachJob() {
  if (!CURRENT_USER_ID) return;
  const { data } = await sb.from("coach_jobs")
    .select("id, status, stage")
    .eq("user_id", CURRENT_USER_ID)
    .in("status", ["queued", "running"])
    .or("stage.is.null,and(stage.neq.progress-report,stage.neq.week-feedback)")
    .order("created_at", { ascending: false })
    .limit(1);
  if (data?.[0]) {
    COACH_STATUS = "reviewing";
    pollCoachJob(data[0].id);
  }
}


async function pollCoachJob(jobId, opts = {}) {
  clearTimeout(COACH_POLL);
  try {
    const data = await invokeCoach({ action: "status", jobId });
    if (data.status === "applied") {
      COACH_STATUS = "idle";
      const isChat = data.kind === "chat" || opts.kind === "chat";
      if (!isChat) storePlanReviewNote(data);
      toastCoachResult(
        data,
        isChat ? tt("coach.chatReplied") : tt("coach.reviewReady"),
      );
      await refreshCoachAfterJob();
      await flushPendingEventCoachNotify();
      return;
    }
    if (data.status === "error") {
      COACH_STATUS = "idle";
      toast(data.error || "Coach review failed.", true);
      render(true);
      syncCoachChatUi();
      return;
    }
    COACH_STATUS = "reviewing";
    // Keep the typing bubble mounted while polling so its animation stays smooth.
    document.querySelectorAll(".coach-chat-badge").forEach((badge) => {
      badge.hidden = false;
      badge.textContent = "…";
    });
    syncCoachThinkingAnimation();
    COACH_POLL = setTimeout(() => pollCoachJob(jobId, opts), 4000);
  } catch (err) {
    COACH_STATUS = "idle";
    toast(err.message, true);
    render(true);
    syncCoachChatUi();
  }
}

function feedbackCacheKey() {
  return `week-feedback:${CURRENT_USER_ID || "anon"}`;
}

function persistWeekFeedbackStamp() {
  if (!WEEK_FEEDBACK_STAMP?.fingerprint) return;
  try { localStorage.setItem(feedbackCacheKey(), JSON.stringify(WEEK_FEEDBACK_STAMP)); } catch { /* ignore */ }
}

function readCachedWeekFeedbackStamp() {
  try {
    const row = JSON.parse(localStorage.getItem(feedbackCacheKey()) || "null");
    const week = Number(row?.week);
    if (!Number.isInteger(week) || week < 1 || typeof row.fingerprint !== "string" || !row.fingerprint) return null;
    return { week, fingerprint: row.fingerprint };
  } catch {
    return null;
  }
}

function stampWeekFeedback(week, fingerprint) {
  const wk = Number(week);
  if (!Number.isInteger(wk) || wk < 1 || !fingerprint) return;
  WEEK_FEEDBACK_STAMP = { week: wk, fingerprint };
  persistWeekFeedbackStamp();
}

function currentReviewNote() {
  if (!hasPlan()) return "";
  const week = reviewWeek(ACTS, today());
  return week ? (FEEDBACK.weeks[String(week.wk)] || "") : "";
}

function maybeStampReviewFeedback(previousText) {
  if (!hasPlan()) return;
  const week = reviewWeek(ACTS, today());
  if (!week) return;
  const text = FEEDBACK.weeks[String(week.wk)] || "";
  if (text && text !== previousText) stampWeekFeedback(week.wk, feedbackFingerprint(week, ACTS));
}

async function loadWeekFeedbackStamp() {
  const cached = readCachedWeekFeedbackStamp();
  if (cached) WEEK_FEEDBACK_STAMP = cached;
  if (!CURRENT_USER_ID) return;
  const { data } = await sb.from("coach_jobs")
    .select("result")
    .eq("user_id", CURRENT_USER_ID)
    .eq("stage", "week-feedback")
    .eq("status", "applied")
    .order("updated_at", { ascending: false })
    .limit(1);
  const result = data?.[0]?.result;
  if (result && typeof result === "object" && result.fingerprint && result.week) {
    stampWeekFeedback(result.week, String(result.fingerprint));
  }
}

function feedbackSnapshot(week, acts, now) {
  return {
    week: week.wk,
    phase: week.phase,
    focus: week.focus,
    km: week.km,
    from: ymd(weekStart(week.wk)),
    to: ymd(addDays(weekStart(week.wk), 6)),
    auto: weekFeedback(week, acts, now),
    sessions: reviewWeekActs(week, acts).map((a) => ({
      started_at: a.datetime,
      type: a.raw?.["Activity Type"] || a.cat,
      cat: a.cat,
      distance: a.dist,
      pace: a.pace,
      hr: a.hr,
      title: a.title || "",
      date: a.date,
    })),
    fingerprint: feedbackFingerprint(week, acts),
  };
}

function refreshOpenDay() {
  const dialog = document.getElementById("day-dialog");
  if (!dialog?.open) return;
  const date = dialog.querySelector("[data-date]")?.dataset.date;
  if (date) openDay(date);
}

async function requestWeekFeedback() {
  const visible = actsForCoach();
  const week = hasPlan() ? reviewWeek(visible, today()) : null;
  if (!week) return;
  if (!reviewWeekActs(week, visible).length) {
    const any = hasPlan() ? reviewWeekActs(reviewWeek(ACTS, today()), ACTS) : [];
    toast(any.some(isStravaActivity) && !STRAVA.shareWithCoach
      ? "Strava sessions stay in your log. Allow AI coach sharing on Connections to include them."
      : "Log or sync a session this week before asking for feedback.");
    return;
  }
  if (FEEDBACK_STATUS === "writing") return;
  if (feedbackIsCurrent(week, visible)) {
    toast("Feedback already matches this week's sessions.");
    return;
  }
  if (!CURRENT_USER_ID) {
    toast("Sign in to ask the coach.", true);
    return;
  }
  const snapshot = feedbackSnapshot(week, visible, today());
  FEEDBACK_STATUS = "writing";
  render(true);
  try {
    const data = await invokeCoach({ action: "feedback", snapshot });
    if (data.status === "applied") {
      stampWeekFeedback(data.week || week.wk, data.fingerprint || snapshot.fingerprint);
      FEEDBACK_STATUS = "idle";
      if (data.unchanged) toast("Feedback already matches this week's sessions.");
      else {
        storePlanReviewNote({ ...data, kind: "feedback" });
        toastCoachResult(data, tt("coach.reviewReady"));
      }
      await refreshCoachAfterJob({ markUnread: !data.unchanged });
      return;
    }
    if (data.jobId) pollFeedbackJob(data.jobId);
  } catch (err) {
    FEEDBACK_STATUS = "idle";
    toast(err.message || "Could not ask the coach.", true);
    render(true);
  }
}

async function pollFeedbackJob(jobId) {
  clearTimeout(FEEDBACK_POLL);
  try {
    const data = await invokeCoach({ action: "status", jobId });
    if (data.status === "applied") {
      FEEDBACK_STATUS = "idle";
      if (data.week && data.fingerprint) stampWeekFeedback(data.week, data.fingerprint);
      if (data.unchanged) toast("Feedback already matches this week's sessions.");
      else {
        storePlanReviewNote({ ...data, kind: "feedback" });
        toastCoachResult(data, tt("coach.reviewReady"));
      }
      await refreshCoachAfterJob({ markUnread: !data.unchanged });
      return;
    }
    if (data.status === "error") {
      FEEDBACK_STATUS = "idle";
      toast(data.error || "Week feedback failed.", true);
      render(true);
      return;
    }
    FEEDBACK_STATUS = "writing";
    FEEDBACK_POLL = setTimeout(() => pollFeedbackJob(jobId), 4000);
  } catch (err) {
    FEEDBACK_STATUS = "idle";
    toast(err.message, true);
    render(true);
  }
}

async function resumeFeedbackJob() {
  if (!CURRENT_USER_ID) return;
  const { data } = await sb.from("coach_jobs")
    .select("id")
    .eq("user_id", CURRENT_USER_ID)
    .eq("stage", "week-feedback")
    .in("status", ["queued", "running"])
    .order("created_at", { ascending: false })
    .limit(1);
  if (data?.[0]) {
    FEEDBACK_STATUS = "writing";
    pollFeedbackJob(data[0].id);
  }
}

function adaptChangeBody(c) {
  const details = c.details || {};
  const rationale = String(details.rationale || "").trim();
  const actions = Array.isArray(details.actions) ? details.actions.filter(Boolean) : [];
  const mode = String(details.mode || "adapt");
  const modeLabel = tt(`coach.adapt.${mode}`) || mode;
  return `
    <span class="change-text">
      <strong class="adapt-mode">${esc(modeLabel)}</strong>
      ${esc(c.summary)}
      ${rationale ? `<span class="adapt-rationale">${esc(rationale)}</span>` : ""}
      ${actions.length ? `<span class="adapt-actions">${actions.map((a) => esc(a)).join(" · ")}</span>` : ""}
      <span class="muted"> · ${fmt(new Date(c.createdAt), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
    </span>`;
}

function toast(message, isError = false) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = isError ? "show error" : "show";
  clearTimeout(el._t);
  el._t = setTimeout(() => (el.className = ""), 4500);
}
window.toast = toast;

/** In-app confirm (replaces window.confirm for plan remove / replace). */
function ensureConfirmDialog() {
  let dialog = document.getElementById("confirm-dialog");
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.id = "confirm-dialog";
  dialog.className = "confirm-dialog";
  dialog.innerHTML = `
    <div class="dialog-body confirm-dialog-body">
      <div class="dialog-head">
        <h2 class="confirm-dialog-title"></h2>
        <button class="icon-btn" type="button" data-confirm-cancel aria-label="Close">×</button>
      </div>
      <p class="confirm-dialog-message"></p>
      <div class="form-actions confirm-dialog-actions">
        <button class="button ghost" type="button" data-confirm-cancel>Cancel</button>
        <button class="button" type="button" data-confirm-ok>OK</button>
      </div>
    </div>`;
  document.body.appendChild(dialog);
  return dialog;
}

function confirmApp({
  title = "",
  message = "",
  confirmLabel = "OK",
  cancelLabel = "Cancel",
  danger = false,
} = {}) {
  const dialog = ensureConfirmDialog();
  const titleEl = dialog.querySelector(".confirm-dialog-title");
  const msgEl = dialog.querySelector(".confirm-dialog-message");
  const okBtn = dialog.querySelector("[data-confirm-ok]");
  const cancelBtns = dialog.querySelectorAll("[data-confirm-cancel]");
  if (titleEl) titleEl.textContent = title || "";
  if (msgEl) {
    msgEl.textContent = message || "";
    msgEl.hidden = !message;
  }
  if (okBtn) {
    okBtn.textContent = confirmLabel || "OK";
    okBtn.className = danger ? "button danger" : "button";
  }
  cancelBtns.forEach((btn) => {
    if (btn.matches(".button")) btn.textContent = cancelLabel || "Cancel";
  });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      dialog.removeEventListener("cancel", onEsc);
      okBtn?.removeEventListener("click", onOk);
      cancelBtns.forEach((btn) => btn.removeEventListener("click", onCancel));
      try { if (dialog.open) dialog.close(); } catch { /* ignore */ }
      resolve(value);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onEsc = (e) => { e.preventDefault(); finish(false); };
    okBtn?.addEventListener("click", onOk);
    cancelBtns.forEach((btn) => btn.addEventListener("click", onCancel));
    dialog.addEventListener("cancel", onEsc);
    try { dialog.showModal(); } catch { finish(window.confirm(message || title)); }
  });
}
window.confirmApp = confirmApp;

function stashCreatePlanReturn(fromPath) {
  try {
    let path = fromPath;
    if (!path) {
      const base = location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "home";
      path = (base && base !== "create-plan" && base !== "setup" && base !== "index.html")
        ? `/${base}`
        : "/home";
    }
    if (!path.startsWith("/")) path = `/${path}`;
    // Never overwrite a real opener page with /home while already on /create-plan.
    if (path === "/home" || path === "/create-plan" || path === "/setup") {
      const existing = sessionStorage.getItem("create-plan-return") || window._createPlanReturn || "";
      if (existing && existing !== "/home" && existing !== "/create-plan" && existing !== "/setup") {
        return;
      }
    }
    window._createPlanReturn = path;
    sessionStorage.setItem("create-plan-return", path);
  } catch { /* ignore */ }
}
window.stashCreatePlanReturn = stashCreatePlanReturn;

function takeCreatePlanReturn(fallback = "/home") {
  try {
    const path = sessionStorage.getItem("create-plan-return")
      || window._createPlanReturn
      || "";
    sessionStorage.removeItem("create-plan-return");
    window._createPlanReturn = "";
    if (path && path.startsWith("/") && path !== "/create-plan" && path !== "/setup") return path;
  } catch { /* ignore */ }
  return fallback;
}
window.takeCreatePlanReturn = takeCreatePlanReturn;

async function refreshState(reopen) {
  [BUSY, CHANGES, GEAR] = await Promise.all([loadBusy(), loadChanges(), loadGear()]);
  render(true);
  if (reopen) openDay(reopen);
}

// ---------- Router ----------

let ACTS = [];

function activityYears(acts, now) {
  const years = new Set([now.getFullYear()]);
  (acts || []).forEach((a) => {
    const y = Number(String(a.date || "").slice(0, 4));
    if (y >= 1990 && y <= 2100) years.add(y);
  });
  return [...years].sort((a, b) => b - a);
}

function selectedActivityYear(now = today()) {
  const parts = pathParts();
  if (parts[0] !== "activities") return now.getFullYear();
  const y = Number(parts[1]);
  if (Number.isInteger(y) && y >= 1990 && y <= 2100) return y;
  return now.getFullYear();
}

function activitySports(acts = ACTS) {
  if (typeof syncYearSports === "function") return syncYearSports(acts);
  if (typeof window.activityYearSports === "function") return window.activityYearSports(acts);
  return typeof YEAR_SPORTS !== "undefined" ? YEAR_SPORTS : ["run", "swim", "bike", "ebike", "walk", "ski"];
}

function selectedActivityFilter() {
  const parts = pathParts();
  if (parts[0] !== "activities") return "";
  const sports = activitySports();
  const first = parts[1] || "";
  const second = parts[2] || "";
  if (sports.includes(first)) return first;
  if (sports.includes(second)) return second;
  return "";
}

function activitiesHref(year, sport, now = today()) {
  const bits = ["/activities"];
  if (year && year !== now.getFullYear()) bits.push(String(year));
  if (sport) bits.push(sport);
  return bits.join("/");
}

function durationSec(raw) {
  const text = String(raw || "").trim();
  if (!text || text === "--") return 0;
  const parts = text.split(":").map((n) => Number(n));
  if (!parts.length || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 1) return parts[0] * 60;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function formatHours(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  if (!total) return "";
  const h = Math.floor(total / 3600);
  let m = Math.round((total % 3600) / 60);
  if (m === 60) return `${h + 1}h`;
  if (!h && !m) return "<1m";
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

function weekVolumeBySport(acts, start) {
  const from = ymd(start);
  const to = ymd(addDays(start, 6));
  const sports = activitySports(acts);
  // Keep keys in lockstep with sport list — missing keys turn session totals into NaN.
  const byCat = Object.fromEntries(sports.map((cat) => [cat, 0]));
  const timeByCat = Object.fromEntries(sports.map((cat) => [cat, 0]));
  const countByCat = Object.fromEntries(sports.map((cat) => [cat, 0]));
  (acts || []).forEach((a) => {
    if (!a.date || a.date < from || a.date > to || !a.cat) return;
    if (byCat[a.cat] == null) {
      byCat[a.cat] = 0;
      timeByCat[a.cat] = 0;
      countByCat[a.cat] = 0;
      if (!sports.includes(a.cat)) sports.push(a.cat);
    }
    byCat[a.cat] += chartDist(a.cat, a.dist || 0);
    timeByCat[a.cat] += durationSec(a.time);
    countByCat[a.cat] += 1;
  });
  return {
    from,
    to,
    byCat,
    timeByCat,
    countByCat,
    total: sports.reduce((sum, cat) => sum + (byCat[cat] || 0), 0),
    count: sports.reduce((sum, cat) => sum + (countByCat[cat] || 0), 0),
    timeSec: sports.reduce((sum, cat) => sum + (timeByCat[cat] || 0), 0),
  };
}

function renderActivityWeekChart(acts, year, filter, now) {
  const weeks = yearWeekStarts(year);
  const rows = weeks.map((start) => weekVolumeBySport(acts, start));
  const cats = filter ? [filter] : activitySports(acts);
  const peak = Math.max(0, ...rows.map((r) => cats.reduce((sum, cat) => sum + (r.byCat[cat] || 0), 0)));
  const { max: maxVal, step } = chartAxis(peak);
  const W = Math.max(760, 46 + weeks.length * 16);
  const H = 220, padL = 36, padR = 10, padT = 18, padB = 28;
  const bw = (W - padL - padR) / weeks.length;
  const yAt = (v) => H - padB - (maxVal ? (v / maxVal) * (H - padT - padB) : 0);
  const ticks = [];
  for (let i = 1; i * step <= maxVal + step * 1e-6; i += 1) ticks.push(Math.round(i * step * 1e6) / 1e6);
  const grid = `<text class="axis" x="${padL}" y="12">km</text>` + ticks.map((v) => {
    return `<line x1="${padL}" x2="${W - padR}" y1="${yAt(v)}" y2="${yAt(v)}"></line><text class="axis" x="${padL - 6}" y="${yAt(v) + 4}" text-anchor="end">${formatChartTick(v)}</text>`;
  }).join("");

  const nowMon = ymd(mondayOf(now));
  const thisYear = now.getFullYear() === year;
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  let lastMonth = -1;
  const bars = [];
  const hovers = [];
  rows.forEach((row, i) => {
    const start = weeks[i];
    const mid = addDays(start, 3);
    const month = mid.getFullYear() === year ? mid.getMonth() : start.getMonth();
    const monthLabel = month !== lastMonth && (mid.getFullYear() === year || start.getFullYear() === year)
      ? names[month]
      : "";
    if (monthLabel) lastMonth = month;
    const cur = thisYear && ymd(start) === nowMon;
    const future = thisYear && start > now;
    let y = H - padB;
    const stack = cats.map((cat) => {
      const val = row.byCat[cat] || 0;
      if (!(val > 0)) return "";
      const h = Math.max(2, H - padB - yAt(val));
      y -= h;
      return `<rect class="b-${cat}" x="${padL + i * bw + 2}" y="${y}" width="${Math.max(2, bw - 4)}" height="${h}" rx="2"></rect>`;
    }).join("");
    const active = cats.filter((cat) => row.byCat[cat] > 0);
    const count = cats.reduce((sum, cat) => sum + (row.countByCat[cat] || 0), 0);
    const timeSec = cats.reduce((sum, cat) => sum + (row.timeByCat[cat] || 0), 0);
    const total = active.reduce((sum, cat) => sum + row.byCat[cat], 0);
    const dates = `${short(start)} – ${short(addDays(start, 6))}`;
    const timeLabel = formatHours(timeSec);
    const stats = count ? [
      `<span>Sessions <strong>${count}</strong></span>`,
      ...active.map((cat) => `<span>${YEAR_SPORT_LABEL(cat)} <strong>${fmtDistWithUnit(row.byCat[cat], 1)}</strong></span>`),
      ...(active.length > 1 ? [`<span>Total <strong>${fmtDistWithUnit(total, 1)}</strong></span>`] : []),
      ...(timeLabel ? [`<span>Time <strong>${esc(timeLabel)}</strong></span>`] : []),
    ] : [`<span>No sessions</span>`];
    const summary = count
      ? `${count} session${count === 1 ? "" : "s"}, ${active.map((cat) => `${YEAR_SPORT_LABEL(cat)} ${fmtDistWithUnit(row.byCat[cat], 1)}`).join(", ")}${timeLabel ? `, ${timeLabel}` : ""}`
      : "no sessions";
    const tipSide = i < 5 ? " tip-start" : i >= rows.length - 5 ? " tip-end" : "";
    const x = padL + i * bw;
    bars.push(`
      <g class="wkbar${cur ? " cur" : ""}${future ? " future" : ""}${row.total ? "" : " empty"}">
        ${stack}
        ${monthLabel ? `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${monthLabel}</text>` : ""}
      </g>`);
    hovers.push(`
      <a class="chart-hover${tipSide}${cur ? " cur" : ""}" href="#act-${year}-${pad(month + 1)}" style="left:${(x / W) * 100}%;width:${(bw / W) * 100}%" aria-label="${esc(`${dates}: ${summary}`)}">
        <span class="chart-tip">
          <em>${cur ? "This week" : "Week"}</em>
          <em class="chart-tip-dates">${esc(dates)}</em>
          ${stats.join("")}
        </span>
      </a>`);
  });

  const totals = Object.fromEntries(cats.map((cat) => [cat, rows.reduce((s, r) => s + (r.byCat[cat] || 0), 0)]));
  const sessions = rows.reduce((s, r) => s + (r.count || 0), 0);
  const legend = cats.map((cat) => `<span><i class="lg-${cat}"></i>${YEAR_SPORT_LABEL(cat)}${totals[cat] ? ` ${fmtDistWithUnit(totals[cat], 1)}` : ""}</span>`).join("");
  return `
    <div class="year-month">
      <div class="year-month-head">
        <h3>${filter ? tt("act.sportByWeek", { sport: YEAR_SPORT_LABEL(filter), unit: distUnit() }) : tt("act.weeklyVolume")}</h3>
        <span class="muted">${sessions ? `${sessions} session${sessions === 1 ? "" : "s"} in ${year}` : `No sessions in ${year}`}</span>
      </div>
      <div class="chart-scroll">
        <div class="chart-inner week-vol-inner">
          <svg class="week-vol-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Weekly ${filter ? YEAR_SPORT_LABEL(filter).toLowerCase() : "training"} volume in ${year}`)}">${grid}${bars.join("")}</svg>
          <div class="chart-hovers">${hovers.join("")}</div>
        </div>
      </div>
      <div class="legend week-vol-legend">${legend}</div>
    </div>`;
}

function activityMatchesEventSport(cat, sport) {
  if (!cat || !sport) return false;
  if (cat === sport) return true;
  // Casual e-bike rides can still count toward a bike holiday/camp day.
  if (cat === "ebike" && sport === "bike") return true;
  return false;
}

function activityListEventMatch(a) {
  const evs = typeof eventsOn === "function" ? eventsOn(a.date) : [];
  if (!evs.length) return null;
  let best = null;
  for (const ev of evs) {
    const entry = typeof eventDayEntryFor === "function" ? eventDayEntryFor(ev, a.date) : null;
    let items = Array.isArray(entry?.items) ? entry.items : [];
    if (!items.length && entry && !(entry.items || []).length) continue; // explicit rest/transfer day
    if (!items.length) {
      items = (typeof eventSportCats === "function" ? eventSportCats(ev) : ["run"])
        .map((sport) => ({ sport, km: Number(ev.km) || 0 }));
    }
    const hits = items.filter((it) => activityMatchesEventSport(a.cat, it.sport));
    if (!hits.length) continue;
    let score = 1;
    for (const it of hits) {
      const want = Number(it.km);
      if (want > 0 && a.dist > 0) {
        const actKm = a.cat === "swim" ? a.dist / 1000 : a.dist;
        const ratio = Math.min(actKm, want) / Math.max(actKm, want);
        score = Math.max(score, 1 + ratio);
      }
    }
    if (!best || score > best.score) best = { ev, score, entry };
  }
  return best;
}

function activityListRow(a) {
  const d = parseDate(a.date);
  const dayName = DAY_NAMES()[(d.getDay() + 6) % 7];
  const match = activityListEventMatch(a);
  const eventName = match?.ev?.name ? String(match.ev.name) : "";
  const tagLabel = eventName && eventName.length <= 28 ? eventName : tt("act.eventMatch");
  const matchChip = match
    ? `<span class="match-tag event" title="${esc(tt("act.eventMatchHint", { name: eventName || tagLabel }))}">★ ${esc(tagLabel)}</span>`
    : "";
  return `
    <li class="day clickable${match ? " is-event-matched" : ""}" data-date="${esc(a.date)}" tabindex="0" role="button" title="${esc(tt("day.viewActivity"))}">
      <div class="day-date"><strong>${d.getDate()}</strong><span>${dayName}</span></div>
      <div class="day-body">
        <div class="session"><span class="chip k-${a.cat}">${YEAR_SPORT_LABEL(a.cat) || a.cat}</span><span class="label">${esc(a.title || activityLine(a))}</span>${matchChip}</div>
        <div class="actual k-${a.cat}${match ? " is-event-matched" : ""}">${activityLine(a)}</div>
      </div>
      <button class="button ghost small act-share-btn" type="button"
        data-action="share-activity"
        data-datetime="${esc(a.datetime)}"
        data-date="${esc(a.date || "")}"
        data-cat="${esc(a.cat || "")}"
        data-title="${esc(a.title || "")}"
        data-dist="${a.dist != null && Number.isFinite(Number(a.dist)) ? esc(String(a.dist)) : ""}"
        data-time="${esc(a.time || "")}"
        data-pace="${esc(a.pace || "")}"
        title="${esc(tt("share.share"))}"
        aria-label="${esc(tt("share.share"))}">${esc(tt("share.share"))}</button>
      <span class="day-open" aria-hidden="true">›</span>
    </li>`;
}

function renderActivities(acts, now) {
  const filter = selectedActivityFilter();
  const year = selectedActivityYear(now);
  const pool = acts || [];
  const sports = activitySports(pool);
  const yearPool = yearActs(pool, year);
  const rows = yearPool.filter((a) => !filter || a.cat === filter);
  const totals = Object.fromEntries(sports.map((cat) => [cat, 0]));
  yearPool.forEach((a) => {
    if (totals[a.cat] == null) totals[a.cat] = 0;
    totals[a.cat] += 1;
  });
  const years = activityYears(pool, now);
  const groups = [];
  let monthKey = "";
  rows.forEach((a) => {
    const key = String(a.date || "").slice(0, 7);
    if (!key) return;
    if (key !== monthKey) {
      monthKey = key;
      groups.push({ key, label: fmt(parseDate(a.date), { month: "long", year: "numeric" }), items: [] });
    }
    groups[groups.length - 1].items.push(a);
  });
  const chips = [
    ["", tt("common.all"), yearPool.length],
    ...sports.map((cat) => [cat, YEAR_SPORT_LABEL(cat), totals[cat]]),
  ];
  const volume = activityVolume(rows, filter);
  const summary = rows.length
    ? tt(rows.length === 1 ? "act.sessionsIn" : "act.sessionsInPlural", { count: rows.length, year })
    : yearPool.length
      ? tt("act.noSportInYear", { sport: YEAR_SPORT_LABEL(filter).toLowerCase(), year })
      : pool.length
        ? tt("act.nothingInYear", { year })
        : tt("act.nothingYet");
  const currentMonthKey = ymd(now || today()).slice(0, 7);
  const hashMonth = (location.hash.match(/^#act-(\d{4}-\d{2})$/) || [])[1] || "";
  return `
    <section class="hero compact">
      <div>
        <div class="eyebrow">${tt("act.log")}</div>
        <h1>${filter ? tt("act.sportTitle", { sport: YEAR_SPORT_LABEL(filter) }) : tt("act.allTitle")}</h1>
        <p class="muted">${summary}</p>
      </div>
      <div class="hero-side">
        <button class="button" type="button" data-action="open-log-session" data-show-date="1">${tt("act.logSession")}</button>
        ${rows.length ? `
          <div class="countdown act-km">
            <strong>${esc(volume.value)}</strong>
            <span>${tt("act.logged", { unit: volume.unit })}</span>
          </div>` : ""}
      </div>
    </section>
    <section class="card">
      <div class="choice-row act-filters">
        ${years.map((y) => `
          <a class="choice-btn${y === year ? " active" : ""}" href="${activitiesHref(y, filter, now)}"${y === year ? ' aria-current="true"' : ""}>${y}</a>`).join("")}
      </div>
      <div class="choice-row act-filters">
        ${chips.map(([cat, label, n]) => `
          <a class="choice-btn${filter === cat ? " active" : ""}" href="${activitiesHref(year, cat, now)}"${filter === cat ? ' aria-current="true"' : ""}>${esc(label)}${n ? ` ${n}` : ""}</a>`).join("")}
      </div>
      ${renderActivityWeekChart(yearPool, year, filter, now)}
      ${rows.length ? groups.map((g) => {
        const open = g.key === currentMonthKey || g.key === hashMonth;
        return `
        <details class="act-month" id="act-${g.key}"${open ? " open" : ""}>
          <summary class="act-month-head">
            <h2>${esc(g.label)}</h2>
            <span class="muted">${g.items.length} · ${activityVolumeLabel(g.items, filter)}</span>
          </summary>
          <ul class="days">${g.items.map(activityListRow).join("")}</ul>
        </details>`;
      }).join("") : `
        <p class="muted" style="margin:14px 0 0">${yearPool.length
          ? tt("act.noSportInYear", { sport: YEAR_SPORT_LABEL(filter).toLowerCase(), year })
          : tt("act.noSessionsInYear", { year })}</p>`}
    </section>`;
}

const APP_ROUTES = new Set(["home", "plan", "activities", "events", "gear", "profile", "connections", "settings", "progress", "research", "setup", "create-plan", "admin"]);

function pathParts() {
  return location.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
}

function currentRoute() {
  const base = pathParts()[0];
  return APP_ROUTES.has(base) ? base : "home";
}

function routeExtra() {
  return pathParts()[1] || "";
}

function isAppPath(pathname) {
  const base = String(pathname || "").replace(/^\/+|\/+$/g, "").split("/")[0] || "home";
  return APP_ROUTES.has(base);
}

function migrateLegacyHash() {
  const hash = location.hash;
  let path = null;
  const week = hash.match(/^#plan-w(\d+)$/);
  if (week) path = `/plan/${week[1]}`;
  else if (hash === "#plan" || hash.startsWith("#plan")) path = "/plan";
  else if (hash.startsWith("#activities-")) path = `/activities/${hash.slice(12)}`;
  else if (hash === "#activities") path = "/activities";
  else if (hash.startsWith("#profile-")) path = `/profile/${hash.slice(9)}`;
  else if (hash === "#profile") path = "/profile";
  else if (hash === "#connections") path = "/connections";
  else if (hash === "#settings") path = "/settings";
  else if (hash === "#gear") path = "/gear";
  else if (!hash && (location.pathname === "/" || location.pathname === "/index.html" || location.pathname === "")) path = "/home";
  if (!path) return;
  history.replaceState(null, "", path + location.search);
}

function go(path, { replace = false, force = false } = {}) {
  const next = (path.startsWith("/") ? path : `/${path}`) + location.search;
  const [nextBase] = path.replace(/^\/+|\/+$/g, "").split("/");
  const sameSection = pathParts()[0] === nextBase;
  if (location.pathname + location.search === next && !location.hash) {
    if (!APP_READY && nextBase !== "setup" && nextBase !== "create-plan" && window.CURRENT_USER_ID) {
      return window.bootApp?.();
    }
    render(force);
    return;
  }
  if (replace || sameSection) history.replaceState(null, "", next);
  else history.pushState(null, "", next);
  if (!APP_READY && nextBase !== "setup" && nextBase !== "create-plan" && window.CURRENT_USER_ID) {
    return window.bootApp?.();
  }
  render(force);
}

window.go = go;
migrateLegacyHash();

function renderView(route, acts, now) {
  if (route === "admin") {
    // Access is decided server-side; renderAdmin() checks session and shows forbidden if needed.
    return typeof window.renderAdmin === "function"
      ? window.renderAdmin()
      : `<section class="hero compact"><h1>Admin</h1><p class="muted">Admin UI failed to load.</p></section>`;
  }
  if (route === "profile") return renderProfile(acts, now);
  if (route === "connections") return renderConnections();
  if (route === "settings") return renderSettings();
  if (route === "activities") return renderActivities(acts, now);
  if (route === "events") return renderPastEvents(now);
  if (route === "gear") return renderGear();
  if (route === "research") return renderResearch();
  if (!hasPlan()) {
    if (route === "plan" || route === "progress") {
      return typeof renderNoPlanPlan === "function"
        ? renderNoPlanPlan()
        : `<section class="hero"><h1>${tt("plan.noPlan")}</h1><button class="button" type="button" data-action="start-plan">${tt("home.startPlan")}</button></section>`;
    }
    return renderNoPlanHome(acts, now);
  }
  if (route === "plan") return renderPlan(acts, now);
  if (route === "progress") return renderProgress(acts, now);
  return renderHome(acts, now);
}

function render(force = false) {
  syncStandaloneClass();
  closeAccountMenu();
  closeNavMoreMenu();
  captureEventFormDraft();
  captureEventPersonalDraft();
  captureActivityLogDraft();
  if (currentRoute() === "setup") {
    const hasSetupUi = document.querySelector(".setup-form, .setup-connect-step");
    if (typeof window.renderOnboarding === "function" && !hasSetupUi) {
      window.renderOnboarding();
    }
    return;
  }
  if (currentRoute() === "create-plan") {
    // Dialog over the page that opened create — never force-paint Home (that flashed on cancel).
    document.body.classList.remove("onboarding");
    if (!APP_READY) {
      if (window.CURRENT_USER_ID && typeof window.bootApp === "function") {
        showAppLoading();
        window.bootApp();
      }
      return;
    }
    if (typeof window.ensureHomeUnderCreatePlan === "function") {
      window.ensureHomeUnderCreatePlan();
    } else {
      const app = document.getElementById("app");
      const now = today();
      const homeHtml = !hasPlan()
        ? (typeof renderNoPlanHome === "function" ? renderNoPlanHome(ACTS || [], now) : "")
        : (typeof renderHome === "function" ? renderHome(ACTS || [], now) : "");
      if (app && homeHtml) {
        app.dataset.route = "create-plan";
        app.innerHTML = homeHtml;
      }
    }
    const hasCreateUi = typeof window.hasCreatePlanUi === "function"
      ? window.hasCreatePlanUi()
      : !!document.querySelector(".setup-form[data-create-only='1'], .setup-creating, #create-plan-dialog[open]");
    if (typeof window.renderCreatePlan === "function" && !hasCreateUi) {
      window.renderCreatePlan();
    }
    return;
  }
  document.body.classList.remove("onboarding");
  if (!APP_READY) {
    if (window.CURRENT_USER_ID && typeof window.bootApp === "function") {
      showAppLoading();
      window.bootApp();
    }
    return;
  }
  const now = today();
  const route = currentRoute();
  document.querySelectorAll("nav a[data-route]").forEach((a) => {
    const active = a.dataset.route === route
      || (route === "progress" && a.dataset.route === "plan");
    a.classList.toggle("active", active);
  });
  const accountMenu = document.querySelector(".account-menu");
  if (accountMenu) {
    accountMenu.classList.toggle("active", ["profile", "connections", "settings", "admin"].includes(route));
  }
  const navMore = document.querySelector(".nav-more");
  if (navMore) {
    navMore.classList.toggle(
      "active",
      ["home", "plan", "progress", "activities", "events", "gear"].includes(route),
    );
  }
  updateNavSyncButton();
  // Pending-change nav badges temporarily hidden — revisit notification design later.
  document.querySelectorAll(".nav-badge:not(.coach-chat-badge)").forEach((badge) => {
    badge.hidden = true;
    badge.textContent = "";
  });
  const app = document.getElementById("app");
  const prevRoute = app.dataset.route;
  const sportKey = route === "profile"
    ? (typeof routeExtra === "function" ? routeExtra() : selectedYearSport())
    : route === "activities" ? `${selectedActivityYear(now)}-${selectedActivityFilter() || "all"}` : "";
  const prevSport = app.dataset.sport;
  const rebuild = force || prevRoute !== route || prevSport !== sportKey;
  const stayingOnPlan = route === "plan" && prevRoute === "plan";
  let savedScroll = null;
  if (stayingOnPlan && rebuild) {
    PLAN_OPEN_WEEKS = readOpenPlanWeeks();
    savedScroll = window.scrollY;
  }
  if (rebuild) {
    app.innerHTML = renderView(route, ACTS, now);
    restoreEventFormDraft(app);
    app.dataset.route = route;
    app.dataset.sport = sportKey;
    const curBar = app.querySelector(".chart-hover.cur, .chart .wkbar.cur, .week-vol-chart .wkbar.cur");
    const chartScroll = curBar?.closest(".chart-scroll");
    if (chartScroll && chartScroll.scrollWidth > chartScroll.clientWidth) {
      const bar = curBar.getBoundingClientRect(), box = chartScroll.getBoundingClientRect();
      chartScroll.scrollLeft += bar.left - box.left - (box.width - bar.width) / 2;
    }
  }
  if (route === "plan") {
    const focus = routePlanWeek() || PLAN_FOCUS_WEEK;
    const el = focus ? document.getElementById(`plan-w${focus}`) : null;
    if (el) {
      el.open = true;
      rememberPlanWeek(focus);
    }
    if (savedScroll != null) window.scrollTo(0, savedScroll);
    else if (el && routePlanWeek()) el.scrollIntoView({ behavior: "smooth", block: "start" });
    else if (prevRoute !== route) window.scrollTo(0, 0);
  } else if (prevRoute !== route || (route === "activities" && prevSport !== sportKey)) {
    window.scrollTo(0, 0);
    if (route === "home" && prevRoute && prevRoute !== "home" && eventFormDraft?.open) {
      document.getElementById("events")?.scrollIntoView({ block: "start" });
    }
  }
  if (route === "progress" && prevRoute !== "progress") {
    if (PROGRESS_STATUS === "running") resumeProgressJob();
    else if (!progressReportIsCurrent()) requestProgressReport();
  }
  syncCoachChatUi();
  if (typeof syncProgressWritingAnimation === "function") syncProgressWritingAnimation();
}

async function cloudRequest(method, url, body) {
  if (method && method !== "GET" && typeof window.guardViewAsWrite === "function" && window.guardViewAsWrite("cloud write")) {
    throw new Error("Read-only while viewing as another user.");
  }
  const uid = CURRENT_USER_ID;
  const ev = url.match(/^\/api\/events(?:\/([^/?]+))?$/);
  const busy = url.match(/^\/api\/busy(?:\/([^/?]+))?$/);
  const ch = url.match(/^\/api\/changes(?:\/([^/?]+))?$/);
  if (ev) {
    const id = ev[1] && decodeURIComponent(ev[1]);
    if (method === "GET") {
      const { data, error } = await sb.from("events").select("*").eq("user_id", uid).order("date");
      if (error) throw error;
      return data;
    }
    if (method === "POST") {
      const sports = window.EVENT_SPORTS || ["run", "swim", "bike", "triathlon", "duathlon", "aquathlon", "walk", "ski"];
      const kinds = window.EVENT_KINDS || ["race", "stage", "camp", "holiday"];
      let endDate = String(body.end_date || body.date || "").slice(0, 10);
      const startDate = String(body.date || "").slice(0, 10);
      if (!endDate || endDate < startDate) endDate = startDate;
      const maxEnd = (() => {
        const d = parseDate(startDate);
        if (Number.isNaN(d.getTime())) return startDate;
        d.setDate(d.getDate() + ((window.EVENT_MAX_DAYS || 21) - 1));
        return ymd(d);
      })();
      if (endDate > maxEnd) endDate = maxEnd;
      const multi = endDate > startDate;
      if (!multi) endDate = startDate;
      let legs = Array.isArray(body.legs) ? body.legs : [];
      if (typeof window.normalizeEventLegs === "function") {
        legs = window.normalizeEventLegs(startDate, endDate, legs);
      }
      const hasLegItems = legs.some((leg) => (leg.items || []).length);
      let sport = sports.includes(body.sport) ? body.sport : "run";
      let km = Number(body.km);
      let swim_m = body.swim_m ? Number(body.swim_m) : null;
      let bike_km = body.bike_km ? Number(body.bike_km) : null;
      if (hasLegItems && typeof window.summarizeEventLegs === "function") {
        const sum = window.summarizeEventLegs(legs);
        sport = sum.sport || sport;
        km = sum.km || km || 0.1;
        swim_m = sum.swim_m;
        bike_km = sum.bike_km;
      }
      if (!(km > 0)) km = 0.1;
      const kind = kinds.includes(body.kind) ? body.kind : "race";
      const row = {
        user_id: uid,
        id: `${body.date}-${String(body.name || "event").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${newId()}`,
        date: startDate,
        end_date: multi ? endDate : null,
        name: body.name,
        km,
        effort: "easy",
        note: "",
        event_note: clipText(body.event_note, 140),
        location: clipText(body.location, 80),
        race: false,
        is_public: body.is_public === "yes" || body.is_public === true,
        sport,
        kind,
        legs: hasLegItems ? legs : [],
        source_id: body.source_id || null,
        swim_m,
        bike_km,
      };
      let { data, error } = await sb.from("events").insert(row).select("*").single();
      if (error && columnMissing(error, "event_note")) {
        delete row.event_note;
        ({ data, error } = await sb.from("events").insert(row).select("*").single());
        if (!error) data.event_note_skipped = true;
      }
      if (error && columnMissing(error, "location")) {
        delete row.location;
        ({ data, error } = await sb.from("events").insert(row).select("*").single());
      }
      if (error && (columnMissing(error, "end_date") || columnMissing(error, "legs") || columnMissing(error, "kind"))) {
        delete row.end_date;
        delete row.legs;
        delete row.kind;
        ({ data, error } = await sb.from("events").insert(row).select("*").single());
      }
      if (error) throw error;
      // Only queue coach work when the event sits inside the current plan window.
      if (hasPlan() && eventOverlapsPlan(data || row)) {
        await sb.from("changes").insert({ user_id: uid, id: newId(), type: "event", summary: `New event: ${row.name}, ${row.km} km on ${row.date}`, details: row, status: "pending" });
      }
      return data;
    }
    if (method === "DELETE" && id) {
      const { data: existing, error: findErr } = await sb.from("events").select("*").eq("user_id", uid).eq("id", id).maybeSingle();
      if (findErr) throw findErr;
      if (!existing) throw new Error("Event not found");
      const { error } = await sb.from("events").delete().eq("user_id", uid).eq("id", id);
      if (error) throw error;
      if (hasPlan() && eventOverlapsPlan(existing)) {
        await sb.from("changes").insert({
          user_id: uid,
          id: newId(),
          type: "event",
          summary: `Event removed: ${existing.name} on ${existing.date}`,
          details: existing,
          status: "pending",
        });
      }
      return { ok: true };
    }
    if (method === "PATCH" && id) {
      const { data: existing, error: findErr } = await sb.from("events").select("*").eq("user_id", uid).eq("id", id).maybeSingle();
      if (findErr) throw findErr;
      if (!existing) throw new Error("Event not found");
      const patch = {};
      const sports = window.EVENT_SPORTS || ["run", "swim", "bike", "triathlon", "duathlon", "aquathlon", "walk", "ski"];
      const kinds = window.EVENT_KINDS || ["race", "stage", "camp", "holiday"];
      const fullEdit = body.date != null || body.sport != null || body.kind != null
        || body.end_date != null || body.legs != null || body.location != null
        || body.is_public != null;
      const editingPublic = fullEdit || body.name != null || body.km != null || body.event_note != null;
      if (editingPublic) {
        if (existing.source_id) throw new Error("You can only edit events you created.");
        if (body.name != null || body.km != null || fullEdit) {
          const name = String(body.name != null ? body.name : existing.name || "").trim();
          let km = Number(body.km != null ? body.km : existing.km);
          if (!name) throw new Error("Name is required");
          if (!(km > 0 && km < 5000)) throw new Error("Distance must be a positive number");
          patch.name = name;
          patch.km = km;
        }
        if (body.event_note != null) patch.event_note = clipText(body.event_note, 140);
        if (body.location != null) patch.location = clipText(body.location, 80);
        if (body.is_public != null) patch.is_public = body.is_public === "yes" || body.is_public === true;
        if (body.date != null) patch.date = String(body.date).slice(0, 10);
        if (body.sport != null) patch.sport = sports.includes(body.sport) ? body.sport : (existing.sport || "run");
        if (body.kind != null) patch.kind = kinds.includes(body.kind) ? body.kind : (existing.kind || "race");
        if (body.swim_m != null) patch.swim_m = body.swim_m ? Number(body.swim_m) : null;
        if (body.bike_km != null) patch.bike_km = body.bike_km ? Number(body.bike_km) : null;
        if (body.end_date != null || body.legs != null || body.date != null) {
          const startDate = String(patch.date || existing.date || "").slice(0, 10);
          let endDate = String(body.end_date != null ? body.end_date : (existing.end_date || startDate)).slice(0, 10);
          if (!endDate || endDate < startDate) endDate = startDate;
          const multi = endDate > startDate;
          if (!multi) endDate = startDate;
          let legs = Array.isArray(body.legs) ? body.legs : (existing.legs || []);
          if (typeof window.normalizeEventLegs === "function") {
            legs = window.normalizeEventLegs(startDate, endDate, legs);
          }
          const hasLegItems = legs.some((leg) => (leg.items || []).length);
          if (hasLegItems && typeof window.summarizeEventLegs === "function") {
            const sum = window.summarizeEventLegs(legs);
            if (sum.sport) patch.sport = sum.sport;
            if (sum.km) patch.km = sum.km;
            patch.swim_m = sum.swim_m;
            patch.bike_km = sum.bike_km;
          }
          patch.end_date = multi ? endDate : null;
          patch.legs = hasLegItems ? legs : [];
          if (!(Number(patch.km) > 0)) patch.km = Number(existing.km) || 0.1;
        }
      }
      if (body.effort != null) {
        const effort = String(body.effort);
        if (!["easy", "race", "other"].includes(effort)) throw new Error("Pick easy, race pace, or something else.");
        patch.effort = effort;
      }
      if (body.note != null) patch.note = clipText(body.note, 140);
      if (!Object.keys(patch).length) throw new Error("Nothing to update");
      let { data, error } = await sb.from("events").update(patch).eq("user_id", uid).eq("id", id).select("*").single();
      if (error && patch.event_note != null && columnMissing(error, "event_note")) {
        delete patch.event_note;
        ({ data, error } = await sb.from("events").update(patch).eq("user_id", uid).eq("id", id).select("*").single());
        if (!error) data.event_note_skipped = true;
      }
      if (error && (columnMissing(error, "end_date") || columnMissing(error, "legs") || columnMissing(error, "kind"))) {
        delete patch.end_date;
        delete patch.legs;
        delete patch.kind;
        ({ data, error } = await sb.from("events").update(patch).eq("user_id", uid).eq("id", id).select("*").single());
      }
      if (error && columnMissing(error, "location")) {
        delete patch.location;
        ({ data, error } = await sb.from("events").update(patch).eq("user_id", uid).eq("id", id).select("*").single());
      }
      if (error) throw error;
      if (patch.name && isGoalRace(existing) && window.CURRENT_PLAN) {
        const planId = window.CURRENT_PLAN.id;
        let planUpd = sb.from("plans").update({
          event_name: patch.name,
          run_km: existing.sport === "run" || existing.sport === "triathlon" ? patch.km : window.CURRENT_PLAN.run_km,
        });
        planUpd = planId ? planUpd.eq("id", planId) : planUpd.eq("user_id", uid).eq("active", true);
        await planUpd;
        window.CURRENT_PLAN.event_name = patch.name;
        if (existing.sport === "run" || existing.sport === "triathlon") window.CURRENT_PLAN.run_km = patch.km;
      }
      const effortChanged = patch.effort && patch.effort !== existing.effort;
      const noteChanged = patch.note != null && patch.note !== (existing.note || "");
      if (hasPlan() && (effortChanged || noteChanged)) {
        const label = effortLabel(patch.effort || existing.effort);
        const note = patch.note != null ? patch.note : (existing.note || "");
        await sb.from("changes").insert({
          user_id: uid,
          id: newId(),
          type: "event",
          summary: `Your effort for ${existing.name}: ${label}${note ? ` — ${note}` : ""}`,
          details: { id, effort: patch.effort || existing.effort, note },
          status: "pending",
        });
      }
      return data;
    }
  }
  if (busy) {
    const date = busy[1];
    if (method === "GET") return loadBusy();
    if (method === "POST") {
      const row = { user_id: uid, date: body.date, reason: String(body.reason || "").slice(0, 140), session: String(body.session || "").slice(0, 140) };
      const { error } = await sb.from("busy_days").upsert(row);
      if (error) throw error;
      await sb.from("changes").insert({ user_id: uid, id: newId(), type: "busy", summary: `Busy on ${row.date}${row.reason ? ` (${row.reason})` : ""}`, details: row, status: "pending" });
      return row;
    }
    if (method === "DELETE" && date) {
      const { error } = await sb.from("busy_days").delete().eq("user_id", uid).eq("date", date);
      if (error) throw error;
      return { ok: true };
    }
  }
  if (ch) {
    const id = ch[1] && decodeURIComponent(ch[1]);
    if (method === "GET") return loadChanges();
    if (method === "POST") {
      const text = String(body.text || "").trim();
      if (!text) throw new Error("Write a note first");
      const { error } = await sb.from("changes").insert({ user_id: uid, id: newId(), type: "note", summary: text, details: {}, status: "pending" });
      if (error) throw error;
      return { ok: true };
    }
    if (method === "DELETE" && id) {
      const { error } = await sb.from("changes").delete().eq("user_id", uid).eq("id", id);
      if (error) throw error;
      return { ok: true };
    }
  }
  const gear = url.match(/^\/api\/gear(?:\/([^/?]+))?$/);
  if (gear) {
    const id = gear[1] && decodeURIComponent(gear[1]);
    if (method === "GET") return loadGear();
    if (method === "POST" && !id) {
      const type = GEAR_KINDS[body.type] ? body.type : null;
      const name = String(body.name || "").trim().slice(0, 80);
      const note = String(body.note || "").trim().slice(0, 140);
      if (!type) throw new Error("Pick a gear type");
      if (!name) throw new Error("Name is required");
      let weightKg = null;
      if (gearHasWeight(type) && body.weightKg != null && body.weightKg !== "") {
        weightKg = Number(body.weightKg);
        if (!(weightKg > 0)) throw new Error(`Enter a valid weight in ${weightUnit()}, or leave it blank.`);
      }
      let shoeKind = null;
      let maxKm = null;
      let notifyWear = false;
      if (type === "shoes") {
        shoeKind = SHOE_KINDS[body.shoeKind] ? body.shoeKind : "daily";
        maxKm = body.maxKm != null ? Number(body.maxKm) : shoeMaxKmDefault(shoeKind);
        if (!(maxKm > 0)) throw new Error(`Enter a lifespan target in ${distUnit()}.`);
        notifyWear = !!body.notifyWear;
      }
      const { data, error } = await sb.from("gear").insert({
        id: newId(),
        user_id: uid,
        type,
        name,
        note,
        retired: false,
        weight_kg: weightKg,
        shoe_kind: shoeKind,
        max_km: maxKm,
        notify_wear: notifyWear,
      }).select("*").single();
      if (error) throw error;
      return mapGearRow(data);
    }
    if (method === "POST" && id) {
      const patch = {};
      const existing = GEAR.items.find((g) => g.id === id);
      if (typeof body.retired === "boolean") patch.retired = body.retired;
      const name = String(body.name || "").trim().slice(0, 80);
      if (name) patch.name = name;
      if (body.note != null) patch.note = String(body.note).trim().slice(0, 140);
      if (body.weightKg !== undefined) {
        if (existing && gearHasWeight(existing.type)) {
          if (body.weightKg == null || body.weightKg === "") {
            patch.weight_kg = null;
          } else {
            const weightKg = Number(body.weightKg);
            if (!(weightKg > 0)) throw new Error(`Enter a valid weight in ${weightUnit()}, or leave it blank.`);
            patch.weight_kg = weightKg;
          }
        }
      }
      if (existing?.type === "shoes") {
        if (body.shoeKind !== undefined) {
          patch.shoe_kind = SHOE_KINDS[body.shoeKind] ? body.shoeKind : "daily";
        }
        if (body.maxKm !== undefined) {
          const maxKm = Number(body.maxKm);
          if (!(maxKm > 0)) throw new Error(`Enter a lifespan target in ${distUnit()}.`);
          patch.max_km = maxKm;
        }
        if (body.notifyWear !== undefined) patch.notify_wear = !!body.notifyWear;
      }
      if (!Object.keys(patch).length) throw new Error("Nothing to update");
      const { data, error } = await sb.from("gear").update(patch).eq("user_id", uid).eq("id", id).select("*").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Gear not found");
      return mapGearRow(data);
    }
    if (method === "DELETE" && id) {
      const { error: assignErr } = await sb.from("activity_gear").delete().eq("user_id", uid).eq("gear_id", id);
      if (assignErr) throw assignErr;
      const { data, error } = await sb.from("gear").delete().eq("user_id", uid).eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Gear not found");
      return { ok: true };
    }
  }
  if (url.match(/^\/api\/activity-gear$/)) {
    if (method !== "POST") throw new Error("Method not allowed");
    const activity = String(body.activity || "").trim();
    if (!activity) throw new Error("Activity is required");
    const gearId = body.gearId ? String(body.gearId) : "";
    if (!gearId) {
      const { error } = await sb.from("activity_gear").delete().eq("user_id", uid).eq("activity", activity);
      if (error) throw error;
      return { ok: true, gearId: null };
    }
    const { data: owned, error: findErr } = await sb.from("gear").select("id").eq("user_id", uid).eq("id", gearId).maybeSingle();
    if (findErr) throw findErr;
    if (!owned) throw new Error("Gear not found");
    const { error } = await sb.from("activity_gear").upsert({ user_id: uid, activity, gear_id: gearId });
    if (error) throw error;
    return { ok: true, gearId };
  }
  if (url.match(/^\/api\/activity-types$/)) {
    if (method === "GET") {
      const { data, error } = await sb.from("activity_types")
        .select("slug,name,family,metrics,user_id")
        .order("name");
      if (error) throw error;
      return { types: data || [] };
    }
    if (method === "POST") {
      const name = String(body.name || "").trim();
      if (!(name.length >= 2 && name.length <= 80)) throw new Error("Type name should be 2–80 characters");
      const familyRaw = String(body.family || "other");
      const family = (typeof window.ACTIVITY_FAMILIES !== "undefined" && window.ACTIVITY_FAMILIES.includes(familyRaw))
        ? familyRaw
        : (typeof window.inferActivityFamily === "function" ? window.inferActivityFamily(name) : "other");
      const metrics = body.metrics
        || (typeof window.metricsForFamily === "function" ? window.metricsForFamily(family) : "duration");
      let slug = String(body.slug || "").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "");
      if (!slug) slug = name.toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "") || "custom";
      // Ensure unique slug for this user
      const base = slug;
      let n = 0;
      while (true) {
        const trySlug = n === 0 ? base : `${base}_${n}`;
        const { data: existing } = await sb.from("activity_types").select("slug").eq("slug", trySlug).maybeSingle();
        if (!existing) {
          slug = trySlug;
          break;
        }
        n += 1;
        if (n > 20) throw new Error("Could not create a unique type slug");
      }
      const row = {
        slug,
        name,
        family,
        metrics,
        user_id: uid,
      };
      const { data, error } = await sb.from("activity_types").insert(row).select("slug,name,family,metrics,user_id").maybeSingle();
      if (error) throw error;
      if (typeof window.rememberActivityType === "function") window.rememberActivityType(data || row);
      return data || row;
    }
    throw new Error("Method not allowed");
  }
  if (url.match(/^\/api\/activities$/)) {
    if (method === "POST") {
      const ds = String(body.date || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) throw new Error("Pick a valid date");
      if (parseDate(ds) > today()) throw new Error("You can only log today or an older day");

      let typeSlug = String(body.type || "").trim();
      if (typeSlug === "__new__" || body.newTypeName) {
        const name = String(body.newTypeName || body.typeName || "").trim();
        if (!(name.length >= 2 && name.length <= 80)) throw new Error("Type name should be 2–80 characters");
        const familyRaw = String(body.family || "other");
        const family = (window.ACTIVITY_FAMILIES || []).includes(familyRaw)
          ? familyRaw
          : (typeof window.inferActivityFamily === "function" ? window.inferActivityFamily(name) : "other");
        const metrics = typeof window.metricsForFamily === "function" ? window.metricsForFamily(family) : "duration";
        let slug = name.toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "") || "custom";
        const base = slug;
        for (let n = 0; n <= 20; n += 1) {
          const trySlug = n === 0 ? base : `${base}_${n}`;
          const { data: existing } = await sb.from("activity_types").select("slug").eq("slug", trySlug).maybeSingle();
          if (!existing) { slug = trySlug; break; }
          if (n === 20) throw new Error("Could not create a unique type slug");
        }
        const created = { slug, name, family, metrics, user_id: uid };
        const { data: saved, error: typeErr } = await sb.from("activity_types").insert(created)
          .select("slug,name,family,metrics,user_id").maybeSingle();
        if (typeErr) throw typeErr;
        if (typeof window.rememberActivityType === "function") window.rememberActivityType(saved || created);
        typeSlug = (saved || created).slug;
      }
      const spec = resolveLogSpec(typeSlug);
      if (!spec?.slug) throw new Error("Choose an activity type");
      const cat = spec.family;
      const durationOnly = spec.metrics === "duration" || spec.unitKey === "none";
      let dist = body.distance === "" || body.distance == null ? null : Number(body.distance);
      if (!durationOnly) {
        if (cat === "swim") {
          if (!(dist >= 25 && dist <= 20000)) throw new Error("Swim distance should be metres, between 25 and 20,000");
        } else if (!(dist > 0 && dist < 400)) {
          throw new Error("Distance should be a positive number");
        }
      } else {
        dist = dist != null && Number.isFinite(dist) && dist > 0 ? dist : null;
      }
      let hr = null;
      if (body.hr !== "" && body.hr != null) {
        hr = parseInt(body.hr, 10);
        if (!(hr >= 40 && hr <= 220)) throw new Error("Average heart rate should be between 40 and 220");
      }
      const duration = parseDurationInput(body.duration);
      if (durationOnly && !(duration.sec > 0)) throw new Error("Enter a session time");
      const pace = computeAvgPace(cat, dist, duration.sec);
      const sourceRaw = String(body.source || "manual").toLowerCase();
      const source = sourceRaw === "phone-gps" || sourceRaw === "phone-session" ? sourceRaw : "manual";
      let started = uniqueStartedAt(ds);
      const wantStarted = String(body.startedAt || "").trim();
      if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(wantStarted) && wantStarted.startsWith(ds)) {
        const taken = new Set(ACTS.map((a) => a.datetime));
        started = wantStarted;
        while (taken.has(started)) {
          const [date, time] = started.split(" ");
          const [h, m, s] = time.split(":").map(Number);
          const next = parseDate(date);
          next.setHours(h, m, s + 1);
          started = `${ymd(next)} ${pad(next.getHours())}:${pad(next.getMinutes())}:${pad(next.getSeconds())}`;
        }
      }
      const plan = planFor(ds);
      const provisional = {
        datetime: started,
        date: ds,
        cat,
        dist,
        title: spec.title,
      };
      const bodyTitle = String(body.title || "").trim();
      const title = bodyTitle
        || (plan && scoreActivityAgainstPlan(provisional, plan) ? plan.label : spec.title);
      const distText = dist == null
        ? ""
        : (cat === "swim" ? String(Math.round(dist)) : String(Math.round(dist * 100) / 100));
      const track = Array.isArray(body.track)
        ? body.track.slice(0, 600).map((p) => ({
          lat: Number(p.lat),
          lng: Number(p.lng),
          t: Number(p.t) || undefined,
          acc: p.acc != null ? Number(p.acc) : undefined,
        })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
        : null;
      const row = {
        user_id: uid,
        activity_type: spec.slug,
        started_at: started,
        title,
        distance: dist,
        duration: duration.text,
        avg_hr: hr,
        max_hr: null,
        avg_pace: pace,
        raw: {
          "Activity Type": spec.type || spec.title,
          Date: started,
          Title: title,
          Distance: distText,
          Time: duration.text || "",
          "Avg HR": hr != null ? String(hr) : "",
          "Max HR": "",
          "Avg Pace": pace || "",
          Source: source,
          typeSlug: spec.slug,
          typeFamily: cat,
          ...(track && track.length ? { track } : {}),
        },
      };
      const { error } = await sb.from("activities").insert(row);
      if (error) throw error;
      return row;
    }
    if (method === "DELETE") {
      const activityType = String(body.activityType || "").trim();
      const startedAt = String(body.startedAt || "").trim();
      if (!activityType || !startedAt) throw new Error("Activity is required");
      const { error } = await sb.from("activities").delete()
        .eq("user_id", uid)
        .eq("activity_type", activityType)
        .eq("started_at", startedAt);
      if (error) throw error;
      await sb.from("activity_gear").delete().eq("user_id", uid).eq("activity", startedAt);
      return { ok: true };
    }
  }
  throw new Error("Unknown request");
}

async function apiRequest(method, url, body) {
  return cloudRequest(method, url, body);
}

async function clearBusyCoveredByEvents(events = EVENTS) {
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) return false;
  if (!CURRENT_USER_ID) return false;
  const covered = new Set();
  (events || []).forEach((ev) => {
    if (!ev?.date) return;
    const start = String(ev.date).slice(0, 10);
    const end = typeof window.eventEndYmd === "function" ? window.eventEndYmd(ev) : start;
    let cur = parseDate(start);
    const last = parseDate(end);
    if (Number.isNaN(cur.getTime()) || Number.isNaN(last.getTime())) return;
    while (cur <= last) {
      covered.add(ymd(cur));
      cur = addDays(cur, 1);
    }
  });
  if (!covered.size) return false;
  const stale = Object.keys(BUSY || {}).filter((ds) => covered.has(ds));
  if (!stale.length) return false;
  await Promise.all(stale.map((ds) => sb.from("busy_days").delete().eq("user_id", CURRENT_USER_ID).eq("date", ds)));
  stale.forEach((ds) => { delete BUSY[ds]; });
  return true;
}

async function syncPlanWithAgendaEvents(events = EVENTS) {
  // View-as must show the stored plan as-is — never rewrite another user's weeks.
  if (typeof window.isViewingAsUser === "function" && window.isViewingAsUser()) return false;
  if (!CURRENT_USER_ID || !hasPlan() || !Array.isArray(window.WEEKS) || !window.WEEKS.length) return false;
  if (typeof window.applyAgendaEventToWeeks !== "function") return false;
  const planStart = PLAN_START || window.CURRENT_PLAN?.start_date;
  const goalDate = MARATHON_DATE || window.CURRENT_PLAN?.event_date;
  if (!planStart) return false;
  let weeks = typeof window.clonePlanWeeks === "function"
    ? window.clonePlanWeeks(window.WEEKS)
    : window.WEEKS.map((w) => ({ ...w, days: (w.days || []).map((d) => (Array.isArray(d) ? d.slice() : d)) }));
  let changed = false;
  const agenda = (events || [])
    .filter((ev) => ev && ev.date && ev.name && !isGoalRace(ev))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  agenda.forEach((ev) => {
    const multi = !!(ev.end_date && ev.end_date > ev.date)
      || (Array.isArray(ev.legs) && ev.legs.length > 1)
      || (typeof window.eventIsSoftKind === "function" && window.eventIsSoftKind(ev.kind));
    const hardRace = !!ev.race || Number(ev.km) >= 8;
    // Soft multi-day / stage events always weave; single-day fillers need meaningful load or race flag.
    if (!multi && !hardRace) return;
    const result = window.applyAgendaEventToWeeks(weeks, planStart, ev, { goalDate });
    weeks = result.weeks;
    if (result.changed) changed = true;
  });
  try {
    if (await clearBusyCoveredByEvents(agenda)) changed = true;
  } catch (err) {
    console.warn("Could not clear busy days under agenda events", err);
  }
  if (!changed) return false;
  if (JSON.stringify(weeks) === JSON.stringify(window.WEEKS)) return true;
  const planId = window.CURRENT_PLAN?.id;
  let planUpd = sb.from("plans").update({ weeks });
  planUpd = planId ? planUpd.eq("id", planId) : planUpd.eq("user_id", CURRENT_USER_ID).eq("active", true);
  const { error } = await planUpd;
  if (error) throw error;
  window.WEEKS = weeks;
  if (window.CURRENT_PLAN) window.CURRENT_PLAN.weeks = weeks;
  return true;
}
window.syncPlanWithAgendaEvents = syncPlanWithAgendaEvents;

async function refreshEvents() {
  if (hasPlan()) {
    [EVENTS, CHANGES] = await Promise.all([loadEvents(), loadChanges()]);
    try {
      await syncPlanWithAgendaEvents(EVENTS);
    } catch (err) {
      console.warn("Could not weave agenda events into plan", err);
    }
  } else {
    EVENTS = await loadEvents();
  }
  render(true);
}

document.addEventListener("pointerdown", (e) => {
  if (!eventSwipeEnabled()) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  const front = e.target.closest?.(".ev-front");
  if (!front) return;
  if (e.target.closest?.("[data-action=edit-event], [data-action=delete-event], [data-action=event-ics]")) return;
  const li = front.closest(".event-item");
  if (!li) return;
  closeAllEventSwipes(li);
  const open = li.classList.contains("is-swiped");
  evSwipeDrag = {
    li,
    front,
    id: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    startTx: open ? -EV_SWIPE_W : 0,
    axis: null,
    moved: false,
  };
  front.style.transition = "none";
  try { front.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});

document.addEventListener("pointermove", (e) => {
  if (!evSwipeDrag || e.pointerId !== evSwipeDrag.id) return;
  const dx = e.clientX - evSwipeDrag.startX;
  const dy = e.clientY - evSwipeDrag.startY;
  if (!evSwipeDrag.axis) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    evSwipeDrag.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? "x" : "y";
    if (evSwipeDrag.axis === "y") {
      try { evSwipeDrag.front.releasePointerCapture?.(evSwipeDrag.id); } catch { /* ignore */ }
      evSwipeDrag.front.style.transition = "";
      evSwipeDrag = null;
      return;
    }
  }
  if (evSwipeDrag.axis !== "x") return;
  if (e.cancelable) e.preventDefault();
  evSwipeDrag.moved = true;
  const x = Math.min(0, Math.max(-EV_SWIPE_W, evSwipeDrag.startTx + dx));
  evSwipeDrag.front.style.transform = `translateX(${x}px)`;
}, { passive: false });

document.addEventListener("pointerup", endEventSwipeDrag);
document.addEventListener("pointercancel", endEventSwipeDrag);

document.addEventListener("touchstart", (e) => {
  if (!ptrEnabled() || ptrDrag) return;
  if (e.touches.length !== 1) return;
  if (window.scrollY > 1) return;
  const t = e.target;
  if (t?.closest?.("input, textarea, select, [contenteditable=true], .coach-chat-sheet, .account-menu-panel, .nav-more-panel, #recap-overlay")) return;
  const touch = e.touches[0];
  ptrDrag = {
    id: touch.identifier,
    startY: touch.clientY,
    startX: touch.clientX,
    dy: 0,
    pulling: false,
    refreshing: false,
  };
}, { passive: true });

document.addEventListener("touchmove", (e) => {
  if (!ptrDrag || ptrDrag.refreshing) return;
  const touch = [...e.touches].find((t) => t.identifier === ptrDrag.id);
  if (!touch) return;
  const dy = touch.clientY - ptrDrag.startY;
  const dx = touch.clientX - ptrDrag.startX;
  if (!ptrDrag.pulling) {
    if (dy < 10) return;
    if (Math.abs(dx) > Math.abs(dy) * 0.85) {
      ptrDrag = null;
      return;
    }
    if (window.scrollY > 1) {
      ptrDrag = null;
      return;
    }
    ptrDrag.pulling = true;
  }
  if (dy <= 0) {
    ptrDrag.dy = 0;
    setPtrProgress(0);
    return;
  }
  if (e.cancelable) e.preventDefault();
  ptrDrag.dy = dy;
  setPtrProgress(dy);
}, { passive: false });

document.addEventListener("touchend", (e) => {
  if (!ptrDrag || ptrDrag.refreshing) return;
  const ended = [...e.changedTouches].some((t) => t.identifier === ptrDrag.id);
  if (!ended) return;
  const shouldRefresh = ptrDrag.pulling && ptrDrag.dy >= PTR_THRESHOLD;
  if (!shouldRefresh) {
    ptrDrag = null;
    resetPtrIndicator();
    return;
  }
  ptrDrag.refreshing = true;
  finishPtrRefresh();
}, { passive: true });

document.addEventListener("touchcancel", () => {
  if (!ptrDrag || ptrDrag.refreshing) return;
  ptrDrag = null;
  resetPtrIndicator();
}, { passive: true });

document.addEventListener("click", async (e) => {
  if (!e.target.closest?.(".event-item") && !evSwipeDrag) closeAllEventSwipes();
  const dialog = document.getElementById("day-dialog");
  if (e.target === dialog) return dialog.close();
  const unitsBtn = e.target.closest("button[data-units]");
  if (unitsBtn) {
    const form = unitsBtn.closest("form");
    const value = unitsBtn.dataset.units;
    if (form && (value === "metric" || value === "imperial")) {
      const hidden = form.querySelector("[name=units]");
      if (hidden) hidden.value = value;
      form.querySelectorAll("[data-units]").forEach((b) => {
        b.classList.toggle("is-on", b.dataset.units === value);
      });
    }
    return;
  }
  const themeBtn = e.target.closest("button[data-theme-pref]");
  if (themeBtn) {
    const pref = themeBtn.dataset.themePref || "system";
    if (typeof window.setThemePreference === "function") window.setThemePreference(pref);
    const form = themeBtn.closest(".settings-form");
    if (form?.theme) form.theme.value = pref;
    form?.querySelectorAll?.("[data-theme-pref]")?.forEach?.((b) => {
      const on = b.dataset.themePref === pref;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    const note = form?.querySelector(".form-note");
    if (note) note.textContent = tt("settings.themeHelp");
    return;
  }
  const langBtn = e.target.closest("button[data-lang]");
  if (langBtn) {
    const value = langBtn.dataset.lang;
    if (value === "en" || value === "nl") {
      const scope = langBtn.closest("form") || langBtn.closest(".auth-lang-switch") || document;
      const hidden = scope.querySelector?.("[name=language]");
      if (hidden) hidden.value = value;
      scope.querySelectorAll?.("[data-lang]")?.forEach?.((b) => {
        b.classList.toggle("is-on", b.dataset.lang === value);
        b.setAttribute?.("aria-pressed", b.dataset.lang === value ? "true" : "false");
      });
      if (!langBtn.closest(".settings-form") && typeof window.setLanguage === "function") {
        window.setLanguage(value, { persist: true });
        const authForm = document.querySelector(".auth-form");
        if (authForm) {
          const mode = authForm.dataset.mode || "signin";
          const email = authForm.email?.value || "";
          const awaitConfirm = authForm.dataset.awaitConfirm === "1";
          const note = awaitConfirm
            ? (typeof window.t === "function" ? window.t("auth.accountCreated") : "")
            : (authForm.querySelector(".form-note")?.textContent || "");
          if (mode === "recovery") renderPasswordReset(email);
          else {
            renderLogin(note, {
              mode: mode === "forgot" || mode === "signup" ? mode : "signin",
              email,
              awaitConfirm,
              tone: note ? "ok" : undefined,
            });
          }
        }
      }
    }
    return;
  }
  const accountTrigger = e.target.closest("[data-action=account-menu]");
  if (accountTrigger) {
    e.preventDefault();
    toggleAccountMenu();
    return;
  }
  const navMoreTrigger = e.target.closest("[data-action=nav-more]");
  if (navMoreTrigger) {
    e.preventDefault();
    toggleNavMoreMenu();
    return;
  }
  if (!e.target.closest(".account-menu")) closeAccountMenu();
  if (!e.target.closest(".nav-more")) closeNavMoreMenu();
  const link = e.target.closest("a[href]");
  if (link && !link.target && !link.hasAttribute("download") && e.button === 0
      && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
      && !(link.getAttribute("href") || "").startsWith("#")) {
    const url = new URL(link.getAttribute("href"), location.origin);
    if (url.origin === location.origin && isAppPath(url.pathname)) {
      e.preventDefault();
      closeAccountMenu();
      closeNavMoreMenu();
      const dest = url.pathname.replace(/\/+$/, "") || "/home";
      const onSetupFlow = document.body.classList.contains("onboarding")
        || currentRoute() === "setup"
        || currentRoute() === "create-plan";
      if (onSetupFlow && dest !== "/setup" && dest !== "/create-plan") {
        if (dest === "/home" && typeof window.leaveSetupToHome === "function") {
          await window.leaveSetupToHome();
        } else if (typeof window.saveSetupDraftNow === "function") {
          window.saveSetupDraftNow();
        }
        return;
      }
      if (url.pathname === "/gear" || url.pathname.startsWith("/gear/")) dialog?.close();
      go(url.pathname, { force: dest === "/home" });
      return;
    }
  }
  const actMonthLink = e.target.closest('a[href^="#act-"]');
  if (actMonthLink) {
    const id = (actMonthLink.getAttribute("href") || "").slice(1);
    const monthEl = id ? document.getElementById(id) : null;
    if (monthEl?.matches?.("details.act-month")) monthEl.open = true;
  }
  const weekSummary = e.target.closest("details.week > summary");
  if (weekSummary && !e.target.closest(".day.clickable")) {
    const weekEl = weekSummary.parentElement;
    const wk = Number((weekEl.id.match(/^plan-w(\d+)$/) || [])[1]);
    if (wk) {
      const opening = !weekEl.open;
      rememberPlanWeek(wk, opening);
      syncPlanWeekPath(opening ? wk : PLAN_FOCUS_WEEK);
    }
  }
  const eventPublicBtn = e.target.closest("[data-event-public]");
  if (eventPublicBtn) {
    const form = eventPublicBtn.closest(".event-form");
    if (form) setAgendaPublic(form, eventPublicBtn.dataset.eventPublic);
    return;
  }
  const eventMultiBtn = e.target.closest("[data-event-multi]");
  if (eventMultiBtn) {
    const form = eventMultiBtn.closest(".event-form, .setup-form");
    if (form && !form.classList.contains("from-public") && !form.dataset.pickedEvent) {
      e.preventDefault();
      const multi = eventMultiBtn.dataset.eventMulti === "yes";
      syncEventDurationUi(form, multi);
      if (form.classList.contains("event-form")) {
        if (multi) rebuildEventLegsEditor(form);
        else paintAgendaSingleDistance(form, { keepPreset: true });
        rememberEventForm(form);
      } else {
        rebuildEventLegsEditor(form);
      }
    }
    return;
  }
  const btn = e.target.closest("[data-action]");
  if (!btn) {
    const day = e.target.closest(".day.clickable");
    if (day && !dialog.contains(day)) openDay(day.dataset.date);
    return;
  }
  // Setup-form strength mode / gear actions are handled in plan.js.
  if (btn.closest(".setup-form") && String(btn.dataset.action || "").startsWith("setup-")) return;
  if (
    typeof window.handleRecapAction === "function" &&
    window.handleRecapAction(btn.dataset.action, btn, e)
  ) {
    return;
  }
  if (btn.dataset.action === "close-dialog") dialog.close();
  if (btn.dataset.action === "open-day") {
    e.preventDefault();
    const item = btn.closest(".event-item");
    if (item?.dataset.swipeSuppressClick === "1") return;
    if (item?.classList.contains("is-swiped")) {
      closeAllEventSwipes();
      return;
    }
    openDay(btn.dataset.date);
    return;
  }
  if (btn.dataset.action === "nav-sync") {
    await runNavSync();
    return;
  }
  if (btn.dataset.action === "garmin-sync") {
    if (!GARMIN.connected) {
      toast("Connect Garmin first on the Connections page.");
      go("/connections");
      return;
    }
    setSyncButtonsDisabled(true);
    try {
      const message = await performGarminSync();
      render(true);
      toast(message);
    } catch (err) {
      GARMIN.lastError = err.message;
      render(true);
      toast(err.message || "Garmin sync failed.", true);
    } finally {
      setSyncButtonsDisabled(false);
    }
    return;
  }
  if (btn.dataset.action === "garmin-disconnect") {
    if (!confirm("Disconnect Garmin? Your imported activities stay; you can reconnect with a new key anytime.")) return;
    btn.disabled = true;
    try {
      await invokeGarmin({ action: "disconnect" });
      GARMIN = { connected: false, lastSyncAt: null, lastSyncStatus: null, lastError: null, loaded: true };
      render(true);
      toast("Garmin disconnected.");
    } catch (err) {
      toast(err.message || "Could not disconnect Garmin.", true);
    } finally {
      btn.disabled = false;
    }
    return;
  }
  if (btn.dataset.action === "strava-sync") {
    if (!STRAVA.connected) {
      toast("Connect Strava first on the Connections page.");
      go("/connections");
      return;
    }
    setSyncButtonsDisabled(true);
    try {
      const message = await performStravaSync();
      render(true);
      toast(message);
    } catch (err) {
      STRAVA.lastError = err.message;
      render(true);
      toast(err.message || "Strava sync failed.", true);
    } finally {
      setSyncButtonsDisabled(false);
    }
    return;
  }
  if (btn.dataset.action === "strava-disconnect") {
    if (!confirm("Disconnect Strava? Activities imported from Strava will be removed from this app. You can connect again later.")) return;
    btn.disabled = true;
    try {
      await invokeStrava({ action: "disconnect" });
      STRAVA = { connected: false, shareWithCoach: false, lastSyncAt: null, lastSyncStatus: null, lastError: null, needsReconnectForZones: false, loaded: true };
      ACTS = await loadActivities();
      render(true);
      toast("Strava disconnected. Imported activities were removed.");
    } catch (err) {
      toast(err.message || "Could not disconnect Strava.", true);
    } finally {
      btn.disabled = false;
    }
    return;
  }
  if (btn.dataset.action === "predict-mode") {
    PREDICT_MODE = btn.dataset.mode === "pace" ? "pace" : "time";
    render(true);
    return;
  }
  if (btn.dataset.action === "refresh-progress") {
    if (currentRoute() !== "progress") go("/progress");
    requestProgressReport({ manual: true });
    return;
  }
  if (btn.dataset.action === "request-feedback") {
    requestWeekFeedback();
    return;
  }
  if (btn.dataset.action === "toggle-recovery") {
    if (typeof toggleRecoveryPanel === "function") toggleRecoveryPanel();
    return;
  }
  if (btn.dataset.action === "home-zone") {
    if (typeof setHomeZone === "function") setHomeZone(btn.dataset.zone);
    if (btn.dataset.zone === "today") HOME_WEEK = null;
    render(true);
    return;
  }
  if (btn.dataset.action === "home-week-prev" || btn.dataset.action === "home-week-next" || btn.dataset.action === "home-week-today") {
    if (!hasPlan()) return;
    const calendarWk = calendarPlanWeek(today());
    const cur = homeViewWeek(today());
    if (btn.dataset.action === "home-week-today") HOME_WEEK = null;
    else if (btn.dataset.action === "home-week-prev") HOME_WEEK = Math.max(1, cur - 1);
    else HOME_WEEK = Math.min(WEEKS.length, cur + 1);
    if (HOME_WEEK === calendarWk) HOME_WEEK = null;
    if (typeof setHomeZone === "function") setHomeZone("week");
    render(true);
    return;
  }
  if (btn.dataset.action === "dismiss-install") {
    dismissInstallHint();
    render(true);
    return;
  }
  if (btn.dataset.action === "install-app") {
    if (!DEFERRED_INSTALL_PROMPT) {
      toast(tt("install.unavailable"), true);
      return;
    }
    try {
      DEFERRED_INSTALL_PROMPT.prompt();
      const choice = await DEFERRED_INSTALL_PROMPT.userChoice;
      DEFERRED_INSTALL_PROMPT = null;
      if (choice?.outcome === "accepted") dismissInstallHint();
      syncStandaloneClass();
      render(true);
    } catch (err) {
      toast(err.message || tt("install.unavailable"), true);
    }
    return;
  }
  if (btn.dataset.action === "start-plan") {
    if (typeof window.stashCreatePlanReturn === "function") window.stashCreatePlanReturn();
    if (window.CURRENT_PLAN) {
      const ok = await confirmApp({
        title: tt("plan.remove"),
        message: tt("events.replacePlanConfirm", { current: eventLabel() }),
        confirmLabel: tt("events.createPlanForEvent"),
        danger: true,
      });
      if (!ok) return;
      // Keep the old plan until create succeeds — cancel must not wipe it.
      // saveGeneratedPlan deactivates the previous active plan on save.
    }
    if (typeof window.renderCreatePlan === "function") window.renderCreatePlan();
    else go("/create-plan");
    return;
  }
  if (btn.dataset.action === "remove-plan") {
    if (!window.CURRENT_PLAN) return;
    const name = eventLabel();
    const linkedName = window.CURRENT_PLAN.event_name || name;
    const ok = await confirmApp({
      title: tt("plan.remove"),
      message: tt("plan.removeConfirm", { name }),
      confirmLabel: tt("plan.remove"),
      danger: true,
    });
    if (!ok) return;
    let deleteLinkedEvent = false;
    if (window.CURRENT_PLAN.event_date && linkedName) {
      const dropEvent = await confirmApp({
        title: tt("plan.remove"),
        message: tt("plan.removeConfirmEvent", { event: linkedName }),
        confirmLabel: tt("plan.removeDeleteEvent"),
        cancelLabel: tt("plan.removeKeepEvent"),
        danger: true,
      });
      deleteLinkedEvent = !!dropEvent;
    }
    btn.disabled = true;
    try {
      await window.removeCurrentPlan({ keepEvents: !deleteLinkedEvent, deleteLinkedEvent });
      if (typeof window.refreshEvents === "function") await window.refreshEvents();
      toast(tt("plan.removed"));
    } catch (err) {
      btn.disabled = false;
      toast(err.message || "Could not remove the plan.", true);
    }
    return;
  }
  if (btn.dataset.action === "delete-account") {
    if (!confirm(tt("settings.deleteConfirm"))) return;
    if (!confirm(tt("settings.deleteConfirmAgain"))) return;
    btn.disabled = true;
    try {
      const { data, error } = await sb.functions.invoke("account-deletion", {
        body: { action: "request" },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast(tt("settings.deleteScheduled"));
      if (typeof window.resetAuthEntry === "function") window.resetAuthEntry();
      if (typeof window.resetApp === "function") window.resetApp();
      else {
        window.CURRENT_USER_ID = null;
        window.CURRENT_PROFILE = null;
        window.CURRENT_USER_EMAIL = "";
      }
      window.IS_ADMIN = false;
      window.ADMIN_MFA_REQUIRED = false;
      window.ADMIN_MFA_OK = true;
      await sb.auth.signOut();
    } catch (err) {
      btn.disabled = false;
      toast(err.message || tt("settings.deleteFailed"), true);
    }
    return;
  }
  if (btn.dataset.action === "cancel-create-plan" || btn.dataset.action === "skip-setup") {
    e.preventDefault();
    if (typeof window.leaveSetupToHome === "function") await window.leaveSetupToHome();
    return;
  }
  if (btn.dataset.action === "unbusy") {
    try {
      await apiRequest("DELETE", `/api/busy/${btn.dataset.date}`);
      await refreshState();
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  if (btn.dataset.action === "today-busy") {
    const ds = btn.dataset.date || ymd(today());
    const plan = planFor(ds);
    btn.disabled = true;
    try {
      await apiRequest("POST", "/api/busy", {
        date: ds,
        reason: "",
        session: plan ? plan.label : "",
      });
      await refreshState();
      toast(tt("home.todayBusyDone"));
    } catch (err) {
      toast(err.message || tt("home.todayBusyFail"), true);
    } finally {
      btn.disabled = false;
    }
    return;
  }
  if (btn.dataset.action === "today-move-toggle") {
    if (typeof toggleTodayPanel === "function") toggleTodayPanel("move", btn.closest(".today-card"));
    return;
  }
  if (btn.dataset.action === "open-watch-workout") {
    if (typeof openWatchWorkoutDialog === "function") {
      openWatchWorkoutDialog({
        date: btn.dataset.date,
        kind: btn.dataset.kind,
        label: btn.dataset.label,
        km: btn.dataset.km,
        hours: btn.dataset.hours,
      });
    }
    return;
  }
  if (btn.dataset.action === "close-watch-dialog") {
    if (typeof closeWatchWorkoutDialog === "function") closeWatchWorkoutDialog();
    return;
  }
  if (btn.dataset.action === "coach-chat-toggle") {
    if (isCoachChatMobile()) {
      if (COACH_CHAT_SHEET_OPEN) closeCoachChatSheet();
      else openCoachChat();
    } else {
      openCoachChat();
    }
    return;
  }
  if (btn.dataset.action === "coach-chat-close") {
    closeCoachChatSheet();
    return;
  }
  if (btn.dataset.action === "coach-chat-collapse") {
    setCoachChatCollapsed(true);
    syncCoachChatUi();
    return;
  }
  if (btn.dataset.action === "coach-chat-expand") {
    COACH_CHAT_UNREAD = false;
    setCoachChatCollapsed(false);
    syncCoachChatUi();
    focusCoachChatComposer();
    return;
  }
  if (btn.dataset.action === "today-move") {
    btn.disabled = true;
    try {
      await moveTodaySession(btn.dataset.from, btn.dataset.to);
      await refreshState();
      toast(tt("home.todayMoved", { day: short(parseDate(btn.dataset.to)) }));
    } catch (err) {
      toast(err.message || tt("home.todayMoveFail"), true);
    } finally {
      btn.disabled = false;
    }
    return;
  }
  if (btn.dataset.action === "today-ics") {
    try {
      downloadTodayIcs(btn.dataset.date || ymd(today()));
      toast(tt("home.todayCalendarDone"));
    } catch (err) {
      toast(err.message || tt("home.todayCalendarFail"), true);
    }
    return;
  }
  if (btn.dataset.action === "export-garmin-workout" || btn.dataset.action === "export-apple-workout") {
    const apple = btn.dataset.action === "export-apple-workout";
    const fromWatchDialog = !!btn.closest("#watch-dialog");
    (async () => {
      btn.disabled = true;
      try {
        const plan = btn.dataset.kind || btn.dataset.label
          ? {
              kind: btn.dataset.kind,
              label: btn.dataset.label,
              km: btn.dataset.km ? Number(btn.dataset.km) : null,
              hours: btn.dataset.hours ? Number(btn.dataset.hours) : null,
            }
          : planFor(btn.dataset.date || ymd(today()));
        const result = apple
          ? (typeof downloadAppleWorkout === "function" ? await downloadAppleWorkout(plan) : { ok: false })
          : (typeof downloadGarminWorkout === "function" ? await downloadGarminWorkout(plan) : { ok: false });
        if (result?.reason === "cancelled") return;
        if (!result?.ok) throw new Error(tt(apple ? "home.appleWorkoutFail" : "home.garminWorkoutFail"));
        if (fromWatchDialog && typeof closeWatchWorkoutDialog === "function") closeWatchWorkoutDialog();
        toast(tt("home.watchWorkoutDone"));
      } catch (err) {
        toast(err.message || tt(apple ? "home.appleWorkoutFail" : "home.garminWorkoutFail"), true);
      } finally {
        btn.disabled = false;
      }
    })();
    return;
  }
  if (btn.dataset.action === "delete-change") {
    try {
      const row = CHANGES.find((c) => c.id === btn.dataset.id);
      if (row?.type === "adapt") {
        await dismissAdaptationChange(btn.dataset.id);
        render(true);
        syncCoachChatUi();
        toast(tt("coach.adaptDismissed"));
      } else {
        await apiRequest("DELETE", `/api/changes/${encodeURIComponent(btn.dataset.id)}`);
        await refreshState();
        syncCoachChatUi();
      }
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  if (btn.dataset.action === "accept-adapt") {
    btn.disabled = true;
    try {
      await applyAdaptationChange(btn.dataset.id);
      render(true);
      syncCoachChatUi();
      toast(tt("coach.adaptApplied"));
    } catch (err) {
      btn.disabled = false;
      toast(err.message, true);
    }
    return;
  }
  if (btn.dataset.action === "niggle-mode") {
    btn.disabled = true;
    try {
      await queueNiggleAdaptation(today());
      await openCoachChat();
      syncCoachChatUi();
      toast(tt("coach.niggleQueued"));
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
    return;
  }
  if (btn.dataset.action === "send-coach") {
    if (COACH_STATUS === "reviewing") return;
    if (!coachSendableChanges().length) {
      toast(tt("coach.nothingToSend"), true);
      return;
    }
    COACH_STATUS = "reviewing";
    syncCoachChatUi();
    render(true);
    await sendCoachRequest();
    render(true);
    syncCoachChatUi();
    return;
  }
  if (btn.dataset.action === "open-coach-chat") {
    await openCoachChat();
    return;
  }
  if (btn.dataset.action === "share-activity") {
    e.preventDefault();
    e.stopPropagation();
    if (typeof window.openShareCardFromActivity === "function") {
      const act = ACTS.find((x) => String(x.datetime) === String(btn.dataset.datetime));
      if (act) window.openShareCardFromActivity(act);
      else if (typeof window.openShareCard === "function") {
        window.openShareCard({
          title: btn.dataset.title || "",
          sport: btn.dataset.cat || "run",
          dist: btn.dataset.dist !== "" ? Number(btn.dataset.dist) : undefined,
          duration: btn.dataset.time || "",
          pace: btn.dataset.pace || "",
          date: btn.dataset.date || "",
        });
      }
    }
    return;
  }
  if (btn.dataset.action === "start-session") {
    e.preventDefault();
    const ds = btn.dataset.date || ymd(today());
    if (typeof window.openLiveSession === "function") window.openLiveSession(ds);
    else toast(tt("live.unavailable"), true);
    return;
  }
  if (btn.dataset.action === "toggle-activity-log" || btn.dataset.action === "open-log-session") {
    if (btn.dataset.action === "toggle-activity-log" && btn.closest(".log-form-dialog, #log-dialog")) {
      closeLogSessionDialog();
      return;
    }
    const ds = btn.dataset.date || ymd(today());
    openLogSessionDialog({
      date: ds,
      showDate: btn.dataset.showDate === "1" || currentRoute() === "activities",
      plan: planFor(ds),
    });
    return;
  }
  if (btn.dataset.action === "close-log-dialog") {
    closeLogSessionDialog();
    return;
  }

  if (btn?.dataset?.action === "leg-add-sport" || btn?.dataset?.action === "leg-remove-sport"
    || btn?.dataset?.action === "leg-copy-prev") {
    const form = btn.closest(".event-form, .setup-form");
    if (!form || form.classList.contains("from-public") || form.dataset.pickedEvent) return;
    e.preventDefault();
    const legIdx = Number(btn.dataset.leg);
    const legs = readLegsFromEditor(form);
    const leg = legs[legIdx];
    if (!leg) return;
    if (btn.dataset.action === "leg-add-sport") {
      leg.items = [...(leg.items || []), defaultLegItem(form)];
    } else if (btn.dataset.action === "leg-remove-sport") {
      const itemIdx = Number(btn.dataset.item);
      leg.items = (leg.items || []).filter((_, i) => i !== itemIdx);
    } else if (btn.dataset.action === "leg-copy-prev" && legIdx > 0) {
      const prev = legs[legIdx - 1];
      leg.items = JSON.parse(JSON.stringify(prev.items || []));
    }
    const hidden = legsJsonInput(form);
    if (hidden) hidden.value = JSON.stringify(legs);
    if (form.classList.contains("setup-form")) form.dataset.eventLegsJson = JSON.stringify(legs);
    rebuildEventLegsEditor(form, legs);
    if (form.classList.contains("event-form")) rememberEventForm(form);
    return;
  }
  if (btn?.dataset?.action === "leg-rest") {
    return; // checkbox change handler
  }
  if (!btn) return;

  if (btn.dataset.action === "events-tab") {
    const next = btn.dataset.tab === "calendar" ? "calendar" : "agenda";
    if (eventsPageTab === next) return;
    eventsPageTab = next;
    render(true);
    return;
  }
  if (btn.dataset.action === "catalog-filters-toggle") {
    catalogFiltersOpen = !catalogFiltersOpen;
    render(true);
    if (catalogFiltersOpen) {
      queueMicrotask(() => document.querySelector("input[name=catalog_q]")?.focus());
    }
    return;
  }
  if (btn.dataset.action === "catalog-filters-clear") {
    catalogFilters = { ...catalogFilters, minKm: 0, maxKm: null, q: "" };
    catalogSelectedDay = null;
    catalogMonth = null;
    catalogFiltersOpen = true;
    render(true);
    queueMicrotask(() => document.querySelector("input[name=catalog_q]")?.focus());
    return;
  }
  if (btn.dataset.action === "catalog-sport") {
    const next = btn.dataset.sport || "all";
    catalogFilters = { ...catalogFilters, sport: next, minKm: 0, maxKm: null };
    catalogMonth = null;
    catalogSelectedDay = null;
    render(true);
    return;
  }
  if (btn.dataset.action === "catalog-month-prev") {
    catalogMonth = catalogShiftMonth(catalogMonth || "2027-01", -1);
    catalogSelectedDay = null;
    render(true);
    return;
  }
  if (btn.dataset.action === "catalog-month-next") {
    catalogMonth = catalogShiftMonth(catalogMonth || "2027-01", 1);
    catalogSelectedDay = null;
    render(true);
    return;
  }
  if (btn.dataset.action === "catalog-day") {
    const day = btn.dataset.date || "";
    catalogSelectedDay = catalogSelectedDay === day ? null : day;
    if (day) catalogMonth = day.slice(0, 7);
    render(true);
    queueMicrotask(() => document.querySelector(".catalog-month-list")?.scrollIntoView({ block: "nearest" }));
    return;
  }
  if (btn.dataset.action === "catalog-day-clear") {
    catalogSelectedDay = null;
    render(true);
    return;
  }
  if (btn.dataset.action === "catalog-pick-distance" || btn.dataset.action === "catalog-add") {
    btn.disabled = true;
    (async () => {
      try {
        let ev = null;
        if (btn.dataset.action === "catalog-pick-distance") {
          const key = btn.dataset.catalogKey || btn.dataset.catalogId;
          const groups = catalogEventGroups(window.EVENT_CATALOG || []);
          const group = groups.find((g) => String(g.key) === String(key));
          if (!group) return;
          ev = await openCatalogDistancePicker(group);
          if (!ev) return;
        } else {
          const id = btn.dataset.catalogId;
          ev = (window.EVENT_CATALOG || []).find((row) => String(row.id) === String(id));
          if (!ev) return;
        }
        // Quiet add → open effort immediately (no toast / full-page flash between sheets).
        const saved = await addPublicEventToAgenda(ev, { askEffort: true, quiet: true });
        if (saved) await openEffortDialog(saved, { pendingDeleteOnCancel: true });
      } catch (err) {
        toast(err.message || tt("events.addFail"), true);
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    })();
    return;
  }
  if (btn.dataset.action === "plan-for-agenda-event") {
    const id = btn.dataset.id;
    const ev = EVENTS.find((x) => String(x.id) === String(id));
    if (!ev) return;
    if (isGoalRace(ev) && window.CURRENT_PLAN) {
      toast(tt("events.alreadyPrimary"));
      return;
    }
    if (window.CURRENT_PLAN) {
      const ok = await confirmApp({
        title: tt("events.switchPrimary"),
        message: tt("events.switchPrimaryConfirm", { event: ev.name, current: eventLabel() }),
        confirmLabel: tt("events.createPlanForEvent"),
        danger: true,
      });
      if (!ok) return;
      // Defer plan removal until create succeeds (cancel keeps the old plan).
    }
    btn.disabled = true;
    try {
      document.getElementById("day-dialog")?.close();
      if (typeof window.stashCreatePlanReturn === "function") {
        window.stashCreatePlanReturn(currentRoute() === "events" ? "/events" : `/${currentRoute()}`);
      }
      if (typeof window.startPlanForAgendaEvent !== "function") throw new Error("Plan setup is not available.");
      await window.startPlanForAgendaEvent(ev, { replace: false });
    } catch (err) {
      btn.disabled = false;
      toast(err.message || tt("events.addFail"), true);
    }
    return;
  }
  if (btn.dataset.action === "toggle-form") {
    const form = document.querySelector(".event-form");
    const followOpen = !!eventFollowUpId || !!document.querySelector(".event-personal.is-followup")
      || !!document.getElementById("effort-dialog")?.open;
    const formOpen = form && !form.hidden;
    const editOpen = !!document.getElementById("event-edit-dialog")?.open;
    // Closing: clear add/edit/follow-up so the modal/form fully disappears.
    if (formOpen || followOpen || editOpen || eventFormDraft?.open) {
      eventFollowUpId = null;
      eventPersonalDraft = null;
      eventFormDraft = null;
      eventEditingId = null;
      closeEffortDialog();
      closeEventEditDialog();
      if (form) {
        form.hidden = true;
        delete form.dataset.editId;
        delete form.dataset.ownEvent;
        setAgendaEventLocked(form, false);
        hideSimilarEventPrompt(form);
      }
      render(true);
      return;
    }
    if (!form) return;
    document.querySelector(".event-personal.is-followup")?.remove();
    form.hidden = false;
    delete form.dataset.ownEvent;
    setAgendaEventLocked(form, false);
    syncAgendaEventMode(form);
    eventFormDraft = { open: true, locked: false, ownEvent: false, editId: null, fields: {} };
    form.querySelector("input[name=event_search]")?.focus();
    return;
  }
  if (btn.dataset.action === "agenda-create-event") {
    const form = btn.closest(".event-form");
    if (!form) return;
    form.dataset.ownEvent = "1";
    setAgendaEventLocked(form, false);
    syncAgendaEventMode(form);
    paintAgendaDistances(form, form.sport?.value || "run", true);
    rebuildEventLegsEditor(form);
    rememberEventForm(form);
    form.querySelector("input[name=date]")?.focus();
    return;
  }
  if (btn.dataset.action === "agenda-back-search") {
    const form = btn.closest(".event-form");
    if (!form || form.dataset.editId) return;
    delete form.dataset.ownEvent;
    delete form.dataset.skipSimilar;
    setAgendaEventLocked(form, false);
    if (form.source_id) form.source_id.value = "";
    hideSimilarEventPrompt(form);
    syncAgendaEventMode(form);
    rememberEventForm(form);
    form.querySelector("input[name=event_search]")?.focus();
    return;
  }
  if (btn.dataset.action === "use-similar-event") {
    const form = btn.closest(".event-form");
    if (!form) return;
    let ev = null;
    try { ev = JSON.parse(btn.getAttribute("data-similar-event") || ""); } catch { ev = null; }
    if (!ev) return;
    applyPublicEventToAgenda(form, ev);
    return;
  }
  if (btn.dataset.action === "keep-own-event") {
    const form = btn.closest(".event-form");
    if (!form) return;
    form.dataset.skipSimilar = "1";
    hideSimilarEventPrompt(form);
    form.requestSubmit();
    return;
  }
  if (btn.dataset.action === "pick-effort") {
    const form = btn.closest(".event-personal");
    if (!form) return;
    form.querySelectorAll("[data-effort]").forEach((b) => {
      const on = b === btn;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    if (form.effort) form.effort.value = btn.dataset.effort;
    const note = form.querySelector("[name=note]");
    if (note) {
      note.placeholder = btn.dataset.effort === "other"
        ? "What kind of effort? Only you see this."
        : "e.g. wave B, jog it with friends";
      if (btn.dataset.effort === "other") note.focus();
    }
    if (form.classList.contains("is-followup")) rememberEventPersonal(form);
    return;
  }
  if (btn.dataset.action === "back-event-personal") {
    const form = btn.closest(".event-personal");
    const ev = EVENTS.find((x) => String(x.id) === String(form?.dataset.id)) || followUpEvent();
    // Own private events: Back returns to the masterdata form. Public/catalog: just close.
    if (ev && !ev.source_id && !ev.is_public) {
      openEventFormForEdit(ev);
      return;
    }
    eventFollowUpId = null;
    eventPersonalDraft = null;
    eventEditingId = null;
    eventFormDraft = null;
    const eventForm = document.querySelector(".event-form");
    if (eventForm) {
      eventForm.hidden = true;
      delete eventForm.dataset.editId;
      delete eventForm.dataset.ownEvent;
    }
    render(true);
    return;
  }
  if (btn.dataset.action === "skip-event-personal") {
    const idToDrop = pendingCatalogEffortId || null;
    pendingCatalogEffortId = null;
    eventFollowUpId = null;
    eventPersonalDraft = null;
    eventEditingId = null;
    eventFormDraft = null;
    closeEffortDialog();
    const eventForm = document.querySelector(".event-form");
    if (eventForm) {
      eventForm.hidden = true;
      delete eventForm.dataset.editId;
      delete eventForm.dataset.ownEvent;
    }
    if (idToDrop) {
      btn.disabled = true;
      try {
        // Silent undo of a just-added catalog pick — never toast "removed".
        await apiRequest("DELETE", `/api/events/${encodeURIComponent(idToDrop)}`);
        await refreshEvents();
      } catch (err) {
        toast(err.message || tt("events.addFail"), true);
      }
    }
    render(true);
    return;
  }
  if (btn.dataset.action === "plan-for-event") {
    const form = btn.closest(".event-personal");
    const ev = EVENTS.find((x) => String(x.id) === String(form?.dataset.id));
    if (!ev) return;
    if (isGoalRace(ev) && window.CURRENT_PLAN) {
      toast(tt("events.alreadyPrimary"));
      return;
    }
    if (window.CURRENT_PLAN) {
      const ok = await confirmApp({
        title: tt("events.switchPrimary"),
        message: tt("events.switchPrimaryConfirm", { event: ev.name, current: eventLabel() }),
        confirmLabel: tt("events.createPlanForEvent"),
        danger: true,
      });
      if (!ok) return;
      // Defer plan removal until create succeeds (cancel keeps the old plan).
    }
    const errorEl = form?.querySelector(".form-error");
    if (errorEl) errorEl.textContent = "";
    btn.disabled = true;
    try {
      const payload = personalPayload(form, false);
      if (payload) await apiRequest("PATCH", `/api/events/${encodeURIComponent(ev.id)}`, payload);
      eventFollowUpId = null;
      eventPersonalDraft = null;
      eventEditingId = null;
      closeEffortDialog();
      document.getElementById("day-dialog")?.close();
      if (typeof window.stashCreatePlanReturn === "function") {
        window.stashCreatePlanReturn(currentRoute() === "events" ? "/events" : `/${currentRoute()}`);
      }
      if (typeof window.startPlanForAgendaEvent !== "function") throw new Error("Plan setup is not available.");
      await window.startPlanForAgendaEvent(ev, { replace: false });
    } catch (err) {
      btn.disabled = false;
      if (errorEl) errorEl.textContent = err.message || "Could not start a plan.";
      else toast(err.message || "Could not start a plan.", true);
    }
    return;
  }
  if (btn.dataset.action === "add-gear" || btn.dataset.action === "toggle-gear-form") {
    if (typeof openGearDialog === "function") openGearDialog();
    return;
  }
  if (btn.dataset.action === "edit-gear") {
    const item = GEAR.items.find((g) => g.id === btn.dataset.id);
    if (!item) return;
    if (typeof openGearDialog === "function") openGearDialog({ item });
    else openGearForm(item);
  }
  if (btn.dataset.action === "toggle-retire") {
    const item = GEAR.items.find((g) => g.id === btn.dataset.id);
    if (!item) return;
    try {
      await apiRequest("POST", `/api/gear/${encodeURIComponent(item.id)}`, { retired: !item.retired });
      GEAR = await loadGear();
      render(true);
      toast(item.retired ? `${item.name} is active again.` : `${item.name} retired.`);
    } catch (err) {
      toast(err.message, true);
    }
  }
  if (btn.dataset.action === "delete-gear") {
    const item = GEAR.items.find((g) => g.id === btn.dataset.id);
    if (!item) return;
    if (!confirm(`Remove ${item.name} from your kit?`)) return;
    try {
      await apiRequest("DELETE", `/api/gear/${encodeURIComponent(item.id)}`);
      GEAR = await loadGear();
      render(true);
      toast(`${item.name} removed.`);
    } catch (err) {
      toast(err.message || "Could not remove gear.", true);
    }
  }
  if (btn.dataset.action === "delete-activity") {
    const started = btn.dataset.started;
    const type = btn.dataset.type;
    if (!started || !type) return;
    if (!confirm("Remove this logged session?")) return;
    try {
      await apiRequest("DELETE", "/api/activities", { activityType: type, startedAt: started });
      ACTS = await loadActivities();
      GEAR = await loadGear();
      render(true);
      if (btn.dataset.date) openDay(btn.dataset.date);
      toast("Session removed.");
    } catch (err) {
      toast(err.message || "Could not remove that session.", true);
    }
    return;
  }
  if (btn.dataset.action === "event-ics") {
    const ev = EVENTS.find((x) => String(x.id) === String(btn.dataset.id));
    if (!ev) return;
    try {
      downloadEventIcs(ev);
      toast(tt("events.calendarDone"));
    } catch (err) {
      toast(err.message || tt("events.calendarFail"), true);
    }
    return;
  }
  if (btn.dataset.action === "edit-event") {
    const ev = EVENTS.find((x) => String(x.id) === String(btn.dataset.id));
    if (!ev) return;
    openEventFormForEdit(ev);
    return;
  }
  if (btn.dataset.action === "delete-event") {
    const ev = EVENTS.find((x) => String(x.id) === String(btn.dataset.id));
    if (!ev) return;
    // Goal race: removing the event requires also removing the plan (or abort).
    if (isGoalRace(ev) && window.CURRENT_PLAN) {
      const dropBoth = typeof confirmApp === "function"
        ? await confirmApp({
          title: tt("events.remove"),
          message: tt("events.removeGoalConfirm", {
            name: ev.name,
            plan: eventLabel(),
          }) || `“${ev.name}” is the goal of your ${eventLabel()} plan. Remove the plan and this event? Choose No to keep both.`,
          confirmLabel: tt("plan.removeDeleteEvent") || "Yes",
          cancelLabel: tt("plan.removeKeepEvent") || "No",
          danger: true,
        })
        : confirm(`“${ev.name}” is the goal of your ${eventLabel()} plan. Remove both?`);
      if (!dropBoth) return;
      try {
        await window.removeCurrentPlan({ deleteLinkedEvent: true, keepEvents: false });
        toast("Plan and goal race removed. Start a new plan for the event you want.");
      } catch (err) {
        toast(err.message || "Could not remove the plan.", true);
      }
      return;
    }
    const okRemove = typeof confirmApp === "function"
      ? await confirmApp({
        title: tt("events.remove"),
        message: tt("events.removeConfirm", { name: ev.name }) || `Remove “${ev.name}” from your agenda?`,
        confirmLabel: tt("plan.removeDeleteEvent") || "Yes",
        cancelLabel: tt("plan.removeKeepEvent") || "No",
        danger: true,
      })
      : confirm(`Remove “${ev.name}” from your agenda?`);
    if (!okRemove) return;
    const fromDialog = !!btn.closest("#day-dialog");
    const date = ev.date;
    const snapshot = { ...ev };
    try {
      await apiRequest("DELETE", `/api/events/${encodeURIComponent(ev.id)}`);
      await refreshEvents();
      toast(`Removed ${ev.name}.`);
      if (fromDialog && document.getElementById("day-dialog")?.open) openDay(date);
      if (hasPlan()) autoNotifyCoachOfEventChange(snapshot, { removed: true }).catch(() => {});
    } catch (err) {
      toast(err.message || "Could not remove the event.", true);
    }
    return;
  }
});

document.addEventListener("submit", async (e) => {
  const settingsForm = e.target.closest(".settings-form");
  if (settingsForm) {
    e.preventDefault();
    const errorEl = settingsForm.querySelector(".form-error");
    const noteEl = settingsForm.querySelector(".form-note");
    const submit = settingsForm.querySelector("button[type=submit]");
    if (errorEl) errorEl.textContent = "";
    if (noteEl) noteEl.textContent = "";
    if (submit) submit.disabled = true;
    try {
      if (settingsForm.dataset.settings === "username") {
        const username = normalizeUsername(settingsForm.username.value);
        const invalid = usernameError(username);
        if (invalid) throw new Error(invalid);
        await saveUsernameQuiet(username);
        render(true);
        toast(tt("settings.toastName"));
        return;
      }
      if (settingsForm.dataset.settings === "language") {
        const language = settingsForm.language?.value || profileLanguage();
        await saveLanguageQuiet(language);
        if (typeof window.applyDomI18n === "function") window.applyDomI18n();
        render(true);
        toast(tt("settings.toastLanguage"));
        return;
      }
      if (settingsForm.dataset.settings === "units") {
        const units = normalizeUnits(settingsForm.units?.value || profileUnits());
        await saveUnitsQuiet(units);
        render(true);
        toast(units === "imperial" ? tt("settings.toastUnitsImperial") : tt("settings.toastUnitsMetric"));
        return;
      }
      if (settingsForm.dataset.settings === "password") {
        const email = window.CURRENT_USER_EMAIL || "";
        const current = settingsForm.current.value;
        const password = settingsForm.password.value;
        const confirm = settingsForm.confirm.value;
        if (!current) throw new Error(tt("settings.enterCurrentPassword"));
        const message = typeof window.passwordError === "function"
          ? window.passwordError(password, confirm, email)
          : (!password || password !== confirm ? tt("settings.checkNewPassword") : "");
        if (message) {
          if (typeof window.paintPasswordRules === "function") window.paintPasswordRules(settingsForm, true);
          throw new Error(message);
        }
        if (!email) throw new Error(tt("settings.signInAgain"));
        const { error: verifyError } = await sb.auth.signInWithPassword({ email, password: current });
        if (verifyError) throw new Error(tt("settings.currentIncorrect"));
        const { error } = await sb.auth.updateUser({ password });
        if (error) throw error;
        settingsForm.reset();
        if (typeof window.paintPasswordRules === "function") window.paintPasswordRules(settingsForm);
        if (noteEl) noteEl.textContent = tt("settings.passwordUpdated");
        toast("Password updated.");
        return;
      }
    } catch (err) {
      if (errorEl) errorEl.textContent = err.message || "Could not save settings.";
    } finally {
      if (submit) submit.disabled = false;
    }
    return;
  }
  const busyForm = e.target.closest(".busy-form");
  if (busyForm) {
    e.preventDefault();
    const ds = busyForm.dataset.date;
    const plan = planFor(ds);
    try {
      await apiRequest("POST", "/api/busy", { date: ds, reason: busyForm.reason.value, session: plan ? plan.label : "" });
      await refreshState(ds);
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  const todayAskForm = e.target.closest(".today-ask-form");
  if (todayAskForm) {
    e.preventDefault();
    const text = String(todayAskForm.text?.value || "").trim();
    if (!text) return;
    const ds = todayAskForm.dataset.date || ymd(today());
    const plan = planFor(ds);
    const prefix = plan
      ? `Today (${plan.label}): `
      : `Today (${ds}): `;
    const submit = todayAskForm.querySelector("button[type=submit]");
    if (submit) submit.disabled = true;
    try {
      await openCoachChat();
      await sendCoachChat(`${prefix}${text}`);
      todayAskForm.reset();
      if (typeof toggleTodayPanel === "function") toggleTodayPanel(null);
    } catch (err) {
      toast(err.message || tt("home.todayAskFail"), true);
    } finally {
      if (submit) submit.disabled = false;
    }
    return;
  }
  const chatForm = e.target.closest(".coach-chat-form");
  if (chatForm) {
    e.preventDefault();
    const text = String(chatForm.text?.value || "").trim();
    if (!text) return;
    const submit = chatForm.querySelector("button[type=submit]");
    if (submit) submit.disabled = true;
    try {
      chatForm.reset();
      await sendCoachChat(text);
    } catch (err) {
      toast(err.message || tt("home.todayAskFail"), true);
      syncCoachChatUi();
    } finally {
      if (submit) submit.disabled = false;
    }
    return;
  }
  const stravaForm = e.target.closest(".strava-form");
  if (stravaForm) {
    e.preventDefault();
    const errorEl = stravaForm.querySelector(".form-error");
    if (errorEl) errorEl.textContent = "";
    const submit = stravaForm.querySelector("button[type=submit]");
    if (submit) submit.disabled = true;
    const fromSetup = stravaForm.dataset.fromSetup === "1"
      || !!document.querySelector(".setup-connect-step");
    try {
      await window.startStravaConnect({
        fromSetup,
        shareWithCoach: !!stravaForm.shareWithCoach?.checked,
        passcode: stravaForm.passcode?.value || "",
      });
      return;
    } catch (err) {
      if (errorEl) errorEl.textContent = err.message || "Could not connect Strava.";
      else toast(err.message || "Could not connect Strava.", true);
    } finally {
      if (submit) submit.disabled = false;
    }
    return;
  }
  const garminForm = e.target.closest(".garmin-form");
  if (garminForm) {
    e.preventDefault();
    const errorEl = garminForm.querySelector(".form-error");
    if (errorEl) errorEl.textContent = "";
    const submit = garminForm.querySelector("button[type=submit]");
    if (submit) submit.disabled = true;
    const setupForm = garminForm.closest(".setup-form") || document.querySelector(".setup-form");
    const onSetupConnect = garminForm.dataset.fromSetup === "1"
      || !!garminForm.closest(".setup-connect-step, #setup-connect")
      || !!document.querySelector(".setup-connect-step");
    const syncNow = !!garminForm.querySelector("[name=sync_now]")?.checked;
    try {
      await invokeGarmin({ action: "save_key", apiKey: garminForm.apiKey.value });
      garminForm.reset();
      await loadGarminStatus();
      document.getElementById("day-dialog")?.close();
      if ((setupForm || onSetupConnect) && syncNow) {
        try {
          await window.setupGarminSync({ permission: true });
        } catch (syncErr) {
          toast(syncErr.message || "Connected, but sync failed. You can retry from setup.", true);
        }
        if (typeof window.paintSetupConnect === "function") window.paintSetupConnect();
        if (setupForm && typeof window.fillWeeklyFromSynced === "function") {
          window.fillWeeklyFromSynced(setupForm, { force: true });
        }
      } else if (setupForm || onSetupConnect) {
        if (typeof window.paintSetupConnect === "function") window.paintSetupConnect();
        toast("Garmin connected.");
      } else {
        render(true);
        toast(syncNow
          ? "Garmin key saved."
          : "Garmin key saved. Sync activities when you’re ready.");
        if (syncNow) {
          try { await window.setupGarminSync({ permission: true }); } catch (syncErr) {
            toast(syncErr.message || "Sync failed.", true);
          }
        }
      }
    } catch (err) {
      if (errorEl) errorEl.textContent = err.message || "Could not save Garmin key.";
      else toast(err.message || "Could not save Garmin key.", true);
    } finally {
      if (submit) submit.disabled = false;
    }
    return;
  }
  const gearForm = e.target.closest(".gear-form");
  if (gearForm) {
    e.preventDefault();
    const errorEl = gearForm.querySelector(".form-error");
    if (errorEl) errorEl.textContent = "";
    const id = gearForm.dataset.id;
    const note = gearForm.note?.value?.trim() || "";
    const type = gearForm.type?.value;
    const existing = id ? GEAR.items.find((g) => g.id === id) : null;
    const effectiveType = existing?.type || type;
    if (!GEAR_KINDS[effectiveType] || (!id && effectiveType === "gym")) {
      if (errorEl) errorEl.textContent = "Choose a gear type.";
      return;
    }
    let weightKg = null;
    if (gearHasWeight(effectiveType) && String(gearForm.weight?.value || "").trim()) {
      weightKg = parseWeightInput(gearForm.weight.value);
      if (!(weightKg > 0)) {
        if (errorEl) errorEl.textContent = `Enter a valid weight in ${weightUnit()}, or leave it blank.`;
        return;
      }
    }
    const strength = GEAR_KINDS[effectiveType]?.group === "strength" && effectiveType !== "gym";
    let name = gearForm.name?.value?.trim() || "";
    if (strength && !id) {
      name = typeof defaultGearName === "function"
        ? defaultGearName(effectiveType, weightKg)
        : (typeof defaultHomeGearName === "function" ? defaultHomeGearName(effectiveType, weightKg) : GEAR_KINDS[effectiveType].picker);
    } else if (strength && id && !name) {
      name = typeof defaultGearName === "function"
        ? defaultGearName(effectiveType, weightKg)
        : GEAR_KINDS[effectiveType].picker;
    } else if (!name) {
      if (errorEl) errorEl.textContent = "Name is required.";
      return;
    }
    let shoeKind;
    let maxKm;
    let notifyWear;
    if (effectiveType === "shoes") {
      shoeKind = SHOE_KINDS[gearForm.shoe_kind?.value] ? gearForm.shoe_kind.value : "daily";
      maxKm = parseDistInput(gearForm.max_km?.value);
      if (!(maxKm > 0)) {
        if (errorEl) errorEl.textContent = `Enter a lifespan target in ${distUnit()}.`;
        return;
      }
      notifyWear = !!gearForm.notify_wear?.checked;
    }
    const submit = gearForm.querySelector("button[type=submit]");
    if (submit) submit.disabled = true;
    const inDialog = !!gearForm.closest("#day-dialog");
    try {
      const payload = { name, note, weightKg, shoeKind, maxKm, notifyWear };
      if (id) {
        await apiRequest("POST", `/api/gear/${encodeURIComponent(id)}`, payload);
        GEAR = await loadGear();
        render(true);
        if (inDialog) document.getElementById("day-dialog")?.close();
        toast("Gear updated.");
      } else {
        await apiRequest("POST", "/api/gear", { type: effectiveType, ...payload });
        GEAR = await loadGear();
        render(true);
        if (inDialog) document.getElementById("day-dialog")?.close();
        toast(`${name} added.`);
      }
    } catch (err) {
      if (errorEl) errorEl.textContent = err.message || "Could not save gear.";
      else toast(err.message || "Could not save gear.", true);
    } finally {
      if (submit) submit.disabled = false;
    }
    return;
  }
  const logForm = e.target.closest(".log-form");
  if (logForm) {
    e.preventDefault();
    const errorEl = logForm.querySelector(".form-error");
    if (errorEl) errorEl.textContent = "";
    const submit = logForm.querySelector("button[type=submit]");
    submit.disabled = true;
    const dialogForm = logForm.classList.contains("log-form-dialog");
    const date = (dialogForm && logForm.date?.value) ? logForm.date.value : (logForm.dataset.date || logForm.date?.value);
    const sport = logForm.type.value;
    const newTypeName = logForm.newTypeName?.value || "";
    const spec = resolveLogSpec(sport === "__new__" ? "other" : sport);
    const rawDist = logForm.distance?.value;
    const distance = !rawDist && rawDist !== 0
      ? ""
      : (spec.family === "swim" ? rawDist : String(parseDistInput(rawDist)));
    try {
      await apiRequest("POST", "/api/activities", {
        date,
        type: sport,
        newTypeName: sport === "__new__" ? newTypeName : undefined,
        family: sport === "__new__" ? "other" : spec.family,
        distance,
        duration: logForm.duration.value,
        hr: logForm.hr.value,
      });
      closeLogSessionDialog();
      ACTS = await loadActivities();
      render(true);
      const dayDialog = document.getElementById("day-dialog");
      if (dayDialog?.open) openDay(date);
      toast(tt("act.loggedToast"));
    } catch (err) {
      if (errorEl) errorEl.textContent = err.message || tt("act.logFail");
      else toast(err.message || tt("act.logFail"), true);
    } finally {
      submit.disabled = false;
    }
    return;
  }
  const editForm = e.target.closest(".event-edit-form");
  if (editForm) {
    e.preventDefault();
    const errorEl = editForm.querySelector(".form-error");
    if (errorEl) errorEl.textContent = "";
    try {
      const saved = await apiRequest("PATCH", `/api/events/${encodeURIComponent(editForm.dataset.id)}`, {
        name: editForm.name.value,
        km: parseDistInput(editForm.km.value),
        event_note: editForm.event_note?.value || "",
      });
      await refreshEvents();
      if (saved?.event_note_skipped) toast("Event saved, but the public event note needs a database update.", true);
      else toast("Event updated.");
      if (saved?.date && document.getElementById("day-dialog")?.open) openDay(saved.date);
    } catch (err) {
      if (errorEl) errorEl.textContent = err.message;
      else toast(err.message, true);
    }
    return;
  }
  const personalForm = e.target.closest(".event-personal");
  if (personalForm) {
    e.preventDefault();
    const errorEl = personalForm.querySelector(".form-error");
    if (errorEl) errorEl.textContent = "";
    const submit = personalForm.querySelector("button[type=submit]");
    if (submit) submit.disabled = true;
    try {
      const payload = personalPayload(personalForm, true);
      const saved = await apiRequest("PATCH", `/api/events/${encodeURIComponent(personalForm.dataset.id)}`, payload);
      const date = saved?.date;
      if (eventFollowUpId === personalForm.dataset.id) eventFollowUpId = null;
      pendingCatalogEffortId = null;
      eventPersonalDraft = null;
      eventEditingId = null;
      closeEffortDialog();
      await refreshEvents();
      if (date && document.getElementById("day-dialog")?.open) openDay(date);
      toast("Saved for you.");
      render(true);
    } catch (err) {
      if (errorEl) errorEl.textContent = err.message;
      else toast(err.message, true);
    } finally {
      if (submit) submit.disabled = false;
    }
    return;
  }
  const form = e.target.closest(".event-form");
  if (!form) return;
  e.preventDefault();
  const errorEl = form.querySelector(".form-error");
  if (errorEl) errorEl.textContent = "";
  syncEventKmConstraint(form);
  const data = Object.fromEntries(new FormData(form));
  const sports = window.EVENT_SPORTS || ["run", "swim", "bike", "triathlon", "duathlon", "aquathlon", "walk", "ski"];
  const multi = data.multi_day === "yes";
  data.end_date = multi
    ? String(data.end_date || data.date || "").slice(0, 10)
    : String(data.date || "").slice(0, 10);
  const setEventFormError = (msg) => {
    if (errorEl) errorEl.textContent = msg;
    else toast(msg, true);
  };
  if (multi && data.end_date && data.date && data.end_date < data.date) {
    setEventFormError("End date must be on or after the start date.");
    return;
  }
  if (multi && data.end_date && data.date && data.end_date <= data.date) {
    setEventFormError("Multi-day needs an end date after the start date.");
    return;
  }
  if (multi) {
    const allowed = window.MULTI_DAY_KINDS || ["stage", "camp", "holiday"];
    data.kind = allowed.includes(data.kind) ? data.kind : "stage";
    data.legs = form.classList.contains("from-public") ? [] : readLegsFromEditor(form);
    const active = data.legs.some((leg) => (leg.items || []).length);
    if (!form.classList.contains("from-public") && !active) {
      setEventFormError("Add at least one sport day (or switch to single day).");
      return;
    }
    if (active) deriveEventSummaryFromForm(form, data);
    else data.km = 0.1;
  } else {
    data.kind = "race";
    const sport = sports.includes(data.sport) ? data.sport : "run";
    data.sport = sport;
    const presetId = data.preset || "";
    if (window.isMultiDisciplineSport?.(sport)) {
      const items = readDisciplineItemsFromForm(form);
      if (!items.some((it) => Number(it.km) > 0) && !form.classList.contains("from-public")) {
        setEventFormError("Pick a distance for each discipline.");
        return;
      }
      data.legs = [{ date: data.date, items }];
      deriveEventSummaryFromForm(form, data);
      data.sport = sport;
    } else if (presetId && presetId !== "custom") {
      const km = eventPresetKm(sport, presetId);
      if (km != null) data.km = km;
      const preset = ((window.EVENT_PRESETS || {})[sport] || []).find((p) => p.id === presetId);
      if (preset?.swim) data.swim_m = preset.swim;
      if (preset?.bike) data.bike_km = preset.bike;
      data.legs = [];
    } else {
      data.km = parseDistInput(data.km) || Number(data.km) || 0;
      data.legs = [];
      if (!(Number(data.km) > 0) && !form.classList.contains("from-public")) {
        setEventFormError("Pick a distance.");
        return;
      }
    }
    data.end_date = data.date;
  }
  data.location = clipText(data.location, 80);
  data.is_public = data.is_public === "yes";
  if (form.classList.contains("from-public")) data.event_note = "";
  if (!(Number(data.km) > 0)) data.km = 0.1;
  const sport = sports.includes(data.sport) ? data.sport : (data.sport || "run");
  data.sport = sport;
  const submit = form.querySelector("button[type=submit]");
  if (submit) submit.disabled = true;
  try {
    if (!form.dataset.skipSimilar && !form.classList.contains("from-public") && !data.source_id) {
      const similar = await findSimilarPublicEvents({
        date: data.date,
        km: data.km,
        location: data.location,
        sport,
      });
      if (similar.length) {
        showSimilarEventPrompt(form, similar);
        return;
      }
    }
    delete form.dataset.skipSimilar;
    const editId = form.dataset.editId || eventEditingId || "";
    const isNew = !editId;
    const saved = editId
      ? await apiRequest("PATCH", `/api/events/${encodeURIComponent(editId)}`, data)
      : await apiRequest("POST", "/api/events", data);
    form.reset();
    form.hidden = true;
    delete form.dataset.editId;
    setAgendaEventLocked(form, false);
    hideSimilarEventPrompt(form);
    eventFormDraft = null;
    eventEditingId = null;
    closeEventEditDialog();
    await refreshEvents();
    if (saved?.event_note_skipped) toast("Event saved. The public event note needs a database update before it can be stored.", true);
    else if (editId) toast("Event updated.");
    else if (isNew && hasPlan()) toast(tt("events.addedSupporting", { name: saved?.name || data.name || "Event" }));
    else toast("Event saved.");
    if (isNew && saved) {
      await openEffortDialog(saved, { pendingDeleteOnCancel: true });
      if (hasPlan()) autoNotifyCoachOfEventChange(saved).catch(() => {});
    } else {
      render(true);
    }
  } catch (err) {
    setEventFormError(err.message || "Could not save that event.");
  } finally {
    if (submit) submit.disabled = false;
  }
});

function personalPayload(form, required) {
  const effort = form?.effort?.value || "";
  if (!["easy", "race", "other"].includes(effort)) {
    if (required) throw new Error("Pick easy, race pace, or something else.");
    return null;
  }
  const payload = { effort };
  const noteEl = form.querySelector?.("[name=note]") || form.note;
  if (noteEl) payload.note = noteEl.value || "";
  return payload;
}

document.addEventListener("change", async (e) => {
  if (e.target?.name === "catalog_min_km" || e.target?.name === "catalog_max_km") {
    syncCatalogRangeUi(applyCatalogRangeFromInput(e.target));
    catalogSelectedDay = null;
    render(true);
    return;
  }

  const strengthMode = e.target.closest("[data-action=set-strength-mode]");
  if (strengthMode) {
    const mode = strengthMode.value || strengthMode.dataset.mode;
    if (!mode || typeof saveStrengthMode !== "function") return;
    try {
      await saveStrengthMode(mode);
      render(true);
    } catch (err) {
      toast(err.message || "Could not save strength mode.", true);
    }
    return;
  }

  const legRest = e.target.closest("[data-action=leg-rest]");
  if (legRest) {
    const form = legRest.closest(".event-form, .setup-form");
    if (form && !form.classList.contains("from-public") && !form.dataset.pickedEvent) {
      const legs = readLegsFromEditor(form);
      const legIdx = Number(legRest.dataset.leg);
      if (legs[legIdx]) {
        legs[legIdx].items = legRest.checked ? [] : [defaultLegItem(form)];
        const hidden = legsJsonInput(form);
        if (hidden) hidden.value = JSON.stringify(legs);
        if (form.classList.contains("setup-form")) form.dataset.eventLegsJson = JSON.stringify(legs);
        rebuildEventLegsEditor(form, legs);
        if (form.classList.contains("event-form")) rememberEventForm(form);
      }
    }
    return;
  }
  const eventDateField = e.target.closest(".event-form [name=date], .event-form [name=end_date]");
  if (eventDateField) {
    const form = eventDateField.closest(".event-form");
    if (form) {
      const multi = formIsMultiDay(form);
      if (eventDateField.name === "date" && eventDateField.value) {
        syncEventDurationUi(form, multi);
      }
      if (multi) rebuildEventLegsEditor(form);
      rememberEventForm(form);
    }
    return;
  }
  const eventSportSelect = e.target.closest(".event-form select[name=sport]");
  if (eventSportSelect) {
    const form = eventSportSelect.closest(".event-form");
    if (form && !form.classList.contains("from-public")) {
      paintAgendaDistances(form, eventSportSelect.value, false);
      rememberEventForm(form);
    }
    return;
  }
  const eventPresetSelect = e.target.closest(".event-form .event-single-fields select[name=preset]");
  if (eventPresetSelect) {
    const form = eventPresetSelect.closest(".event-form");
    if (form && !form.classList.contains("from-public")) {
      applyAgendaMainPreset(form);
      rememberEventForm(form);
    }
    return;
  }
  const discKm = e.target.closest(".event-form .event-discipline-chip-edit input[type=number], .event-form .event-discipline-col input[type=number]");
  if (discKm) {
    const form = discKm.closest(".event-form");
    if (form && !form.classList.contains("from-public")) rememberEventForm(form);
    return;
  }
  const legField = e.target.closest(".event-leg-item select, .event-leg-item input");
  if (legField) {
    const form = legField.closest(".event-form, .setup-form");
    if (form && !form.classList.contains("from-public") && !form.dataset.pickedEvent) {
      const item = legField.closest(".event-leg-item");
      if (item && legField.matches('select[name^="leg_sport_"]')) {
        const prevSport = item.dataset.sport || "run";
        const sport = legField.value || "run";
        const presetSel = item.querySelector("[data-leg-dist-preset]");
        const customWrap = item.querySelector(".event-leg-custom");
        const input = item.querySelector("input[type=number]");
        const unitEl = item.querySelector("[data-leg-unit]");
        const raw = String(input?.value || "").trim();
        const km = raw ? legDistParse(prevSport, raw) : 0;
        if (presetSel) {
          presetSel.innerHTML = sportDistanceOptionsHtml(sport, km > 0 ? (matchSportPresetId(sport, km) || "custom") : "");
        }
        if (input) {
          input.value = km > 0 ? legDistDisplay(sport, km) : "";
          input.min = sport === "swim" ? "25" : "0.1";
          input.step = sport === "swim" ? "25" : "0.1";
        }
        if (unitEl) unitEl.textContent = legDistUnit(sport);
        if (customWrap) customWrap.hidden = presetSel?.value !== "custom";
        item.dataset.sport = sport;
      } else if (item && legField.matches("[data-leg-dist-preset]")) {
        const sport = item.dataset.sport || item.querySelector('select[name^="leg_sport_"]')?.value || "run";
        const customWrap = item.querySelector(".event-leg-custom");
        const input = item.querySelector("input[type=number]");
        const presetId = legField.value || "";
        const isCustom = presetId === "custom";
        if (customWrap) customWrap.hidden = !isCustom;
        if (!isCustom && input) {
          const km = presetDistanceKm(sport, presetId);
          input.value = km != null ? legDistDisplay(sport, km) : "";
        }
      }
      syncLegsJson(form);
      if (form.classList.contains("event-form")) rememberEventForm(form);
    }
    return;
  }

  const typeSel = e.target.closest(".log-form [name=type]");
  if (typeSel) {
    const form = typeSel.form;
    const swim = typeSel.value === "swim";
    const unit = form.querySelector("[data-unit]");
    if (unit) unit.textContent = logDistUnit(typeSel.value);
    form.distance.min = swim ? "25" : "0.1";
    form.distance.step = swim ? "25" : "0.01";
    if (swim && form.distance.value && Number(form.distance.value) < 25) form.distance.value = "";
    return;
  }
  const gearType = e.target.closest(".gear-form [name=type]");
  if (gearType) {
    if (typeof syncGearDialogFields === "function") syncGearDialogFields(gearType.form);
    else {
      syncGearNamePlaceholder(gearType.form);
      syncGearWeightVisibility(gearType.form);
      syncShoeFieldsVisibility(gearType.form);
    }
    if (gearType.value === "shoes") applyShoeKindDefault(gearType.form);
    return;
  }
  const shoeKind = e.target.closest(".gear-form [name=shoe_kind]");
  if (shoeKind) {
    applyShoeKindDefault(shoeKind.form);
    return;
  }
  const share = e.target.closest("[data-action=strava-share]");
  if (share) {
    const next = !!share.checked;
    share.disabled = true;
    try {
      const data = await invokeStrava({ action: "share", shareWithCoach: next });
      STRAVA.shareWithCoach = !!data.shareWithCoach;
      render(true);
      toast(next ? "Strava summaries can go to the AI coach." : "Strava sessions stay in your log only.");
    } catch (err) {
      share.checked = !next;
      toast(err.message || "Could not update Strava sharing.", true);
    } finally {
      share.disabled = false;
    }
    return;
  }
  const sel = e.target.closest("[data-action=assign-gear]");
  if (!sel) return;
  try {
    await apiRequest("POST", "/api/activity-gear", { activity: sel.dataset.activity, gearId: sel.value || null });
    GEAR = await loadGear();
    render(true);
    if (sel.dataset.date) openDay(sel.dataset.date);
    toast(sel.value ? "Gear assigned." : "Gear cleared.");
  } catch (err) {
    toast(err.message, true);
  }
});

document.addEventListener("input", (e) => {
  if (e.target?.name === "catalog_min_km" || e.target?.name === "catalog_max_km") {
    // Keep drag smooth: update label/track only; apply results on change.
    syncCatalogRangeUi(applyCatalogRangeFromInput(e.target));
    return;
  }
  if (e.target?.name === "catalog_q") {
    clearTimeout(e.target._catalogT);
    e.target._catalogT = setTimeout(() => {
      catalogFilters = { ...catalogFilters, q: e.target.value || "" };
      catalogMonth = null;
      catalogSelectedDay = null;
      render(true);
      queueMicrotask(() => {
        const input = document.querySelector("input[name=catalog_q]");
        if (input) {
          input.focus();
          const len = input.value.length;
          try { input.setSelectionRange(len, len); } catch { /* ignore */ }
        }
      });
    }, 220);
    return;
  }
  const personal = e.target.closest?.(".event-personal.is-followup");
  if (personal && (e.target.name === "note" || e.target.name === "effort")) {
    rememberEventPersonal(personal);
  }
  const eventForm = e.target.closest?.(".event-form");
  if (eventForm && !eventForm.hidden) rememberEventForm(eventForm);
  const form = e.target.closest?.(".settings-form[data-settings=password]");
  if (!form || !["password", "confirm", "current"].includes(e.target.name)) return;
  if (typeof window.paintPasswordRules === "function") window.paintPasswordRules(form);
  const errorEl = form.querySelector(".form-error");
  if (errorEl) errorEl.textContent = "";
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeAccountMenu();
    closeNavMoreMenu();
  }
  const chatInput = e.target.closest?.(".coach-chat-form textarea");
  if (chatInput && e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (chatInput.disabled) return;
    chatInput.form?.requestSubmit();
    return;
  }
  if (e.key !== "Enter" && e.key !== " ") return;
  const day = e.target.closest?.(".day.clickable, .today-card-hit");
  if (day?.dataset?.date) {
    e.preventDefault();
    openDay(day.dataset.date);
  }
});

document.addEventListener("toggle", (e) => {
  const el = e.target;
  if (!(el instanceof HTMLDetailsElement) || !el.classList.contains("week")) return;
  const wk = Number((el.id.match(/^plan-w(\d+)$/) || [])[1]);
  if (!wk) return;
  if (!PLAN_OPEN_WEEKS) PLAN_OPEN_WEEKS = readOpenPlanWeeks();
  rememberPlanWeek(wk, el.open);
  if (currentRoute() === "plan") syncPlanWeekPath(el.open ? wk : PLAN_FOCUS_WEEK);
}, true);

window.addEventListener("popstate", () => {
  if (!APP_READY && window.CURRENT_USER_ID && typeof window.bootApp === "function") {
    showAppLoading();
    window.bootApp();
    return;
  }
  render();
});
let APP_READY = false;
let APP_BOOTING = null;
let APP_BOOT_GEN = 0;
window.isAppReady = function isAppReady() {
  return APP_READY;
};

function showAppLoading() {
  const app = document.getElementById("app");
  if (!app) return;
  if (!app.querySelector(":scope > .auth-loading")) {
    app.innerHTML = `<p class="muted auth-loading">Loading…</p>`;
  }
  app.dataset.route = "";
  app.dataset.sport = "";
}

window.bootApp = function bootApp() {
  if (typeof window.restorePlanDayAccessors === "function") window.restorePlanDayAccessors();
  if (currentRoute() === "setup") {
    // Returning users with a plan must not get stuck on leftover /setup.
    if (hasPlan()) {
      history.replaceState(null, "", "/home" + location.search);
      document.body.classList.remove("onboarding");
      // Fall through and boot Home.
    } else {
      const hasSetupUi = document.querySelector(".setup-form, .setup-connect-step, .setup-creating");
      if (typeof window.renderOnboarding === "function" && !hasSetupUi) {
        window.renderOnboarding();
      }
      return Promise.resolve();
    }
  }
  // /create-plan boots like Home, then render() opens the create dialog over it.
  document.body.classList.remove("onboarding");
  if (APP_READY) {
    if (hasPlan() && typeof window.syncPlanDates === "function") window.syncPlanDates();
    render(true);
    if (hasPlan()) {
      return loadEvents()
        .then(async (events) => {
          EVENTS = events;
          try { await syncPlanWithAgendaEvents(EVENTS); } catch { /* best-effort */ }
          render(true);
        })
        .catch(() => {});
    }
    return Promise.resolve();
  }
  if (APP_BOOTING) return APP_BOOTING;
  const bootUserId = window.CURRENT_USER_ID;
  const gen = APP_BOOT_GEN;
  showAppLoading();
  APP_BOOTING = (async () => {
    if (hasPlan() && typeof window.syncPlanDates === "function") window.syncPlanDates();
    if (typeof window.loadActivityTypes === "function") {
      try { await window.loadActivityTypes(sb); } catch { /* seed fallback */ }
    }
    const [acts, events, feedback, busy, changes, gear, messages] = await Promise.all([
      loadActivities(),
      loadEvents(),
      loadFeedback(),
      hasPlan() ? loadBusy() : Promise.resolve({}),
      hasPlan() ? loadChanges() : Promise.resolve([]),
      loadGear(),
      hasPlan() ? loadCoachMessages() : Promise.resolve([]),
    ]);
    if (gen !== APP_BOOT_GEN || window.CURRENT_USER_ID !== bootUserId) return;
    if (typeof syncYearSports === "function") syncYearSports(acts);
    ACTS = acts;
    EVENTS = events;
    FEEDBACK = feedback;
    BUSY = busy;
    CHANGES = changes;
    GEAR = gear;
    COACH_MESSAGES = messages;
    try {
      if (hasPlan()) await syncPlanWithAgendaEvents(EVENTS);
    } catch (err) {
      console.warn("Could not weave agenda events into plan", err);
    }
    await loadWellness();
    if (gen !== APP_BOOT_GEN || window.CURRENT_USER_ID !== bootUserId) return;
    if (hasPlan() && typeof window.refreshFitnessPaces === "function") {
      try { await window.refreshFitnessPaces(ACTS); } catch { /* keep generic paces */ }
    }
    if (gen !== APP_BOOT_GEN || window.CURRENT_USER_ID !== bootUserId) return;
    await Promise.all([loadGarminStatus(), loadStravaStatus()]);
    if (gen !== APP_BOOT_GEN || window.CURRENT_USER_ID !== bootUserId) return;
    await maybeHandleStravaCallback();
    if (gen !== APP_BOOT_GEN || window.CURRENT_USER_ID !== bootUserId) return;
    if (hasPlan()) {
      loadPlanReviewNote();
      await Promise.all([loadProgressReport(), loadWeekFeedbackStamp()]);
    }
    if (gen !== APP_BOOT_GEN || window.CURRENT_USER_ID !== bootUserId) return;
    APP_READY = true;
    if (hasPlan() && !(typeof window.isViewingAsUser === "function" && window.isViewingAsUser())) {
      // Coach extras must not block login — a throw here used to dump users back
      // on the sign-in card with a PostgREST / stack-overflow error.
      // Skip entirely while admin is in read-only view-as mode.
      try {
        const adapted = await queueWeekAdaptations(today());
        if (gen !== APP_BOOT_GEN || window.CURRENT_USER_ID !== bootUserId) return;
        const queued = await queueStageReviews(today());
        if (gen !== APP_BOOT_GEN || window.CURRENT_USER_ID !== bootUserId) return;
        if (queued) await sendCoachRequest({ silent: true });
        else await resumeCoachJob();
        await resumeFeedbackJob();
        if (adapted) render(true);
      } catch (err) {
        console.warn("Boot coach extras failed", err);
      }
    }
    if (gen !== APP_BOOT_GEN || window.CURRENT_USER_ID !== bootUserId) return;
    render(true);
    maybeToastShoeWear();
    // Do not auto-sync Garmin/Strava on boot/refresh — only the Sync button / Connections actions.
  })().finally(() => {
    if (gen === APP_BOOT_GEN) APP_BOOTING = null;
  });
  return APP_BOOTING;
};

window.resetApp = function resetApp() {
  APP_BOOT_GEN += 1;
  APP_READY = false;
  APP_BOOTING = null;
  window.VIEW_AS = null;
  window.IS_ADMIN = false;
  window.ADMIN_MFA_REQUIRED = false;
  window.ADMIN_MFA_OK = true;
  if (typeof window.paintViewAsBanner === "function") window.paintViewAsBanner();
  ACTS = [];
  EVENTS = [];
  FEEDBACK = { weeks: {}, activities: {} };
  BUSY = {};
  CHANGES = [];
  COACH_MESSAGES = [];
  COACH_CHAT_SHEET_OPEN = false;
  COACH_CHAT_UNREAD = false;
  GEAR = { items: [], assignments: {} };
  window.WELLNESS = {};
  window.TRAINING_METRICS = null;
  try {
    localStorage.removeItem(`wellness-days:${CURRENT_USER_ID || "anon"}`);
    localStorage.removeItem(`training-metrics:${CURRENT_USER_ID || "anon"}`);
  } catch { /* ignore */ }
  GARMIN = { connected: false, lastSyncAt: null, lastSyncStatus: null, lastError: null, loaded: false };
  STRAVA = { connected: false, shareWithCoach: false, lastSyncAt: null, lastSyncStatus: null, lastError: null, needsReconnectForZones: false, loaded: false };
  window.AUTO_SYNC_TRIED = false;
  STRAVA_CALLBACK_HANDLED = false;
  PLAN_OPEN_WEEKS = null;
  PLAN_FOCUS_WEEK = null;
  HOME_WEEK = null;
  PROGRESS_STATUS = "idle";
  PROGRESS_REPORT = null;
  PLAN_REVIEW_NOTE = null;
  COACH_STATUS = "idle";
  FEEDBACK_STATUS = "idle";
  WEEK_FEEDBACK_STAMP = null;
  clearTimeout(PROGRESS_POLL);
  clearTimeout(COACH_POLL);
  clearTimeout(FEEDBACK_POLL);
  if (typeof window.resetPlanLoad === "function") window.resetPlanLoad();
  else if (typeof window.clearPlanRow === "function") window.clearPlanRow();
  else window.CURRENT_PLAN = null;
  window.CURRENT_USER_ID = null;
  window.CURRENT_PROFILE = null;
  window.CURRENT_USER_EMAIL = "";
  document.body.classList.remove("onboarding");
  // Leave every app route (incl. /profile) so sign-in isn't stuck under a deep link
  // and a hard refresh cannot briefly paint the previous account's page.
  // Prefer /home over bare "/" so re-login paints Home without a blank main.
  const pathBase = location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "";
  if (pathBase && pathBase !== "index.html" && pathBase !== "home") {
    history.replaceState(null, "", "/home" + (location.search || ""));
  } else if (!pathBase || pathBase === "index.html") {
    history.replaceState(null, "", "/home" + (location.search || ""));
  }
  const app = document.getElementById("app");
  if (app) {
    delete app.dataset.route;
    delete app.dataset.sport;
    app.hidden = false;
    app.removeAttribute("hidden");
  }
  if (typeof syncCoachChatUi === "function") syncCoachChatUi();
};

let COACH_CHAT_RESIZE_T = null;
window.addEventListener("resize", () => {
  clearTimeout(COACH_CHAT_RESIZE_T);
  COACH_CHAT_RESIZE_T = setTimeout(() => {
    if (typeof syncCoachChatUi === "function") syncCoachChatUi();
  }, 120);
});

window.addEventListener("tp:languagechange", () => {
  if (typeof window.applyDomI18n === "function") window.applyDomI18n();
  if (APP_READY) render(true);
});
