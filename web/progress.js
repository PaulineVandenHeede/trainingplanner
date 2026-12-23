// Progress stats, charts, race prediction, and /progress page (extracted from app.js).
function fmtSportDist(cat, dist) {
  const n = Number(dist) || 0;
  if (cat === "strength" || cat === "other") return "";
  if (cat === "swim") {
    return n >= 1000 ? fmtDistWithUnit(n / 1000, 1) : `${Math.round(n)} m`;
  }
  return fmtDistWithUnit(n, 1);
}

function yearActs(acts, year) {
  return (acts || []).filter((a) => a.date && a.date.startsWith(String(year)));
}

function YEAR_SPORTS_LIST(acts) {
  if (typeof window.activityYearSports === "function") return window.activityYearSports(acts);
  return ["run", "swim", "bike", "ebike", "walk", "ski", "strength", "water", "other"];
}
/** @deprecated Prefer YEAR_SPORTS_LIST(ACTS) — kept as a getter-like array for older call sites. */
let YEAR_SPORTS = ["run", "swim", "bike", "ebike", "walk", "ski", "strength", "water", "other"];

function syncYearSports(acts) {
  YEAR_SPORTS = YEAR_SPORTS_LIST(acts || (typeof ACTS !== "undefined" ? ACTS : []));
  return YEAR_SPORTS;
}

function yearSportStats(acts, year) {
  const sports = syncYearSports(acts);
  const rows = yearActs(acts, year);
  const totals = Object.fromEntries(sports.map((cat) => [cat, { dist: 0, count: 0 }]));
  rows.forEach((a) => {
    if (!totals[a.cat]) totals[a.cat] = { dist: 0, count: 0 };
    totals[a.cat].dist += a.dist || 0;
    totals[a.cat].count += 1;
  });
  return { year, rows, totals, count: rows.length };
}
function YEAR_SPORT_LABEL(cat) {
  if (typeof window.activityFamilyLabel === "function") return window.activityFamilyLabel(cat);
  const key = `sport.${cat}`;
  const value = tt(key);
  return value === key ? String(cat || "") : value;
}

const PROFILE_PANELS = new Set(["plan", "year", "streak"]);

function selectedYearSport() {
  const sport = routeExtra();
  const sports = syncYearSports();
  return sports.includes(sport) ? sport : "run";
}

/** Hub | plan | year | streak — sports route into the year panel. */
function profilePanel() {
  const extra = typeof routeExtra === "function" ? routeExtra() : "";
  if (PROFILE_PANELS.has(extra)) return extra;
  if (syncYearSports().includes(extra)) return "year";
  return "hub";
}

function profileBackLink() {
  return `<p class="profile-back"><a class="button ghost small" href="/profile">${esc(tt("profile.back"))}</a></p>`;
}

function profileTeaserCard({ href, eyebrow, title, line, meta = "", metaUnit = "", visual = "" }) {
  return `
    <a class="card profile-tile${visual ? " has-visual" : ""}" href="${esc(href)}">
      <div class="eyebrow">${esc(eyebrow)}</div>
      <h2>${esc(title)}</h2>
      ${
        meta !== "" && meta != null
          ? `<div class="profile-tile-meta"><strong>${esc(String(meta))}</strong>${metaUnit ? `<span>${esc(metaUnit)}</span>` : ""}</div>`
          : ""
      }
      ${visual ? `<div class="profile-tile-visual">${visual}</div>` : ""}
      ${line ? `<p class="muted profile-tile-line">${esc(line)}</p>` : ""}
      <span class="profile-tile-go" aria-hidden="true">→</span>
    </a>`;
}

function chartDist(cat, dist) {
  const n = Number(dist) || 0;
  if (cat === "swim" && n > 100) return n / 1000;
  return n;
}

function activityVolume(rows, filter) {
  const list = rows || [];
  const durationOnly = filter === "strength" || filter === "other"
    || (list.length && list.every((a) => a.metrics === "duration" || a.cat === "strength" || a.cat === "other"));
  if (durationOnly) {
    const sec = list.reduce((s, a) => s + (typeof durationSec === "function" ? durationSec(a.time) : 0), 0);
    if (sec > 0) {
      const h = Math.floor(sec / 3600);
      const m = Math.round((sec % 3600) / 60);
      return { value: h ? `${h}h ${m}m` : `${m}m`, unit: "" };
    }
    return { value: String(list.length), unit: list.length === 1 ? "session" : "sessions" };
  }
  if (filter === "swim") {
    const dist = list.reduce((s, a) => s + (Number(a.dist) || 0), 0);
    if (dist >= 1000) return { value: fmtDist(dist / 1000, 1), unit: distUnit() };
    return { value: String(Math.round(dist)), unit: "m" };
  }
  const km = list.reduce((s, a) => s + chartDist(a.cat, a.dist || 0), 0);
  return { value: fmtDist(km, 1), unit: distUnit() };
}

function activityVolumeLabel(rows, filter) {
  const { value, unit } = activityVolume(rows, filter);
  return `${value} ${unit}`;
}

function yearMonthStats(acts, year, cat) {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i, dist: 0, count: 0 }));
  yearActs(acts, year).forEach((a) => {
    if (a.cat !== cat || !a.date) return;
    const month = Number(a.date.slice(5, 7)) - 1;
    if (month < 0 || month > 11) return;
    months[month].dist += a.dist || 0;
    months[month].count += 1;
  });
  return months;
}

function chartAxis(peak) {
  const value = Math.max(0, Number(peak) || 0);
  if (!(value > 0)) return { max: 4, step: 1 };
  const step0 = value / 4;
  let step = 10 ** Math.floor(Math.log10(step0));
  const error = step0 / step;
  if (error >= Math.sqrt(50)) step *= 10;
  else if (error >= Math.sqrt(10)) step *= 5;
  else if (error >= Math.sqrt(2)) step *= 2;
  const max = Math.round(Math.ceil(value / step - 1e-9) * step * 1e6) / 1e6;
  return { max, step };
}

function formatChartTick(v) {
  const rounded = Math.round(v * 10) / 10;
  if (Math.abs(rounded - Math.round(rounded)) < 0.05) return String(Math.round(rounded));
  return rounded.toFixed(1);
}

function renderYearMonthChart(acts, now, cat) {
  const year = now.getFullYear();
  const months = yearMonthStats(acts, year, cat);
  const values = months.map((m) => chartDist(cat, m.dist));
  const { max: maxVal, step } = chartAxis(Math.max(0, ...values));
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const curMonth = now.getMonth();
  const W = 720, H = 220, padL = 36, padR = 10, padT = 22, padB = 28;
  const bw = (W - padL - padR) / 12;
  const y = (v) => H - padB - (v / maxVal) * (H - padT - padB);
  const ticks = [];
  for (let i = 1; i * step <= maxVal + step * 1e-6; i += 1) ticks.push(Math.round(i * step * 1e6) / 1e6);
  const grid = `<text class="axis" x="${padL}" y="12">km</text>` + ticks.map((v) => {
    return `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"></line><text class="axis" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${formatChartTick(v)}</text>`;
  }).join("");
  const bars = months.map((m, i) => {
    const val = values[i];
    const x = padL + i * bw;
    const future = i > curMonth;
    const cur = i === curMonth;
    const top = val ? y(val) : H - padB;
    const height = val ? Math.max(3, H - padB - top) : 0;
    const short = val ? (val >= 10 ? val.toFixed(0) : val.toFixed(1)) : "";
    const title = `${names[i]} ${year}: ${m.count ? `${fmtSportDist(cat, m.dist)} · ${m.count} session${m.count === 1 ? "" : "s"}` : "No sessions"}`;
    return `
      <g class="mbar-wrap${cur ? " cur" : ""}${future ? " future" : ""}${val ? "" : " empty"}">
        ${height ? `<rect class="mbar" x="${x + 6}" y="${top}" width="${bw - 12}" height="${height}" rx="4"></rect>` : ""}
        ${short && !future ? `<text class="mval" x="${x + bw / 2}" y="${top - 6}" text-anchor="middle">${short}</text>` : ""}
        <text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${names[i]}</text>
        <title>${esc(title)}</title>
      </g>`;
  }).join("");
  const done = months.filter((m, i) => i <= curMonth && m.count);
  const totalDist = done.reduce((s, m) => s + m.dist, 0);
  const totalCount = done.reduce((s, m) => s + m.count, 0);
  const from = done[0] ? names[months.indexOf(done[0])] : names[0];
  const to = names[curMonth];
  const summary = totalCount
    ? `${from}–${to} · ${fmtSportDist(cat, totalDist)} · ${totalCount} session${totalCount === 1 ? "" : "s"}`
    : `No ${YEAR_SPORT_LABEL(cat).toLowerCase()} sessions yet this year`;
  return `
    <div class="year-month" id="year-month-chart">
      <div class="year-month-head">
        <h3>${YEAR_SPORT_LABEL(cat)} by month</h3>
        <span class="muted">${summary}</span>
      </div>
      <div class="chart-scroll">
        <svg class="month-chart k-${cat}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${YEAR_SPORT_LABEL(cat)} volume by month in ${year}`)}">${grid}${bars}</svg>
      </div>
    </div>`;
}

function yearWeekStarts(year) {
  const first = mondayOf(new Date(year, 0, 1));
  const last = mondayOf(new Date(year, 11, 31));
  const weeks = [];
  for (let d = new Date(first); d <= last; d = addDays(d, 7)) weeks.push(new Date(d));
  return weeks;
}

function weekSportStats(acts, start) {
  const from = ymd(start);
  const to = ymd(addDays(start, 6));
  const weekActs = (acts || []).filter((a) => a.date >= from && a.date <= to);
  syncYearSports(acts);
  const byCat = Object.fromEntries(YEAR_SPORTS.map((cat) => [cat, 0]));
  weekActs.forEach((a) => {
    if (byCat[a.cat] != null) byCat[a.cat] += 1;
  });
  return { from, to, count: weekActs.length, byCat };
}

function weeklyStreaks(acts, now) {
  const year = now.getFullYear();
  const weeks = yearWeekStarts(year);
  const flags = weeks.map((start) => weekSportStats(acts, start).count > 0);
  const nowMon = mondayOf(now);
  let idx = weeks.findIndex((w) => ymd(w) === ymd(nowMon));
  if (idx < 0) idx = flags.length - 1;
  let cursor = idx;
  if (cursor >= 0 && !flags[cursor] && ymd(weeks[cursor]) === ymd(nowMon)) cursor -= 1;
  let current = 0;
  for (let i = cursor; i >= 0 && flags[i]; i -= 1) current += 1;
  let longest = 0, run = 0;
  flags.forEach((on) => {
    if (on) { run += 1; longest = Math.max(longest, run); }
    else run = 0;
  });
  return { current, longest, weeks, flags };
}

function planProgressStats(acts, now) {
  if (!hasPlan()) return null;
  const totalWeeks = WEEKS.length;
  const wk = Math.max(0, Math.min(totalWeeks, now < START ? 0 : weekOf(now)));
  const phase = wk ? phaseOf(wk) : PHASES[0] || { name: "", focus: "" };
  const totalDays = Math.max(1, daysBetween(START, RACE));
  const elapsed = Math.max(0, Math.min(totalDays, daysBetween(START, now)));
  const pct = Math.round((elapsed / totalDays) * 100);
  let planned = 0, done = 0, plannedKm = 0, loggedKm = 0;
  WEEKS.forEach((week) => {
    week.days.forEach((day, i) => {
      const date = addDays(weekStart(week.wk), i);
      const ds = ymd(date);
      const kind = typeof window.dayKind === "function" ? window.dayKind(day) : (day?.kind || day?.[0]);
      const label = typeof window.dayLabel === "function" ? window.dayLabel(day) : (day?.label || day?.[1] || "");
      const km = typeof window.dayKm === "function" ? window.dayKm(day) : (Number(day?.km ?? day?.[2]) || null);
      const wanted = plannedSportCats(kind);
      if (!wanted.length || BUSY[ds]) return;
      if (date > now) return;
      planned += 1;
      const effKm = typeof planEffectiveKm === "function"
        ? planEffectiveKm({ kind, label: fmtPlanLabel(label), km })
        : km;
      if (effKm) plannedKm += effKm;
      const dayActs = acts.filter((a) => a.date === ds);
      const plan = {
        week,
        i,
        kind,
        label: fmtPlanLabel(label),
        km,
        hours: typeof window.dayHours === "function" ? window.dayHours(day) : null,
        legs: typeof window.dayLegs === "function" ? window.dayLegs(day) : null,
        day,
      };
      if (planDayDone(plan, dayActs, acts)) done += 1;
      loggedKm += dayActs.filter((a) => a.cat === "run").reduce((s, a) => s + (a.dist || 0), 0);
    });
  });
  return {
    wk, totalWeeks, phase, pct, elapsed, totalDays,
    planned, done, plannedKm, loggedKm,
    daysToRace: daysBetween(now, RACE),
    started: now >= START,
    finished: now > RACE,
  };
}

function planPhasesVisual(stats) {
  if (!stats || !PHASES.length) return "";
  const pct = Math.max(0, Math.min(100, Number(stats.pct) || 0));
  const phaseName = stats.phase?.name || "";
  const segs = PHASES.map((p) => {
    const active = phaseName && p.name === phaseName;
    const flex = Math.max(1, (p.to || 0) - (p.from || 0) + 1);
    return `<div class="profile-tile-phase p-${esc(p.name)}${active ? " active" : ""}" style="flex:${flex}" title="${esc(p.name)}"><span>${esc(p.name)}</span></div>`;
  }).join("");
  return `
    <div class="profile-tile-phases is-vertical" aria-hidden="true">
      <div class="profile-tile-phases-track">
        ${segs}
        <i class="profile-tile-phases-marker" style="top:${pct}%"></i>
      </div>
      <div class="profile-tile-phases-side">
        <div class="profile-tile-phases-rail"><span style="height:${pct}%"></span></div>
        <div class="profile-tile-phases-caption">${esc(String(stats.pct))}%</div>
      </div>
    </div>`;
}

function renderPlanProgressTeaser(acts, now) {
  const stats = planProgressStats(acts, now);
  if (!stats) {
    return profileTeaserCard({
      href: "/profile/plan",
      eyebrow: tt("profile.planEyebrow"),
      title: tt("profile.planEmptyTitle"),
      line: tt("profile.planEmptyLine"),
    });
  }
  const days = stats.finished ? 0 : Math.max(0, stats.daysToRace);
  return profileTeaserCard({
    href: "/plan",
    eyebrow: tt("profile.planEyebrow"),
    title: eventLabel(),
    line: stats.finished
      ? tt("profile.planDoneLine")
      : tt("profile.planLine", { week: stats.wk, weeks: stats.totalWeeks, phase: stats.phase.name || "—" }),
    meta: days,
    metaUnit: tt("profile.planDaysUnit"),
    visual: planPhasesVisual(stats),
  });
}

function renderPlanProgressDetail(acts, now) {
  const stats = planProgressStats(acts, now);
  if (!stats) {
    return `
      ${profileBackLink()}
      <section class="card">
        <div class="card-head">
          <div>
            <div class="eyebrow">${esc(tt("profile.planEyebrow"))}</div>
            <h2>${esc(tt("profile.planEmptyTitle"))}</h2>
          </div>
        </div>
        <p class="muted">${esc(tt("profile.planEmptyLine"))}</p>
        <button class="button" type="button" data-action="start-plan">${esc(tt("home.startPlan"))}</button>
      </section>`;
  }
  const sessionPct = stats.planned ? Math.round((stats.done / stats.planned) * 100) : 0;
  const status = stats.finished
    ? `Race week is done. ${esc(eventLabel())} was ${fmt(RACE, { day: "numeric", month: "short", year: "numeric" })}.`
    : stats.started
      ? `Week ${stats.wk} of ${stats.totalWeeks} · ${esc(stats.phase.name)}`
      : `Starts in ${daysBetween(now, START)} days · ${esc(stats.phase.name)}`;
  return `
    ${profileBackLink()}
    <section class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">${esc(tt("profile.planEyebrow"))}</div>
          <h2>${esc(eventLabel())}</h2>
          <p class="muted" style="margin:6px 0 0">${status}</p>
        </div>
        <button type="button" class="countdown" data-action="open-day" data-date="${ymd(RACE)}" title="View ${esc(eventLabel())}">
          <strong>${stats.finished ? 0 : Math.max(0, stats.daysToRace)}</strong>
          <span>days to race</span>
        </button>
      </div>
      ${PHASES.length ? `
        <div class="timeline">
          ${PHASES.map((p) => `<div class="seg p-${p.name} ${p === stats.phase ? "active" : ""}" style="flex:${p.to - p.from + 1}"><span>${p.name}</span></div>`).join("")}
          <div class="marker" style="left:${Math.max(0, Math.min(100, stats.pct))}%"></div>
        </div>` : ""}
      <div class="progress">
        <div class="progress-label">Through the block: <strong>${stats.pct}%</strong> · ${stats.elapsed} of ${stats.totalDays} days</div>
        <div class="bar"><div style="width:${stats.pct}%"></div></div>
      </div>
      <div class="profile-metrics">
        <div><span>Sessions done</span><strong>${stats.done}<em> / ${stats.planned}</em></strong><div class="bar"><div style="width:${sessionPct}%"></div></div></div>
        <div><span>Run ${distUnit()} logged</span><strong>${fmtDist(stats.loggedKm, 1)}<em> / ${fmtDist(stats.plannedKm, 0)}</em></strong></div>
        <div><span>Phase</span><strong>${esc(stats.phase.name || "—")}</strong></div>
        <div><span>Race</span><strong>${fmt(RACE, { day: "numeric", month: "short" })}</strong></div>
      </div>
    </section>`;
}

function renderPlanProgress(acts, now) {
  return renderPlanProgressDetail(acts, now);
}

/** Mini day→km chart for the current month (tile preview). */
function volumeMonthChartVisual(acts, now = new Date()) {
  const year = now.getFullYear();
  const monthIndex = now.getMonth();
  const today = now.getDate();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const prefix = `${year}-${String(monthIndex + 1).padStart(2, "0")}-`;
  const daily = Array.from({ length: daysInMonth + 1 }, () => 0);
  (acts || []).forEach((a) => {
    if (!a?.date || !String(a.date).startsWith(prefix)) return;
    const day = Number(String(a.date).slice(8, 10));
    if (!(day >= 1 && day <= daysInMonth)) return;
    daily[day] += chartDist(a.cat, a.dist || 0);
  });
  const values = [];
  for (let d = 1; d <= daysInMonth; d += 1) values.push(daily[d] || 0);
  const through = Math.max(1, Math.min(daysInMonth, today));
  const peak = Math.max(0, ...values.slice(0, through));
  const W = 160;
  const H = 44;
  const padL = 2;
  const padR = 4;
  const padT = 4;
  const padB = 3;
  const maxVal = Math.max(peak, 1);
  const x = (day) => padL + ((day - 1) / Math.max(1, daysInMonth - 1)) * (W - padL - padR);
  const y = (v) => H - padB - (v / maxVal) * (H - padT - padB);
  const points = [];
  for (let d = 1; d <= through; d += 1) {
    points.push(`${x(d).toFixed(1)},${y(values[d - 1] || 0).toFixed(1)}`);
  }
  const linePoints = points.join(" ");
  const areaPoints = [
    `${x(1).toFixed(1)},${(H - padB).toFixed(1)}`,
    ...points,
    `${x(through).toFixed(1)},${(H - padB).toFixed(1)}`,
  ].join(" ");
  const todayX = x(through).toFixed(1);
  const todayY = y(values[through - 1] || 0).toFixed(1);
  const monthLabel = now.toLocaleDateString(typeof window.localeTag === "function" ? window.localeTag() : "en-GB", { month: "short" });
  return `
    <div class="profile-tile-volume" aria-hidden="true">
      <svg class="profile-tile-volume-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMinYMid meet">
        <polygon class="area" points="${areaPoints}"></polygon>
        <polyline class="line" fill="none" points="${linePoints}"></polyline>
        <circle class="today" cx="${todayX}" cy="${todayY}" r="2.6"></circle>
      </svg>
      <span class="profile-tile-volume-label">${esc(monthLabel)}</span>
    </div>`;
}

function monthSessionCount(acts, now = new Date()) {
  const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-`;
  return (acts || []).filter((a) => a?.date && String(a.date).startsWith(prefix)).length;
}

function renderYearStatsTeaser(acts, now) {
  const year = now.getFullYear();
  const stats = yearSportStats(acts, year);
  const monthSessions = monthSessionCount(acts, now);
  return profileTeaserCard({
    href: "/profile/year",
    eyebrow: tt("profile.yearEyebrow"),
    title: tt("profile.yearTitle", { year }),
    line: stats.count
      ? tt("profile.yearMonthLine", { count: monthSessions })
      : tt("profile.yearEmptyLine"),
    meta: stats.count || "",
    metaUnit: stats.count ? tt("profile.yearSessionsUnit") : "",
    visual: volumeMonthChartVisual(acts, now),
  });
}

function renderYearStatsDetail(acts, now) {
  const year = now.getFullYear();
  const stats = yearSportStats(acts, year);
  const selected = selectedYearSport();
  const cards = syncYearSports(acts).map((cat) => {
    const row = stats.totals[cat] || { dist: 0, count: 0 };
    const on = cat === selected;
    const distLabel = row.count
      ? (fmtSportDist(cat, row.dist) || activityVolume(
        yearActs(acts, year).filter((a) => a.cat === cat),
        cat,
      ).value)
      : "—";
    return `
      <a class="year-stat k-${cat}${on ? " active" : ""}" href="/profile/${cat}"${on ? ' aria-current="true"' : ""}>
        <span>${YEAR_SPORT_LABEL(cat)}</span>
        <strong>${distLabel}</strong>
        <em>${row.count ? `${row.count} session${row.count === 1 ? "" : "s"}` : "No sessions yet"}</em>
      </a>`;
  }).join("");
  return `
    ${profileBackLink()}
    <section class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">${esc(tt("profile.yearEyebrow"))}</div>
          <h2>${esc(tt("profile.yearTitle", { year }))}</h2>
        </div>
        ${stats.count
          ? `<a class="button small" href="/activities">${esc(tt("profile.yearSeeAll", { count: stats.count }))}</a>`
          : `<span class="muted">${esc(tt("profile.yearEmptyLine"))}</span>`}
      </div>
      <div class="year-stats">${cards}</div>
      ${renderYearMonthChart(acts, now, selected)}
    </section>`;
}

function renderYearStats(acts, now) {
  return renderYearStatsDetail(acts, now);
}

function streakWeekLevel(acts, start, nowMon) {
  const info = weekSportStats(acts, start);
  const future = start > nowMon;
  const cur = ymd(start) === ymd(nowMon);
  const level = future || !info.count ? 0 : info.count >= 4 ? 3 : info.count >= 2 ? 2 : 1;
  const sports = YEAR_SPORTS.filter((c) => info.byCat[c]).join(", ");
  const title = `${short(start)} – ${short(addDays(start, 6))}${info.count ? ` · ${info.count} activit${info.count === 1 ? "y" : "ies"}${sports ? ` (${sports})` : ""}` : " · rest week"}`;
  return { level, cur, future, title, count: info.count || 0 };
}

function streakMonths(acts, now) {
  const year = now.getFullYear();
  const { weeks } = weeklyStreaks(acts, now);
  const nowMon = mondayOf(now);
  const months = [];
  weeks.forEach((start) => {
    // ISO-style: week belongs to the month of its Thursday, so a Dec month
    // that starts mid-week still shows the in-progress week (Mon may be Nov).
    const thursday = addDays(start, 3);
    if (thursday.getFullYear() !== year) return;
    const cell = streakWeekLevel(acts, start, nowMon);
    const monthIndex = thursday.getMonth();
    const key = `${year}-${monthIndex}`;
    let month = months.find((m) => m.key === key);
    if (!month) {
      month = {
        key,
        monthIndex,
        name: thursday.toLocaleDateString(typeof window.localeTag === "function" ? window.localeTag() : "en-GB", { month: "short" }),
        cells: [],
      };
      months.push(month);
    }
    month.cells.push(cell);
  });
  return months;
}

function streakMonthDotsHtml(months) {
  if (!months.length) return "";
  return months
    .map((m) => {
      const cells = m.cells
        .map(
          (c) =>
            `<span class="streak-cell lvl-${c.level}${c.cur ? " cur" : ""}${c.future ? " future" : ""}" title="${esc(c.title)}"></span>`
        )
        .join("");
      return `<div class="streak-month">
            <span class="streak-month-label">${m.name}</span>
            <div class="streak-weeks">${cells}</div>
          </div>`;
    })
    .join("");
}

/** Current-month day grid for the streak tile (Mon-start). */
function monthDayActivityVisual(acts, now = new Date()) {
  const year = now.getFullYear();
  const monthIndex = now.getMonth();
  const today = now.getDate();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const prefix = `${year}-${String(monthIndex + 1).padStart(2, "0")}-`;
  const counts = Array.from({ length: daysInMonth + 1 }, () => 0);
  (acts || []).forEach((a) => {
    if (!a?.date || !String(a.date).startsWith(prefix)) return;
    if (a.cat && syncYearSports().includes(a.cat) === false) return;
    const day = Number(String(a.date).slice(8, 10));
    if (day >= 1 && day <= daysInMonth) counts[day] += 1;
  });
  const lead = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
  const cells = [];
  for (let i = 0; i < lead; i += 1) cells.push('<span class="streak-day pad"></span>');
  let activeDays = 0;
  for (let d = 1; d <= daysInMonth; d += 1) {
    const n = counts[d] || 0;
    const future = d > today;
    const cur = d === today;
    if (!future && n > 0) activeDays += 1;
    const level = future || !n ? 0 : n >= 3 ? 3 : n >= 2 ? 2 : 1;
    const ds = `${prefix}${String(d).padStart(2, "0")}`;
    const title = n
      ? `${short(parseDate(ds))} · ${n} activit${n === 1 ? "y" : "ies"}`
      : future
        ? short(parseDate(ds))
        : `${short(parseDate(ds))} · rest`;
    cells.push(
      `<span class="streak-day lvl-${level}${cur ? " cur" : ""}${future ? " future" : ""}" title="${esc(title)}"></span>`
    );
  }
  return {
    activeDays,
    html: `<div class="profile-tile-streak is-days" aria-hidden="true">
      <div class="profile-tile-streak-days">${cells.join("")}</div>
    </div>`,
  };
}

function renderStreakTeaser(acts, now) {
  const { current, longest } = weeklyStreaks(acts, now);
  const days = monthDayActivityVisual(acts, now);
  return profileTeaserCard({
    href: "/profile/streak",
    eyebrow: tt("profile.streakEyebrow"),
    title: current ? tt("profile.streakTitle") : tt("profile.streakEmptyTitle"),
    line: tt("profile.streakDayLine", { count: days.activeDays }),
    meta: current || longest || "",
    metaUnit: current || longest ? tt("profile.streakUnit") : "",
    visual: days.html,
  });
}

function renderStreakDetail(acts, now) {
  const { current, longest } = weeklyStreaks(acts, now);
  const months = streakMonths(acts, now);
  const headline = current
    ? `${tt("profile.streakTitle")} · ${current}`
    : tt("profile.streakEmptyTitle");
  return `
    ${profileBackLink()}
    <section class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">${esc(tt("profile.streakEyebrow"))}</div>
          <h2>${esc(headline)}</h2>
          <p class="muted" style="margin:6px 0 0">${esc(tt("profile.streakDetailLine", { longest }))}</p>
        </div>
      </div>
      <div class="streak-year">
        ${streakMonthDotsHtml(months)}
      </div>
      <div class="legend streak-legend">
        <span>Less</span>
        <i class="streak-cell lvl-0"></i><i class="streak-cell lvl-1"></i><i class="streak-cell lvl-2"></i><i class="streak-cell lvl-3"></i>
        <span>More</span>
      </div>
    </section>`;
}

function renderStreak(acts, now) {
  return renderStreakDetail(acts, now);
}

function renderProfileHub(acts, now) {
  return `
    <div class="profile-hub">
      ${typeof window.renderRecapEntry === "function" ? window.renderRecapEntry(acts, now) : ""}
      <div class="profile-tiles">
        ${renderPlanProgressTeaser(acts, now)}
        ${renderYearStatsTeaser(acts, now)}
        ${renderStreakTeaser(acts, now)}
      </div>
    </div>`;
}

function renderProfilePanel(acts, now) {
  const panel = profilePanel();
  if (panel === "plan") return renderPlanProgressDetail(acts, now);
  if (panel === "year") return renderYearStatsDetail(acts, now);
  if (panel === "streak") return renderStreakDetail(acts, now);
  return renderProfileHub(acts, now);
}
window.renderProfilePanel = renderProfilePanel;
window.profilePanel = profilePanel;

function planLoadSports(plan = window.CURRENT_PLAN) {
  const sport = String(plan?.sport || "run").toLowerCase();
  if (sport === "triathlon") return ["swim", "bike", "run"];
  if (sport === "duathlon") return ["bike", "run"];
  if (sport === "aquathlon") return ["swim", "run"];
  return ["run"];
}

function weekLoggedHoursBySport(week, acts, sports) {
  const from = ymd(weekStart(week.wk));
  const to = ymd(addDays(weekStart(week.wk), 6));
  const out = Object.fromEntries(sports.map((s) => [s, 0]));
  (acts || []).forEach((a) => {
    if (!a.date || a.date < from || a.date > to) return;
    const cat = a.cat === "ebike" ? "bike" : a.cat;
    if (!sports.includes(cat)) return;
    const sec = typeof durationSec === "function" ? durationSec(a.time) : 0;
    if (sec > 0) out[cat] += sec / 3600;
  });
  sports.forEach((s) => { out[s] = Math.round(out[s] * 20) / 20; });
  return out;
}

function fmtPlanHours(h) {
  const n = Number(h) || 0;
  if (!(n > 0)) return "0h";
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`;
}

function renderMultiSportLoadChart(acts, now) {
  const sports = planLoadSports();
  const W = 900, H = 220, pad = 28, n = WEEKS.length;
  const rows = WEEKS.map((w) => {
    const planned = typeof weekHoursBySport === "function"
      ? weekHoursBySport(w)
      : {};
    const bySport = Object.fromEntries(sports.map((s) => [s, Number(planned[s]) || 0]));
    const total = sports.reduce((sum, s) => sum + bySport[s], 0);
    const logged = weekStart(w.wk) <= now ? weekLoggedHoursBySport(w, acts, sports) : null;
    const loggedTotal = logged
      ? sports.reduce((sum, s) => sum + (logged[s] || 0), 0)
      : null;
    return { w, bySport, total, logged, loggedTotal };
  });
  const peak = Math.max(
    0,
    ...rows.map((r) => r.total || 0),
    ...rows.map((r) => r.loggedTotal || 0),
  );
  // Scale to the data (Start-to-Run ~5h must not sit under a fixed 6–50 axis).
  const { max, step } = chartAxis(Math.max(peak * 1.05, peak + (peak < 4 ? 0.5 : 1), peak || 1));
  const bw = (W - pad * 2) / n;
  const y = (v) => H - pad - (v / max) * (H - pad * 2);
  const curWk = weekOf(now);
  const bars = [];
  const hovers = [];
  rows.forEach((row, i) => {
    const x = pad + i * bw;
    const s = weekStart(row.w.wk), e = addDays(s, 6);
    const dates = `${short(s)} – ${short(e)}`;
    let top = H - pad;
    const stack = sports.map((sport) => {
      const val = row.bySport[sport] || 0;
      if (!(val > 0)) return "";
      const h = Math.max(2, H - pad - y(val));
      top -= h;
      return `<rect class="b-${sport}" x="${x + 3}" y="${top}" width="${bw - 6}" height="${h}" rx="2"></rect>`;
    }).join("");
    const tipSide = i < 2 ? " tip-start" : i >= n - 2 ? " tip-end" : "";
    const sportBits = sports
      .filter((sport) => row.bySport[sport] > 0)
      .map((sport) => `${YEAR_SPORT_LABEL(sport)} ${fmtPlanHours(row.bySport[sport])}`)
      .join(", ");
    const loggedBit = row.loggedTotal != null ? `, logged ${fmtPlanHours(row.loggedTotal)}` : "";
    const aria = `Week ${row.w.wk}, ${dates}: ${fmtPlanHours(row.total)} planned (${sportBits || "rest"})${loggedBit}`;
    bars.push(`
      <g class="wkbar ${row.w.wk === curWk ? "cur" : ""}">
        ${stack}
        ${row.loggedTotal != null ? `<circle class="b-actual" cx="${x + bw / 2}" cy="${y(row.loggedTotal)}" r="4"></circle>` : ""}
        <text x="${x + bw / 2}" y="${H - 10}" text-anchor="middle">${row.w.wk}</text>
      </g>`);
    const tipStats = [
      `<span>${tt("plan.weekly")} <strong>${esc(fmtPlanHours(row.total))}</strong></span>`,
      ...sports.filter((sport) => row.bySport[sport] > 0).map((sport) => (
        `<span>${YEAR_SPORT_LABEL(sport)} <strong>${esc(fmtPlanHours(row.bySport[sport]))}</strong></span>`
      )),
      ...(row.loggedTotal != null
        ? [`<span>${tt("plan.progress")} <strong>${esc(fmtPlanHours(row.loggedTotal))}</strong></span>`]
        : []),
    ].join("");
    hovers.push(`
      <a class="chart-hover${tipSide}${row.w.wk === curWk ? " cur" : ""}" href="/plan/${row.w.wk}" style="left:${(x / W) * 100}%;width:${(bw / W) * 100}%" aria-label="${esc(aria)}">
        <span class="chart-tip">
          <em>${tt("plan.weekN", { week: row.w.wk })}</em>
          <em class="chart-tip-dates">${esc(dates)}</em>
          ${tipStats}
        </span>
      </a>`);
  });
  const ticks = [];
  for (let v = step; v < max - step * 0.05; v += step) ticks.push(Math.round(v * 10) / 10);
  const grid = ticks.map((v) => `<line x1="${pad}" x2="${W - pad}" y1="${y(v)}" y2="${y(v)}"></line><text class="axis" x="${pad - 6}" y="${y(v) + 4}" text-anchor="end">${formatChartTick(v)}</text>`).join("");
  const legend = [
    ...sports.map((sport) => `<span><i class="lg-${sport}"></i>${YEAR_SPORT_LABEL(sport)}</span>`),
    `<span><i class="lg-actual"></i>${tt("plan.loggedHours")}</span>`,
  ].join("");
  return `<div class="chart-scroll"><div class="chart-inner">
      <svg class="chart week-vol-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly training hours">${grid}${bars.join("")}</svg>
      <div class="chart-hovers">${hovers.join("")}</div>
    </div></div>
    <div class="legend week-vol-legend">${legend}</div>`;
}

function renderChart(acts, now) {
  if (typeof isMultiDisciplineSport === "function" && isMultiDisciplineSport(window.CURRENT_PLAN?.sport)) {
    return renderMultiSportLoadChart(acts, now);
  }
  const W = 900, H = 220, pad = 28, n = WEEKS.length;
  const plannedKm = WEEKS.map((w) => (
    typeof weekPlannedRunKm === "function" ? weekPlannedRunKm(w) : (Number(w.km) || 0)
  ));
  const peakKm = Math.max(0, ...plannedKm);
  const { max, step } = chartAxis(Math.max(peakKm * 1.05, peakKm + (peakKm < 8 ? 0.5 : 1), peakKm || 1));
  const bw = (W - pad * 2) / n;
  const y = (v) => H - pad - (v / max) * (H - pad * 2);
  const curWk = weekOf(now);
  const bars = [];
  const hovers = [];
  WEEKS.forEach((w, i) => {
    const x = pad + i * bw;
    const s = weekStart(w.wk), e = addDays(s, 6);
    const dates = `${short(s)} – ${short(e)}`;
    const weekKm = plannedKm[i] || 0;
    const longKm = Math.min(Number(w.long) || 0, weekKm);
    const actual = s <= now ? weekRunKm(w, acts) : null;
    const progress = actual !== null ? fmtDistWithUnit(actual, 1) : "—";
    const aria = `Week ${w.wk}, ${dates}: ${fmtDistWithUnit(weekKm, 1)}, long ${fmtDistWithUnit(w.long, 0)}, progress ${actual !== null ? fmtDistWithUnit(actual, 1) : "not started"}`;
    const tipSide = i < 2 ? " tip-start" : i >= n - 2 ? " tip-end" : "";
    bars.push(`
      <g class="wkbar ${w.wk === curWk ? "cur" : ""}">
        <rect class="b-total p-${w.phase}" x="${x + 3}" y="${y(weekKm)}" width="${bw - 6}" height="${H - pad - y(weekKm)}" rx="3"></rect>
        <rect class="b-long" x="${x + 3}" y="${y(longKm)}" width="${bw - 6}" height="${H - pad - y(longKm)}" rx="3"></rect>
        ${actual !== null ? `<circle class="b-actual" cx="${x + bw / 2}" cy="${y(actual)}" r="4"></circle>` : ""}
        <text x="${x + bw / 2}" y="${H - 10}" text-anchor="middle">${w.wk}</text>
      </g>`);
    hovers.push(`
      <a class="chart-hover${tipSide}${w.wk === curWk ? " cur" : ""}" href="/plan/${w.wk}" style="left:${(x / W) * 100}%;width:${(bw / W) * 100}%" aria-label="${esc(aria)}">
        <span class="chart-tip">
          <em>${tt("plan.weekN", { week: w.wk })}</em>
          <em class="chart-tip-dates">${esc(dates)}</em>
          <span>${tt("plan.weekly")} <strong>${fmtDistWithUnit(weekKm, 1)}</strong></span>
          <span>${tt("plan.long")} <strong>${fmtDistWithUnit(w.long, 0)}</strong></span>
          <span>${tt("plan.progress")} <strong>${esc(progress)}</strong></span>
        </span>
      </a>`);
  });
  const ticks = [];
  for (let v = step; v < max - step * 0.05; v += step) ticks.push(Math.round(v * 10) / 10);
  const grid = ticks.map((v) => `<line x1="${pad}" x2="${W - pad}" y1="${y(v)}" y2="${y(v)}"></line><text class="axis" x="${pad - 6}" y="${y(v) + 4}" text-anchor="end">${formatChartTick(v)}</text>`).join("");
  return `<div class="chart-scroll"><div class="chart-inner">
      <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly run ${distUnit()}">${grid}${bars.join("")}</svg>
      <div class="chart-hovers">${hovers.join("")}</div>
    </div></div>
    <div class="legend"><span><i class="lg-total"></i>Weekly run ${distUnit()}</span><span><i class="lg-long"></i>Long run</span><span><i class="lg-actual"></i>Logged</span></div>`;
}

function localProgressReport(acts, now) {
  const stats = planProgressStats(acts, now);
  const pred = typeof window.racePrediction === "function" ? window.racePrediction(acts, now) : null;
  if (!stats) return "Start the plan to get a progress report.";
  if (!stats.started) {
    return `${eventLabel()} starts in ${daysBetween(now, START)} days — report tracks from week 1.`;
  }
  if (stats.finished) {
    return `${eventLabel()} is done · ${stats.done} sessions, ${fmtDistWithUnit(stats.loggedKm, 1)} logged.`;
  }
  const sessionPct = stats.planned ? Math.round((stats.done / stats.planned) * 100) : 0;
  const onTrack = sessionPct >= 70 ? "On track" : sessionPct >= 45 ? "A bit behind" : "Catch-up mode";
  const phase = String(stats.phase?.name || "").trim();
  const focus = String(stats.phase?.focus || "").trim();
  const p1 = [
    `${onTrack} through the plan at ${sessionPct}% of planned sessions so far`,
    phase ? `(${phase}${focus ? ` — ${focus}` : ""})` : "",
    pred && !pred.empty ? `Race projection ${fmtRaceClock(pred.projectedSec)}.` : "",
  ].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  const p2 = sessionPct >= 70
    ? "Keep protecting the key long and quality work in this phase — consistency across the block is what shows up on race day."
    : "Prioritize the plan’s key sessions over makeup volume; steady adherence for the rest of the block still moves race day.";
  return `${p1}\n\n${p2}`;
}

function hashText(raw) {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function progressFingerprint(acts = ACTS, now = today()) {
  const stats = planProgressStats(acts, now);
  const start = START ? ymd(START) : "";
  const race = RACE ? ymd(RACE) : "";
  const rows = (acts || [])
    .filter((a) => !start || a.date >= start)
    .map((a) => `${a.datetime}|${a.cat}|${a.dist ?? ""}|${a.time || ""}|${a.pace || ""}|${a.hr || ""}`)
    .sort();
  const busy = Object.keys(BUSY || {}).sort().join(",");
  const raw = [
    eventLabel(),
    start,
    race,
    stats?.wk ?? "",
    stats?.done ?? "",
    Math.round((stats?.loggedKm || 0) * 10),
    busy,
    ...rows,
  ].join("\n");
  return hashText(raw);
}

function progressReportIsCurrent(fp = progressFingerprint()) {
  return !!(PROGRESS_REPORT?.text && PROGRESS_REPORT.fingerprint === fp);
}

function progressCacheKey() {
  return `progress-report:${CURRENT_USER_ID || "anon"}`;
}

function persistProgressReport() {
  if (!PROGRESS_REPORT?.text) return;
  try { localStorage.setItem(progressCacheKey(), JSON.stringify(PROGRESS_REPORT)); } catch { /* ignore */ }
}

function readCachedProgressReport() {
  try {
    const row = JSON.parse(localStorage.getItem(progressCacheKey()) || "null");
    if (!row || typeof row.text !== "string" || !row.text.trim()) return null;
    return row;
  } catch {
    return null;
  }
}

function stampProgressFingerprint(fp = progressFingerprint()) {
  if (!PROGRESS_REPORT) return;
  PROGRESS_REPORT.fingerprint = fp;
  persistProgressReport();
}

function progressSnapshot(acts, now) {
  const stats = planProgressStats(acts, now);
  const pred = typeof window.racePrediction === "function" ? window.racePrediction(acts, now) : null;
  const phases = (typeof PHASES !== "undefined" && Array.isArray(PHASES) ? PHASES : [])
    .map((p) => ({ name: p.name, from: p.from, to: p.to, focus: p.focus || "" }));
  return {
    event: eventLabel(),
    eventDate: window.MARATHON_DATE,
    week: stats?.wk || null,
    totalWeeks: stats?.totalWeeks || null,
    phase: stats?.phase?.name || null,
    phaseFocus: stats?.phase?.focus || null,
    planPct: stats?.pct ?? null,
    phases,
    daysToRace: stats?.daysToRace ?? null,
    sessionsDone: stats?.done ?? null,
    sessionsPlanned: stats?.planned ?? null,
    kmLogged: stats ? Math.round(stats.loggedKm * 10) / 10 : null,
    kmPlanned: stats ? Math.round(stats.plannedKm) : null,
    prediction: pred && !pred.empty ? {
      current: fmtRaceClock(pred.currentSec),
      projected: fmtRaceClock(pred.projectedSec),
      dist: pred.distLabel,
    } : null,
    fingerprint: progressFingerprint(acts, now),
  };
}

function compactProgressReportText(text, maxChars = 900) {
  const cleaned = String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (!cleaned) return "";
  const paras = cleaned.split(/\n\n+/).map((p) => p.trim()).filter(Boolean).slice(0, 2);
  let out = paras.join("\n\n");
  if (out.length <= maxChars) return out;
  const slice = out.slice(0, maxChars);
  const sentenceEnd = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
  if (sentenceEnd >= Math.floor(maxChars * 0.45)) {
    return slice.slice(0, sentenceEnd + 1).trim();
  }
  const wordEnd = slice.lastIndexOf(" ");
  const cut = wordEnd > 40 ? slice.slice(0, wordEnd) : slice;
  return `${cut.trim().replace(/[,:;–—-]+$/u, "")}…`;
}

function progressReportText() {
  if (PROGRESS_REPORT?.text) return compactProgressReportText(PROGRESS_REPORT.text);
  return localProgressReport(ACTS, today());
}

let PROGRESS_WRITING_TIMER = null;
let PROGRESS_WRITING_IDX = 0;

function progressWritingVariants() {
  return [
    tt("progress.writingPhrase1"),
    tt("progress.writingPhrase2"),
    tt("progress.writingPhrase3"),
    tt("progress.writingPhrase4"),
    tt("progress.writingPhrase5"),
    tt("progress.writingPhrase6"),
  ].filter(Boolean);
}

function progressWritingLabel() {
  const variants = progressWritingVariants();
  if (!variants.length) return tt("progress.writing");
  return variants[PROGRESS_WRITING_IDX % variants.length];
}

function stopProgressWritingAnimation() {
  if (PROGRESS_WRITING_TIMER) clearInterval(PROGRESS_WRITING_TIMER);
  PROGRESS_WRITING_TIMER = null;
  PROGRESS_WRITING_IDX = 0;
}

function startProgressWritingAnimation() {
  if (PROGRESS_WRITING_TIMER) return;
  PROGRESS_WRITING_TIMER = setInterval(() => {
    if (PROGRESS_STATUS !== "running") {
      stopProgressWritingAnimation();
      return;
    }
    const variants = progressWritingVariants();
    if (variants.length < 2) return;
    PROGRESS_WRITING_IDX = (PROGRESS_WRITING_IDX + 1) % variants.length;
    const next = variants[PROGRESS_WRITING_IDX];
    document.querySelectorAll("[data-progress-writing-text]").forEach((el) => {
      el.classList.add("is-swapping");
      setTimeout(() => {
        el.textContent = next;
        el.classList.remove("is-swapping");
      }, 180);
    });
  }, 2600);
}

function syncProgressWritingAnimation() {
  if (PROGRESS_STATUS === "running" && typeof currentRoute === "function" && currentRoute() === "progress") {
    startProgressWritingAnimation();
  } else {
    stopProgressWritingAnimation();
  }
}

function progressWritingPanelHtml() {
  return `
    <div class="progress-writing" aria-live="polite" aria-busy="true">
      <div class="progress-writing-inner">
        <span class="coach-chat-typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="progress-writing-text" data-progress-writing-text>${esc(progressWritingLabel())}</span>
        <span class="progress-writing-caret" aria-hidden="true"></span>
      </div>
    </div>`;
}

function renderProgress(acts, now) {
  const stats = planProgressStats(acts, now);
  const running = PROGRESS_STATUS === "running";
  const hasAi = !!(PROGRESS_REPORT?.text && PROGRESS_REPORT.source === "ai");
  const paragraphs = progressReportText().split(/\n\n+/).filter(Boolean)
    .map((p) => `<p class="coach-text">${esc(p)}</p>`).join("");
  const when = PROGRESS_REPORT?.at ? fmt(new Date(PROGRESS_REPORT.at), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const stale = hasAi && PROGRESS_REPORT.week && stats?.wk !== PROGRESS_REPORT.week;
  const status = !stats
    ? tt("progress.noPlan")
    : stats.finished
      ? tt("progress.eventDone", { event: eventLabel() })
      : stats.started
        ? tt("progress.weekOf", { week: stats.wk, total: stats.totalWeeks, phase: stats.phase.name || "" })
        : tt("progress.startsIn", { days: daysBetween(now, START) });
  queueMicrotask(() => syncProgressWritingAnimation());
  const noteLabel = when && hasAi
    ? tt("progress.coachNote", { when })
    : tt("progress.coachNoteLocal");
  return `
    <section class="hero compact progress-hero">
      <div class="progress-hero-main">
        <a class="progress-back" href="/plan" aria-label="${esc(tt("progress.back"))}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 18l-6-6 6-6"/>
          </svg>
        </a>
        <div class="progress-hero-copy">
          <div class="eyebrow">${esc(status)}</div>
          <h1>${tt("progress.title")}</h1>
          <p class="muted">${esc(eventLabel())}${stats && !stats.finished ? tt("progress.daysToRace", { days: Math.max(0, stats.daysToRace) }) : ""}</p>
        </div>
      </div>
    </section>
    <section class="card" id="progress-report">
      ${running ? progressWritingPanelHtml() : `
        ${stale ? `<p class="muted small-text">${tt("progress.stale", { week: PROGRESS_REPORT.week })}</p>` : ""}
        <div class="progress-copy">${paragraphs}</div>
        <div class="progress-note-row">
          <p class="muted small-text">${esc(noteLabel)}</p>
          <button type="button" class="progress-ask" data-action="refresh-progress" ${running ? "disabled" : ""}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 12a9 9 0 0 0-15.5-6.4"/><path d="M3 4.5v5h5"/><path d="M3 12a9 9 0 0 0 15.5 6.4"/><path d="M21 19.5v-5h-5"/>
            </svg>
            <span>${esc(tt("progress.askAgain"))}</span>
          </button>
        </div>
      `}
    </section>
    ${renderRacePrediction(acts, now)}`;
}

let PREDICT_MODE = "time";
let PROGRESS_STATUS = "idle";
let PROGRESS_REPORT = null;
let PROGRESS_POLL = null;

function displayPredictValue(sec, paceSec, spec, mode) {
  if (mode === "pace") {
    const use = paceSec || sec;
    if (!(use > 0)) return "—";
    if (spec.sport === "bike" && spec.bikeKm) {
      const kph = spec.bikeKm / (use / 3600);
      return isImperial() ? `${fmtNum(kph / KM_PER_MILE, 1)} mph` : `${kph.toFixed(1)} km/h`;
    }
    if (spec.sport === "swim" && spec.swimM) return `${fmtPace(use / (spec.swimM / 100))}/100m`;
    const km = spec.targetRunKm || spec.runKm;
    if (km) {
      const secPerKm = use / km;
      return isImperial() ? `${fmtPaceSec(secPerKm * KM_PER_MILE)}/mi` : `${fmtPace(secPerKm)}/km`;
    }
    return "—";
  }
  return fmtRaceClock(sec);
}

function axisPredictLabel(sec, paceSec, spec, mode) {
  if (mode === "pace") {
    const use = paceSec || sec;
    if (!(use > 0)) return "";
    if (spec.sport === "bike" && spec.bikeKm) return (spec.bikeKm / (use / 3600)).toFixed(1);
    if (spec.sport === "swim" && spec.swimM) return fmtPace(use / (spec.swimM / 100));
    const km = spec.targetRunKm || spec.runKm;
    if (km) return fmtPace(use / km);
    return "";
  }
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (h) return `${h}:${String(m).padStart(2, "0")}`;
  const mins = Math.floor(s / 60);
  const r = s % 60;
  return `${mins}:${String(r).padStart(2, "0")}`;
}

function nicePredictTicks(minSec, maxSec) {
  const span = Math.max(30, maxSec - minSec);
  const steps = [15, 30, 60, 120, 180, 240, 300, 600, 900, 1200];
  let step = steps.find((s) => span / s <= 5) || 1800;
  const niceMin = Math.floor(minSec / step) * step;
  const ticks = [];
  for (let v = niceMin; v <= maxSec + step * 0.05; v += step) {
    if (v >= minSec - step * 0.15 && v <= maxSec + step * 0.15) ticks.push(v);
  }
  return ticks.length ? ticks : [minSec, maxSec];
}

/**
 * Display downsample for Previous. History is already a rolling multi-session
 * average — only a light EMA here so the SVG path isn't noisy.
 */
function smoothPredictHistory(hist) {
  if (!hist?.length) return [];
  if (hist.length <= 2) return hist.slice();
  const alpha = 0.32;
  let ema = hist[0].timeSec;
  const smoothed = hist.map((p, i) => {
    if (i === 0) return { ...p };
    ema = ema * (1 - alpha) + p.timeSec * alpha;
    const paceSec = p.paceSec && p.timeSec
      ? p.paceSec * (ema / p.timeSec)
      : p.paceSec;
    return { ...p, timeSec: ema, paceSec };
  });
  // End on the real Current (same rolling average as of today).
  smoothed[smoothed.length - 1] = { ...hist[hist.length - 1] };

  const maxPts = 56;
  const step = Math.max(1, Math.ceil(smoothed.length / maxPts));
  const out = [];
  for (let i = 0; i < smoothed.length - 1; i += step) out.push(smoothed[i]);
  out.push(smoothed[smoothed.length - 1]);
  return out;
}

function renderRacePrediction(acts, now, nested = false) {
  const pred = typeof window.racePrediction === "function" ? window.racePrediction(acts, now) : null;
  if (!pred) return "";
  const mode = PREDICT_MODE === "pace" ? "pace" : "time";
  const spec = pred.spec;
  const title = mode === "pace" ? "Race pace prediction" : "Race time prediction";
  const heading = nested ? "h3" : "h2";
  const openTag = nested ? `<div class="predict-embed">` : `<section class="card predict-card">`;
  const closeTag = nested ? `</div>` : `</section>`;
  const toggle = `
    <div class="predict-toggle" role="group" aria-label="Show time or pace">
      <button type="button" class="choice-btn${mode === "time" ? " active" : ""}" data-action="predict-mode" data-mode="time" aria-pressed="${mode === "time"}">Time</button>
      <button type="button" class="choice-btn${mode === "pace" ? " active" : ""}" data-action="predict-mode" data-mode="pace" aria-pressed="${mode === "pace"}">Pace</button>
    </div>`;

  if (pred.empty) {
    return `
      ${openTag}
        <div class="card-head">
          <div>
            <div class="eyebrow">${esc(pred.spec.name)}</div>
            <${heading}>${title}</${heading}>
          </div>
          ${toggle}
        </div>
        <p class="muted" style="margin:0">Log or import timed ${spec.primary === "swim" ? "swims" : spec.primary === "bike" ? "rides" : "runs"} to see a current prediction and a projected range for race day.</p>
      ${closeTag}`;
  }

  const raceDate = parseDate(pred.race);
  const fromDate = parseDate(pred.from);
  const nowDate = parseDate(pred.now);
  const finished = nowDate >= raceDate;
  const hist = pred.history;
  const plotHist = smoothPredictHistory(hist);
  const goalSec = pred.goalSec > 0 ? pred.goalSec : null;

  const values = plotHist.map((p) => p.timeSec);
  if (!finished) {
    values.push(pred.projectedSec);
    values.push(pred.currentSec + (pred.pessimisticSec - pred.currentSec) * 0.45);
    values.push(pred.projectedSec - (pred.projectedSec - pred.optimisticSec) * 0.35);
  }
  if (goalSec) values.push(goalSec);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = Math.max(90, rawMax - rawMin);
  const padY = Math.max(45, span * 0.14);
  const minSec = Math.max(60, rawMin - padY);
  const maxSec = rawMax + padY;

  const W = 900, H = 260, padL = 52, padR = 22, padT = 18, padB = 40;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const t0 = fromDate.getTime(), t1 = Math.max(t0 + 864e5, raceDate.getTime());
  const xAt = (ds) => padL + ((parseDate(ds).getTime() - t0) / (t1 - t0)) * plotW;
  const yAt = (sec) => padT + ((maxSec - sec) / (maxSec - minSec)) * plotH;
  const yClamp = (sec) => Math.min(H - padB, Math.max(padT, yAt(sec)));
  const paceRatio = (pred.currentPaceSec || pred.currentSec) / pred.currentSec;

  const ticks = nicePredictTicks(minSec, maxSec);
  const grid = ticks.map((v) => {
    const y = yAt(v);
    if (y > H - padB - 10 || y < padT + 6) return "";
    return `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}"></line><text class="axis" x="${padL - 8}" y="${y + 4}" text-anchor="end">${axisPredictLabel(v, v * paceRatio, spec, mode)}</text>`;
  }).join("");

  const spanDays = Math.max(1, daysBetween(fromDate, raceDate));
  const markEvery = spanDays > 70 ? 7 : spanDays > 40 ? 2 : 1;
  const dots = [];
  for (let d = addDays(fromDate, markEvery); d <= addDays(raceDate, -1); d = addDays(d, markEvery)) {
    const x = xAt(ymd(d));
    if (x < padL + 18 || x > W - padR - 14) continue;
    dots.push(`<circle class="predict-xdot" cx="${x}" cy="${H - padB + 4}" r="1.6"></circle>`);
  }

  // Straight segments through history — Bézier overshoot was leaving a visual gap at Current.
  const pathPts = plotHist.map((p) => ({
    x: xAt(p.date),
    y: yAt(p.timeSec),
  }));
  const prevLine = pathPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const lastPt = pathPts[pathPts.length - 1];
  const cx = lastPt.x, cy = lastPt.y;

  let goalLine = "";
  if (goalSec && goalSec >= minSec && goalSec <= maxSec) {
    const gy = yAt(goalSec);
    goalLine = `<line class="predict-goal" x1="${padL}" x2="${W - padR}" y1="${gy}" y2="${gy}"></line>`;
  }

  // Future: straight-line cone + straight mid prediction (no curved easing).
  let fan = "";
  let projLine = "";
  let projEnd = "";
  if (!finished) {
    const x0 = cx;
    const y0 = cy;
    const x1 = xAt(pred.race);
    const yHi = yClamp(pred.pessimisticSec);
    const yLo = yClamp(pred.optimisticSec);
    const yMid = yAt(pred.projectedSec);
    fan = `<polygon class="predict-fan" points="${x0.toFixed(1)},${y0.toFixed(1)} ${x1.toFixed(1)},${yHi.toFixed(1)} ${x1.toFixed(1)},${yLo.toFixed(1)}"></polygon>`;
    projLine = `<line class="predict-proj" x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${yMid.toFixed(1)}"></line>`;
    projEnd = `<circle class="predict-proj-end" cx="${x1}" cy="${yMid}" r="4"></circle>`;
  }

  const eventLabel = `Event Date (${short(raceDate)})`;
  const xLabels = [];
  xLabels.push([pred.from, short(fromDate), "start"]);
  if (daysBetween(fromDate, nowDate) > 12 && daysBetween(nowDate, raceDate) > 12) {
    xLabels.push([pred.now, short(nowDate), "middle"]);
  }
  xLabels.push([pred.race, eventLabel, "end"]);
  const labels = xLabels.map(([ds, text, anchor]) => {
    const x = xAt(ds);
    return `<text class="axis${anchor === "end" ? " predict-event-label" : ""}" x="${x}" y="${H - 10}" text-anchor="${anchor}">${esc(text)}</text>`;
  }).join("");

  const hover = plotHist.map((p) => {
    const val = displayPredictValue(p.timeSec, p.paceSec, spec, mode);
    return `<circle class="predict-hit" cx="${xAt(p.date)}" cy="${yAt(p.timeSec)}" r="9"><title>${esc(short(parseDate(p.date)))}: ${esc(val)}</title></circle>`;
  }).join("");

  const currentVal = displayPredictValue(pred.currentSec, pred.currentPaceSec, spec, mode);
  const projVal = finished ? currentVal : displayPredictValue(pred.projectedSec, pred.projectedPaceSec, spec, mode);
  const deltaSec = pred.currentSec - pred.projectedSec;
  let delta = "";
  if (!finished && deltaSec > 30) {
    if (mode === "pace") {
      if (spec.sport === "bike" && spec.bikeKm) {
        const gain = spec.bikeKm / (pred.projectedSec / 3600) - spec.bikeKm / (pred.currentSec / 3600);
        if (gain > 0.15) delta = isImperial()
          ? `${fmtNum(gain / KM_PER_MILE, 1)} mph faster`
          : `${gain.toFixed(1)} km/h faster`;
      } else {
        const unitDist = spec.sport === "swim" && spec.swimM ? spec.swimM / 100 : (spec.targetRunKm || spec.runKm);
        const per = unitDist ? deltaSec / unitDist : 0;
        if (spec.sport === "swim") {
          if (per >= 1) delta = per < 60 ? `${Math.round(per)}s/100m faster` : `${fmtPace(per)}/100m faster`;
        } else if (isImperial()) {
          const perMi = per * KM_PER_MILE;
          if (perMi >= 1) delta = perMi < 60 ? `${Math.round(perMi)}s/mi faster` : `${fmtPaceSec(perMi)}/mi faster`;
        } else if (per >= 1) {
          delta = per < 60 ? `${Math.round(per)}s/km faster` : `${fmtPace(per)}/km faster`;
        }
      }
    } else {
      delta = `${fmtRaceClock(deltaSec)} faster`;
    }
  }

  return `
    ${openTag}
      <div class="card-head">
        <div>
          <div class="eyebrow">${esc(spec.name)}${pred.distLabel ? ` · ${esc(pred.distLabel)}` : ""}</div>
          <${heading}>${title}</${heading}>
        </div>
        ${toggle}
      </div>
      <div class="chart-scroll">
        <svg class="chart predict-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${title} for ${spec.name}. Current ${currentVal}, projection ${projVal}`)}">
          ${grid}
          ${goalLine}
          ${dots.join("")}
          ${fan}
          ${projLine}
          <polyline class="predict-prev" points="${prevLine}" fill="none"></polyline>
          <circle class="predict-cur" cx="${cx}" cy="${cy}" r="5.5"></circle>
          ${projEnd}
          ${hover}
          ${labels}
        </svg>
      </div>
      <div class="legend predict-legend">
        <span><i class="lg-predict-prev"></i>Previous</span>
        <span><i class="lg-predict-cur"></i>Current</span>
        <span><i class="lg-predict-fan"></i>Projection</span>
        ${goalSec ? `<span><i class="lg-predict-goal"></i>Goal</span>` : ""}
      </div>
      <div class="predict-stats">
        <div>
          <span><i class="lg-predict-cur"></i>Current</span>
          <strong>${esc(currentVal)}</strong>
        </div>
        <div>
          <span><i class="lg-predict-proj"></i>${finished ? "Race day" : "Projection"}</span>
          <strong class="predict-proj-val">${esc(projVal)}</strong>
          ${delta ? `<em>${esc(delta)}</em>` : ""}
        </div>
      </div>
      ${renderPredictLegs(pred, mode)}
      ${pred.note ? `<p class="muted small-text predict-note">${esc(pred.note)}</p>` : ""}
    ${closeTag}`;
}

function renderPredictLegs(pred, mode) {
  const bands = pred?.pacingBands;
  if (!Array.isArray(bands) || !bands.length) return "";
  if (pred.spec?.sport !== "triathlon" && bands.length < 2) return "";
  return `
    <div class="predict-legs" aria-label="Per-leg pacing bands">
      ${bands.map((b) => {
        const primary = mode === "pace" ? b.goal : b.time;
        const secondary = mode === "pace" ? b.time : b.goal;
        return `
          <div>
            <span>${esc(b.leg)}</span>
            <strong>${esc(primary)}</strong>
            <em>${esc(b.solid)}${secondary && secondary !== primary ? ` · ${esc(secondary)}` : ""}</em>
          </div>`;
      }).join("")}
    </div>`;
}

function storeProgressReport(data, source = "ai") {
  const text = compactProgressReportText(String(data?.report || data?.summary || "").trim());
  if (!text) return;
  PROGRESS_REPORT = {
    text,
    summary: data.summary || "",
    at: data.at || new Date().toISOString(),
    week: data.week || planProgressStats(ACTS, today())?.wk || null,
    source,
    fingerprint: data.fingerprint || progressFingerprint(),
  };
  PROGRESS_STATUS = "idle";
  persistProgressReport();
}

async function loadProgressReport() {
  const cached = readCachedProgressReport();
  if (cached?.text) {
    PROGRESS_REPORT = cached;
    if (!PROGRESS_REPORT.fingerprint) stampProgressFingerprint();
  }
  if (!CURRENT_USER_ID) return;
  const { data } = await sb.from("coach_jobs")
    .select("id, status, summary, result, updated_at, stage")
    .eq("user_id", CURRENT_USER_ID)
    .eq("stage", "progress-report")
    .eq("status", "applied")
    .order("updated_at", { ascending: false })
    .limit(1);
  const row = data?.[0];
  if (!row) return;
  const result = row.result && typeof row.result === "object" ? row.result : {};
  const text = String(result.report || row.summary || "").trim();
  if (!text) return;
  PROGRESS_REPORT = {
    text,
    summary: row.summary || "",
    at: row.updated_at,
    week: result.week || null,
    source: "ai",
    fingerprint: result.fingerprint || cached?.fingerprint || null,
  };
  if (!PROGRESS_REPORT.fingerprint) stampProgressFingerprint();
  else persistProgressReport();
}

async function requestProgressReport(opts = {}) {
  const visible = actsForCoach();
  const fp = progressFingerprint(visible);
  if (!opts.force && progressReportIsCurrent(fp)) {
    if (opts.manual) toast("Nothing new to report — no new sessions since the last write-up.");
    return;
  }
  if (!CURRENT_USER_ID) {
    storeProgressReport({ report: localProgressReport(ACTS, today()), fingerprint: fp }, "local");
    render(true);
    return;
  }
  if (PROGRESS_STATUS === "running") return;
  PROGRESS_STATUS = "running";
  render(true);
  try {
    const data = await invokeCoach({
      action: "progress",
      snapshot: progressSnapshot(visible, today()),
      force: !!opts.force,
    });
    if (data.status === "applied" && (data.report || data.summary)) {
      storeProgressReport({ ...data, fingerprint: data.fingerprint || fp }, "ai");
      if (!data.unchanged || opts.force) {
        if (typeof storePlanReviewNote === "function") storePlanReviewNote({ ...data, kind: "progress" });
        toastCoachResult(data, typeof tt === "function" ? tt("coach.reviewReady") : "Progress report ready.");
        if (typeof refreshCoachAfterJob === "function") await refreshCoachAfterJob({ markUnread: true });
        else render(true);
      } else {
        render(true);
      }
      return;
    }
    if (data.jobId) pollProgressJob(data.jobId);
  } catch (err) {
    PROGRESS_STATUS = "idle";
    if (!PROGRESS_REPORT) storeProgressReport({ report: localProgressReport(ACTS, today()), fingerprint: fp }, "local");
    else stampProgressFingerprint(fp);
    toast(err.message || "Could not ask the coach. Showing a local read instead.", true);
    render(true);
  }
}

async function pollProgressJob(jobId) {
  clearTimeout(PROGRESS_POLL);
  try {
    const data = await invokeCoach({ action: "status", jobId });
    if (data.status === "applied") {
      storeProgressReport(data, "ai");
      if (!data.unchanged) {
        if (typeof storePlanReviewNote === "function") storePlanReviewNote({ ...data, kind: "progress" });
        toastCoachResult(data, typeof tt === "function" ? tt("coach.reviewReady") : "Progress report ready.");
        if (typeof refreshCoachAfterJob === "function") await refreshCoachAfterJob({ markUnread: true });
        else render(true);
      } else {
        render(true);
      }
      return;
    }
    if (data.status === "error") {
      PROGRESS_STATUS = "idle";
      if (!PROGRESS_REPORT) storeProgressReport({ report: localProgressReport(ACTS, today()) }, "local");
      else stampProgressFingerprint();
      toast(data.error || "Progress report failed.", true);
      render(true);
      return;
    }
    PROGRESS_POLL = setTimeout(() => pollProgressJob(jobId), 4000);
  } catch (err) {
    PROGRESS_STATUS = "idle";
    toast(err.message, true);
    render(true);
  }
}

async function resumeProgressJob() {
  if (!CURRENT_USER_ID) return;
  const { data } = await sb.from("coach_jobs")
    .select("id, status")
    .eq("user_id", CURRENT_USER_ID)
    .eq("stage", "progress-report")
    .in("status", ["queued", "running"])
    .order("created_at", { ascending: false })
    .limit(1);
  if (data?.[0]) {
    PROGRESS_STATUS = "running";
    pollProgressJob(data[0].id);
  }
}
