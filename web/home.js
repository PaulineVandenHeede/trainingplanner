// Home week cards and day detail rendering (extracted from app.js).
function isQuietExtraActivity(a) {
  if (typeof activityIsQuietExtra === "function") return activityIsQuietExtra(a);
  if (typeof activityIsCommute === "function") return activityIsCommute(a);
  return a?.cat === "walk" || a?.cat === "ebike";
}

function planForMatchLine(opts = {}) {
  if (opts.plan) return opts.plan;
  if (opts.planDate && typeof planFor === "function") return planFor(opts.planDate);
  return null;
}

function unmatchedReasonText(a, plan, dayMatch) {
  if (isQuietExtraActivity(a)) return "";
  return typeof unmatchedActivityReason === "function" ? unmatchedActivityReason(a, plan, dayMatch) : "";
}

function unmatchedActivityTagHtml(a, plan, dayMatch) {
  if (isQuietExtraActivity(a)) {
    return `<span class="match-tag recovery">${esc(tt("day.recoveryTag"))}</span>`;
  }
  const reason = unmatchedReasonText(a, plan, dayMatch);
  return `<span class="match-tag unmatched" title="${esc(reason || tt("day.unmatchedHint"))}">${esc(tt("day.unmatched"))}</span>`;
}

function unmatchedReasonHtml(a, plan, dayMatch) {
  const reason = unmatchedReasonText(a, plan, dayMatch);
  return reason ? ` <span class="muted small-text match-reason">${esc(reason)}</span>` : "";
}

function dayActivityMatchLine(a, dayMatch, planKind, opts = {}) {
  const claim = typeof activityPlanClaim === "function" ? activityPlanClaim(a) : null;
  const info = dayMatch?.byDatetime?.[a.datetime] || (claim?.planDate && opts.planDate && claim.planDate === opts.planDate ? claim.match : null);
  const plan = planForMatchLine(opts);
  if (!dayMatch?.trainable && !info && !claim) {
    if (!plan) return `<div class="actual k-${a.cat}">${activityLine(a)}</div>`;
    return `
      <div class="actual k-${a.cat} ${isQuietExtraActivity(a) ? "is-recovery" : "is-unmatched"}">
        ${unmatchedActivityTagHtml(a, plan, dayMatch)}
        ${activityLine(a)}${unmatchedReasonHtml(a, plan, dayMatch)}
      </div>`;
  }
  if (info) {
    const conf = info.confidence || "low";
    const offset = info.offsetDays || claim?.offsetDays || dayMatch?.offsetDays || 0;
    const offsetHint = offset && typeof matchOffsetLabel === "function" ? matchOffsetLabel(offset) : "";
    const otherDay = opts.showActDay && a.date && opts.planDate && a.date !== opts.planDate
      ? tt("day.matchedOtherDay", { day: short(parseDate(a.date)) })
      : "";
    const title = [matchConfidenceLabel(conf), offsetHint, otherDay].filter(Boolean).join(" · ");
    return `
      <div class="actual k-${a.cat} is-matched conf-${conf}">
        <span class="match-tag matched" title="${esc(title)}">${esc(tt("day.matched"))}</span>
        ${activityLine(a)}${otherDay ? ` <span class="muted small-text">${esc(otherDay)}</span>` : ""}
      </div>`;
  }
  // Activity already counted toward another planned day — don't mark as Extra here.
  if (claim && claim.planDate && claim.planDate !== opts.planDate) {
    const forDay = short(parseDate(claim.planDate));
    return `
      <div class="actual k-${a.cat} is-matched conf-${claim.match?.confidence || "low"}">
        <span class="match-tag matched" title="${esc(tt("day.matched"))}">${esc(tt("day.matched"))}</span>
        ${activityLine(a)} <span class="muted small-text">${esc(tt("day.matchedOtherDay", { day: forDay }))}</span>
      </div>`;
  }
  // Low-effort / commute → Recovery. Intentional unmatched work → Extra.
  return `
    <div class="actual k-${a.cat} ${isQuietExtraActivity(a) ? "is-recovery" : "is-unmatched"}">
      ${unmatchedActivityTagHtml(a, plan, dayMatch)}
      ${activityLine(a)}${unmatchedReasonHtml(a, plan, dayMatch)}
    </div>`;
}

function matchedActsForDay(dayMatch, dayActs) {
  const local = Array.isArray(dayActs) ? dayActs.slice() : [];
  if (!dayMatch?.byDatetime) return local;
  const seen = new Set(local.map((a) => a.datetime));
  const extras = [];
  for (const dt of Object.keys(dayMatch.byDatetime)) {
    if (seen.has(dt)) continue;
    const act = (typeof ACTS !== "undefined" ? ACTS : []).find((a) => a.datetime === dt)
      || dayMatch.matched;
    if (act && act.datetime === dt) {
      extras.push(act);
      seen.add(dt);
    }
  }
  return local.concat(extras);
}

function dayRow(week, i, acts, now) {
  const day = week.days[i];
  const kind = typeof window.dayKind === "function" ? window.dayKind(day) : (day?.kind || day?.[0]);
  const rawLabel = typeof window.dayLabel === "function" ? window.dayLabel(day) : (day?.label || day?.[1] || "");
  const km = typeof window.dayKm === "function" ? window.dayKm(day) : (Number(day?.km ?? day?.[2]) || null);
  const hours = typeof window.dayHours === "function" ? window.dayHours(day) : (Number(day?.hours) || null);
  const legs = typeof window.dayLegs === "function" ? window.dayLegs(day) : (day?.legs || null);
  const matchLabel = typeof fmtPlanLabel === "function" ? fmtPlanLabel(rawLabel) : String(rawLabel || "");
  const label = typeof planLabelWithEstimate === "function"
    ? planLabelWithEstimate(kind, rawLabel, km)
    : (typeof displayPlanLabel === "function" ? displayPlanLabel(rawLabel) : matchLabel);
  const date = addDays(weekStart(week.wk), i);
  const ds = ymd(date);
  const dayActs = acts.filter((a) => a.date === ds);
  const isToday = ds === ymd(now);
  const isPast = date < now;
  const plan = {
    week,
    i,
    kind,
    label: matchLabel,
    km: km > 0 ? km : null,
    hours: hours > 0 ? hours : null,
    legs: legs?.length ? legs : null,
    day,
  };
  const dayMatch = matchPlanDay(plan, dayActs, acts);
  const wanted = plannedSportCats(kind);
  const done = dayMatch.done;
  const shownActs = matchedActsForDay(dayMatch, dayActs);
  // Agenda events own the day — don't let an older busy mark cover them.
  const hasAgendaEvent = typeof eventsOn === "function" && eventsOn(ds).length > 0;
  const busy = hasAgendaEvent ? null : BUSY[ds];
  let status = "";
  if (done) {
    const conf = dayMatch.match?.confidence || "low";
    const extras = typeof matchSummaryExtras === "function" ? matchSummaryExtras(dayMatch) : [];
    const title = [`${tt("day.done")} · ${matchConfidenceLabel(conf)}`, ...extras].filter(Boolean).join(" · ");
    status = `<span class="status done conf-${conf}" title="${esc(title)}">✓</span>`;
  } else if (
    isPast
    && wanted.length
    && !busy
    && (typeof sessionMattersForEvent !== "function" || sessionMattersForEvent(kind, rawLabel))
  ) {
    status = `<span class="status missed" title="${esc(tt("day.notLogged"))}">–</span>`;
  }
  const hint = shownActs.length ? tt("day.viewActivity") : isPast ? tt("day.viewSession") : tt("day.howTo");
  const rec = isToday ? recoveryFor(ds) : null;
  const recoveryChip = rec
    ? `<span class="recovery-chip lvl-${rec.band}" title="${esc(tt("day.recovery"))} · ${esc(typeof recoveryDayLabel === "function" ? recoveryDayLabel(rec.band) : rec.band)} ${rec.score}">${esc(typeof recoveryActionLabel === "function" ? recoveryActionLabel(rec.band) : rec.score)}</span>`
    : "";
  const spacingNote = dayMatch.spacing?.text || dayMatch.match?.spacing?.text;
  // Busy days: show Busy only in the week strip (planned sport chip is confusing).
  // Day detail still keeps the planned session for coach rework.
  const sessionLine = busy
    ? ""
    : `<div class="session"><span class="chip k-${kind}">${KIND_LABEL(kind)}</span><span class="label">${label}</span>${recoveryChip}${status}</div>`;
  return `
    <li class="day clickable ${isToday ? "today" : ""} ${isPast ? "past" : ""} ${busy ? "busy" : ""} ${done ? "is-matched" : dayActs.length && wanted.length && !busy ? "has-unmatched" : ""}" data-date="${ds}" tabindex="0" role="button" title="${esc(hint)}">
      <div class="day-date"><strong>${DAY_NAMES()[i]}</strong><span>${short(date)}</span></div>
      <div class="day-body">
        ${busy ? `<div class="busy-line"><span class="chip k-busy">${tt("common.busy")}</span>${busy.reason ? esc(busy.reason) : tt("day.noTraining")}</div>` : ""}
        ${sessionLine}
        ${eventLines(week, i, ds)}
        ${shownActs.map((a) => dayActivityMatchLine(a, dayMatch, kind, { plan, planDate: ds, showActDay: true })).join("")}
        ${spacingNote ? `<p class="muted small-text match-spacing">${esc(spacingNote)}</p>` : ""}
      </div>
      <span class="day-open" aria-hidden="true">›</span>
    </li>`;
}

function loggedDayRow(i, start, acts, now) {
  const date = addDays(start, i);
  const ds = ymd(date);
  const dayActs = acts.filter((a) => a.date === ds);
  const isToday = ds === ymd(now);
  const isPast = date < now;
  const sessions = dayActs.length
    ? dayActs.map((a) => `
        <div class="session"><span class="chip k-${a.cat}">${KIND_LABEL(a.cat) || a.cat}</span><span class="label">${esc(a.title || activityLine(a))}</span></div>
        <div class="actual k-${a.cat}">${activityLine(a)}</div>
        <p class="auto-text">${esc(activityFeedback(a, null, acts))}</p>`).join("")
    : `<div class="session"><span class="chip k-rest">${KIND_LABEL("rest")}</span><span class="label">${isPast ? tt("day.nothingLogged") : tt("day.noSessionYet")}</span></div>`;
  return `
    <li class="day clickable ${isToday ? "today" : ""} ${isPast ? "past" : ""}" data-date="${ds}" tabindex="0" role="button" title="${esc(dayActs.length ? tt("day.viewActivity") : tt("day.viewDay"))}">
      <div class="day-date"><strong>${DAY_NAMES()[i]}</strong><span>${short(date)}</span></div>
      <div class="day-body">${sessions}</div>
      <span class="day-open" aria-hidden="true">›</span>
    </li>`;
}


function plannedSessionBar(plan, dayMatch, ds, { open = false, includeBusy = true, includeChecklist = true } = {}) {
  if (!plan) return "";
  const evs = typeof eventsOn === "function" ? eventsOn(ds) : [];
  const displayLabel = typeof planLabelWithEstimate === "function"
    ? planLabelWithEstimate(plan.kind, plan.label, plan.km)
    : (typeof displayPlanLabel === "function" ? displayPlanLabel(plan.label) : plan.label);
  const guides = evs.length ? [] : guidesFor(plan.kind, plan.label, plan.km);
  const quietExtra = isQuietExtraActivity;
  let matchChip = "";
  if (dayMatch?.trainable && dayMatch.done) {
    const conf = dayMatch.match?.confidence || "low";
    const extras = typeof matchSummaryExtras === "function" ? matchSummaryExtras(dayMatch) : [];
    const title = [matchConfidenceLabel(conf), ...extras].filter(Boolean).join(" · ");
    matchChip = `<span class="match-tag matched conf-${conf}" title="${esc(title)}">${esc(tt("day.matched"))}</span>`;
  } else if (dayMatch?.trainable) {
    const extra = (dayMatch.unmatched || []).find((a) => !quietExtra(a));
    const reason = extra && typeof unmatchedActivityReason === "function"
      ? unmatchedActivityReason(extra, plan, dayMatch)
      : tt("day.unmatchedHint");
    matchChip = `<span class="match-tag unmatched" title="${esc(reason)}">${esc(tt("day.unmatched"))}</span>`;
  }
  const checklist = includeChecklist
    && (plan?.week?.focus === "Race week" || /bag check|t2|race week/i.test(plan?.label || ""))
    ? raceWeekChecklistCard(parseDate(ds))
    : "";
  const flexNotes = typeof matchSummaryExtras === "function" && dayMatch?.done
    ? matchSummaryExtras(dayMatch)
    : [];
  const busy = includeBusy && BUSY[ds] && !(typeof eventsOn === "function" && eventsOn(ds).length);
  return `
    <details class="plan-session-bar"${open ? " open" : ""}>
      <summary>
        <span class="chip k-${busy ? "busy" : plan.kind}">${busy ? tt("common.busy") : KIND_LABEL(plan.kind)}</span>
        <span class="plan-session-label">${esc(busy ? `${tt("common.busy")} · ${displayLabel}` : displayLabel)}</span>
        ${busy ? "" : matchChip}
        <span class="plan-session-hint muted">${esc(tt("day.plannedSessionTap"))}</span>
      </summary>
      <div class="plan-session-body">
        ${includeBusy ? busyBlock(plan, ds) : ""}
        ${checklist}
        ${paceGraph(plan)}
        ${guides.map(guideBlock).join("")}
        ${flexNotes.map((n) => `<p class="muted small-text match-spacing">${esc(n)}</p>`).join("")}
        ${dayMatch?.trainable && dayMatch.done && dayMatch.unmatched.some((a) => !quietExtra(a))
          ? `<p class="muted small-text">${esc(tt("day.extraLogged"))}</p>`
          : ""}
      </div>
    </details>`;
}

function renderDayDetail(ds) {
  const plan = planFor(ds);
  const date = parseDate(ds);
  const allDayActs = ACTS.filter((a) => a.date === ds);
  const dayMatch = matchPlanDay(plan, allDayActs, ACTS);
  const matchedOffDay = matchedActsForDay(dayMatch, []).filter((a) => a.date !== ds);
  const detailActs = allDayActs.concat(matchedOffDay);
  const dayActs = detailActs.filter((a) => a.cat !== "walk" && a.cat !== "ebike");
  const walks = detailActs.filter((a) => a.cat === "walk");
  const ebikes = detailActs.filter((a) => a.cat === "ebike");
  const evs = eventsOn(ds);
  const fromActivities = currentRoute() === "activities";
  const primary = dayActs[0] || walks[0] || ebikes[0] || null;
  const busyDay = !fromActivities && BUSY[ds] && !(evs || []).length;
  const planTitle = plan
    ? (typeof planLabelWithEstimate === "function"
      ? planLabelWithEstimate(plan.kind, plan.label, plan.km)
      : (typeof displayPlanLabel === "function" ? displayPlanLabel(plan.label) : plan.label))
    : "";
  const title = fromActivities
    ? (primary?.title || (primary ? activityLine(primary) : tt("day.loggedDay")))
    : busyDay
      ? tt("common.busy")
      : plan
        ? planTitle
        : hasPlan()
          ? "Outside the plan"
          : (primary?.title || tt("day.loggedDay"));

  const activityMeta = (a, label, matchInfo, claim) => {
    const time = a.datetime.slice(11, 16);
    const dayNote = a.date !== ds ? ` · ${short(parseDate(a.date))}` : "";
    let matchChip = "";
    if (matchInfo) {
      const conf = matchInfo.confidence || "low";
      const extras = [];
      if (matchInfo.offsetDays && typeof matchOffsetLabel === "function") extras.push(matchOffsetLabel(matchInfo.offsetDays));
      else if (dayMatch?.offsetDays && typeof matchOffsetLabel === "function") extras.push(matchOffsetLabel(dayMatch.offsetDays));
      matchChip = `<span class="match-tag matched conf-${conf}" title="${esc([matchConfidenceLabel(conf), ...extras].filter(Boolean).join(" · "))}">${esc(tt("day.matched"))}</span>`;
    } else if (claim && claim.planDate !== ds) {
      matchChip = `<span class="match-tag matched" title="${esc(tt("day.matched"))}">${esc(tt("day.matched"))}</span>`;
    } else if (dayMatch.trainable || plan) {
      matchChip = unmatchedActivityTagHtml(a, plan, dayMatch);
    }
    return `
      <div class="activity-head">
        <h3>${esc(label)}${matchChip ? ` ${matchChip}` : ""}</h3>
        <div class="activity-meta">
          <span class="muted">${time}${dayNote}${isManualActivity(a) ? " · logged here" : ""}</span>
          ${stravaViewLink(a)}
          <button class="icon-button" type="button" data-action="delete-activity" data-started="${esc(a.datetime)}" data-type="${esc(a.raw["Activity Type"] || "")}" data-date="${esc(a.date)}" aria-label="Remove session">✕</button>
        </div>
      </div>`;
  };

  const activities = dayActs.map((a) => {
    const note = FEEDBACK.activities[a.datetime];
    const claim = typeof activityPlanClaim === "function" ? activityPlanClaim(a, ACTS) : null;
    const matchInfo = dayMatch.byDatetime[a.datetime] || null;
    const feedbackPlan = matchInfo ? plan : (claim?.plan || null);
    const unmatched = !matchInfo && !claim && (dayMatch.trainable || !!plan);
    const quiet = unmatched && isQuietExtraActivity(a);
    return `
      <section class="activity k-${a.cat} ${matchInfo || (claim && claim.planDate === ds) ? `is-matched conf-${(matchInfo || claim.match)?.confidence || "low"}` : quiet ? "is-recovery" : unmatched ? "is-unmatched" : ""}">
        ${activityMeta(a, a.title || activityLine(a), matchInfo, claim)}
        ${(!matchInfo && !claim && (dayMatch.trainable || plan) && unmatchedReasonText(a, plan, dayMatch))
          ? `<p class="muted small-text match-reason">${esc(unmatchedReasonText(a, plan, dayMatch))}</p>`
          : ""}
        ${typeof activityHighlightStats === "function" ? activityHighlightStats(a) : ""}
        ${typeof activityPaceGraph === "function" ? activityPaceGraph(a) : ""}
        ${statGrid(a, { omit: ["Distance", "Time", "Moving Time", "Avg Pace", "Avg HR", "Total Ascent", "TE Label"] })}
        ${gearPicker(a)}
        <div class="feedback">
          ${note ? `<p class="coach-text">${esc(note)}</p>` : ""}
          <p class="auto-text">${esc(activityFeedback(a, feedbackPlan, ACTS, { dayMatch, claim }))}</p>
        </div>
      </section>`;
  }).join("");

  const walkBlocks = walks.map((a) => {
    const matchInfo = dayMatch.byDatetime[a.datetime] || null;
    const claim = typeof activityPlanClaim === "function" ? activityPlanClaim(a, ACTS) : null;
    return `
      <section class="activity k-walk ${matchInfo ? "is-matched" : ""}">
        ${activityMeta(a, `Walk · ${fmtDistWithUnit(a.dist)}`, matchInfo, claim)}
        ${typeof activityHighlightStats === "function" ? activityHighlightStats(a) : ""}
        ${typeof activityPaceGraph === "function" ? activityPaceGraph(a) : ""}
        ${gearPicker(a)}
      </section>`;
  }).join("");

  const ebikeBlocks = ebikes.map((a) => {
    const matchInfo = dayMatch.byDatetime[a.datetime] || null;
    const claim = typeof activityPlanClaim === "function" ? activityPlanClaim(a, ACTS) : null;
    return `
      <section class="activity k-ebike ${matchInfo ? "is-matched" : ""}">
        ${activityMeta(a, a.title || `E-bike · ${fmtDistWithUnit(a.dist)}`, matchInfo, claim)}
        ${typeof activityHighlightStats === "function" ? activityHighlightStats(a) : ""}
        ${typeof activityPaceGraph === "function" ? activityPaceGraph(a) : ""}
        ${statGrid(a, { omit: ["Distance", "Time", "Moving Time", "Avg Pace", "Avg HR", "Total Ascent", "TE Label"] })}
        ${gearPicker(a)}
      </section>`;
  }).join("");

  // Agenda event cards already include today’s disciplines + game plan — skip duplicate guides.
  const guides = evs.length ? [] : (plan ? guidesFor(plan.kind, plan.label, plan.km) : []);
  const showGuidesOpen = !dayActs.length;
  const quietExtra = isQuietExtraActivity;
  const flexBits = typeof matchSummaryExtras === "function" && dayMatch.done ? matchSummaryExtras(dayMatch) : [];
  const matchSummary = !fromActivities && dayMatch.trainable && dayMatch.done
    ? `<p class="match-summary conf-${dayMatch.match?.confidence || "low"}"><span class="match-tag matched">${esc(tt("day.matched"))}</span> ${esc([matchConfidenceLabel(dayMatch.match?.confidence), ...flexBits].filter(Boolean).join(" · "))}${dayMatch.unmatched.some((a) => !quietExtra(a)) ? ` · ${esc(tt("day.extraLogged"))}` : ""}</p>`
    : !fromActivities && dayMatch.trainable && allDayActs.some((a) => !quietExtra(a)) && !dayMatch.done
      ? `<p class="match-summary is-unmatched"><span class="match-tag unmatched">${esc(tt("day.unmatched"))}</span> ${esc((() => {
          const extra = allDayActs.find((a) => !quietExtra(a));
          return (extra && typeof unmatchedActivityReason === "function" && unmatchedActivityReason(extra, plan, dayMatch)) || tt("day.noPlanMatch");
        })())}</p>`
      : !fromActivities && plan && !dayMatch.trainable && allDayActs.some((a) => !quietExtra(a))
        ? `<p class="match-summary is-unmatched">${esc(tt("day.extraRest"))}</p>`
        : "";

  const planChrome = fromActivities
    ? plannedSessionBar(plan, dayMatch, ds, { open: !allDayActs.length && !matchedOffDay.length })
    : `
      ${plan?.week?.focus === "Race week" || /bag check|t2|race week/i.test(plan?.label || "")
        ? raceWeekChecklistCard(parseDate(ds))
        : ""}
      ${plan ? busyBlock(plan, ds) : ""}
      ${plan ? paceGraph(plan) : ""}`;

  const eyebrow = fromActivities
    ? fmt(date, { weekday: "long", day: "numeric", month: "long" })
    : `${fmt(date, { weekday: "long", day: "numeric", month: "long" })}${plan ? ` · Week ${plan.week.wk} · ${plan.week.phase}` : ""}`;

  const heading = fromActivities
    ? `<h2>${primary ? `<span class="chip k-${primary.cat}">${KIND_LABEL(primary.cat) || primary.cat}</span> ` : ""}${esc(title)}</h2>`
    : busyDay
      ? `<h2><span class="chip k-busy">${tt("common.busy")}</span> ${esc(planTitle || title)}</h2>`
      : `<h2>${plan ? `<span class="chip k-${plan.kind}">${KIND_LABEL(plan.kind)}</span> ` : ""}${esc(title)}</h2>`;

  return `
    <header class="dialog-head">
      <div>
        <div class="eyebrow">${eyebrow}</div>
        ${heading}
        ${matchSummary}
      </div>
      <button class="icon-button" type="button" data-action="close-dialog" aria-label="Close">✕</button>
    </header>
    ${fromActivities ? "" : recoveryBlock(ds, plan)}
    ${fromActivities ? "" : evs.map((ev) => eventDetailBlock(ev, ds)).join("")}
    ${planChrome}
    ${activities}
    ${walkBlocks}
    ${ebikeBlocks}
    ${fromActivities ? "" : logSessionForm(ds, plan, allDayActs)}
    ${!fromActivities && typeof window.canOfferLiveSession === "function" && window.canOfferLiveSession(ds)
      ? `<section class="live-start-block">
          <button class="button" type="button" data-action="start-session" data-date="${esc(ds)}">${esc(tt("live.startSession"))}</button>
          <p class="muted small-text">${esc(tt("live.startHint"))}</p>
        </section>`
      : ""}
    ${!fromActivities && guides.length ? `
      <details class="guides" ${showGuidesOpen ? "open" : ""}>
        <summary>${dayActs.length ? "About the planned session" : "How to do this session"}</summary>
        ${guides.map(guideBlock).join("")}
      </details>` : ""}
  `;
}

function isEventDay(plan, ds) {
  return plan?.kind === "event" || plan?.kind === "race" || eventsOn(ds).length > 0;
}

function busyBlock(plan, ds) {
  // Event windows replace busy marks — no busy UI on agenda event days.
  if (typeof eventsOn === "function" && eventsOn(ds).length) return "";
  const busy = BUSY[ds];
  if (busy) {
    return `
      <section class="busy-box">
        <div><strong>Marked as busy</strong>${busy.reason ? ` · ${esc(busy.reason)}` : ""}</div>
        <p>${esc(busySuggestion(plan.week, plan.i))}</p>
        <p class="muted small-text">Added to the plan changes on the Full plan page, so the AI coach can rework this week.</p>
        <button class="button ghost small" type="button" data-action="unbusy" data-date="${ds}">Unmark: I can train after all</button>
      </section>`;
  }
  if (parseDate(ds) < today() || isEventDay(plan, ds)) return "";
  return `
    <form class="busy-form" data-date="${ds}">
      <input type="text" name="reason" maxlength="140" placeholder="Something on? e.g. dinner, work trip, family day" />
      <button class="button ghost small" type="submit">Mark as busy day</button>
    </form>`;
}

function eventDay(ev) {
  return String(ev?.date || "").slice(0, 10);
}
window.eventDay = eventDay;

function openDay(ds) {
  const day = String(ds || "").slice(0, 10);
  const dialog = document.getElementById("day-dialog");
  if (!day || !dialog) return;
  try {
    if (hasPlan()) {
      const wk = weekOf(parseDate(day));
      if (wk >= 1 && wk <= WEEKS.length) {
        rememberPlanWeek(wk);
        if (currentRoute() === "plan") syncPlanWeekPath(wk);
      }
    }
    dialog.innerHTML = `<div class="dialog-body">${renderDayDetail(day)}</div>`;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  } catch (err) {
    toast(err.message || "Could not open that day.", true);
  }
}

function hasSportTarget(week, key) {
  const val = week?.[key];
  return !!(val && val !== "—");
}

function extraSportTargets(week) {
  return [
    hasSportTarget(week, "swim") ? `<div><span>Swim</span><strong>${week.swim}</strong></div>` : "",
    hasSportTarget(week, "bike") ? `<div><span>Bike</span><strong>${week.bike}</strong></div>` : "",
  ].join("");
}

function weekCard(week, acts, now, title, opts = {}) {
  const s = weekStart(week.wk), e = addDays(s, 6);
  const actual = weekRunKm(week, acts);
  const showActual = s <= now;
  const planned = typeof weekPlannedRunKm === "function" ? weekPlannedRunKm(week) : (Number(week.km) || 0);
  const pct = planned > 0 ? Math.min(100, Math.round((actual / planned) * 100)) : 0;
  const hideNote = !!opts.hideNote;
  const plannedTxt = fmtDist(planned, planned % 1 ? 1 : 0);
  return `
    <section class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">${title}</div>
          <h2>${short(s)} – ${short(e)}</h2>
        </div>
        <span class="pill p-${week.phase}">${week.phase}</span>
      </div>
      <div class="targets">
        <div><span>${tt("home.targetRun")}</span><strong>${fmtDistWithUnit(planned, planned % 1 ? 1 : 0)}</strong></div>
        <div><span>${tt("home.targetLong")}</span><strong>${fmtDistWithUnit(week.long, 0)}</strong></div>
        ${extraSportTargets(week)}
      </div>
      ${showActual ? `
        <div class="progress">
          <div class="progress-label">${tt("home.loggedRun", { unit: distUnit() })} <strong>${fmtDist(actual, 1)}</strong> / ${plannedTxt}</div>
          <div class="bar"><div style="width:${pct}%"></div></div>
        </div>` : ""}
      ${!hideNote && week.note ? `<p class="note">${week.note}</p>` : ""}
      <ul class="days">${week.days.map((_, i) => dayRow(week, i, acts, now)).join("")}</ul>
    </section>`;
}

function loggedWeekBlock(acts, now) {
  const start = mondayOf(now);
  const end = addDays(start, 6);
  const weekActs = acts.filter((a) => a.date >= ymd(start) && a.date <= ymd(end));
  const runs = weekActs.filter((a) => a.cat === "run");
  const km = runs.reduce((s, a) => s + (a.dist || 0), 0);
  const summary = typeof loggedWeekFeedback === "function" ? loggedWeekFeedback(acts, now) : "";
  return `
    <section class="card review">
      <div class="card-head">
        <div>
          <div class="eyebrow">${tt("home.thisWeekReview")}</div>
          <h2>${short(start)} – ${short(end)}</h2>
        </div>
      </div>
      <p class="auto-text">${esc(summary)}</p>
    </section>
    <section class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">This week</div>
          <h2>${weekActs.length ? `${fmtDistWithUnit(km, 1)} from ${runs.length} run${runs.length === 1 ? "" : "s"}` : "No sessions logged yet"}</h2>
        </div>
      </div>
      <ul class="days">${[0, 1, 2, 3, 4, 5, 6].map((i) => loggedDayRow(i, start, acts, now)).join("")}</ul>
    </section>`;
}

let HOME_WEEK = null;
let HOME_ZONE = null;

function homeZone() {
  if (HOME_ZONE === "today" || HOME_ZONE === "week") return HOME_ZONE;
  try {
    const saved = sessionStorage.getItem("tp-home-zone");
    if (saved === "today" || saved === "week") {
      HOME_ZONE = saved;
      return HOME_ZONE;
    }
  } catch {
    // sessionStorage may be unavailable.
  }
  HOME_ZONE = "today";
  return HOME_ZONE;
}

function setHomeZone(zone) {
  HOME_ZONE = zone === "week" ? "week" : "today";
  try {
    sessionStorage.setItem("tp-home-zone", HOME_ZONE);
  } catch {
    // Ignore persistence failures.
  }
}

function homeZoneToggle(active) {
  return `
    <div class="home-zone-toggle" role="tablist" aria-label="${esc(tt("home.zoneToggleAria"))}">
      <button class="home-zone-btn${active === "today" ? " active" : ""}" type="button" role="tab" aria-selected="${active === "today" ? "true" : "false"}" data-action="home-zone" data-zone="today">${esc(tt("home.zoneToday"))}</button>
      <button class="home-zone-btn${active === "week" ? " active" : ""}" type="button" role="tab" aria-selected="${active === "week" ? "true" : "false"}" data-action="home-zone" data-zone="week">${esc(tt("home.zoneWeek"))}</button>
    </div>`;
}

function calendarPlanWeek(now) {
  return Math.max(1, Math.min(WEEKS.length, weekOf(now)));
}

function homeViewWeek(now) {
  const cur = calendarPlanWeek(now);
  const wk = HOME_WEEK == null ? cur : HOME_WEEK;
  return Math.max(1, Math.min(WEEKS.length, wk));
}

function homeWeekCardTitle(viewWk, calendarWk, offset) {
  const wk = viewWk + offset;
  if (wk === calendarWk) return tt("home.thisWeek");
  if (wk === calendarWk + 1) return tt("home.nextWeekLabel");
  if (wk === calendarWk - 1) return tt("home.lastWeek");
  return offset === 0 ? tt("home.selectedWeek") : tt("home.followingWeek");
}

function todayGuideTargets(plan) {
  if (!plan || typeof guidesFor !== "function") return [];
  const guides = guidesFor(plan.kind, plan.label, plan.km) || [];
  const primary = guides[0];
  return primary?.targets || [];
}

function todayEffortText(plan, targets) {
  const rows = targets || todayGuideTargets(plan);
  const effort = rows.find(([k]) => /effort|rpe|power/i.test(k));
  if (effort) return effort[1];
  if (!plan) return "";
  if (plan.kind === "brick") return tt("home.todayEffortBrick");
  if (plan.kind === "quality" || plan.kind === "race") return tt("home.todayEffortQuality");
  if (plan.kind === "long" || plan.kind === "event") return tt("home.todayEffortLong");
  if (["rest", "travel", "walk"].includes(plan.kind)) return tt("home.todayEffortRest");
  return tt("home.todayEffortEasy");
}

function todayTargetText(plan, targets) {
  if (!plan) return "";
  const rows = targets || todayGuideTargets(plan);
  const paceLike = rows.find(([k]) => /pace|mp|cruise|steady|reps|cadence|goal|solid|power|bike|run|t2/i.test(k));
  const dist = plan.km > 0 ? fmtDistWithUnit(plan.km, plan.km % 1 ? 1 : 0) : "";
  if (plan.kind === "brick") return paceLike?.[1] || (typeof displayPlanLabel === "function" ? displayPlanLabel(plan.label) : plan.label) || tt("home.todayTargetBrick");
  if (dist && paceLike) return `${dist} · ${paceLike[1]}`;
  if (paceLike) return paceLike[1];
  if (dist) return dist;
  return (typeof displayPlanLabel === "function" ? displayPlanLabel(plan.label) : plan.label) || "";
}

function todayPreferredShoeKind(targets) {
  const shoes = (targets || []).find(([k]) => /shoe|kit|equipment/i.test(k));
  const hint = String(shoes?.[1] || "").toLowerCase();
  if (/race|super/.test(hint)) return "race";
  if (/faster|tempo|performance|quality|mp/.test(hint)) return "tempo";
  if (/trail/.test(hint)) return "trail";
  if (/daily|trainer|easy/.test(hint)) return "daily";
  if (/kettle|dumbbell|band|gym|bodyweight|stair|wall|pillow|equipment/.test(hint)) return "strength";
  return shoes ? "daily" : null;
}

function todayPickShoe(items, preferred = "daily") {
  const pool = items.filter((g) => g.type === "shoes");
  if (!pool.length) return null;
  if (preferred && preferred !== "strength") {
    return pool.find((g) => g.shoeKind === preferred)
      || (preferred === "tempo" ? pool.find((g) => g.shoeKind === "race") : null)
      || (preferred === "race" ? pool.find((g) => g.shoeKind === "tempo") : null)
      || pool.find((g) => g.shoeKind === "daily")
      || pool[0];
  }
  return pool.find((g) => g.shoeKind === "daily") || pool[0];
}

function todayPickSwim(items, label = "") {
  const type = /wet/i.test(label) ? "wetsuit" : "swimsuit";
  return items.find((g) => g.type === type)
    || items.find((g) => g.type === "swimsuit" || g.type === "wetsuit")
    || null;
}

function todayGearText(plan, targets) {
  if (!plan) return "";
  const rows = targets || todayGuideTargets(plan);
  let preferred = todayPreferredShoeKind(rows);
  const items = (typeof GEAR !== "undefined" && Array.isArray(GEAR.items)) ? GEAR.items.filter((g) => !g.retired) : [];
  const label = String(plan.label || "");
  const wantTypes = plannedSportCats(plan.kind);
  const wantsSwim = plan.kind === "walkswim" || wantTypes.includes("swim") || /swim/i.test(label);
  const wantsWalk = plan.kind === "walk" || plan.kind === "walkswim" || wantTypes.includes("walk") || /walk/i.test(label);

  if (plan.kind === "strength" || preferred === "strength") {
    if (typeof strengthGearAdvice === "function") {
      const advice = strengthGearAdvice();
      if (advice) return advice.replace(/^Uses your gear:\s*/i, "").replace(/\.$/, "") || advice;
    }
    const guideGear = rows.find(([k]) => /equipment|kit/i.test(k));
    return guideGear?.[1] || tt("home.todayGearBodyweight");
  }

  if (plan.kind === "brick") {
    const bike = items.find((g) => g.type === "bike");
    const shoes = todayPickShoe(items, preferred || "daily");
    if (bike || shoes) return [bike?.name, shoes?.name].filter(Boolean).join(" · ");
    return tt("home.todayGearBrick");
  }

  // Walk + swim (kind or label) should not pick race/tempo run shoes alone.
  if (wantsSwim && wantsWalk) {
    const shoes = todayPickShoe(items, "daily");
    const swim = todayPickSwim(items, label);
    const parts = [shoes?.name, swim?.name].filter(Boolean);
    if (parts.length) return parts.join(" · ");
    const guideGear = rows.find(([k]) => /shoe|kit|equipment|swim/i.test(k));
    return guideGear?.[1] || tt("home.todayGearWalkSwim");
  }

  if (plan.kind === "walk" || (wantTypes.includes("walk") && !wantTypes.includes("run"))) {
    preferred = preferred || "daily";
    const shoes = todayPickShoe(items, preferred);
    if (shoes) return shoes.name;
    const guideGear = rows.find(([k]) => /shoe|kit|equipment/i.test(k));
    return guideGear?.[1] || tt("home.todayGearNone");
  }

  let type = "shoes";
  if (wantTypes.includes("bike") && !wantTypes.includes("run")) type = "bike";
  else if (wantsSwim) type = /wet/i.test(label) ? "wetsuit" : "swimsuit";
  else if (!wantTypes.includes("run") && !wantTypes.includes("walk")) {
    const guideGear = rows.find(([k]) => /shoe|kit|equipment/i.test(k));
    return guideGear?.[1] || "";
  }

  if (type === "shoes") {
    const shoes = todayPickShoe(items, preferred || "daily");
    if (shoes) return shoes.name;
    const guideGear = rows.find(([k]) => /shoe|kit|equipment/i.test(k));
    return guideGear?.[1] || tt("home.todayGearNone");
  }

  const pool = items.filter((g) => g.type === type);
  if (!pool.length) {
    const guideGear = rows.find(([k]) => /shoe|kit|equipment|swim/i.test(k));
    return guideGear?.[1] || tt("home.todayGearNone");
  }
  return pool[0].name;
}

function todayMoveCandidates(plan) {
  if (!plan || typeof freeDaysInWeek !== "function") return [];
  const free = freeDaysInWeek(plan.week, plan.i);
  if (!free.length) return [];
  const longIdx = plan.week.days.findIndex((d, j) => {
    const k = typeof window.dayKind === "function" ? window.dayKind(d) : (d?.kind || d?.[0]);
    return j !== plan.i && ["long", "event", "race", "brick"].includes(k);
  });
  const notNextToLong = free.filter((d) => longIdx === -1 || Math.abs(d.i - longIdx) > 1);
  let order = free;
  if (plan.kind === "long" || plan.kind === "event" || plan.kind === "brick") {
    order = [6, 4, 5, 3, 0, 2, 1].map((j) => free.find((d) => d.i === j)).filter(Boolean);
  } else if (plan.kind === "quality") {
    order = (notNextToLong.length ? notNextToLong : free).slice();
  }
  return order.slice(0, 4);
}

function raceWeekChecklistCard(now) {
  const list = typeof window.raceWeekChecklist === "function" ? window.raceWeekChecklist(now) : null;
  if (!list?.items?.length) return "";
  const when = list.daysLeft === 0
    ? tt("home.raceWeekToday")
    : list.daysLeft === 1
      ? tt("home.raceWeekTomorrow")
      : tt("home.raceWeekIn", { days: list.daysLeft });
  return `
    <section class="card race-checklist">
      <div class="card-head">
        <div>
          <div class="eyebrow">${esc(tt("home.raceWeekEyebrow"))}</div>
          <h2>${esc(list.eventName)}</h2>
          <p class="muted small-text">${esc(when)}</p>
        </div>
      </div>
      <ul class="checklist">
        ${list.items.map((item) => `<li>${esc(item.text)}</li>`).join("")}
      </ul>
    </section>`;
}

function todaySessionMeta(plan) {
  if (!plan) return null;
  const targets = todayGuideTargets(plan);
  const effort = todayEffortText(plan, targets);
  const target = todayTargetText(plan, targets);
  const gear = todayGearText(plan, targets);
  if (!effort && !target && !gear) return null;
  return { effort, target, gear };
}

function todayWatchPanelHtml(plan, ds, attrs = "") {
  const canGarmin = !!(plan && typeof canExportGarminWorkout === "function" && canExportGarminWorkout(plan));
  const canApple = !!(plan && typeof canExportAppleWorkout === "function" && canExportAppleWorkout(plan));
  if (!canGarmin && !canApple) return { canWatch: false, button: "" };
  const exportAttrs = attrs || `data-date="${esc(ds)}"`;
  return {
    canWatch: true,
    button: `<button class="button ghost small" type="button" data-action="open-watch-workout" ${exportAttrs}>${esc(tt("home.watchWorkout"))}</button>`,
  };
}

function watchWorkoutDialogHtml(plan, attrs = "") {
  const canGarmin = !!(plan && typeof canExportGarminWorkout === "function" && canExportGarminWorkout(plan));
  const canApple = !!(plan && typeof canExportAppleWorkout === "function" && canExportAppleWorkout(plan));
  return `
    <div class="dialog-body watch-dialog-body">
      <header class="dialog-head">
        <div>
          <h2>${esc(tt("home.watchWorkout"))}</h2>
          <p class="muted small-text">${esc(tt("home.watchWorkoutPick"))}</p>
        </div>
        <button class="icon-button" type="button" data-action="close-watch-dialog" aria-label="${esc(tt("common.close"))}">✕</button>
      </header>
      <div class="watch-dialog-choices">
        ${canApple ? `<button class="button" type="button" data-action="export-apple-workout" ${attrs}>${esc(tt("home.appleWorkout"))}</button>` : ""}
        ${canGarmin ? `<button class="button ghost" type="button" data-action="export-garmin-workout" ${attrs}>${esc(tt("home.garminWorkout"))}</button>` : ""}
      </div>
    </div>`;
}

function openWatchWorkoutDialog(opts = {}) {
  const dialog = document.getElementById("watch-dialog");
  if (!dialog) return;
  const ds = String(opts.date || ymd(today())).slice(0, 10);
  const plan = opts.plan || (opts.kind || opts.label
    ? {
        kind: opts.kind,
        label: opts.label,
        km: opts.km != null && opts.km !== "" ? Number(opts.km) : null,
        hours: opts.hours != null && opts.hours !== "" ? Number(opts.hours) : null,
      }
    : planFor(ds));
  const attrs = opts.kind || opts.label
    ? `data-kind="${esc(plan.kind || "")}" data-label="${esc(plan.label || "")}" data-km="${esc(plan.km ?? "")}" data-hours="${esc(plan.hours ?? "")}"`
    : `data-date="${esc(ds)}"`;
  if (!(typeof canExportGarminWorkout === "function" && canExportGarminWorkout(plan))
    && !(typeof canExportAppleWorkout === "function" && canExportAppleWorkout(plan))) {
    return;
  }
  dialog.innerHTML = watchWorkoutDialogHtml(plan, attrs);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function closeWatchWorkoutDialog() {
  const dialog = document.getElementById("watch-dialog");
  if (!dialog) return;
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
  dialog.innerHTML = "";
}

function todayShareButton(a) {
  if (!a || typeof window.openShareCard !== "function") return "";
  return `<button class="button ghost small" type="button"
      data-action="share-activity"
      data-datetime="${esc(a.datetime)}"
      data-date="${esc(a.date || "")}"
      data-cat="${esc(a.cat || "")}"
      data-title="${esc(a.title || "")}"
      data-dist="${a.dist != null && Number.isFinite(Number(a.dist)) ? esc(String(a.dist)) : ""}"
      data-time="${esc(a.time || "")}"
      data-pace="${esc(a.pace || "")}"
      title="${esc(tt("share.share"))}"
      aria-label="${esc(tt("share.share"))}">${esc(tt("share.share"))}</button>`;
}

function todayActionsHtml(plan, ds, statusClass, dayActs = []) {
  const shareAct = dayActs[0] || null;
  const canShare = !!shareAct;
  if (statusClass === "busy") {
    return `
      <div class="today-actions">
        <button class="button ghost small" type="button" data-action="unbusy" data-date="${esc(ds)}">${esc(tt("home.todayUnbusy"))}</button>
        ${canShare ? todayShareButton(shareAct) : ""}
      </div>`;
  }

  const trainable = !!(plan && plannedSportCats(plan.kind).length && statusClass !== "done");
  const canMove = trainable && todayMoveCandidates(plan).length > 0;
  const canBusy = trainable;
  const canIcs = !!(plan && plan.kind !== "rest");
  const watch = todayWatchPanelHtml(plan, ds);
  const canMarkDone = !!(plan && plannedSportCats(plan.kind).length && statusClass !== "done" && statusClass !== "busy" && parseDate(ds) <= today());
  const isToday = String(ds).slice(0, 10) === ymd(today());
  const canStart = statusClass !== "busy" && isToday
    && typeof window.canOfferLiveSession === "function"
    && window.canOfferLiveSession(ds);

  if (!canBusy && !canMove && !canIcs && !watch.canWatch && !canMarkDone && !canStart && !canShare && statusClass === "free") return "";

  const movePanel = canMove
    ? `<div class="today-panel" data-today-panel="move" hidden>
        <p class="muted small-text">${esc(tt("home.todayMoveHint"))}</p>
        <div class="today-move-days">
          ${todayMoveCandidates(plan).map((d) => `
            <button class="button ghost small" type="button" data-action="today-move" data-from="${esc(ds)}" data-to="${esc(d.ds)}">
              ${esc(DAY_NAMES()[d.i])} ${esc(short(parseDate(d.ds)))}
            </button>`).join("")}
        </div>
      </div>`
    : "";

  return `
    <div class="today-actions">
      ${canStart ? `<button class="button small" type="button" data-action="start-session" data-date="${esc(ds)}">${esc(tt("live.startSession"))}</button>` : ""}
      ${canShare ? todayShareButton(shareAct) : ""}
      ${canMarkDone ? `<button class="button small" type="button" data-action="open-log-session" data-date="${esc(ds)}">${esc(tt("act.markDone"))}</button>` : ""}
      ${watch.button}
      ${canBusy ? `<button class="button ghost small" type="button" data-action="today-busy" data-date="${esc(ds)}">${esc(tt("common.busy"))}</button>` : ""}
      ${canMove ? `<button class="button ghost small" type="button" data-action="today-move-toggle" aria-expanded="false">${esc(tt("home.todayMove"))}</button>` : ""}
      ${canIcs ? `<button class="button ghost small" type="button" data-action="today-ics" data-date="${esc(ds)}">${esc(tt("home.todayCalendar"))}</button>` : ""}
    </div>
    ${movePanel}`;
}

function todaySessionCard(acts, now) {
  const ds = ymd(now);
  const plan = planFor(ds);
  const dayActs = (acts || []).filter((a) => a.date === ds);
  const busy = BUSY[ds];
  const dayMatch = plan ? matchPlanDay(plan, dayActs, acts) : null;
  const shownActs = dayMatch ? matchedActsForDay(dayMatch, dayActs) : dayActs;
  const meta = !busy ? todaySessionMeta(plan) : null;

  let statusLine = tt("home.todayOpen");
  let statusClass = "pending";
  if (busy) {
    statusLine = busy.reason ? esc(busy.reason) : tt("day.noTraining");
    statusClass = "busy";
  } else if (dayMatch?.done) {
    const extras = typeof matchSummaryExtras === "function" ? matchSummaryExtras(dayMatch) : [];
    statusLine = esc([matchConfidenceLabel(dayMatch.match?.confidence), ...extras].filter(Boolean).join(" · "));
    statusClass = "done";
  } else if (dayMatch?.partial && plan?.kind === "brick") {
    statusLine = tt("home.todayBrickPartial");
    statusClass = "todo";
  } else if (plan && plannedSportCats(plan.kind).length) {
    statusLine = tt("home.todayTodo");
    statusClass = "todo";
  } else if (dayActs.length) {
    statusLine = tt("home.todayLogged");
    statusClass = "done";
  } else if (!plan) {
    statusLine = tt("home.todayFree");
    statusClass = "free";
  }

  const planTitle = plan
    ? (typeof planLabelWithEstimate === "function"
      ? planLabelWithEstimate(plan.kind, plan.label, plan.km)
      : (typeof displayPlanLabel === "function" ? displayPlanLabel(plan.label) : plan.label))
    : "";
  const title = busy
    ? tt("common.busy")
    : plan
      ? planTitle
      : dayActs[0]?.title || tt("home.todayFree");
  const chip = busy
    ? `<span class="chip k-busy">${tt("common.busy")}</span>`
    : plan
      ? `<span class="chip k-${plan.kind}">${KIND_LABEL(plan.kind)}</span>`
      : dayActs[0]
        ? `<span class="chip k-${dayActs[0].cat}">${KIND_LABEL(dayActs[0].cat) || dayActs[0].cat}</span>`
        : `<span class="chip k-rest">${KIND_LABEL("rest")}</span>`;

  const logged = shownActs.length
    ? shownActs.slice(0, 2).map((a) => dayActivityMatchLine(a, dayMatch || { trainable: false }, plan?.kind, { plan, planDate: ds, showActDay: true })).join("")
    : "";

  const metaHtml = meta
    ? `<div class="today-meta">
        ${meta.effort ? `<div><span>${esc(tt("plan.effort"))}</span><strong>${esc(meta.effort)}</strong></div>` : ""}
        ${meta.target ? `<div><span>${esc(tt("home.todayTarget"))}</span><strong>${esc(meta.target)}</strong></div>` : ""}
        ${meta.gear ? `<div><span>${esc(tt("home.todayGear"))}</span><strong>${esc(meta.gear)}</strong></div>` : ""}
      </div>`
    : "";

  return `
    <section class="today-card status-${statusClass}">
      <button class="today-card-hit" type="button" data-action="open-day" data-date="${esc(ds)}" aria-label="${esc(tt("home.todayOpenAria", { title }))}">
        <div class="today-card-top">
          <div class="eyebrow">${esc(tt("home.todayFocus"))}</div>
        </div>
        <div class="today-card-main">
          <div>
            <h2>${chip} <span class="today-title">${esc(title)}</span></h2>
            <p class="today-status">${statusLine}</p>
          </div>
          <span class="today-open" aria-hidden="true">›</span>
        </div>
      </button>
      ${metaHtml}
      ${logged ? `<div class="today-logged">${logged}</div>` : ""}
      ${todayActionsHtml(plan, ds, statusClass, dayActs)}
    </section>`;
}

function recoveryHomeCard(now) {
  const ds = ymd(now);
  const plan = planFor(ds);
  const rec = typeof recoveryFor === "function" ? recoveryFor(ds) : null;
  const block = typeof recoveryBlock === "function" ? recoveryBlock(ds, plan) : "";
  if (!block) return "";
  if (!rec) {
    return `<section class="card recovery-home recovery-empty-home">${block}</section>`;
  }
  const band = rec.band;
  const dayLabel = typeof recoveryDayLabel === "function" ? recoveryDayLabel(band) : band;
  return `
    <section class="card recovery-home recovery-collapsible lvl-${band}" data-band="${band}">
      <button class="recovery-circle-btn" type="button" data-action="toggle-recovery" aria-expanded="false" aria-controls="recovery-panel">
        <span class="recovery-circle lvl-${band}" aria-hidden="true">${esc(String(rec.score))}</span>
        <span class="recovery-circle-copy">
          <strong>${esc(dayLabel)}</strong>
          <span class="muted small-text">${esc(tt("home.recoveryTap"))}</span>
        </span>
      </button>
      <div class="recovery-panel" id="recovery-panel">${block}</div>
    </section>`;
}

function toggleRecoveryPanel() {
  const card = document.querySelector(".recovery-collapsible");
  if (!card) return;
  const open = !card.classList.contains("is-open");
  card.classList.toggle("is-open", open);
  const btn = card.querySelector("[data-action=toggle-recovery]");
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function toggleTodayPanel(name, root) {
  const card = root || document.querySelector(".today-card");
  if (!card) return;
  card.querySelectorAll("[data-today-panel]").forEach((panel) => {
    const on = panel.dataset.todayPanel === name && panel.hasAttribute("hidden");
    panel.toggleAttribute("hidden", !on);
  });
  card.querySelectorAll("[data-action=today-move-toggle]").forEach((btn) => {
    const panel = card.querySelector('[data-today-panel="move"]');
    btn.setAttribute("aria-expanded", panel && !panel.hidden ? "true" : "false");
  });
}

async function moveTodaySession(fromDs, toDs) {
  if (typeof window.guardViewAsWrite === "function" && window.guardViewAsWrite("move session")) {
    throw new Error("Read-only while viewing as another user.");
  }
  if (!CURRENT_USER_ID || !hasPlan()) throw new Error(tt("home.todayMoveNeedPlan"));
  const from = planFor(fromDs);
  const to = planFor(toDs);
  if (!from || !to) throw new Error(tt("home.todayMoveMissing"));
  if (from.week.wk !== to.week.wk) throw new Error(tt("home.todayMoveSameWeek"));
  if (from.i === to.i) return;

  const weeks = WEEKS.map((w) => ({
    ...w,
    days: (w.days || []).map((d) => (typeof normalizePlanDay === "function" ? normalizePlanDay(d) : d)),
  }));
  const idx = weeks.findIndex((w) => Number(w.wk) === Number(from.week.wk));
  if (idx < 0) throw new Error(tt("home.todayMoveMissing"));
  const days = weeks[idx].days;
  const tmp = days[from.i];
  days[from.i] = days[to.i];
  days[to.i] = tmp;
  weeks[idx] = { ...weeks[idx], days };
  const normalizedWeeks = typeof normalizePlanWeeks === "function" ? normalizePlanWeeks(weeks) : weeks;

  const planId = window.CURRENT_PLAN?.id;
  let planUpd = sb.from("plans").update({ weeks: normalizedWeeks });
  planUpd = planId ? planUpd.eq("id", planId) : planUpd.eq("user_id", CURRENT_USER_ID).eq("active", true);
  const { error } = await planUpd;
  if (error) throw error;
  window.WEEKS = normalizedWeeks;
  if (window.CURRENT_PLAN) window.CURRENT_PLAN.weeks = normalizedWeeks;

  const summary = `Moved “${from.label}” from ${fromDs} to ${toDs}`;
  try {
    await apiRequest("POST", "/api/changes", { text: summary });
  } catch {
    // Plan already moved; history note is best-effort.
  }
}

function downloadTodayIcs(ds) {
  const day = String(ds || ymd(today())).slice(0, 10);
  const plan = planFor(day);
  const busy = BUSY[day];
  const meta = !busy ? todaySessionMeta(plan) : null;
  const title = busy
    ? tt("common.busy")
    : plan
      ? (typeof planLabelWithEstimate === "function"
        ? planLabelWithEstimate(plan.kind, plan.label, plan.km)
        : (typeof displayPlanLabel === "function" ? displayPlanLabel(plan.label) : plan.label))
      : tt("home.todayFree");
  const lines = [
    plan ? `${KIND_LABEL(plan.kind)} · ${typeof planLabelWithEstimate === "function"
      ? planLabelWithEstimate(plan.kind, plan.label, plan.km)
      : (typeof displayPlanLabel === "function" ? displayPlanLabel(plan.label) : plan.label)}` : title,
    meta?.effort ? `${tt("plan.effort")}: ${meta.effort}` : "",
    meta?.target ? `${tt("home.todayTarget")}: ${meta.target}` : "",
    meta?.gear ? `${tt("home.todayGear")}: ${meta.gear}` : "",
    "Training Pal",
  ].filter(Boolean);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const endDay = ymd(addDays(parseDate(day), 1)).replace(/-/g, "");
  const startDay = day.replace(/-/g, "");
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Training Pal//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:today-${startDay}@training-pal`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${startDay}`,
    `DTEND;VALUE=DATE:${endDay}`,
    `SUMMARY:${String(title).replace(/\n/g, " ")}`,
    `DESCRIPTION:${lines.join("\\n").replace(/,/g, "\\,").replace(/;/g, "\\;")}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `training-pal-${day}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderNoPlanHome(acts, now) {
  const lastSync = acts.length ? acts.map((a) => a.date).sort().at(-1) : null;
  const footnote = lastSync
    ? `${tt("home.actsUpTo", { date: short(parseDate(lastSync)) })} <a href="/activities">${tt("home.seeAll")}</a>`
    : tt("home.logOrImport");
  return `
    <section class="hero morning-hero">
      <div>
        <div class="eyebrow">${tt("home.today", { date: fmt(now, { weekday: "long", day: "numeric", month: "long" }) })}</div>
        <h1>${tt("home.noPlan")}</h1>
        <p class="muted">${tt("home.noPlanLead")}</p>
      </div>
      <button class="button" type="button" data-action="start-plan">${tt("home.startPlan")}</button>
    </section>
    ${todaySessionCard(acts, now)}
    ${typeof installPromptBanner === "function" ? installPromptBanner() : ""}
    ${acts.length ? loggedWeekBlock(acts, now) : `
      <section class="card">
        <p class="muted" style="margin:0">${tt("home.emptyCard")}</p>
      </section>`}
    <div class="cta"><a class="button ghost" href="/events">${tt("home.manageEvents")}</a></div>
    <p class="footnote">${footnote}</p>`;
}

function renderNoPlanPlan() {
  return `
    <section class="hero morning-hero">
      <div>
        <h1>${tt("plan.noPlan")}</h1>
        <p class="muted">${tt("plan.noPlanLead")}</p>
      </div>
      <button class="button" type="button" data-action="start-plan">${tt("home.startPlan")}</button>
    </section>`;
}
window.renderNoPlanPlan = renderNoPlanPlan;

function renderHome(acts, now) {
  const calendarWk = calendarPlanWeek(now);
  const wk = homeViewWeek(now);
  HOME_WEEK = wk === calendarWk ? null : wk;
  const current = WEEKS[wk - 1];
  const phase = phaseOf(wk);
  const daysToRace = daysBetween(now, RACE);
  const lastSync = acts.length ? acts.map((a) => a.date).sort().at(-1) : null;
  const viewingPast = wk !== calendarWk;
  const zone = viewingPast ? "week" : homeZone();
  if (viewingPast && homeZone() !== "week") setHomeZone("week");

  const footnote = lastSync
    ? `${tt("home.actsUpTo", { date: short(parseDate(lastSync)) })} <a href="/activities">${tt("home.seeAll")}</a>`
    : tt("home.openDayOrImport");

  const todayZone = `
    <div class="home-zone home-zone-today">
      ${todaySessionCard(acts, now)}
      ${recoveryHomeCard(now)}
      ${raceWeekChecklistCard(now)}
    </div>`;

  const weekZone = `
    <div class="home-zone home-zone-week">
      <div class="week-nav">
        <button class="button ghost small" type="button" data-action="home-week-prev"${wk <= 1 ? " disabled" : ""} aria-label="${esc(tt("common.previous"))}">${tt("home.prevWeek")}</button>
        ${viewingPast ? `<button class="button ghost small" type="button" data-action="home-week-today">${tt("home.thisWeek")}</button>` : ""}
        <button class="button ghost small" type="button" data-action="home-week-next"${wk >= WEEKS.length ? " disabled" : ""} aria-label="${esc(tt("common.next"))}">${tt("home.nextWeek")}</button>
      </div>
      <div class="week-stack">
        ${reviewCard(acts, now, { includePlanNote: true })}
        ${weekCard(current, acts, now, homeWeekCardTitle(wk, calendarWk, 0), {
          hideNote: reviewWeek(acts, now)?.wk === current.wk,
        })}
      </div>
      <div class="cta"><a class="button ghost" href="/plan">${tt("home.seeFullPlan")}</a></div>
    </div>`;

  return `
    <section class="hero morning-hero hero-compact">
      <div class="eyebrow">${zone === "today"
        ? tt("home.today", { date: fmt(now, { weekday: "long", day: "numeric", month: "long" }) })
        : (viewingPast ? tt("home.viewingWeekLabel", { week: wk }) : tt("home.zoneWeek"))}</div>
      <div class="hero-row">
        <div class="hero-week">
          <h1>${tt("home.weekOf", { week: wk, total: WEEKS.length })} <span class="hero-phase-inline muted">· ${esc(phase.name)}</span></h1>
          <p class="hero-phase-below">${esc(phase.name)}</p>
        </div>
        <button type="button" class="countdown" data-action="open-day" data-date="${ymd(RACE)}" title="${esc(tt("home.viewEvent", { event: eventLabel() }))}">
          <strong>${daysToRace}</strong><span>${tt("home.daysTo", { event: eventLabel() })}</span>
        </button>
      </div>
    </section>

    ${homeZoneToggle(zone)}
    ${typeof installPromptBanner === "function" ? installPromptBanner() : ""}

    ${zone === "today" ? todayZone : weekZone}
    <p class="footnote">${footnote}</p>
  `;
}
