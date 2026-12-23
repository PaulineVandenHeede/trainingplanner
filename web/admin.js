// Admin dashboard — allowlist lives only on the server (`admin` edge function).
// The client never embeds admin user ids; it asks `action: "session"` after login.
//
// View-as is read-only: admin JWT stays yours; we overlay another user's snapshot
// from the edge function (service role server-side). No real impersonated login.

window.IS_ADMIN = false;
window.ADMIN_MFA_REQUIRED = false;
window.ADMIN_MFA_OK = true;
window.VIEW_AS = null;

function isAdminUser() {
  return window.IS_ADMIN === true;
}

window.isAdminUser = isAdminUser;

function isViewingAsUser() {
  return !!(window.VIEW_AS && window.VIEW_AS.userId);
}
window.isViewingAsUser = isViewingAsUser;

function guardViewAsWrite(action) {
  if (!isViewingAsUser()) return false;
  const detail = action ? ` (${action})` : "";
  const msg = `Read-only while viewing as another user${detail}. Exit view-as to make changes.`;
  if (typeof toast === "function") toast(msg, true);
  else if (typeof window.toast === "function") window.toast(msg, true);
  return true;
}
window.guardViewAsWrite = guardViewAsWrite;

function viewAsLabel(state = window.VIEW_AS) {
  if (!state) return "";
  return state.email || state.username || state.userId || "";
}

function ensureViewAsBanner() {
  let el = document.getElementById("view-as-banner");
  if (el) return el;
  el = document.createElement("div");
  el.id = "view-as-banner";
  el.className = "view-as-banner";
  el.hidden = true;
  el.setAttribute("role", "status");
  const header = document.getElementById("app-header");
  if (header && header.parentNode) header.insertAdjacentElement("afterend", el);
  else document.body.prepend(el);
  return el;
}

function paintViewAsBanner() {
  const el = ensureViewAsBanner();
  if (!isViewingAsUser()) {
    el.hidden = true;
    el.innerHTML = "";
    document.body.classList.remove("view-as-readonly");
    return;
  }
  const label = adminEsc(viewAsLabel());
  const id = adminEsc(window.VIEW_AS.userId);
  el.hidden = false;
  document.body.classList.add("view-as-readonly");
  el.innerHTML = `
    <div class="view-as-banner-inner">
      <div>
        <strong>Viewing as ${label}</strong>
        <span class="muted"> · read-only · ${id}${(() => {
          const bits = [];
          if (window.VIEW_AS?.language) bits.push(adminEsc(String(window.VIEW_AS.language).toUpperCase()));
          if (window.VIEW_AS?.units) bits.push(window.VIEW_AS.units === "imperial" ? "mi/lb" : "km/kg");
          return bits.length ? ` · ${bits.join(" · ")}` : "";
        })()}</span>
      </div>
      <button type="button" class="button" data-action="exit-view-as">Exit view-as</button>
    </div>`;
}
window.paintViewAsBanner = paintViewAsBanner;

function cloneJson(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function captureAdminSnapshot() {
  const language = window.I18N?.language
    || window.CURRENT_PROFILE?.language
    || "en";
  return {
    route: typeof currentRoute === "function" ? currentRoute() : "admin",
    path: location.pathname + location.search,
    plan: window.CURRENT_PLAN ? cloneJson(window.CURRENT_PLAN) : null,
    events: typeof peekEvents === "function" ? cloneJson(peekEvents() || []) : [],
    acts: typeof peekActivities === "function" ? cloneJson(peekActivities() || []) : [],
    busy: typeof BUSY !== "undefined" ? cloneJson(BUSY) : {},
    changes: typeof CHANGES !== "undefined" ? cloneJson(CHANGES) : [],
    feedback: typeof FEEDBACK !== "undefined" ? cloneJson(FEEDBACK) : { weeks: {}, activities: {} },
    profile: window.CURRENT_PROFILE ? cloneJson(window.CURRENT_PROFILE) : null,
    language,
    wellness: cloneJson(window.WELLNESS || {}),
    metrics: window.TRAINING_METRICS ? cloneJson(window.TRAINING_METRICS) : null,
  };
}

function wellnessMapFromRows(rows) {
  const map = {};
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    if (row?.day) map[row.day] = row;
  });
  return map;
}

function applyAthleteContext({ wellness, metrics } = {}) {
  window.WELLNESS = wellness && typeof wellness === "object" ? wellness : {};
  window.TRAINING_METRICS = metrics || null;
}

function normalizeViewAsUnits(raw) {
  if (typeof window.normalizeUnits === "function") return window.normalizeUnits(raw);
  return raw === "imperial" ? "imperial" : "metric";
}

function normalizeViewAsLanguage(raw) {
  if (typeof window.I18N?.normalizeLang === "function") return window.I18N.normalizeLang(raw);
  return raw === "nl" ? "nl" : "en";
}

/** Apply language/units for display only — never persist over the admin's prefs. */
function applyViewAsPrefs({ units, language, username } = {}) {
  const nextUnits = normalizeViewAsUnits(units);
  const nextLang = normalizeViewAsLanguage(language);
  window.CURRENT_PROFILE = {
    ...(window.CURRENT_PROFILE || {}),
    username: username != null ? String(username || "") : (window.CURRENT_PROFILE?.username || ""),
    units: nextUnits,
    language: nextLang,
  };
  if (typeof window.setLanguage === "function") {
    window.setLanguage(nextLang, { persist: false, silent: true });
  }
  if (typeof window.applyDomI18n === "function") window.applyDomI18n();
}

function applyViewAsSnapshot(payload) {
  const user = payload?.user || {};
  const profile = payload?.profile || null;
  const plan = payload?.plan || null;
  const events = Array.isArray(payload?.events) ? payload.events : [];
  const busyRows = Array.isArray(payload?.busyDays) ? payload.busyDays : [];
  const busy = Object.fromEntries(
    busyRows.map((r) => [r.date, { reason: r.reason, session: r.session }]),
  );
  const changes = (Array.isArray(payload?.changes) ? payload.changes : [])
    .map((c) => ({ ...c, createdAt: c.created_at || c.createdAt }));
  const weekMap = {};
  for (const row of payload?.weekFeedback || []) weekMap[String(row.week)] = row.text;
  const actMap = {};
  for (const row of payload?.activityFeedback || []) {
    const key = typeof formatStarted === "function"
      ? formatStarted(row.started_at)
      : String(row.started_at || "");
    if (key) actMap[key] = row.text;
  }
  const feedback = { weeks: weekMap, activities: actMap };

  let acts = [];
  if (typeof window.mapDbActivity === "function") {
    acts = (payload?.activities || []).map(window.mapDbActivity).filter(Boolean);
  } else if (Array.isArray(payload?.activities)) {
    acts = payload.activities;
  }

  applyViewAsPrefs({
    username: user.username || profile?.username || "",
    units: user.units || profile?.units,
    language: user.language || profile?.language,
  });

  if (plan && typeof window.applyPlanRow === "function") {
    window.applyPlanRow(plan);
    window.PLAN_SKIPPED = false;
  } else if (typeof window.clearPlanRow === "function") {
    window.clearPlanRow();
    window.PLAN_SKIPPED = true;
  } else {
    window.CURRENT_PLAN = null;
    window.WEEKS = [];
  }

  if (typeof ACTS !== "undefined") ACTS = acts;
  if (typeof EVENTS !== "undefined") EVENTS = events;
  if (typeof BUSY !== "undefined") BUSY = busy;
  if (typeof CHANGES !== "undefined") CHANGES = changes;
  if (typeof FEEDBACK !== "undefined") FEEDBACK = feedback;
  if (typeof syncYearSports === "function") syncYearSports(acts);
  applyAthleteContext({
    wellness: wellnessMapFromRows(payload?.wellnessDays),
    metrics: payload?.trainingMetrics || null,
  });
  if (typeof invalidatePlanMatchIndex === "function") invalidatePlanMatchIndex();

  window.VIEW_AS = {
    userId: user.userId,
    email: user.email || null,
    username: user.username || profile?.username || null,
    units: normalizeViewAsUnits(user.units || profile?.units),
    language: normalizeViewAsLanguage(user.language || profile?.language),
    events: cloneJson(events),
    acts: cloneJson(acts),
    busy: cloneJson(busy),
    changes: cloneJson(changes),
    feedback: cloneJson(feedback),
    snapshot: window.VIEW_AS?.snapshot || null,
  };
}

function restoreAdminSnapshot(snapshot) {
  if (!snapshot) return;
  if (snapshot.profile || snapshot.language) {
    applyViewAsPrefs({
      username: snapshot.profile?.username,
      units: snapshot.profile?.units,
      language: snapshot.language || snapshot.profile?.language,
    });
  }
  if (snapshot.plan && typeof window.applyPlanRow === "function") {
    window.applyPlanRow(snapshot.plan);
    window.PLAN_SKIPPED = false;
  } else if (typeof window.clearPlanRow === "function") {
    // Keep admin's own skip/plan state — clear then let boot reload if needed.
    window.clearPlanRow();
  }
  if (typeof ACTS !== "undefined") ACTS = Array.isArray(snapshot.acts) ? snapshot.acts : [];
  if (typeof EVENTS !== "undefined") EVENTS = Array.isArray(snapshot.events) ? snapshot.events : [];
  if (typeof BUSY !== "undefined") BUSY = snapshot.busy || {};
  if (typeof CHANGES !== "undefined") CHANGES = Array.isArray(snapshot.changes) ? snapshot.changes : [];
  if (typeof FEEDBACK !== "undefined") {
    FEEDBACK = snapshot.feedback || { weeks: {}, activities: {} };
  }
  if (typeof syncYearSports === "function") syncYearSports(ACTS || []);
  applyAthleteContext({
    wellness: snapshot.wellness || {},
    metrics: snapshot.metrics || null,
  });
  if (typeof invalidatePlanMatchIndex === "function") invalidatePlanMatchIndex();
}

async function enterViewAsUser(userId) {
  if (!isAdminUser()) throw new Error("Forbidden");
  const target = String(userId || "").trim().toLowerCase();
  if (!/^[0-9a-f-]{36}$/.test(target)) throw new Error("Valid user id required.");
  if (target === String(CURRENT_USER_ID || "").toLowerCase()) {
    throw new Error("You’re already signed in as that user.");
  }
  if (isViewingAsUser()) await exitViewAsUser({ quiet: true });

  ADMIN_STATE.message = `Loading view-as for ${target.slice(0, 8)}…`;
  ADMIN_STATE.error = "";
  if (typeof currentRoute === "function" && currentRoute() === "admin") render(true);

  const snapshot = captureAdminSnapshot();
  const data = await invokeAdmin({ action: "view_as_user", userId: target });
  window.VIEW_AS = { snapshot };
  applyViewAsSnapshot(data);
  paintViewAsBanner();
  if (typeof window.refreshFitnessPaces === "function") {
    try { await window.refreshFitnessPaces(typeof ACTS !== "undefined" ? ACTS : []); } catch { /* keep snapshot paces */ }
  }

  // Prefer the plan calendar so race-week layout is visible for debugging.
  const focusDate = (data.events || []).find((e) => /baloise|antwerp|park miles/i.test(String(e?.name || "")))?.date
    || data.plan?.event_date
    || (data.events || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]?.date
    || null;
  if (focusDate && Array.isArray(window.WEEKS) && window.PLAN_START && typeof weekOf === "function") {
    try {
      const d = typeof parseDate === "function" ? parseDate(String(focusDate).slice(0, 10)) : new Date(focusDate);
      if (d && !Number.isNaN(d.getTime())) {
        const wk = weekOf(d);
        if (wk > 0) {
          if (typeof PLAN_FOCUS_WEEK !== "undefined") PLAN_FOCUS_WEEK = wk;
          if (typeof PLAN_OPEN_WEEKS !== "undefined") {
            PLAN_OPEN_WEEKS = new Set([wk]);
          }
        }
      }
    } catch { /* best-effort focus */ }
  }

  history.pushState(null, "", "/plan");
  if (typeof render === "function") render(true);
  ADMIN_STATE.message = `Viewing as ${viewAsLabel()}.`;
}

async function exitViewAsUser({ quiet = false } = {}) {
  const prev = window.VIEW_AS;
  const snapshot = prev?.snapshot || null;
  window.VIEW_AS = null;
  paintViewAsBanner();
  restoreAdminSnapshot(snapshot);

  // Re-load the admin's live data so we don't keep a stale overlay.
  if (typeof window.isAppReady === "function" && window.isAppReady() && window.CURRENT_USER_ID) {
    try {
      const [acts, events, feedback, busy, changes] = await Promise.all([
        typeof loadActivities === "function" ? loadActivities() : Promise.resolve([]),
        typeof loadEvents === "function" ? loadEvents() : Promise.resolve([]),
        typeof loadFeedback === "function" ? loadFeedback() : Promise.resolve({ weeks: {}, activities: {} }),
        typeof loadBusy === "function" ? loadBusy() : Promise.resolve({}),
        typeof loadChanges === "function" ? loadChanges() : Promise.resolve([]),
      ]);
      if (typeof ACTS !== "undefined") ACTS = acts;
      if (typeof EVENTS !== "undefined") EVENTS = events;
      if (typeof FEEDBACK !== "undefined") FEEDBACK = feedback;
      if (typeof BUSY !== "undefined") BUSY = busy;
      if (typeof CHANGES !== "undefined") CHANGES = changes;
      if (typeof loadWellness === "function") {
        try { await loadWellness(); } catch { /* keep restored wellness */ }
      }
      if (typeof window.refreshFitnessPaces === "function") {
        try { await window.refreshFitnessPaces(ACTS || []); } catch { /* keep restored paces */ }
      }
      if (window.CURRENT_PLAN && typeof window.applyPlanRow === "function") {
        // Keep restored plan; if missing, try active row.
      } else if (typeof window.loadActivePlanRow === "function") {
        const row = await window.loadActivePlanRow(window.CURRENT_USER_ID);
        if (row && typeof window.applyPlanRow === "function") window.applyPlanRow(row);
      }
    } catch (err) {
      console.warn("Could not refresh after exiting view-as", err);
    }
  }

  history.pushState(null, "", "/admin");
  if (typeof render === "function") render(true);
  if (!quiet) {
    ADMIN_STATE.message = "Exited view-as.";
    if (typeof currentRoute === "function" && currentRoute() === "admin") render(true);
  }
}
window.enterViewAsUser = enterViewAsUser;
window.exitViewAsUser = exitViewAsUser;

function setAdminOnlyVisibility(allowed) {
  const show = allowed === true;
  document.querySelectorAll("[data-admin-only]").forEach((node) => {
    node.hidden = !show;
    if (show) node.removeAttribute("aria-hidden");
    else node.setAttribute("aria-hidden", "true");
  });
}
window.setAdminOnlyVisibility = setAdminOnlyVisibility;

async function invokeAdmin(body) {
  const { data, error } = await sb.functions.invoke("admin", { body: body || {} });
  if (error) {
    let msg = error.message || "Admin request failed";
    try {
      const extra = error.context ? await error.context.json() : data;
      if (extra?.error) msg = extra.error;
    } catch { /* keep */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

/** Ask the server whether the current session is an admin. Safe for every signed-in user. */
async function refreshAdminAccess() {
  if (!CURRENT_USER_ID) {
    window.IS_ADMIN = false;
    window.ADMIN_MFA_REQUIRED = false;
    window.ADMIN_MFA_OK = true;
    setAdminOnlyVisibility(false);
    return false;
  }
  try {
    const data = await invokeAdmin({ action: "session" });
    window.IS_ADMIN = data?.admin === true;
    window.ADMIN_MFA_REQUIRED = data?.mfaRequired === true;
    window.ADMIN_MFA_OK = data?.mfaOk !== false;
  } catch {
    window.IS_ADMIN = false;
    window.ADMIN_MFA_REQUIRED = false;
    window.ADMIN_MFA_OK = true;
  }
  setAdminOnlyVisibility(window.IS_ADMIN);
  return window.IS_ADMIN;
}

window.refreshAdminAccess = refreshAdminAccess;

let ADMIN_STATE = {
  loaded: false,
  accessChecked: false,
  overview: null,
  sync: null,
  users: null,
  audit: null,
  publicEvents: null,
  busy: false,
  syncBusyUserId: null,
  progressBusy: false,
  progressBusyUserId: null,
  deleteBusyUserId: null,
  eventBusyKey: null,
  message: "",
  error: "",
};

async function loadAdminDashboard() {
  if (!isAdminUser()) {
    const ok = await refreshAdminAccess();
    ADMIN_STATE.accessChecked = true;
    if (!ok) throw new Error("Forbidden");
  }
  ADMIN_STATE.busy = true;
  ADMIN_STATE.error = "";
  try {
    const [overview, sync, users, audit, publicEvents] = await Promise.all([
      invokeAdmin({ action: "overview" }),
      invokeAdmin({ action: "sync_health" }),
      invokeAdmin({ action: "users" }),
      invokeAdmin({ action: "audit" }),
      invokeAdmin({ action: "public_events" }),
    ]);
    ADMIN_STATE.overview = overview;
    ADMIN_STATE.sync = sync;
    ADMIN_STATE.users = users;
    ADMIN_STATE.audit = audit;
    ADMIN_STATE.publicEvents = publicEvents;
    ADMIN_STATE.loaded = true;
  } finally {
    ADMIN_STATE.busy = false;
  }
}

function adminEsc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function adminWhen(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return adminEsc(value);
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function adminSpark(days) {
  const rows = Array.isArray(days) ? days : [];
  if (!rows.length) return `<p class="muted">No sign-in activity in the last 30 days.</p>`;
  const max = Math.max(1, ...rows.map((r) => Number(r.count) || 0));
  const bars = rows.map((r) => {
    const h = Math.round(((Number(r.count) || 0) / max) * 100);
    return `<span class="admin-bar" title="${adminEsc(r.day)}: ${adminEsc(r.count)}" style="--h:${h}%"></span>`;
  }).join("");
  return `<div class="admin-spark" aria-hidden="true">${bars}</div>`;
}

function adminSyncButtons(userId, {
  strava = false,
  garmin = false,
  progress = true,
  hasPlan = true,
  allowDelete = false,
  label = "",
} = {}) {
  const syncBusy = !!ADMIN_STATE.syncBusyUserId;
  const progressBusy = !!ADMIN_STATE.progressBusyUserId;
  const deleteBusy = !!ADMIN_STATE.deleteBusyUserId;
  const busy = syncBusy || progressBusy || deleteBusy;
  const thisSyncBusy = ADMIN_STATE.syncBusyUserId === userId;
  const thisProgressBusy = ADMIN_STATE.progressBusyUserId === userId;
  const thisDeleteBusy = ADMIN_STATE.deleteBusyUserId === userId;
  const parts = [];
  if (strava) {
    parts.push(`
      <button class="button ghost" type="button"
        data-action="admin-strava-sync"
        data-user-id="${adminEsc(userId)}"
        data-full="1"
        ${busy ? "disabled" : ""}>
        ${thisSyncBusy ? "Syncing…" : "Strava full sync"}
      </button>`);
  }
  if (garmin) {
    parts.push(`
      <button class="button ghost" type="button"
        data-action="admin-garmin-sync"
        data-user-id="${adminEsc(userId)}"
        data-full="1"
        ${busy ? "disabled" : ""}>
        ${thisSyncBusy ? "Syncing…" : "Garmin full sync"}
      </button>`);
  }
  if (progress && hasPlan) {
    parts.push(`
      <button class="button ghost" type="button"
        data-action="admin-force-progress"
        data-user-id="${adminEsc(userId)}"
        ${busy ? "disabled" : ""}>
        ${thisProgressBusy ? "Writing…" : "Force progress report"}
      </button>`);
  }
  if (allowDelete && userId !== CURRENT_USER_ID) {
    parts.push(`
      <button class="button ghost" type="button"
        data-action="admin-delete-user"
        data-user-id="${adminEsc(userId)}"
        data-user-label="${adminEsc(label || userId)}"
        ${busy ? "disabled" : ""}>
        ${thisDeleteBusy ? "Deleting…" : "Delete user"}
      </button>`);
  }
  if (!parts.length) return "";
  return `<div class="admin-sync-actions">${parts.join("")}</div>`;
}

function adminErrorRows(provider, rows) {
  const list = (rows || []).filter((r) => r.lastError);
  if (!list.length) {
    return `<p class="muted">No ${provider} sync errors.</p>`;
  }
  return `
    <div class="admin-table-wrap">
      <table class="admin-table">
        <thead>
          <tr>
            <th>User</th>
            <th>Error</th>
            <th>Last sync</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${list.map((r) => `
            <tr>
              <td>
                <div class="admin-user">${adminEsc(r.email || r.userId)}</div>
                <div class="muted admin-id">${adminEsc(r.userId)}</div>
              </td>
              <td class="admin-error">${adminEsc(r.lastError)}</td>
              <td>${adminWhen(r.lastSyncAt)}</td>
              <td>
                ${adminSyncButtons(r.userId, {
                  strava: provider === "Strava",
                  garmin: provider === "Garmin",
                })}
              </td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
}

function adminUsersTable(users) {
  const rows = users || [];
  if (!rows.length) return `<p class="muted">No users found.</p>`;
  return `
    <div class="admin-table-wrap">
      <table class="admin-table">
        <thead>
          <tr>
            <th>User</th>
            <th>Last sign-in</th>
            <th>Plan</th>
            <th>Connections</th>
            <th>Activities</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((u) => {
            const issues = [u.stravaError && "Strava", u.garminError && "Garmin"].filter(Boolean);
            return `
              <tr class="${issues.length ? "admin-row-warn" : ""}">
                <td>
                  <div class="admin-user">${adminEsc(u.email || u.username || u.userId)}</div>
                  <div class="muted admin-id">${adminEsc(u.userId)}</div>
                  ${issues.length ? `<div class="admin-pill warn">${adminEsc(issues.join(" · "))} error</div>` : ""}
                </td>
                <td>${adminWhen(u.lastSignInAt)}</td>
                <td>${u.hasPlan
                  ? adminEsc([u.sport, u.eventName, u.eventDate].filter(Boolean).join(" · ") || "Plan")
                  : `<span class="muted">None</span>`}</td>
                <td>
                  ${u.stravaConnected ? "Strava" : ""}
                  ${u.stravaConnected && u.garminConnected ? " · " : ""}
                  ${u.garminConnected ? "Garmin" : ""}
                  ${!u.stravaConnected && !u.garminConnected ? `<span class="muted">—</span>` : ""}
                </td>
                <td>${adminEsc(u.activityCount || 0)}</td>
                <td>
                  ${(() => {
                    const sync = adminSyncButtons(u.userId, {
                      strava: !!u.stravaConnected,
                      garmin: !!u.garminConnected,
                      progress: true,
                      hasPlan: !!u.hasPlan,
                      allowDelete: true,
                      label: u.email || u.username || u.userId,
                    });
                    const viewBtn = `
                      <button class="button" type="button"
                        data-action="admin-view-as"
                        data-user-id="${adminEsc(u.userId)}"
                        data-user-label="${adminEsc(u.email || u.username || u.userId)}"
                        ${ADMIN_STATE.busy || ADMIN_STATE.syncBusyUserId || ADMIN_STATE.deleteBusyUserId ? "disabled" : ""}>
                        View as
                      </button>`;
                    if (sync) {
                      return sync.replace(
                        '<div class="admin-sync-actions">',
                        `<div class="admin-sync-actions">${viewBtn}`,
                      );
                    }
                    return `<div class="admin-sync-actions">${viewBtn}</div>`;
                  })()}
                </td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;
}

function adminPublicEventsTable(payload) {
  const rows = (payload?.events || []).filter((e) => e && e.is_public !== false);
  if (!rows.length) return `<p class="muted">No public events to review.</p>`;
  const busyKey = ADMIN_STATE.eventBusyKey;
  return `
    <div class="admin-table-wrap">
      <table class="admin-table">
        <thead>
          <tr>
            <th>Event</th>
            <th>Submitted by</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((ev) => {
            const key = `${ev.userId}|${ev.id}`;
            const thisBusy = busyKey === key;
            const meta = [
              ev.date,
              ev.km != null ? `${ev.km} km` : "",
              ev.location,
              ev.sport,
            ].filter(Boolean).join(" · ");
            return `
              <tr class="${ev.approved ? "" : "admin-row-warn"}">
                <td>
                  <div class="admin-user">${adminEsc(ev.name)}</div>
                  <div class="muted">${adminEsc(meta)}</div>
                  ${ev.eventNote ? `<div class="muted">${adminEsc(ev.eventNote)}</div>` : ""}
                </td>
                <td>
                  <div class="admin-user">${adminEsc(ev.email || ev.userId)}</div>
                  <div class="muted">${adminWhen(ev.createdAt)}</div>
                </td>
                <td>${ev.approved
                  ? `<span class="admin-pill">In catalog</span>`
                  : `<span class="admin-pill warn">Pending</span>`}</td>
                <td>
                  <div class="admin-sync-actions">
                    ${ev.approved ? "" : `
                      <button class="button" type="button"
                        data-action="admin-approve-event"
                        data-event-id="${adminEsc(ev.id)}"
                        data-event-user-id="${adminEsc(ev.userId)}"
                        ${busyKey ? "disabled" : ""}>
                        ${thisBusy ? "Saving…" : "Approve"}
                      </button>`}
                    <button class="button ghost" type="button"
                      data-action="admin-reject-event"
                      data-event-id="${adminEsc(ev.id)}"
                      data-event-user-id="${adminEsc(ev.userId)}"
                      ${busyKey ? "disabled" : ""}>
                      ${thisBusy ? "…" : "Make private"}
                    </button>
                  </div>
                </td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;
}

function renderAdmin() {
  if (!isAdminUser()) {
    if (ADMIN_STATE.accessChecked) {
      return `
        <section class="hero compact">
          <div>
            <h1>Admin</h1>
            <p class="muted">You don’t have access to this page.</p>
          </div>
        </section>`;
    }
    queueMicrotask(() => {
      refreshAdminAccess().then((ok) => {
        ADMIN_STATE.accessChecked = true;
        if (currentRoute() !== "admin") return;
        if (ok) render(true);
        else render(true);
      });
    });
    return `
      <section class="hero compact">
        <div>
          <h1>Admin</h1>
          <p class="muted">Checking access…</p>
        </div>
      </section>`;
  }

  if (!ADMIN_STATE.loaded && !ADMIN_STATE.busy) {
    queueMicrotask(() => {
      loadAdminDashboard()
        .then(() => { if (currentRoute() === "admin") render(true); })
        .catch((err) => {
          ADMIN_STATE.error = err.message || "Could not load admin data.";
          if (currentRoute() === "admin") render(true);
        });
    });
  }

  const t = ADMIN_STATE.overview?.totals || {};
  const spark = adminSpark(ADMIN_STATE.overview?.signInsByDay);

  return `
    <section class="hero compact">
      <div>
        <div class="eyebrow">Operator</div>
        <h1>Admin</h1>
        <p class="muted">Sync health, public event approval, usage, user deletion, controlled Strava / Garmin full syncs, and read-only view-as. All actions are audited server-side.</p>
      </div>
      <div class="hero-actions">
        <button class="button" type="button" data-action="admin-refresh" ${ADMIN_STATE.busy || ADMIN_STATE.syncBusyUserId || ADMIN_STATE.eventBusyKey ? "disabled" : ""}>
          ${ADMIN_STATE.busy ? "Loading…" : "Refresh"}
        </button>
      </div>
    </section>

    ${ADMIN_STATE.error ? `<p class="form-error">${adminEsc(ADMIN_STATE.error)}</p>` : ""}
    ${ADMIN_STATE.message ? `<p class="admin-banner">${adminEsc(ADMIN_STATE.message)}</p>` : ""}
    ${window.ADMIN_MFA_REQUIRED && !window.ADMIN_MFA_OK
      ? `<p class="admin-banner">Admin MFA is required for operator actions. Enable multi-factor auth on this account in Supabase Auth, then sign out and sign in again.</p>`
      : ""}

    <section class="admin-panel">
      <h2>Public events
        <span class="muted admin-count">
          Pending ${adminEsc(ADMIN_STATE.publicEvents?.pending ?? 0)} · Approved ${adminEsc(ADMIN_STATE.publicEvents?.approved ?? 0)}
        </span>
      </h2>
      <p class="muted" style="margin:0 0 12px">Only events marked public appear here. Approve adds them to the shared race catalog; Make private keeps them on the athlete’s agenda only.</p>
      ${adminPublicEventsTable(ADMIN_STATE.publicEvents)}
    </section>

    <section class="admin-panel">
      <h2>Usage</h2>
      <div class="admin-stats">
        <div><strong>${adminEsc(t.users ?? "—")}</strong><span>Users</span></div>
        <div><strong>${adminEsc(t.signedInLast7d ?? "—")}</strong><span>Signed in · 7d</span></div>
        <div><strong>${adminEsc(t.signedInLast30d ?? "—")}</strong><span>Signed in · 30d</span></div>
        <div><strong>${adminEsc(t.newUsersLast7d ?? "—")}</strong><span>New · 7d</span></div>
        <div><strong>${adminEsc(t.plans ?? "—")}</strong><span>Plans</span></div>
        <div><strong>${adminEsc(t.activitiesLast7d ?? "—")}</strong><span>Activities · 7d</span></div>
        <div><strong>${adminEsc(t.stravaConnected ?? "—")}</strong><span>Strava</span></div>
        <div><strong>${adminEsc(t.garminConnected ?? "—")}</strong><span>Garmin</span></div>
      </div>
      <h3 class="admin-subhead">Last sign-in (30 days)</h3>
      ${spark}
    </section>

    <section class="admin-panel">
      <h2>Sync errors
        <span class="muted admin-count">
          Strava ${adminEsc(t.stravaErrors ?? 0)} · Garmin ${adminEsc(t.garminErrors ?? 0)}
        </span>
      </h2>
      <h3 class="admin-subhead">Strava</h3>
      ${adminErrorRows("Strava", ADMIN_STATE.sync?.strava)}
      <h3 class="admin-subhead">Garmin</h3>
      ${adminErrorRows("Garmin", ADMIN_STATE.sync?.garmin)}
    </section>

    <section class="admin-panel">
      <h2>Users</h2>
      <p class="muted" style="margin:0 0 12px"><strong>View as</strong> loads that user’s plan, events, and agenda read-only (your login stays yours). <strong>Force progress report</strong> always rewrites, ignoring the fingerprint cache. <strong>Delete user</strong> permanently removes the account and cascaded data after revoking Strava.</p>
      ${adminUsersTable(ADMIN_STATE.users?.users)}
    </section>

    <section class="admin-panel">
      <h2>Audit log</h2>
      ${(() => {
        const entries = ADMIN_STATE.audit?.entries || [];
        if (!entries.length) {
          return `<p class="muted">${adminEsc(ADMIN_STATE.audit?.note || "No audited actions yet.")}</p>`;
        }
        return `
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead><tr><th>When</th><th>Action</th><th>Target</th></tr></thead>
              <tbody>
                ${entries.map((e) => `
                  <tr>
                    <td>${adminWhen(e.created_at)}</td>
                    <td>${adminEsc(e.action)}</td>
                    <td class="admin-id">${adminEsc(e.target_user_id || "—")}</td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>`;
      })()}
    </section>`;
}

window.renderAdmin = renderAdmin;

async function runAdminStravaFullSync(userId) {
  if (!isAdminUser()) throw new Error("Forbidden");
  if (!userId) throw new Error("Missing user id");
  ADMIN_STATE.syncBusyUserId = userId;
  ADMIN_STATE.message = `Full Strava sync started for ${userId.slice(0, 8)}…`;
  ADMIN_STATE.error = "";
  if (currentRoute() === "admin") render(true);

  let before = null;
  let rounds = 0;
  let added = 0;
  let updated = 0;
  const maxRounds = 40;

  try {
    while (rounds < maxRounds) {
      rounds += 1;
      const body = { action: "trigger_strava_sync", userId, full: true };
      if (before != null) body.before = before;
      const data = await invokeAdmin(body);
      added += data.added || 0;
      updated += data.updated || 0;
      ADMIN_STATE.message = `Strava syncing… chunk ${rounds} (+${data.added || 0} new).`;
      if (currentRoute() === "admin") render(true);

      if (!data.incomplete) {
        ADMIN_STATE.message = `Strava full sync complete: ${added} added, ${updated} updated (${rounds} chunks).`;
        break;
      }
      if (data.rateLimited) {
        const wait = Math.min(Math.max(Number(data.retryAfterSec) || 60, 30), 900);
        ADMIN_STATE.message = `Strava rate limited — waiting ${wait}s, then continuing…`;
        if (currentRoute() === "admin") render(true);
        await new Promise((r) => setTimeout(r, wait * 1000));
      }
      const next = Number(data.nextBefore);
      if (Number.isFinite(next) && next > 0) {
        if (before != null && next >= before) {
          ADMIN_STATE.message = `Strava paused: cursor did not advance after ${rounds} chunks (${added} added).`;
          break;
        }
        before = Math.floor(next);
      } else if (!data.rateLimited) {
        ADMIN_STATE.message = `Strava paused incomplete after ${rounds} chunks (${added} added).`;
        break;
      }
    }
    if (rounds >= maxRounds) {
      ADMIN_STATE.message = `Strava stopped after ${maxRounds} chunks (${added} added). Run again to continue.`;
    }
  } catch (err) {
    ADMIN_STATE.error = err.message || "Admin Strava sync failed.";
    ADMIN_STATE.message = "";
  } finally {
    ADMIN_STATE.syncBusyUserId = null;
    try { await loadAdminDashboard(); } catch { /* keep message */ }
    if (currentRoute() === "admin") render(true);
  }
}

async function runAdminGarminFullSync(userId) {
  if (!isAdminUser()) throw new Error("Forbidden");
  if (!userId) throw new Error("Missing user id");
  ADMIN_STATE.syncBusyUserId = userId;
  ADMIN_STATE.message = `Full Garmin sync started for ${userId.slice(0, 8)}…`;
  ADMIN_STATE.error = "";
  if (currentRoute() === "admin") render(true);

  let rounds = 0;
  let added = 0;
  let splitsAdded = 0;
  const maxRounds = 40;
  const todayYmd = typeof ymd === "function" && typeof today === "function"
    ? ymd(today())
    : new Date().toISOString().slice(0, 10);

  try {
    while (rounds < maxRounds) {
      rounds += 1;
      const body = {
        action: "trigger_garmin_sync",
        userId,
        full: rounds === 1,
        enrichOnly: rounds > 1,
        today: todayYmd,
      };
      const data = await invokeAdmin(body);
      added += data.added || 0;
      splitsAdded += data.splitsAdded || 0;
      ADMIN_STATE.message = rounds === 1
        ? `Garmin syncing… history import (+${data.added || 0} new, ${data.splitsAdded || 0} splits).`
        : `Garmin enriching splits… chunk ${rounds} (+${data.splitsAdded || 0}; ${data.remaining || 0} left).`;
      if (currentRoute() === "admin") render(true);

      if (!data.incomplete) {
        ADMIN_STATE.message = `Garmin full sync complete: ${added} added, ${splitsAdded} gained splits (${rounds} chunks).`;
        break;
      }
      if (data.rateLimited) {
        const wait = Math.min(Math.max(Number(data.retryAfterSec) || 60, 30), 900);
        ADMIN_STATE.message = `Garmin rate limited — waiting ${wait}s, then continuing…`;
        if (currentRoute() === "admin") render(true);
        await new Promise((r) => setTimeout(r, wait * 1000));
      } else if ((data.remaining || 0) <= 0) {
        ADMIN_STATE.message = `Garmin full sync complete: ${added} added, ${splitsAdded} gained splits (${rounds} chunks).`;
        break;
      }
    }
    if (rounds >= maxRounds) {
      ADMIN_STATE.message = `Garmin stopped after ${maxRounds} chunks (${added} added, ${splitsAdded} splits). Run again to continue.`;
    }
  } catch (err) {
    ADMIN_STATE.error = err.message || "Admin Garmin sync failed.";
    ADMIN_STATE.message = "";
  } finally {
    ADMIN_STATE.syncBusyUserId = null;
    try { await loadAdminDashboard(); } catch { /* keep message */ }
    if (currentRoute() === "admin") render(true);
  }
}

document.addEventListener("click", (e) => {
  const exitViewAs = e.target.closest("[data-action=exit-view-as]");
  if (exitViewAs) {
    e.preventDefault();
    exitViewAsUser().catch((err) => {
      ADMIN_STATE.error = err.message || "Could not exit view-as.";
      if (typeof toast === "function") toast(ADMIN_STATE.error, true);
    });
    return;
  }

  const viewAsBtn = e.target.closest("[data-action=admin-view-as]");
  if (viewAsBtn) {
    e.preventDefault();
    if (!isAdminUser() || ADMIN_STATE.busy || ADMIN_STATE.syncBusyUserId || ADMIN_STATE.deleteBusyUserId) return;
    const userId = viewAsBtn.dataset.userId;
    const label = viewAsBtn.dataset.userLabel || userId;
    if (!userId) return;
    const ask = typeof window.confirmApp === "function"
      ? window.confirmApp({
        title: "View as user",
        message: `View as ${label} (read-only)?\n\n${userId}\n\nYour login stays yours. Writes are blocked until you exit.`,
        confirmLabel: "View as",
        cancelLabel: "Cancel",
      })
      : Promise.resolve(window.confirm(`View as this user (read-only)?\n\n${label}\n${userId}\n\nYour login stays yours. Writes are blocked until you exit.`));
    ask.then((ok) => {
      if (!ok) return;
      return enterViewAsUser(userId);
    }).catch((err) => {
      ADMIN_STATE.error = err.message || "View-as failed.";
      ADMIN_STATE.message = "";
      if (currentRoute() === "admin") render(true);
    });
    return;
  }

  const refresh = e.target.closest("[data-action=admin-refresh]");
  if (refresh) {
    e.preventDefault();
    if (!isAdminUser()) return;
    loadAdminDashboard()
      .then(() => {
        ADMIN_STATE.message = "Refreshed.";
        if (currentRoute() === "admin") render(true);
      })
      .catch((err) => {
        ADMIN_STATE.error = err.message || "Refresh failed.";
        if (currentRoute() === "admin") render(true);
      });
    return;
  }

  const stravaBtn = e.target.closest("[data-action=admin-strava-sync]");
  if (stravaBtn) {
    e.preventDefault();
    if (!isAdminUser() || ADMIN_STATE.syncBusyUserId || ADMIN_STATE.deleteBusyUserId) return;
    const userId = stravaBtn.dataset.userId;
    if (!userId) return;
    if (!confirm(`Run a full Strava sync for this user?\n\n${userId}\n\nThis uses the shared Strava API quota.`)) return;
    runAdminStravaFullSync(userId);
    return;
  }

  const garminBtn = e.target.closest("[data-action=admin-garmin-sync]");
  if (garminBtn) {
    e.preventDefault();
    if (!isAdminUser() || ADMIN_STATE.syncBusyUserId || ADMIN_STATE.deleteBusyUserId) return;
    const userId = garminBtn.dataset.userId;
    if (!userId) return;
    if (!confirm(`Run a full Garmin sync for this user?\n\n${userId}\n\nImports history and backfills pace splits. Respects Garmin rate limits.`)) return;
    runAdminGarminFullSync(userId);
    return;
  }

  const progressBtn = e.target.closest("[data-action=admin-force-progress]");
  if (progressBtn) {
    e.preventDefault();
    if (!isAdminUser() || ADMIN_STATE.progressBusyUserId || ADMIN_STATE.syncBusyUserId || ADMIN_STATE.deleteBusyUserId) return;
    const userId = progressBtn.dataset.userId || CURRENT_USER_ID;
    if (!userId) return;
    if (!confirm(`Force a fresh progress report for this user?\n\n${userId}`)) return;
    runAdminForceProgress(userId);
    return;
  }

  const deleteBtn = e.target.closest("[data-action=admin-delete-user]");
  if (deleteBtn) {
    e.preventDefault();
    if (!isAdminUser() || ADMIN_STATE.deleteBusyUserId || ADMIN_STATE.syncBusyUserId || ADMIN_STATE.progressBusyUserId) return;
    const userId = deleteBtn.dataset.userId;
    const label = deleteBtn.dataset.userLabel || userId;
    if (!userId) return;
    if (userId === CURRENT_USER_ID) {
      ADMIN_STATE.error = "You cannot delete your own account from Admin.";
      if (currentRoute() === "admin") render(true);
      return;
    }
    const ask = typeof window.confirmApp === "function"
      ? window.confirmApp({
        title: "Permanently delete this user?",
        message: `${label}\n${userId}\n\nThis revokes Strava access, removes the Garmin key from the app, and deletes all cascaded training data. This cannot be undone.`,
        confirmLabel: "Delete user",
        cancelLabel: "Cancel",
        danger: true,
        requireTyped: "DELETE",
        typedLabel: `Type DELETE to confirm deleting ${label}`,
      })
      : Promise.resolve(false);
    ask.then((ok) => {
      if (!ok) {
        ADMIN_STATE.message = "Deletion cancelled.";
        if (currentRoute() === "admin") render(true);
        return;
      }
      return runAdminDeleteUser(userId, label);
    }).catch((err) => {
      ADMIN_STATE.error = err.message || "Admin delete failed.";
      ADMIN_STATE.message = "";
      if (currentRoute() === "admin") render(true);
    });
    return;
  }

  const approveEvt = e.target.closest("[data-action=admin-approve-event]");
  if (approveEvt) {
    e.preventDefault();
    if (!isAdminUser() || ADMIN_STATE.eventBusyKey) return;
    const eventId = approveEvt.dataset.eventId;
    const eventUserId = approveEvt.dataset.eventUserId;
    if (!eventId || !eventUserId) return;
    runAdminEventAction("approve_public_event", eventUserId, eventId, "Approved and added to race catalog.");
    return;
  }

  const rejectEvt = e.target.closest("[data-action=admin-reject-event]");
  if (rejectEvt) {
    e.preventDefault();
    if (!isAdminUser() || ADMIN_STATE.eventBusyKey) return;
    const eventId = rejectEvt.dataset.eventId;
    const eventUserId = rejectEvt.dataset.eventUserId;
    if (!eventId || !eventUserId) return;
    if (!confirm("Make this event private? It stays on the athlete’s agenda but leaves the public review list.")) return;
    runAdminEventAction("reject_public_event", eventUserId, eventId, "Marked private.");
  }
});

async function runAdminEventAction(action, eventUserId, eventId, okMessage) {
  if (!isAdminUser()) throw new Error("Forbidden");
  const key = `${eventUserId}|${eventId}`;
  ADMIN_STATE.eventBusyKey = key;
  ADMIN_STATE.error = "";
  ADMIN_STATE.message = action === "approve_public_event" ? "Approving…" : "Updating…";
  if (currentRoute() === "admin") render(true);
  try {
    await invokeAdmin({ action, eventId, eventUserId });
    ADMIN_STATE.message = okMessage;
  } catch (err) {
    ADMIN_STATE.error = err.message || "Event action failed.";
    ADMIN_STATE.message = "";
  } finally {
    ADMIN_STATE.eventBusyKey = null;
    try { await loadAdminDashboard(); } catch { /* keep message */ }
    if (currentRoute() === "admin") render(true);
  }
}

async function runAdminDeleteUser(userId, label = "") {
  if (!isAdminUser()) throw new Error("Forbidden");
  if (!userId) throw new Error("Missing user id");
  ADMIN_STATE.deleteBusyUserId = userId;
  ADMIN_STATE.message = `Deleting ${label || userId.slice(0, 8)}…`;
  ADMIN_STATE.error = "";
  if (currentRoute() === "admin") render(true);

  try {
    const data = await invokeAdmin({ action: "delete_user", userId });
    const bits = [];
    if (data.hadStrava) bits.push(data.stravaDeauthorized ? "Strava revoked" : "Strava revoke attempted");
    if (data.hadGarmin) bits.push("Garmin key removed");
    ADMIN_STATE.message = `Deleted ${data.email || label || userId.slice(0, 8)}${bits.length ? ` (${bits.join(", ")})` : ""}.`;
  } catch (err) {
    ADMIN_STATE.error = err.message || "Admin delete failed.";
    ADMIN_STATE.message = "";
  } finally {
    ADMIN_STATE.deleteBusyUserId = null;
    try { await loadAdminDashboard(); } catch { /* keep message */ }
    if (currentRoute() === "admin") render(true);
  }
}

async function runAdminForceProgress(userId) {
  if (!isAdminUser()) throw new Error("Forbidden");
  if (!userId) throw new Error("Missing user id");
  if (typeof invokeCoach !== "function") throw new Error("Coach helper is not loaded.");
  ADMIN_STATE.progressBusyUserId = userId;
  ADMIN_STATE.progressBusy = true;
  ADMIN_STATE.message = `Forcing progress report for ${userId.slice(0, 8)}…`;
  ADMIN_STATE.error = "";
  if (currentRoute() === "admin") render(true);

  try {
    const data = await invokeCoach({ action: "progress", force: true, userId, snapshot: null });
    if (data.status === "applied" && (data.report || data.summary)) {
      ADMIN_STATE.message = `Progress report ready for ${userId.slice(0, 8)}.`;
      if (userId === CURRENT_USER_ID && typeof storeProgressReport === "function") {
        storeProgressReport({ ...data, fingerprint: data.fingerprint || null }, "ai");
      }
      return;
    }
    if (data.jobId) {
      ADMIN_STATE.message = `Progress job queued for ${userId.slice(0, 8)}…`;
      await pollAdminProgressJob(data.jobId, userId);
      return;
    }
    ADMIN_STATE.message = `Progress request sent for ${userId.slice(0, 8)}.`;
  } catch (err) {
    ADMIN_STATE.error = err.message || "Forced progress report failed.";
    ADMIN_STATE.message = "";
  } finally {
    ADMIN_STATE.progressBusyUserId = null;
    ADMIN_STATE.progressBusy = false;
    if (currentRoute() === "admin") render(true);
  }
}

async function pollAdminProgressJob(jobId, userId, attempt = 0) {
  if (attempt > 45) throw new Error("Progress report timed out.");
  const data = await invokeCoach({ action: "status", jobId, userId });
  if (data.status === "applied") {
    ADMIN_STATE.message = `Progress report ready for ${String(userId).slice(0, 8)}.`;
    if (userId === CURRENT_USER_ID && typeof storeProgressReport === "function") {
      storeProgressReport(data, "ai");
    }
    return;
  }
  if (data.status === "error") throw new Error(data.error || "Progress report failed.");
  ADMIN_STATE.message = `Writing progress report for ${String(userId).slice(0, 8)}…`;
  if (currentRoute() === "admin") render(true);
  await new Promise((r) => setTimeout(r, 4000));
  return pollAdminProgressJob(jobId, userId, attempt + 1);
}
