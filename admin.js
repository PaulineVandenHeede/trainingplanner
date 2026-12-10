// Admin dashboard — allowlist lives only on the server (`admin` edge function).
// The client never embeds admin user ids; it asks `action: "session"` after login.

window.IS_ADMIN = false;

function isAdminUser() {
  return window.IS_ADMIN === true;
}

window.isAdminUser = isAdminUser;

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
    setAdminOnlyVisibility(false);
    return false;
  }
  try {
    const data = await invokeAdmin({ action: "session" });
    window.IS_ADMIN = data?.admin === true;
  } catch {
    window.IS_ADMIN = false;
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
                  ${adminSyncButtons(u.userId, {
                    strava: !!u.stravaConnected,
                    garmin: !!u.garminConnected,
                    progress: true,
                    hasPlan: !!u.hasPlan,
                    allowDelete: true,
                    label: u.email || u.username || u.userId,
                  })}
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
        <p class="muted">Sync health, public event approval, usage, user deletion, and controlled Strava / Garmin full syncs. All actions are audited server-side.</p>
      </div>
      <div class="hero-actions">
        <button class="button" type="button" data-action="admin-refresh" ${ADMIN_STATE.busy || ADMIN_STATE.syncBusyUserId || ADMIN_STATE.eventBusyKey ? "disabled" : ""}>
          ${ADMIN_STATE.busy ? "Loading…" : "Refresh"}
        </button>
      </div>
    </section>

    ${ADMIN_STATE.error ? `<p class="form-error">${adminEsc(ADMIN_STATE.error)}</p>` : ""}
    ${ADMIN_STATE.message ? `<p class="admin-banner">${adminEsc(ADMIN_STATE.message)}</p>` : ""}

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
      <p class="muted" style="margin:0 0 12px">Each user with a plan has <strong>Force progress report</strong> — always rewrites, ignoring the fingerprint cache. <strong>Delete user</strong> permanently removes the account and cascaded data after revoking Strava.</p>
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
    const prompt = [
      "Permanently delete this user?",
      "",
      label,
      userId,
      "",
      "This revokes Strava access, removes the Garmin key from the app, and deletes all cascaded training data. This cannot be undone.",
    ].join("\n");
    if (!confirm(prompt)) return;
    const typed = window.prompt(`Type DELETE to confirm deleting:\n${label}`);
    if (typed !== "DELETE") {
      ADMIN_STATE.message = "Deletion cancelled.";
      if (currentRoute() === "admin") render(true);
      return;
    }
    runAdminDeleteUser(userId, label);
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
