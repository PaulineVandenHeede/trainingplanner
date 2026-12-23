/**
 * Monthly Recap + TrainingPal Wrapped — Profile entry, overlays, PNG share.
 * Tone: hype + roast (combo). Live data from ACTS / EVENTS / plan helpers.
 */
(() => {
  const MONTH_MIN_SESSIONS = 3;
  const YEAR_MIN_SESSIONS = 10;
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const PR_BUCKETS = [
    { id: "5k", label: "5K", minKm: 4.8, maxKm: 5.2 },
    { id: "10k", label: "10K", minKm: 9.7, maxKm: 10.5 },
    { id: "half", label: "Half marathon", minKm: 20.5, maxKm: 21.5 },
    { id: "marathon", label: "Marathon", minKm: 41.5, maxKm: 42.8 },
  ];

  const state = {
    mode: null, // "month" | "wrapped"
    slide: 0,
    month: null,
    year: null,
    athlete: null,
    slides: [],
  };

  function t(key, vars) {
    if (typeof tt === "function") {
      const v = tt(key, vars);
      if (v && v !== key) return v;
    }
    return fallbackCopy(key, vars);
  }

  function fallbackCopy(key, vars = {}) {
    const map = {
      "recap.monthEyebrow": "Monthly recap",
      "recap.monthTitle": "{month} Recap",
      "recap.monthTeaser": "{month} stacked — {sessions} sessions, {deviations} deviations",
      "recap.monthShare": "Share {month}",
      "recap.monthOpen": "Open story →",
      "recap.wrappedEyebrow": "Year in review",
      "recap.wrappedTitle": "Your {year} Wrapped",
      "recap.wrappedTeaser": "{year} Wrapped just dropped — hype with a side of roast",
      "recap.wrappedOpen": "Open story →",
      "recap.chip": "Chaotic good",
      "recap.shareThis": "Share this",
      "recap.shareYear": "Share your year",
      "recap.close": "Close",
      "recap.sharing": "Preparing share…",
      "recap.shareDone": "Ready to share",
      "recap.shareFail": "Couldn’t share — try again",
      "recap.downloaded": "Saved image",
    };
    let s = map[key] || key;
    Object.keys(vars).forEach((k) => {
      s = s.replace(new RegExp(`\\{${k}\\}`, "g"), String(vars[k]));
    });
    return s;
  }

  function escLocal(s) {
    if (typeof esc === "function") return esc(s);
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function athleteName() {
    return window.CURRENT_PROFILE?.username || window.CURRENT_USER_EMAIL?.split("@")[0] || "Athlete";
  }

  function raceLabel() {
    if (typeof eventLabel === "function") {
      const label = eventLabel();
      if (label && label !== "race") return label;
    }
    const upcoming = typeof upcomingEventsList === "function" ? upcomingEventsList(new Date()) : [];
    if (upcoming[0]?.name) return upcoming[0].name;
    return "your next start line";
  }

  function daysInMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
  }

  function monthRange(year, monthIndex) {
    const from = `${year}-${String(monthIndex + 1).padStart(2, "0")}-01`;
    const last = daysInMonth(year, monthIndex);
    const to = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
    return { from, to, days: last };
  }

  function actsInRange(acts, from, to) {
    return (acts || []).filter((a) => a.date && a.date >= from && a.date <= to);
  }

  function activeDaysCount(acts) {
    return new Set((acts || []).map((a) => a.date).filter(Boolean)).size;
  }

  function totalHours(acts) {
    const sec = (acts || []).reduce((s, a) => s + (typeof durationSec === "function" ? durationSec(a.time) : 0), 0);
    return Math.round((sec / 3600) * 10) / 10;
  }

  function sportLabel(cat) {
    if (typeof window.activityFamilyLabel === "function") return window.activityFamilyLabel(cat);
    if (typeof YEAR_SPORT_LABEL === "function") return YEAR_SPORT_LABEL(cat);
    if (typeof tt === "function") {
      const v = tt(`sport.${cat}`);
      if (v && v !== `sport.${cat}`) return v;
    }
    return String(cat || "");
  }

  function sportDistLabel(cat, kmOrM) {
    if (typeof fmtSportDist === "function") return fmtSportDist(cat, kmOrM);
    if (cat === "swim") {
      const n = Number(kmOrM) || 0;
      return n >= 1000 ? `${(n / 1000).toFixed(1)} km` : `${Math.round(n)} m`;
    }
    if (typeof fmtDistWithUnit === "function") return fmtDistWithUnit(kmOrM, 1);
    return `${Number(kmOrM || 0).toFixed(1)} km`;
  }

  function buildSportMix(acts) {
    const cats = typeof window.activityYearSports === "function"
      ? window.activityYearSports(acts)
      : ["run", "bike", "swim", "walk", "ski", "ebike", "strength", "water", "other"];
    const totals = {};
    let totalSec = 0;
    let totalSessions = 0;
    (acts || []).forEach((a) => {
      if (!a.cat) return;
      if (!totals[a.cat]) totals[a.cat] = { cat: a.cat, sec: 0, sessions: 0, rawDist: 0 };
      const sec = typeof durationSec === "function" ? durationSec(a.time) : 0;
      totals[a.cat].sec += sec;
      totals[a.cat].sessions += 1;
      totals[a.cat].rawDist += Number(a.dist) || 0;
      totalSec += sec;
      totalSessions += 1;
    });
    const useSessions = !(totalSec > 0);
    const weight = useSessions ? totalSessions : totalSec;
    if (!(weight > 0)) return [];
    const rows = Object.values(totals)
      .map((trow) => {
        const w = useSessions ? trow.sessions : trow.sec;
        const pct = Math.round((w / weight) * 100);
        return {
          cat: trow.cat,
          label: sportLabel(trow.cat),
          sessions: trow.sessions,
          km: trow.cat === "swim" ? trow.rawDist : trow.rawDist,
          dist: sportDistLabel(trow.cat, trow.rawDist),
          pct,
        };
      })
      .filter((r) => r.pct > 0)
      .sort((a, b) => b.pct - a.pct);
    // Fix rounding so pct sum ≈ 100
    const sum = rows.reduce((s, r) => s + r.pct, 0);
    if (rows.length && sum !== 100) rows[0].pct += 100 - sum;
    return rows;
  }

  function collapseSports(sports, limit = 3) {
    const sorted = [...(sports || [])].sort((a, b) => (b.pct || 0) - (a.pct || 0));
    if (sorted.length <= limit) return sorted;
    const top = sorted.slice(0, limit);
    const rest = sorted.slice(limit);
    const pct = rest.reduce((sum, s) => sum + (s.pct || 0), 0);
    const sessions = rest.reduce((sum, s) => sum + (s.sessions || 0), 0);
    const km = rest.reduce((sum, s) => sum + (s.km || 0), 0);
    return [
      ...top,
      {
        cat: "other",
        label: "Other",
        pct,
        sessions,
        km,
        dist: rest.map((s) => s.label).join(" · "),
      },
    ];
  }

  function planWindowStats(acts, fromYmd, toYmd, now) {
    if (typeof hasPlan !== "function" || !hasPlan() || !Array.isArray(WEEKS) || !WEEKS.length) {
      return { planned: 0, done: 0, adherencePct: 0, deviations: 0 };
    }
    let planned = 0;
    let done = 0;
    WEEKS.forEach((week) => {
      (week.days || []).forEach((day, i) => {
        const date = addDays(weekStart(week.wk), i);
        const ds = ymd(date);
        if (ds < fromYmd || ds > toYmd) return;
        if (date > now) return;
        const kind = typeof window.dayKind === "function" ? window.dayKind(day) : (day?.kind || day?.[0]);
        const label = typeof window.dayLabel === "function" ? window.dayLabel(day) : (day?.label || day?.[1] || "");
        const km = typeof window.dayKm === "function" ? window.dayKm(day) : (Number(day?.km ?? day?.[2]) || null);
        const wanted = plannedSportCats(kind);
        if (!wanted.length || (typeof BUSY !== "undefined" && BUSY[ds])) return;
        // Same rule as plan "missed": only sessions that matter for the goal event.
        if (typeof sessionMattersForEvent === "function" && !sessionMattersForEvent(kind, label)) return;
        planned += 1;
        const dayActs = (acts || []).filter((a) => a.date === ds);
        const plan = {
          week,
          i,
          kind,
          label: typeof fmtPlanLabel === "function" ? fmtPlanLabel(label) : label,
          km,
          hours: typeof window.dayHours === "function" ? window.dayHours(day) : null,
          legs: typeof window.dayLegs === "function" ? window.dayLegs(day) : null,
          day,
        };
        // planDayDone counts a match only when the activity is on the planned day.
        if (typeof planDayDone === "function" && planDayDone(plan, dayActs, acts)) done += 1;
      });
    });
    const adherencePct = planned ? Math.round((done / planned) * 100) : 0;
    return { planned, done, adherencePct, deviations: Math.max(0, planned - done) };
  }

  function nicknameFor({ adherencePct = 0, deviations = 0, planned = 0, activeDays = 0, daysInPeriod = 30, sessions = 0 } = {}) {
    const rate = daysInPeriod ? activeDays / daysInPeriod : 0;
    if (planned > 0) {
      if (adherencePct >= 80) {
        return { combo: "Iron calendar", honest: "Steady builder", hype: "Iron calendar", roast: "Plan loyalist" };
      }
      if (adherencePct >= 55) {
        return { combo: "Chaotic good", honest: "Steady builder", hype: "Mostly locked in", roast: "Plan-adjacent athlete" };
      }
      if (deviations >= 8 || rate >= 0.4) {
        return { combo: "Chaotic good", honest: "Volume first", hype: "Still showing up", roast: "Plan-adjacent athlete" };
      }
      return { combo: "Plan-adjacent athlete", honest: "Quiet month", hype: "Building quietly", roast: "Plan-adjacent athlete" };
    }
    if (rate >= 0.55 || sessions >= 20) return { combo: "Iron calendar", honest: "Steady builder", hype: "Iron calendar", roast: "Volume menace" };
    if (rate >= 0.35 || sessions >= 10) return { combo: "Steady builder", honest: "Steady builder", hype: "Consistent", roast: "Quietly stacking" };
    return { combo: "Getting started", honest: "Getting started", hype: "Warming up", roast: "Plot loading" };
  }

  /** Performance band for dynamic copy: "fire" | "solid" | "messy" | "quiet" */
  function performanceBand({ adherencePct = 0, planned = 0, activeDays = 0, daysInPeriod = 30, sessions = 0, deviations = 0 } = {}) {
    const rate = daysInPeriod ? activeDays / daysInPeriod : 0;
    if (planned > 0 && adherencePct >= 80 && rate >= 0.4) return "fire";
    if (planned > 0 && adherencePct >= 55) return "solid";
    if (planned > 0 && (deviations >= 6 || adherencePct < 45)) return rate >= 0.35 ? "messy" : "quiet";
    if (rate >= 0.55 || sessions >= 22) return "fire";
    if (rate >= 0.35 || sessions >= 12) return "solid";
    if (rate >= 0.2 || sessions >= 6) return "messy";
    return "quiet";
  }

  function monthCopy(m) {
    const band = performanceBand({
      adherencePct: m.adherencePct,
      planned: m.plannedSessions,
      activeDays: m.activeDays,
      daysInPeriod: m.daysInMonth,
      sessions: m.sessions,
      deviations: m.deviations,
    });
    const top = collapseSports(m.sports, 3)[0];
    const eventBit = m.events?.length
      ? m.events.length === 1
        ? ` + ${m.events[0].name}`
        : ` + ${m.events.length} events`
      : "";

    const headlines = {
      fire: "You stacked a month",
      solid: "A month that counted",
      messy: "Chaotic — but moving",
      quiet: "Quiet month, still logged",
    };
    let teaser;
    if (band === "fire") {
      teaser = m.plannedSessions
        ? `${m.activeDays} days lit · ${m.adherencePct}% plan hit${eventBit}`
        : `${m.activeDays} days lit · ${m.sessions} sessions · ${m.hours}h${eventBit}`;
    } else if (band === "solid") {
      teaser = m.plannedSessions
        ? `${m.sessions} sessions · ${m.adherencePct}% locked in · ${m.deviations} freestyle days`
        : `${m.sessions} sessions · ${m.hours}h · ${top ? top.label : "mixed"} heavy`;
    } else if (band === "messy") {
      teaser = m.plannedSessions
        ? `${m.deviations} plan deviations · still ${m.activeDays} active days (iconic)`
        : `${m.sessions} sessions on your terms · ${m.signatureWeekday}s showed up`;
    } else {
      teaser = `${m.sessions} sessions · ${m.activeDays} active days — plot still loading`;
    }

    return { headline: headlines[band], teaser, band };
  }

  function wrappedCopy(y, athlete) {
    const band = performanceBand({
      adherencePct: y.adherencePct,
      planned: y.plannedSessions,
      activeDays: y.activeDays,
      daysInPeriod: 365,
      sessions: y.sessions,
      deviations: y.deviations,
    });
    // Year-to-date: scale band by active-days density (~0.4+ is strong for a year)
    const start = parseDate(`${y.label}-01-01`);
    const elapsedDays = Math.max(1, Math.round((Date.now() - start.getTime()) / 864e5) + 1);
    const yearRate = y.activeDays / Math.min(365, elapsedDays);
    let yearBand = band;
    if (yearRate >= 0.45 && y.sessions >= 80) yearBand = "fire";
    else if (yearRate >= 0.28 || y.sessions >= 40) yearBand = yearBand === "quiet" ? "solid" : yearBand;

    const top = collapseSports(y.sports, 3)[0];
    const top2 = collapseSports(y.sports, 3)[1];
    const name = athlete?.name || "Athlete";

    const introLine = {
      fire: "A year that slapped. Receipts everywhere.",
      solid: "Consistent enough to brag. Messy enough to be real.",
      messy: "We kept the receipts. Some pages are… interpretive.",
      quiet: "A quieter year on paper — still a year on the board.",
    }[yearBand];

    const volumeTitle = y.activeDays >= 150
      ? "Your year in one number"
      : y.activeDays >= 80
        ? "Days that counted"
        : "The days you showed up";

    let sportsLine = "Elite mix. No notes.";
    if (top && top.pct >= 60) {
      sportsLine = `${top.pct}% ${top.label.toLowerCase()} — we know who you are.`;
    } else if (top && top2 && top.pct + top2.pct >= 75) {
      sportsLine = `${top.label} + ${top2.label} ran the year. Everyone else was supporting cast.`;
    } else if (top) {
      sportsLine = `Led by ${top.label} at ${top.pct}%. Balanced chaos.`;
    }

    let planTitle = "Loyalty program";
    let planLine = `${y.deviations} freestyle moments. Certified ${y.nickname.combo}.`;
    let planVoice = "roast";
    if (y.plannedSessions) {
      if (y.adherencePct >= 80) {
        planTitle = "Plan crush mode";
        planLine = `${y.doneSessions} planned sessions banked. ${y.nickname.combo} energy.`;
        planVoice = "hype";
      } else if (y.adherencePct >= 55) {
        planTitle = "Loyalty program";
        planLine = `${y.adherencePct}% locked in · ${y.deviations} freestyle moments. Certified ${y.nickname.combo}.`;
        planVoice = "roast";
      } else {
        planTitle = "Plan? Interpretive";
        planLine = `${y.deviations} deviations vs ${y.doneSessions} done. Still somehow ${y.activeDays} active days.`;
        planVoice = "roast";
      }
    }

    const arcTitle = y.longestStreakWeeks >= 8
      ? "Your year peaked in"
      : y.longestStreakWeeks >= 4
        ? "When it clicked"
        : "A month that mattered";

    let eventsTitle = "Start lines";
    let eventsVoice = y.events?.dns ? "roast" : "hype";
    if (y.events?.completed >= 4) eventsTitle = "Bib collection";
    else if (y.events?.completed === 1) eventsTitle = "The one that counted";
    else if (y.events?.dns) eventsTitle = "Start lines (with footnotes)";

    let prsTitle = "You got faster";
    if (y.bestEfforts?.count >= 3) prsTitle = "Record board goes brr";
    else if (y.bestEfforts?.count === 1) prsTitle = "One ceiling, broken";

    return {
      yearBand,
      intro: {
        title: `${name}'s year`,
        line: introLine,
      },
      volume: {
        title: volumeTitle,
        line: `${y.sessions} sessions · ${y.hours} hours`,
      },
      sports: {
        title: top && top.pct >= 55 ? `Mostly ${top.label.toLowerCase()}` : "You are what you train",
        line: sportsLine,
      },
      plan: {
        title: planTitle,
        line: planLine,
        voice: planVoice,
      },
      arc: {
        title: arcTitle,
      },
      events: {
        title: eventsTitle,
        voice: eventsVoice,
      },
      prs: {
        title: prsTitle,
      },
    };
  }

  function signatureWeekday(acts) {
    const counts = Array(7).fill(0);
    (acts || []).forEach((a) => {
      if (!a.date) return;
      const d = parseDate(a.date);
      if (!Number.isNaN(d.getTime())) counts[d.getDay()] += 1;
    });
    let best = 1; // prefer Monday default
    let max = -1;
    counts.forEach((n, i) => {
      if (n > max) {
        max = n;
        best = i;
      }
    });
    return WEEKDAYS[best];
  }

  function timeClub(acts) {
    const buckets = { dawn: 0, morning: 0, midday: 0, afternoon: 0, evening: 0 };
    (acts || []).forEach((a) => {
      const raw = a.datetime || a.date;
      if (!raw) return;
      const d = new Date(String(raw).replace(" ", "T"));
      if (Number.isNaN(d.getTime())) return;
      const h = d.getHours();
      if (h < 8) buckets.dawn += 1;
      else if (h < 11) buckets.morning += 1;
      else if (h < 14) buckets.midday += 1;
      else if (h < 17) buckets.afternoon += 1;
      else buckets.evening += 1;
    });
    const labels = {
      dawn: "Dawn patrol",
      morning: "Morning crew",
      midday: "Midday movers",
      afternoon: "Afternoon shift",
      evening: "Night owl",
    };
    let best = "dawn";
    let max = -1;
    Object.keys(buckets).forEach((k) => {
      if (buckets[k] > max) {
        max = buckets[k];
        best = k;
      }
    });
    return { timeClub: best, timeClubLabel: labels[best] };
  }

  function eventEmoji(ev) {
    const sport = String(ev?.sport || "").toLowerCase();
    if (sport === "triathlon" || sport === "tri") return "🏅";
    if (sport === "bike") return "🚴";
    if (sport === "swim") return "🏊";
    if (sport === "run") return "🏃";
    return "🏁";
  }

  function eventsInRange(from, to, now, acts) {
    const list = (typeof EVENTS !== "undefined" ? EVENTS : []) || [];
    const inRange = list.filter((e) => {
      const d = typeof eventDay === "function" ? eventDay(e) : e.date;
      return d && d >= from && d <= to;
    });
    const completed = [];
    let missed = null;
    inRange.forEach((e) => {
      const d = eventDay(e);
      const past = parseDate(d) <= now;
      const done = typeof eventIsDone === "function" ? eventIsDone(e, acts) : false;
      const shortDate = fmt(parseDate(d), { day: "numeric", month: "short" });
      if (done) {
        completed.push({
          emoji: eventEmoji(e),
          name: e.name || "Event",
          date: shortDate,
          result: "Finished",
        });
      } else if (past && !missed) {
        missed = { emoji: "👻", name: e.name || "Event", date: shortDate };
      }
    });
    return {
      entered: inRange.length,
      completed: completed.length,
      dns: missed ? 1 : 0,
      list: completed,
      missed,
      monthList: completed.map((e) => ({ emoji: e.emoji, name: e.name, date: e.date })),
    };
  }

  function formatClock(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function formatDelta(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (m < 60) return r ? `${m}:${String(r).padStart(2, "0")}` : `${m}m`;
    const h = Math.floor(m / 60);
    const mm = m % 60;
    return `${h}:${String(mm).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function bestInBucket(acts, bucket) {
    let best = null;
    (acts || []).forEach((a) => {
      if (a.cat !== "run") return;
      const km = Number(a.dist) || 0;
      if (km < bucket.minKm || km > bucket.maxKm) return;
      const sec = typeof durationSec === "function" ? durationSec(a.time) : 0;
      if (!(sec > 0)) return;
      if (!best || sec < best.sec) {
        best = { sec, date: a.date, value: formatClock(sec) };
      }
    });
    return best;
  }

  function buildBestEfforts(acts, year) {
    const yearStr = String(year);
    const yearActsList = (acts || []).filter((a) => a.date && a.date.startsWith(yearStr));
    const priorActs = (acts || []).filter((a) => a.date && a.date < `${yearStr}-01-01`);
    const list = [];
    PR_BUCKETS.forEach((bucket) => {
      const yearBest = bestInBucket(yearActsList, bucket);
      if (!yearBest) return;
      const priorBest = bestInBucket(priorActs, bucket);
      if (!priorBest || !(yearBest.sec < priorBest.sec)) return;
      const deltaSec = priorBest.sec - yearBest.sec;
      const when = yearBest.date
        ? fmt(parseDate(yearBest.date), { month: "short" })
        : "";
      list.push({
        sport: "run",
        label: bucket.label,
        value: yearBest.value,
        when,
        delta: `−${formatDelta(deltaSec)}`,
        deltaSec,
      });
    });
    list.sort((a, b) => (b.deltaSec || 0) - (a.deltaSec || 0));
    const top = list.slice(0, 3);
    return { count: top.length, list: top };
  }

  function definingMonth(acts, year, now) {
    const curMonth = now.getFullYear() === year ? now.getMonth() : 11;
    let bestIdx = 0;
    let bestDays = -1;
    for (let i = 0; i <= curMonth; i += 1) {
      const { from, to } = monthRange(year, i);
      const days = activeDaysCount(actsInRange(acts, from, to));
      if (days > bestDays) {
        bestDays = days;
        bestIdx = i;
      }
    }
    return MONTH_NAMES[bestIdx];
  }

  function bestWeekStats(acts, year, now) {
    if (typeof yearWeekStarts !== "function" || typeof weekSportStats !== "function") {
      return { label: "—", sessions: 0, hours: 0 };
    }
    const weeks = yearWeekStarts(year);
    let best = null;
    weeks.forEach((start) => {
      if (start > now) return;
      const from = ymd(start);
      const to = ymd(addDays(start, 6));
      const weekActs = actsInRange(acts, from, to);
      const hours = totalHours(weekActs);
      const sessions = weekActs.length;
      if (!best || hours > best.hours || (hours === best.hours && sessions > best.sessions)) {
        best = {
          label: `Wk of ${fmt(start, { day: "numeric", month: "short" })}`,
          sessions,
          hours,
        };
      }
    });
    return best || { label: "—", sessions: 0, hours: 0 };
  }

  function buildMonthRecap(acts, now) {
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const year = prev.getFullYear();
    const monthIndex = prev.getMonth();
    const { from, to, days } = monthRange(year, monthIndex);
    const rows = actsInRange(acts, from, to);
    if (rows.length < MONTH_MIN_SESSIONS) return null;
    const plan = planWindowStats(acts, from, to, now);
    const sports = buildSportMix(rows);
    const events = eventsInRange(from, to, now, acts);
    const club = timeClub(rows);
    const activeDays = activeDaysCount(rows);
    const sessions = rows.length;
    const nick = nicknameFor({
      adherencePct: plan.adherencePct,
      deviations: plan.deviations,
      planned: plan.planned,
      activeDays,
      daysInPeriod: days,
      sessions,
    });
    const month = {
      label: `${MONTH_NAMES[monthIndex]} ${year}`,
      short: MONTH_NAMES[monthIndex],
      year,
      monthIndex,
      from,
      to,
      activeDays,
      daysInMonth: days,
      sessions,
      hours: totalHours(rows),
      adherencePct: plan.adherencePct,
      plannedSessions: plan.planned,
      doneSessions: plan.done,
      deviations: plan.deviations,
      signatureWeekday: signatureWeekday(rows),
      ...club,
      sports,
      events: events.monthList,
      nickname: nick,
      chip: nick.combo,
    };
    month.copy = monthCopy(month);
    return month;
  }

  function buildYearWrapped(acts, now) {
    const year = now.getFullYear();
    const from = `${year}-01-01`;
    const to = ymd(now);
    const rows = actsInRange(acts, from, to);
    if (rows.length < YEAR_MIN_SESSIONS) return null;
    const plan = planWindowStats(acts, from, to, now);
    const sports = buildSportMix(rows);
    const events = eventsInRange(from, to, now, acts);
    const club = timeClub(rows);
    const streaks = typeof weeklyStreaks === "function" ? weeklyStreaks(acts, now) : { longest: 0 };
    const activeDays = activeDaysCount(rows);
    const sessions = rows.length;
    const nick = nicknameFor({
      adherencePct: plan.adherencePct,
      deviations: plan.deviations,
      planned: plan.planned,
      activeDays,
      daysInPeriod: 365,
      sessions,
    });
    const bestWeek = bestWeekStats(rows, year, now);
    return {
      label: String(year),
      activeDays,
      sessions,
      hours: totalHours(rows),
      adherencePct: plan.adherencePct,
      plannedSessions: plan.planned,
      doneSessions: plan.done,
      deviations: plan.deviations,
      longestStreakWeeks: streaks.longest || 0,
      signatureWeekday: signatureWeekday(rows),
      ...club,
      definingMonth: definingMonth(rows, year, now),
      bestWeek,
      nickname: nick,
      sports,
      events,
      bestEfforts: buildBestEfforts(acts, year),
    };
  }

  /* ——— HTML bits ——— */
  function tpWordmark() {
    return `<div class="tp-mark">Training<span>Pal</span></div>`;
  }

  function sportBars(sports) {
    const rows = collapseSports(sports, 3);
    return `
      <div class="recap-sport-bars">
        ${rows
          .map(
            (s) => `
          <div class="recap-sport-row">
            <span>${escLocal(s.label)}</span>
            <div class="track"><div class="fill k-${escLocal(s.cat)}" style="width:${s.pct}%"></div></div>
            <span>${s.pct}%</span>
          </div>`
          )
          .join("")}
      </div>`;
  }

  function monthEventsHtml(events) {
    if (!events || !events.length) return "";
    return `
      <div class="recap-month-events">
        <div class="recap-month-events-label">Events</div>
        ${events
          .map(
            (e) => `
          <div class="recap-month-event">
            <span class="recap-month-event-emoji" aria-hidden="true">${e.emoji}</span>
            <span class="recap-month-event-name">${escLocal(e.name)}</span>
            <span class="recap-month-event-date">${escLocal(e.date)}</span>
          </div>`
          )
          .join("")}
      </div>`;
  }

  function yearEventsList(ev) {
    if (!ev || !ev.list || !ev.list.length) return "";
    const rows = ev.list
      .map(
        (e) => `
      <div class="recap-month-event year-event">
        <span class="recap-month-event-emoji" aria-hidden="true">${e.emoji}</span>
        <span class="recap-month-event-name">${escLocal(e.name)}</span>
        <span class="recap-month-event-date">${escLocal(e.result || e.date)}</span>
      </div>`
      )
      .join("");
    const missed = ev.missed
      ? `<div class="recap-month-event year-event missed">
          <span class="recap-month-event-emoji" aria-hidden="true">${ev.missed.emoji || "👻"}</span>
          <span class="recap-month-event-name">${escLocal(ev.missed.name)}</span>
          <span class="recap-month-event-date">DNS</span>
        </div>`
      : "";
    return `<div class="recap-month-events year-events">${rows}${missed}</div>`;
  }

  function formatPrDelta(delta) {
    const raw = String(delta || "").replace(/^[−\-–—]\s*/, "").trim();
    if (!raw) return "";
    return `↓ ${raw} faster`;
  }

  function bestEffortsList(be) {
    if (!be || !be.list || !be.list.length) return "";
    return `
      <div class="recap-best-efforts">
        ${be.list
          .map(
            (e) => `
          <div class="recap-pr-card">
            <div class="recap-pr-card-top">
              <span class="recap-pr-label">${escLocal(e.label)}</span>
              ${e.when ? `<span class="recap-pr-when">${escLocal(e.when)}</span>` : ""}
            </div>
            <div class="recap-pr-card-bottom">
              <span class="recap-pr-value">${escLocal(e.value)}</span>
              <span class="recap-pr-delta">${escLocal(formatPrDelta(e.delta))}</span>
            </div>
          </div>`
          )
          .join("")}
      </div>`;
  }

  function yearArcFacts(year) {
    return `
      <div class="year-arc-facts">
        <div class="year-arc-fact">
          <strong>${escLocal(year.signatureWeekday)}</strong>
          <span>signature day</span>
        </div>
        <div class="year-arc-fact">
          <strong>${escLocal(year.timeClubLabel)}</strong>
          <span>time club</span>
        </div>
        <div class="year-arc-fact">
          <strong>${year.longestStreakWeeks} weeks</strong>
          <span>longest streak</span>
        </div>
        <div class="year-arc-fact">
          <strong>${escLocal(year.bestWeek.label)}</strong>
          <span>best week</span>
        </div>
      </div>`;
  }

  function mixBars(sports) {
    const rows = collapseSports(sports, 3);
    const colors = {
      run: "var(--run)",
      bike: "var(--bike)",
      swim: "var(--swim)",
      walk: "var(--walk, #9a9a9f)",
      ski: "#6b8cae",
      ebike: "var(--ebike)",
      other: "color-mix(in srgb, #fff 35%, #6e6e73)",
    };
    return `
      <div class="recap-mix-bars">
        ${rows.map((s) => `<span style="width:${s.pct}%;background:${colors[s.cat] || colors.other}"></span>`).join("")}
      </div>
      <div class="recap-mix-legend">
        ${rows.map((s) => `<span><i style="background:${colors[s.cat] || colors.other}"></i>${escLocal(s.label)} ${s.pct}%</span>`).join("")}
      </div>`;
  }

  function monthlyShareChrome(m) {
    return `
      <div class="ws-chrome">
        <div class="ws-chrome-top">
          ${tpWordmark()}
          <div class="ws-badge">Recap <em>${escLocal(m.short)}</em></div>
        </div>
        <span class="chip finale-chip ws-nick">${escLocal(m.chip || m.nickname?.combo || "Chaotic good")}</span>
        <div class="ws-accent-bar" aria-hidden="true"></div>
      </div>`;
  }

  function monthlyRecapBody(m, { share = false } = {}) {
    const copy = m.copy || monthCopy(m);
    return `
      ${monthlyShareChrome(m)}
      <h2 class="ws-title month-recap-title">${escLocal(copy.headline)}</h2>
      <div class="recap-metrics">
        <div><span>Active days</span><strong>${m.activeDays}<em>/${m.daysInMonth}</em></strong></div>
        <div><span>Sessions</span><strong>${m.sessions}</strong></div>
        <div><span>Hours</span><strong>${m.hours}</strong></div>
        <div><span>Plan hit</span><strong>${m.plannedSessions ? `${m.adherencePct}%` : "—"}</strong></div>
      </div>
      ${monthEventsHtml(m.events)}
      ${sportBars(m.sports)}
    `;
  }

  function recapShareBar({ shareKey, label }) {
    if (!shareKey) return "";
    return `
      <div class="recap-share-bar">
        <button type="button" class="button accent share-slide-btn" data-action="share-recap" data-share="${escLocal(
          shareKey
        )}">${escLocal(label)}</button>
      </div>`;
  }

  function bigClass(text) {
    const len = String(text || "").replace(/\s/g, "").length;
    if (len >= 9) return "big long xl";
    if (len >= 6) return "big long";
    return "big";
  }

  function slideBg(index, voice) {
    const v = voice === "roast" ? "roast" : "hype";
    return `bg-${v}-${Math.min(index, 8)}`;
  }

  function wrappedShareChrome({ eyebrow, name, nick } = {}) {
    const y = state.year;
    return `
      <div class="ws-chrome">
        <div class="ws-chrome-top">
          ${tpWordmark()}
          <div class="ws-badge">Wrapped <em>${escLocal(y.label)}</em></div>
        </div>
        <div class="ws-chrome-sub">
          ${eyebrow ? `<span class="ws-chapter">${escLocal(eyebrow)}</span>` : `<span></span>`}
          <span class="ws-athlete">${escLocal(name || athleteName())}</span>
        </div>
        ${nick ? `<span class="chip finale-chip ws-nick">${escLocal(nick)}</span>` : ""}
        <div class="ws-accent-bar" aria-hidden="true"></div>
      </div>`;
  }

  function wrappedSlides(y, athlete) {
    const copy = wrappedCopy(y, athlete);
    const topSport = collapseSports(y.sports, 3)[0];
    const slides = [
      {
        shareKey: null,
        eyebrow: "TrainingPal Wrapped",
        title: copy.intro.title,
        line: copy.intro.line,
        big: y.label,
        unit: "Wrapped",
        voice: "hype",
      },
      {
        shareKey: "volume",
        shareLabel: "Volume",
        eyebrow: "Volume",
        title: copy.volume.title,
        line: copy.volume.line,
        big: String(y.activeDays),
        unit: "active days",
        voice: "hype",
      },
      {
        shareKey: "sports",
        shareLabel: "Sports",
        eyebrow: "Sports",
        title: copy.sports.title,
        line: copy.sports.line,
        big: `${topSport?.pct || 0}%`,
        unit: topSport?.label || "mix",
        extra: mixBars(y.sports),
        voice: "hype",
      },
      y.plannedSessions
        ? {
            shareKey: "plan",
            shareLabel: "Plan",
            eyebrow: "The plan",
            title: copy.plan.title,
            line: copy.plan.line,
            big: `${y.adherencePct}%`,
            unit: "of the plan",
            voice: copy.plan.voice,
          }
        : null,
      {
        shareKey: "arc",
        shareLabel: "Arc",
        eyebrow: "Your year",
        title: copy.arc.title,
        line: "",
        big: y.definingMonth,
        unit: "month of the year",
        extra: yearArcFacts(y),
        extraAfter: true,
        voice: "hype",
        heroWord: true,
      },
    ].filter(Boolean);

    if (y.events && y.events.completed > 0) {
      slides.push({
        shareKey: "events",
        shareLabel: "Events",
        eyebrow: "Events",
        title: copy.events.title,
        line: "",
        big: String(y.events.completed),
        unit: y.events.completed === 1 ? "event finished" : "events finished",
        extra: yearEventsList(y.events),
        extraAfter: true,
        voice: copy.events.voice,
      });
    }

    if (y.bestEfforts && y.bestEfforts.count > 0) {
      slides.push({
        shareKey: "prs",
        shareLabel: "PRs",
        eyebrow: "PRs",
        title: copy.prs.title,
        line: "",
        big: String(y.bestEfforts.count),
        unit: y.bestEfforts.count === 1 ? "PR this year" : "PRs this year",
        extra: bestEffortsList(y.bestEfforts),
        extraAfter: true,
        voice: "hype",
      });
    }

    slides.push({
      shareKey: "finale",
      shareLabel: "Finale",
      customFinale: true,
      voice: "hype",
      nick: y.nickname.combo,
    });

    return slides;
  }

  function wrappedFinaleInner(y, athlete, { share = false } = {}) {
    const nick = y.nickname.combo;
    const yearBg = "bg-hype-8";
    if (share) {
      return `
        <div class="inner ${yearBg} wrapped-finale-frame layout-hero ws-poster">
          ${wrappedShareChrome({ eyebrow: "Finale", name: athlete.name, nick })}
          <div class="hero-stat">
            <strong>${y.activeDays}</strong>
            <span>active days</span>
          </div>
          <div class="hero-support">${y.hours} hours · ${y.sessions} sessions</div>
          <div class="finale-bottom">
            ${mixBars(y.sports)}
            <div class="finale-goal">
              <span class="goal-emoji" aria-hidden="true">🏁</span>
              <span>${escLocal(athlete.event)}</span>
            </div>
          </div>
        </div>`;
    }
    return `
      <div class="${yearBg} wrapped-finale-frame layout-hero slide-finale">
        <div class="finale-top">
          <div class="finale-brand">TrainingPal Wrapped <span class="year-accent">${escLocal(y.label)}</span></div>
          <span class="chip finale-chip">${escLocal(nick)}</span>
          <div class="hero-stat">
            <strong>${y.activeDays}</strong>
            <span>active days</span>
          </div>
          <div class="hero-support">${y.hours} hours · ${y.sessions} sessions</div>
        </div>
        <div class="finale-bottom">
          ${mixBars(y.sports)}
          <div class="finale-goal">
            <span class="goal-emoji" aria-hidden="true">🏁</span>
            <span>${escLocal(athlete.event)}</span>
          </div>
        </div>
      </div>`;
  }

  function renderWrappedSlide(slide, index, total) {
    const y = state.year;
    const athlete = state.athlete;
    const showCorner = !!slide.shareKey || slide.customFinale;
    const corner = showCorner
      ? `<div class="slide-meta-year">${escLocal(y.label)}</div>
         <div class="slide-meta-name">${escLocal(athlete.name)}</div>`
      : "";
    const count = `<div class="slide-count">${index + 1}/${total}</div>`;

    if (slide.customFinale) {
      return `
        <div class="slide slide-finale-host">
          <div class="slide-top">
            <div class="slide-top-left"></div>
            <div class="slide-top-right">${corner}</div>
          </div>
          ${wrappedFinaleInner(y, athlete, { share: false })}
          ${count}
        </div>`;
    }

    const bg = slideBg(index, slide.voice);
    return `
      <div class="slide ${bg}">
        <div class="slide-top">
          <div class="slide-top-left">${slide.eyebrow ? `<div class="eyebrow">${escLocal(slide.eyebrow)}</div>` : ""}</div>
          <div class="slide-top-right">${corner}</div>
        </div>
        <h2>${escLocal(slide.title)}</h2>
        ${slide.line ? `<p class="line">${escLocal(slide.line)}</p>` : ""}
        ${!slide.extraAfter ? slide.extra || "" : ""}
        ${
          slide.big
            ? `<div class="${slide.heroWord ? "hero-word" : bigClass(slide.big)}">${escLocal(slide.big)}</div>`
            : ""
        }
        ${slide.unit ? `<div class="unit">${escLocal(slide.unit)}</div>` : ""}
        ${slide.extraAfter ? slide.extra || "" : ""}
        ${count}
      </div>`;
  }

  /* ——— Profile entry ——— */
  function renderRecapEntry(acts, now) {
    const month = buildMonthRecap(acts, now || new Date());
    const year = buildYearWrapped(acts, now || new Date());
    if (!month && !year) return "";

    const banner = year
      ? `<button type="button" class="wrapped-banner" data-action="open-wrapped">
          <div class="eyebrow">${escLocal(t("recap.wrappedEyebrow"))}</div>
          <h2>${escLocal(t("recap.wrappedTitle", { year: year.label }))}</h2>
          <span class="go">${escLocal(t("recap.wrappedOpen"))}</span>
        </button>`
      : "";

    const monthCard = month
      ? `<article class="card recap-month-teaser" data-action="open-month-recap" role="button" tabindex="0">
          <div class="eyebrow">${escLocal(t("recap.monthEyebrow"))}</div>
          <h2>${escLocal(t("recap.monthTitle", { month: month.short }))}</h2>
          <span class="go">${escLocal(t("recap.monthOpen"))}</span>
        </article>`
      : "";

    return `<div class="recap-entry">${banner}${monthCard}</div>`;
  }

  /* ——— Overlay ——— */
  function bindSheetDrag(el) {
    const panel = el.querySelector(".recap-overlay-panel");
    if (!panel || panel.dataset.dragBound === "1") return;
    panel.dataset.dragBound = "1";

    let active = false;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let dy = 0;
    let lastY = 0;
    let lastT = 0;
    let velocity = 0;
    let pointerId = null;

    function backdropEl() {
      return el.querySelector(".recap-overlay-backdrop");
    }

    function resetDragStyles() {
      el.classList.remove("recap-overlay--dragging");
      panel.style.transform = "";
      const backdrop = backdropEl();
      if (backdrop) backdrop.style.opacity = "";
    }

    function onPointerDown(e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (state.mode !== "wrapped" && state.mode !== "month") return;
      if (el.classList.contains("recap-overlay--exit")) return;
      if (e.target.closest(".recap-share-bar, .share-slide-btn, a, input, textarea, select")) return;
      if (typeof window.cancelPullToRefresh === "function") window.cancelPullToRefresh();
      active = true;
      dragging = false;
      dy = 0;
      velocity = 0;
      startX = e.clientX;
      startY = e.clientY;
      lastY = e.clientY;
      lastT = e.timeStamp || Date.now();
      pointerId = e.pointerId;
      try {
        panel.setPointerCapture(e.pointerId);
      } catch (_) {
        /* ignore */
      }
    }

    function onPointerMove(e) {
      if (!active || (pointerId != null && e.pointerId !== pointerId)) return;
      const x = e.clientX - startX;
      const y = e.clientY - startY;
      const now = e.timeStamp || Date.now();
      const dt = Math.max(1, now - lastT);
      velocity = (e.clientY - lastY) / dt;
      lastY = e.clientY;
      lastT = now;
      if (!dragging) {
        if (Math.abs(x) < 10 && Math.abs(y) < 10) return;
        if (Math.abs(x) >= Math.abs(y) || y < 0) {
          active = false;
          dragging = false;
          try {
            panel.releasePointerCapture(e.pointerId);
          } catch (_) {
            /* ignore */
          }
          return;
        }
        dragging = true;
        el.classList.add("recap-overlay--dragging");
      }
      dy = Math.max(0, y);
      panel.style.transform = `translate3d(0, ${dy}px, 0)`;
      const backdrop = backdropEl();
      if (backdrop) backdrop.style.opacity = String(Math.max(0.15, 1 - dy / 320));
      e.preventDefault();
    }

    function onPointerUp(e) {
      if (!active && !dragging) return;
      if (pointerId != null && e.pointerId !== pointerId) return;
      const shouldClose = dragging && (dy > 110 || (velocity > 0.7 && dy > 40));
      const wasDragging = dragging;
      const dismissFrom = dy;
      active = false;
      dragging = false;
      pointerId = null;
      if (shouldClose) {
        el.classList.remove("recap-overlay--dragging");
        panel.style.transform = `translate3d(0, ${dismissFrom}px, 0)`;
        const backdrop = backdropEl();
        if (backdrop) backdrop.style.opacity = String(Math.max(0.15, 1 - dismissFrom / 320));
        closeRecap();
        requestAnimationFrame(() => {
          panel.style.transform = "";
          if (backdrop) backdrop.style.opacity = "";
        });
        return;
      }
      resetDragStyles();
      if (wasDragging) {
        /* keep sheet open; suppress accidental nav tap */
        e.preventDefault?.();
        e.stopPropagation?.();
      }
    }

    panel.addEventListener("pointerdown", onPointerDown);
    panel.addEventListener("pointermove", onPointerMove);
    panel.addEventListener("pointerup", onPointerUp);
    panel.addEventListener("pointercancel", onPointerUp);
  }

  function ensureOverlay() {
    let el = document.getElementById("recap-overlay");
    if (el) return el;
    el = document.createElement("div");
    el.id = "recap-overlay";
    el.className = "recap-overlay";
    el.hidden = true;
    el.innerHTML = `
      <button type="button" class="recap-overlay-backdrop" data-action="close-recap" aria-label="${escLocal(
        t("recap.close")
      )}"></button>
      <div class="recap-overlay-panel" role="dialog" aria-modal="true">
        <button type="button" class="icon-button recap-overlay-close" data-action="close-recap" aria-label="${escLocal(
          t("recap.close")
        )}">✕</button>
        <div class="recap-overlay-body" id="recap-overlay-body"></div>
      </div>`;
    document.body.appendChild(el);
    bindSheetDrag(el);
    return el;
  }

  let closeAnimTimer = 0;

  function prefersReducedMotion() {
    return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function syncOverlayMode(el) {
    if (!el) return;
    el.classList.toggle("recap-overlay--wrapped", state.mode === "wrapped");
    el.classList.toggle("recap-overlay--month", state.mode === "month");
  }

  function clearOverlayAnim(el) {
    if (!el) return;
    el.classList.remove(
      "recap-overlay--enter",
      "recap-overlay--open",
      "recap-overlay--exit"
    );
  }

  function finishCloseRecap() {
    const el = document.getElementById("recap-overlay");
    if (closeAnimTimer) {
      clearTimeout(closeAnimTimer);
      closeAnimTimer = 0;
    }
    if (el) {
      el.hidden = true;
      clearOverlayAnim(el);
      el.classList.remove("recap-overlay--wrapped", "recap-overlay--month");
    }
    document.body.classList.remove("recap-open");
    state.mode = null;
    state.slides = [];
    state.slide = 0;
  }

  function playOverlayEnter(el) {
    if (!el) return;
    if (prefersReducedMotion()) {
      el.classList.add("recap-overlay--open");
      return;
    }
    el.classList.add("recap-overlay--enter");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!document.body.classList.contains("recap-open")) return;
        el.classList.add("recap-overlay--open");
        el.classList.remove("recap-overlay--enter");
      });
    });
  }

  function closeRecap() {
    const el = document.getElementById("recap-overlay");
    if (!el || el.hidden) return;
    if (el.classList.contains("recap-overlay--exit")) return;

    const animateOut =
      (state.mode === "wrapped" || state.mode === "month") && !prefersReducedMotion();

    if (!animateOut) {
      finishCloseRecap();
      return;
    }

    el.classList.remove("recap-overlay--enter", "recap-overlay--open");
    el.classList.add("recap-overlay--exit");
    const panel = el.querySelector(".recap-overlay-panel");
    const onEnd = (e) => {
      if (e.target !== panel) return;
      panel.removeEventListener("transitionend", onEnd);
      finishCloseRecap();
    };
    if (panel) panel.addEventListener("transitionend", onEnd);
    closeAnimTimer = setTimeout(finishCloseRecap, 420);
  }

  function paintOverlay() {
    const el = document.getElementById("recap-overlay");
    const body = document.getElementById("recap-overlay-body");
    if (!body) return;
    syncOverlayMode(el);
    if (state.mode === "month" && state.month) {
      const m = state.month;
      body.innerHTML = `
        <div class="recap-month-stage">
          <article class="share-card month-recap-card tone-combo ws-poster">
            ${monthlyRecapBody(m, { share: false })}
          </article>
          ${recapShareBar({
            shareKey: "month",
            label: t("recap.monthShare", { month: m.short }),
          })}
        </div>`;
      return;
    }
    if (state.mode === "wrapped" && state.year) {
      const slides = state.slides;
      const index = Math.max(0, Math.min(state.slide, slides.length - 1));
      state.slide = index;
      const slide = slides[index];
      const shareLabel =
        slide.shareKey === "finale" || slide.customFinale
          ? t("recap.shareYear")
          : t("recap.shareThis");
      body.innerHTML = `
        <div class="recap-wrapped-stage">
          <div class="story-phone story-fullscreen" id="wrappedPhone">
            <div class="recap-sheet-handle" aria-hidden="true"></div>
            <div class="story-progress">
              ${slides
                .map((_, i) => `<i class="${i < index ? "done" : i === index ? "on" : ""}"></i>`)
                .join("")}
            </div>
            ${renderWrappedSlide(slide, index, slides.length)}
            <div class="slide-nav-hit">
              <button type="button" data-action="wrapped-nav" data-dir="prev" aria-label="Previous"></button>
              <button type="button" data-action="wrapped-nav" data-dir="next" aria-label="Next"></button>
            </div>
          </div>
          ${
            slide.shareKey
              ? recapShareBar({
                  shareKey: `wrapped:${slide.shareKey}`,
                  label: shareLabel,
                })
              : ""
          }
        </div>`;
    }
  }

  function openMonthRecap() {
    const now = new Date();
    const month = buildMonthRecap(typeof ACTS !== "undefined" ? ACTS : [], now);
    if (!month) {
      if (typeof toast === "function") toast("Not enough sessions last month yet.", true);
      return;
    }
    if (closeAnimTimer) {
      clearTimeout(closeAnimTimer);
      closeAnimTimer = 0;
    }
    state.mode = "month";
    state.month = month;
    state.athlete = { name: athleteName(), event: raceLabel() };
    const el = ensureOverlay();
    clearOverlayAnim(el);
    paintOverlay();
    el.hidden = false;
    document.body.classList.add("recap-open");
    if (typeof window.cancelPullToRefresh === "function") window.cancelPullToRefresh();
    playOverlayEnter(el);
  }

  function openWrapped() {
    const now = new Date();
    const year = buildYearWrapped(typeof ACTS !== "undefined" ? ACTS : [], now);
    if (!year) {
      if (typeof toast === "function") toast("Not enough sessions this year yet.", true);
      return;
    }
    if (closeAnimTimer) {
      clearTimeout(closeAnimTimer);
      closeAnimTimer = 0;
    }
    const athlete = { name: athleteName(), event: raceLabel() };
    state.mode = "wrapped";
    state.year = year;
    state.athlete = athlete;
    state.slides = wrappedSlides(year, athlete);
    state.slide = 0;
    const el = ensureOverlay();
    clearOverlayAnim(el);
    paintOverlay();
    el.hidden = false;
    document.body.classList.add("recap-open");
    if (typeof window.cancelPullToRefresh === "function") window.cancelPullToRefresh();
    playOverlayEnter(el);
  }

  function wrappedNav(dir) {
    if (state.mode !== "wrapped") return;
    const next = state.slide + (dir === "prev" ? -1 : 1);
    if (next < 0 || next >= state.slides.length) return;
    state.slide = next;
    paintOverlay();
  }

  /* ——— Share PNG ——— */
  function buildMonthPoster(m) {
    return `
      <div class="share-frame month-share-frame tone-combo">
        <div class="inner ws-poster">
          ${monthlyRecapBody(m, { share: true })}
        </div>
      </div>`;
  }

  function buildWrappedPoster(shareKey) {
    const y = state.year;
    const athlete = state.athlete;
    const slides = state.slides;
    const slide = slides.find((s) => s.shareKey === shareKey) || slides[state.slide];
    if (!slide) return "";
    if (slide.customFinale || shareKey === "finale") {
      return `<div class="share-frame">${wrappedFinaleInner(y, athlete, { share: true })}</div>`;
    }
    const bg = slideBg(Math.max(0, slides.indexOf(slide)), slide.voice);
    return `
      <div class="share-frame">
        <div class="inner ${bg} wrapped-slide-frame ws-poster">
          ${wrappedShareChrome({ eyebrow: slide.eyebrow || slide.shareLabel, name: athlete.name })}
          <h2 class="ws-title">${escLocal(slide.title)}</h2>
          ${slide.line ? `<p class="line ws-line">${escLocal(slide.line)}</p>` : ""}
          ${!slide.extraAfter ? slide.extra || "" : ""}
          ${
            slide.big
              ? `<div class="${slide.heroWord ? "hero-word" : bigClass(slide.big)} ws-big">${escLocal(slide.big)}</div>`
              : ""
          }
          ${slide.unit ? `<div class="unit ws-unit">${escLocal(slide.unit)}</div>` : ""}
          ${slide.extraAfter ? slide.extra || "" : ""}
        </div>
      </div>`;
  }

  async function shareRecapPng(shareSpec) {
    const host = document.createElement("div");
    host.className = "recap-share-host";
    host.setAttribute("aria-hidden", "true");
    let filename = "trainingpal-recap.png";
    if (shareSpec === "month" && state.month) {
      host.innerHTML = buildMonthPoster(state.month);
      filename = `trainingpal-recap-${state.month.short.toLowerCase()}.png`;
    } else if (String(shareSpec || "").startsWith("wrapped:")) {
      const key = String(shareSpec).slice("wrapped:".length);
      host.innerHTML = buildWrappedPoster(key);
      filename = `trainingpal-wrapped-${key}.png`;
    } else if (state.mode === "wrapped") {
      const slide = state.slides[state.slide];
      const key = slide?.shareKey || "slide";
      host.innerHTML = buildWrappedPoster(key);
      filename = `trainingpal-wrapped-${key}.png`;
    } else {
      return;
    }

    document.body.appendChild(host);
    const node = host.querySelector(".share-frame, .ws-poster, .inner") || host.firstElementChild;
    if (typeof toast === "function") toast(t("recap.sharing"));

    try {
      const lib = window.htmlToImage;
      if (!lib || typeof lib.toPng !== "function") {
        throw new Error("Share library missing");
      }
      const dataUrl = await lib.toPng(node, {
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor: "#1d1d1f",
      });
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const file = new File([blob], filename, { type: "image/png" });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: "TrainingPal",
          text: "My TrainingPal recap",
        });
        if (typeof toast === "function") toast(t("recap.shareDone"));
      } else {
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (typeof toast === "function") toast(t("recap.downloaded"));
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        /* user cancelled share sheet */
      } else if (typeof toast === "function") {
        toast(t("recap.shareFail"), true);
      }
    } finally {
      host.remove();
    }
  }

  function handleRecapAction(action, btn, e) {
    if (action === "open-month-recap") {
      e?.preventDefault?.();
      openMonthRecap();
      return true;
    }
    if (action === "open-wrapped") {
      e?.preventDefault?.();
      openWrapped();
      return true;
    }
    if (action === "close-recap") {
      e?.preventDefault?.();
      closeRecap();
      return true;
    }
    if (action === "wrapped-nav") {
      e?.preventDefault?.();
      wrappedNav(btn?.dataset?.dir || "next");
      return true;
    }
    if (action === "share-recap") {
      e?.preventDefault?.();
      shareRecapPng(btn?.dataset?.share || (state.mode === "month" ? "month" : `wrapped:${state.slides[state.slide]?.shareKey || "finale"}`));
      return true;
    }
    return false;
  }

  document.addEventListener("keydown", (e) => {
    if (!document.body.classList.contains("recap-open")) return;
    if (e.key === "Escape") {
      closeRecap();
      return;
    }
    if (state.mode === "wrapped") {
      if (e.key === "ArrowLeft") wrappedNav("prev");
      if (e.key === "ArrowRight") wrappedNav("next");
    }
  });

  window.renderRecapEntry = renderRecapEntry;
  window.openMonthRecap = openMonthRecap;
  window.openWrapped = openWrapped;
  window.closeRecap = closeRecap;
  window.handleRecapAction = handleRecapAction;
  window.buildMonthRecap = buildMonthRecap;
  window.buildYearWrapped = buildYearWrapped;
})();
