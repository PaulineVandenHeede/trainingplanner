import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
/**
 * Admin dashboard API.
 * Security:
 * - JWT required (gateway verify_jwt + getUser)
 * - Admin via app_metadata (role=admin / admin=true) and/or ADMIN_USER_IDS secret
 * - No hardcoded admin UIDs in git
 * - Optional ADMIN_REQUIRE_MFA=true for privileged actions (aal2)
 * - Service role only after admin check passes
 * - Never returns OAuth tokens / API keys
 * - Mutating actions written to admin_audit_log
 *
 * Actions include overview/sync_health/users/audit, public event approve/reject,
 * Strava/Garmin sync triggers, delete_user (Strava deauth + auth.admin.deleteUser),
 * and view_as_user (read-only snapshot of another user's plan/events/agenda).
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const STRAVA_TOKEN = "https://www.strava.com/oauth/token";
const STRAVA_API = "https://www.strava.com/api/v3";
const PAGE_SIZE = 50;
const MAX_LIST_PAGES = 4;
const DETAIL_BUDGET = 10;
const DEFAULT_RETRY_AFTER_SEC = 60;

type Sb = ReturnType<typeof createClient>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

/** Inlined from _shared/admin-auth.ts (deploy ships index.ts only). */
type AdminAuthUser = {
  id: string;
  app_metadata?: Record<string, unknown> | null;
} | null | undefined;

function envAdminIds(): Set<string> {
  const out = new Set<string>();
  const extra = Deno.env.get("ADMIN_USER_IDS") || "";
  for (const part of extra.split(",")) {
    const id = part.trim().toLowerCase();
    if (/^[0-9a-f-]{36}$/.test(id)) out.add(id);
  }
  return out;
}

function hasAdminMetadata(user: AdminAuthUser): boolean {
  const meta = user?.app_metadata || {};
  if (meta.admin === true || meta.admin === "true" || meta.admin === 1) return true;
  const role = String(meta.role || "").trim().toLowerCase();
  return role === "admin";
}

function isAdminUser(user: AdminAuthUser): boolean {
  if (!user?.id) return false;
  if (hasAdminMetadata(user)) return true;
  return envAdminIds().has(String(user.id).toLowerCase());
}

function jwtAal(authHeader: string): string {
  try {
    const token = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
    const part = token.split(".")[1];
    if (!part) return "aal1";
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(b64 + pad)) as { aal?: string };
    return String(payload.aal || "aal1").toLowerCase();
  } catch {
    return "aal1";
  }
}

function adminMfaRequired(): boolean {
  const raw = String(Deno.env.get("ADMIN_REQUIRE_MFA") || "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

function assertAdminMfa(authHeader: string): { ok: true } | { ok: false; error: string } {
  if (!adminMfaRequired()) return { ok: true };
  if (jwtAal(authHeader) === "aal2") return { ok: true };
  return {
    ok: false,
    error: "Admin MFA required. Enable multi-factor authentication, then sign in again.",
  };
}

/** Target-user admin check (env allowlist or their app_metadata via service role). */
async function isAdminUserId(admin: Sb, userId: string): Promise<boolean> {
  const id = String(userId || "").trim().toLowerCase();
  if (!/^[0-9a-f-]{36}$/.test(id)) return false;
  if (envAdminIds().has(id)) return true;
  try {
    const { data, error } = await admin.auth.admin.getUserById(id);
    if (error || !data?.user) return false;
    return hasAdminMetadata(data.user);
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sign in required" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anon = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return json({ error: "Server misconfigured" }, 500);

  const userClient = createClient(supabaseUrl, anon, {
    global: { headers: { Authorization: auth } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  const user = userData?.user;
  if (userErr || !user) return json({ error: "Sign in required" }, 401);

  let body: {
    action?: string;
    userId?: string;
    full?: boolean;
    deep?: boolean;
    before?: number | null;
    enrichOnly?: boolean;
    today?: string;
    eventId?: string;
    eventUserId?: string;
  } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const action = body.action || "overview";

  // Any signed-in user may ask "am I admin?" — returns a boolean only (no allowlist leak).
  // MFA is not required here so the UI can still show Admin and prompt to enroll.
  if (action === "session") {
    return json({
      ok: true,
      admin: isAdminUser(user),
      mfaRequired: adminMfaRequired(),
      mfaOk: !adminMfaRequired() || jwtAal(auth) === "aal2",
    });
  }

  if (!isAdminUser(user)) return json({ error: "Forbidden" }, 403);
  const mfa = assertAdminMfa(auth);
  if (!mfa.ok) return json({ error: mfa.error }, 403);

  const admin = createClient(supabaseUrl, serviceKey);
  try {
    if (action === "overview") {
      const data = await handleOverview(admin);
      return json({ ok: true, ...data });
    }
    if (action === "sync_health") {
      const data = await handleSyncHealth(admin);
      return json({ ok: true, ...data });
    }
    if (action === "users") {
      const data = await handleUsers(admin);
      return json({ ok: true, ...data });
    }
    if (action === "audit") {
      const data = await handleAudit(admin);
      return json({ ok: true, ...data });
    }
    if (action === "trigger_strava_sync") {
      const targetUserId = String(body.userId || "").trim().toLowerCase();
      if (!/^[0-9a-f-]{36}$/.test(targetUserId)) {
        return json({ error: "Valid userId required." }, 400);
      }
      const before = Number(body.before);
      const result = await runStravaChunk(
        admin,
        targetUserId,
        body.full === true,
        body.deep === true,
        Number.isFinite(before) && before > 0 ? Math.floor(before) : null,
      );
      await audit(admin, user.id, "trigger_strava_sync", targetUserId, {
        full: body.full === true,
        deep: body.deep === true,
        before: Number.isFinite(before) ? before : null,
        added: result.added,
        updated: result.updated,
        incomplete: result.incomplete,
        rateLimited: result.rateLimited,
      });
      return json({ ok: true, ...result });
    }
    if (action === "trigger_garmin_sync") {
      const targetUserId = String(body.userId || "").trim().toLowerCase();
      if (!/^[0-9a-f-]{36}$/.test(targetUserId)) {
        return json({ error: "Valid userId required." }, 400);
      }
      const result = await runGarminAdminSync(auth, anon, {
        userId: targetUserId,
        full: body.full === true,
        enrichOnly: body.enrichOnly === true,
        today: body.today || "",
      });
      await audit(admin, user.id, "trigger_garmin_sync", targetUserId, {
        full: body.full === true,
        enrichOnly: body.enrichOnly === true,
        added: result.added,
        updated: result.updated,
        splitsAdded: result.splitsAdded,
        remaining: result.remaining,
        incomplete: result.incomplete,
        rateLimited: result.rateLimited,
      });
      return json({ ok: true, ...result });
    }
    if (action === "delete_user") {
      const targetUserId = String(body.userId || "").trim().toLowerCase();
      if (!/^[0-9a-f-]{36}$/.test(targetUserId)) {
        return json({ error: "Valid userId required." }, 400);
      }
      const result = await handleDeleteUser(admin, user.id, targetUserId);
      return json({ ok: true, ...result });
    }
    if (action === "public_events") {
      const data = await handlePublicEvents(admin);
      return json({ ok: true, ...data });
    }
    if (action === "approve_public_event") {
      const eventId = String(body.eventId || "").trim();
      const eventUserId = String(body.eventUserId || body.userId || "").trim().toLowerCase();
      if (!eventId || !/^[0-9a-f-]{36}$/.test(eventUserId)) {
        return json({ error: "eventId and eventUserId required." }, 400);
      }
      const result = await handleApprovePublicEvent(admin, eventUserId, eventId);
      await audit(admin, user.id, "approve_public_event", eventUserId, {
        eventId,
        catalogId: result.catalogId,
        name: result.name,
      });
      return json({ ok: true, ...result });
    }
    if (action === "reject_public_event") {
      const eventId = String(body.eventId || "").trim();
      const eventUserId = String(body.eventUserId || body.userId || "").trim().toLowerCase();
      if (!eventId || !/^[0-9a-f-]{36}$/.test(eventUserId)) {
        return json({ error: "eventId and eventUserId required." }, 400);
      }
      const result = await handleRejectPublicEvent(admin, eventUserId, eventId);
      await audit(admin, user.id, "reject_public_event", eventUserId, {
        eventId,
        name: result.name,
      });
      return json({ ok: true, ...result });
    }
    if (action === "view_as_user") {
      const targetUserId = String(body.userId || "").trim().toLowerCase();
      if (!/^[0-9a-f-]{36}$/.test(targetUserId)) {
        return json({ error: "Valid userId required." }, 400);
      }
      const result = await handleViewAsUser(admin, targetUserId);
      await audit(admin, user.id, "view_as_user", targetUserId, {
        email: result.user?.email || null,
        hasPlan: !!result.plan,
        eventCount: Array.isArray(result.events) ? result.events.length : 0,
        activityCount: Array.isArray(result.activities) ? result.activities.length : 0,
      });
      return json({ ok: true, readOnly: true, ...result });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Admin request failed";
    return json({ error: message }, 500);
  }
});

/** Proxy to garmin-sync admin_sync so Garmin mapping/enrich stays in one place. */
async function runGarminAdminSync(
  authHeader: string,
  anonKey: string,
  opts: { userId: string; full: boolean; enrichOnly: boolean; today: string },
) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  if (!supabaseUrl) throw new Error("Server misconfigured");
  const res = await fetch(`${supabaseUrl}/functions/v1/garmin-sync`, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      apikey: anonKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "admin_sync",
      userId: opts.userId,
      full: opts.full,
      enrichOnly: opts.enrichOnly,
      today: opts.today,
    }),
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) as Record<string, unknown> : {};
  } catch {
    throw new Error(`Garmin admin sync failed (${res.status})`);
  }
  if (!res.ok) {
    throw new Error(String(data.error || `Garmin admin sync failed (${res.status})`));
  }
  if (data.error) throw new Error(String(data.error));
  return {
    userId: opts.userId,
    added: Number(data.added) || 0,
    updated: Number(data.updated) || 0,
    total: Number(data.total) || 0,
    splitsAdded: Number(data.splitsAdded) || 0,
    remaining: Number(data.remaining) || 0,
    incomplete: data.incomplete === true,
    rateLimited: data.rateLimited === true,
    retryAfterSec: data.retryAfterSec != null ? Number(data.retryAfterSec) : null,
    lastSyncStatus: data.lastSyncStatus || null,
  };
}

async function deauthorizeStrava(admin: Sb, userId: string) {
  const { data: conn } = await admin
    .from("strava_connections")
    .select("access_token")
    .eq("user_id", userId)
    .maybeSingle();
  if (!conn?.access_token) return false;
  try {
    await fetch(`${STRAVA_API.replace("/api/v3", "")}/oauth/deauthorize`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: conn.access_token }),
    });
    return true;
  } catch {
    // Continue with local delete even if Strava deauth fails.
    return false;
  }
}

async function handleDeleteUser(admin: Sb, actorId: string, targetUserId: string) {
  if (targetUserId === String(actorId || "").toLowerCase()) {
    throw new Error("You cannot delete your own admin account.");
  }
  if (await isAdminUserId(admin, targetUserId)) {
    throw new Error("Refusing to delete another admin account.");
  }

  const { data: authUser, error: getErr } = await admin.auth.admin.getUserById(targetUserId);
  if (getErr || !authUser?.user) {
    throw new Error(getErr?.message || "User not found.");
  }

  const { data: strava } = await admin
    .from("strava_connections")
    .select("user_id")
    .eq("user_id", targetUserId)
    .maybeSingle();
  const { data: garmin } = await admin
    .from("garmin_connections")
    .select("user_id")
    .eq("user_id", targetUserId)
    .maybeSingle();

  const stravaDeauthorized = strava ? await deauthorizeStrava(admin, targetUserId) : false;

  try {
    await admin.auth.admin.signOut(targetUserId, "global");
  } catch (err) {
    console.warn("admin delete signOut failed", err);
  }

  const { error: delErr } = await admin.auth.admin.deleteUser(targetUserId);
  if (delErr) throw new Error(delErr.message);

  await audit(admin, actorId, "delete_user", targetUserId, {
    email: authUser.user.email || null,
    hadStrava: !!strava,
    hadGarmin: !!garmin,
    stravaDeauthorized,
  });

  return {
    userId: targetUserId,
    email: authUser.user.email || null,
    hadStrava: !!strava,
    hadGarmin: !!garmin,
    stravaDeauthorized,
  };
}

async function audit(
  admin: Sb,
  actorId: string,
  action: string,
  targetUserId: string | null,
  detail: Record<string, unknown>,
) {
  try {
    await admin.from("admin_audit_log").insert({
      actor_id: actorId,
      action,
      target_user_id: targetUserId,
      detail,
    });
  } catch {
    // Table may not exist yet — never fail the request on audit.
  }
}

async function handleOverview(admin: Sb) {
  const since7 = daysAgoIso(7);
  const since30 = daysAgoIso(30);

  const { data: users, error: usersErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (usersErr) throw new Error(usersErr.message);
  const allUsers = users?.users || [];

  const signedIn7 = allUsers.filter((u) => u.last_sign_in_at && u.last_sign_in_at >= since7).length;
  const signedIn30 = allUsers.filter((u) => u.last_sign_in_at && u.last_sign_in_at >= since30).length;
  const created7 = allUsers.filter((u) => u.created_at && u.created_at >= since7).length;

  const [
    { count: planCount },
    { count: stravaCount },
    { count: garminCount },
    { count: stravaErrors },
    { count: garminErrors },
    { count: act7 },
    { count: act30 },
  ] = await Promise.all([
    admin.from("plans").select("*", { count: "exact", head: true }),
    admin.from("strava_connections").select("*", { count: "exact", head: true }),
    admin.from("garmin_connections").select("*", { count: "exact", head: true }),
    admin.from("strava_connections").select("*", { count: "exact", head: true }).not("last_error", "is", null),
    admin.from("garmin_connections").select("*", { count: "exact", head: true }).not("last_error", "is", null),
    admin.from("activities").select("*", { count: "exact", head: true }).gte("started_at", since7.slice(0, 19).replace("T", " ")),
    admin.from("activities").select("*", { count: "exact", head: true }).gte("started_at", since30.slice(0, 19).replace("T", " ")),
  ]);

  const signInsByDay = bucketByDay(
    allUsers
      .filter((u) => u.last_sign_in_at && u.last_sign_in_at >= since30)
      .map((u) => u.last_sign_in_at as string),
    30,
  );

  return {
    totals: {
      users: allUsers.length,
      plans: planCount || 0,
      stravaConnected: stravaCount || 0,
      garminConnected: garminCount || 0,
      stravaErrors: stravaErrors || 0,
      garminErrors: garminErrors || 0,
      signedInLast7d: signedIn7,
      signedInLast30d: signedIn30,
      newUsersLast7d: created7,
      activitiesLast7d: act7 || 0,
      activitiesLast30d: act30 || 0,
    },
    signInsByDay,
  };
}

async function handleSyncHealth(admin: Sb) {
  const { data: strava, error: sErr } = await admin
    .from("strava_connections")
    .select("user_id,athlete_id,last_sync_at,last_sync_status,last_error,updated_at,expires_at")
    .order("updated_at", { ascending: false });
  if (sErr) throw new Error(sErr.message);

  const { data: garmin, error: gErr } = await admin
    .from("garmin_connections")
    .select("user_id,last_sync_at,last_sync_status,last_error,updated_at")
    .order("updated_at", { ascending: false });
  if (gErr) throw new Error(gErr.message);

  const emails = await emailMap(admin, [
    ...(strava || []).map((r) => r.user_id),
    ...(garmin || []).map((r) => r.user_id),
  ]);

  return {
    strava: (strava || []).map((row) => ({
      userId: row.user_id,
      email: emails.get(row.user_id) || null,
      athleteId: row.athlete_id,
      lastSyncAt: row.last_sync_at,
      lastSyncStatus: row.last_sync_status,
      lastError: row.last_error,
      updatedAt: row.updated_at,
      tokenExpired: row.expires_at ? new Date(row.expires_at).getTime() < Date.now() : null,
    })),
    garmin: (garmin || []).map((row) => ({
      userId: row.user_id,
      email: emails.get(row.user_id) || null,
      lastSyncAt: row.last_sync_at,
      lastSyncStatus: row.last_sync_status,
      lastError: row.last_error,
      updatedAt: row.updated_at,
    })),
  };
}

async function handleUsers(admin: Sb) {
  const { data: listed, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw new Error(error.message);
  const users = listed?.users || [];

  const ids = users.map((u) => u.id);
  const { data: profiles } = await admin.from("profiles").select("user_id,username,units,language,updated_at").in("user_id", ids);
  const { data: plans } = await admin.from("plans").select("user_id,sport,event_name,event_date,created_at").in("user_id", ids);
  const { data: strava } = await admin.from("strava_connections").select("user_id,last_error,last_sync_at").in("user_id", ids);
  const { data: garmin } = await admin.from("garmin_connections").select("user_id,last_error,last_sync_at").in("user_id", ids);

  const profileBy = new Map((profiles || []).map((p) => [p.user_id, p]));
  const planBy = new Map((plans || []).map((p) => [p.user_id, p]));
  const stravaBy = new Map((strava || []).map((p) => [p.user_id, p]));
  const garminBy = new Map((garmin || []).map((p) => [p.user_id, p]));

  const counts = await activityCountsByUser(admin, ids);

  const rows = users
    .map((u) => {
      const plan = planBy.get(u.id);
      const s = stravaBy.get(u.id);
      const g = garminBy.get(u.id);
      const profile = profileBy.get(u.id);
      return {
        userId: u.id,
        email: u.email || null,
        createdAt: u.created_at,
        lastSignInAt: u.last_sign_in_at || null,
        username: profile?.username || null,
        language: profile?.language || null,
        hasPlan: !!plan,
        sport: plan?.sport || null,
        eventName: plan?.event_name || null,
        eventDate: plan?.event_date || null,
        stravaConnected: !!s,
        garminConnected: !!g,
        stravaError: s?.last_error || null,
        garminError: g?.last_error || null,
        stravaLastSyncAt: s?.last_sync_at || null,
        garminLastSyncAt: g?.last_sync_at || null,
        activityCount: counts.get(u.id) || 0,
      };
    })
    .sort((a, b) => String(b.lastSignInAt || b.createdAt || "").localeCompare(String(a.lastSignInAt || a.createdAt || "")));

  return { users: rows };
}

async function handleAudit(admin: Sb) {
  const { data, error } = await admin
    .from("admin_audit_log")
    .select("id,actor_id,action,target_user_id,detail,created_at")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    // Migration not applied yet.
    return { entries: [], note: error.message };
  }
  return { entries: data || [] };
}

/** Public agenda submissions awaiting catalog approval (private events excluded). */
async function handlePublicEvents(admin: Sb) {
  const { data, error } = await admin
    .from("events")
    .select("id,user_id,name,date,end_date,km,location,sport,kind,source_id,event_note,created_at,is_public")
    .eq("is_public", true)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);

  const { data: catalog, error: catErr } = await admin
    .from("race_catalog")
    .select("id,name,date,km");
  if (catErr) throw new Error(catErr.message);

  const catalogKeys = new Set(
    (catalog || []).map((row) =>
      `${String(row.name || "").trim().toLowerCase()}|${String(row.date || "").slice(0, 10)}|${Number(row.km).toFixed(1)}`
    ),
  );
  const catalogByKey = new Map(
    (catalog || []).map((row) => [
      `${String(row.name || "").trim().toLowerCase()}|${String(row.date || "").slice(0, 10)}|${Number(row.km).toFixed(1)}`,
      row.id,
    ]),
  );

  const emails = await emailMap(admin, (data || []).map((e) => e.user_id));
  const events = (data || []).map((ev) => {
    const key = `${String(ev.name || "").trim().toLowerCase()}|${String(ev.date || "").slice(0, 10)}|${Number(ev.km || 0).toFixed(1)}`;
    const inCatalog = catalogKeys.has(key) || !!ev.source_id;
    return {
      id: ev.id,
      userId: ev.user_id,
      email: emails.get(ev.user_id) || "",
      name: ev.name,
      date: ev.date,
      endDate: ev.end_date,
      km: ev.km,
      location: ev.location || "",
      sport: ev.sport || "run",
      kind: ev.kind || "race",
      sourceId: ev.source_id || catalogByKey.get(key) || null,
      eventNote: ev.event_note || "",
      createdAt: ev.created_at,
      approved: inCatalog,
    };
  });

  return {
    events,
    pending: events.filter((e) => !e.approved).length,
    approved: events.filter((e) => e.approved).length,
  };
}

async function handleApprovePublicEvent(admin: Sb, eventUserId: string, eventId: string) {
  const { data: ev, error } = await admin
    .from("events")
    .select("*")
    .eq("user_id", eventUserId)
    .eq("id", eventId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!ev) throw new Error("Event not found");
  if (!ev.is_public) throw new Error("Only public events can be approved.");

  const name = String(ev.name || "").trim();
  const date = String(ev.date || "").slice(0, 10);
  const km = Number(ev.km);
  if (!name || !date || !(km > 0)) throw new Error("Event needs name, date, and distance.");

  let catalogId = ev.source_id || null;
  if (!catalogId) {
    const { data: existing } = await admin
      .from("race_catalog")
      .select("id")
      .eq("name", name)
      .eq("date", date)
      .eq("km", km)
      .maybeSingle();
    catalogId = existing?.id || null;
  }
  if (!catalogId) {
    const { data: inserted, error: insErr } = await admin
      .from("race_catalog")
      .insert({ name, date, km })
      .select("id")
      .single();
    if (insErr) throw new Error(insErr.message);
    catalogId = inserted.id;
  }

  // Link matching public rows to the catalog entry.
  await admin
    .from("events")
    .update({ source_id: catalogId, is_public: true })
    .eq("is_public", true)
    .eq("name", name)
    .eq("date", date)
    .eq("km", km)
    .is("source_id", null);

  return { catalogId, name, date, km };
}

async function handleRejectPublicEvent(admin: Sb, eventUserId: string, eventId: string) {
  const { data: ev, error } = await admin
    .from("events")
    .select("id,name,is_public")
    .eq("user_id", eventUserId)
    .eq("id", eventId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!ev) throw new Error("Event not found");
  const { error: updErr } = await admin
    .from("events")
    .update({ is_public: false })
    .eq("user_id", eventUserId)
    .eq("id", eventId);
  if (updErr) throw new Error(updErr.message);
  return { name: ev.name };
}

/**
 * Read-only snapshot for admin "view as user".
 * Service role only after allowlist — never returns OAuth tokens / API keys.
 * Does not mint a session for the target user (no real impersonation).
 */
async function handleViewAsUser(admin: Sb, targetUserId: string) {
  const { data: authUser, error: getErr } = await admin.auth.admin.getUserById(targetUserId);
  if (getErr || !authUser?.user) {
    throw new Error(getErr?.message || "User not found.");
  }

  const [
    { data: profile, error: profileErr },
    { data: plans, error: plansErr },
    { data: events, error: eventsErr },
    { data: busy, error: busyErr },
    { data: changes, error: changesErr },
    { data: activities, error: actsErr },
    { data: weekFeedback, error: wfErr },
    { data: activityFeedback, error: afErr },
    { data: wellnessDays, error: wellnessErr },
    { data: trainingMetrics, error: metricsErr },
  ] = await Promise.all([
    admin.from("profiles")
      .select("user_id,username,units,language,updated_at")
      .eq("user_id", targetUserId)
      .maybeSingle(),
    admin.from("plans")
      .select("*")
      .eq("user_id", targetUserId)
      .eq("active", true)
      .order("created_at", { ascending: false })
      .limit(1),
    admin.from("events")
      .select("*")
      .eq("user_id", targetUserId)
      .order("date", { ascending: true }),
    admin.from("busy_days")
      .select("date,reason,session")
      .eq("user_id", targetUserId),
    admin.from("changes")
      .select("*")
      .eq("user_id", targetUserId)
      .order("created_at", { ascending: false })
      .limit(50),
    admin.from("activities")
      .select("activity_type,started_at,title,distance,duration,avg_hr,max_hr,avg_pace,raw")
      .eq("user_id", targetUserId)
      .order("started_at", { ascending: false })
      .limit(400),
    admin.from("week_feedback")
      .select("week,text")
      .eq("user_id", targetUserId),
    admin.from("activity_feedback")
      .select("started_at,text")
      .eq("user_id", targetUserId),
    admin.from("wellness_days")
      .select("*")
      .eq("user_id", targetUserId)
      .order("day", { ascending: false }),
    admin.from("training_metrics")
      .select("*")
      .eq("user_id", targetUserId)
      .maybeSingle(),
  ]);

  if (profileErr) throw new Error(profileErr.message);
  if (plansErr) throw new Error(plansErr.message);
  if (eventsErr) throw new Error(eventsErr.message);
  if (busyErr) throw new Error(busyErr.message);
  if (changesErr) throw new Error(changesErr.message);
  if (actsErr) throw new Error(actsErr.message);
  if (wfErr) throw new Error(wfErr.message);
  if (afErr) throw new Error(afErr.message);
  if (wellnessErr) throw new Error(wellnessErr.message);
  if (metricsErr) throw new Error(metricsErr.message);

  const plan = Array.isArray(plans) && plans.length ? plans[0] : null;

  return {
    user: {
      userId: targetUserId,
      email: authUser.user.email || null,
      createdAt: authUser.user.created_at || null,
      lastSignInAt: authUser.user.last_sign_in_at || null,
      username: profile?.username || null,
      language: profile?.language || null,
      units: profile?.units || null,
    },
    profile: profile || null,
    plan,
    events: events || [],
    busyDays: busy || [],
    changes: changes || [],
    activities: activities || [],
    weekFeedback: weekFeedback || [],
    activityFeedback: activityFeedback || [],
    wellnessDays: wellnessDays || [],
    trainingMetrics: trainingMetrics || null,
  };
}

async function emailMap(admin: Sb, userIds: string[]) {
  const map = new Map<string, string>();
  const unique = [...new Set(userIds.filter(Boolean))];
  for (const id of unique) {
    try {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (!error && data?.user?.email) map.set(id, data.user.email);
    } catch {
      /* skip */
    }
  }
  return map;
}

async function activityCountsByUser(admin: Sb, userIds: string[]) {
  const map = new Map<string, number>();
  for (const id of userIds) map.set(id, 0);
  // Paginate id-only rows — cheap and avoids N round-trips.
  let from = 0;
  const page = 1000;
  while (true) {
    const { data, error } = await admin
      .from("activities")
      .select("user_id")
      .in("user_id", userIds)
      .range(from, from + page - 1);
    if (error) throw new Error(error.message);
    const rows = data || [];
    for (const row of rows) {
      const id = String(row.user_id);
      map.set(id, (map.get(id) || 0) + 1);
    }
    if (rows.length < page) break;
    from += page;
  }
  return map;
}

function daysAgoIso(days: number) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString();
}

function bucketByDay(isoDates: string[], days: number) {
  const out: { day: string; count: number }[] = [];
  const counts = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    counts.set(key, 0);
  }
  for (const iso of isoDates) {
    const key = String(iso).slice(0, 10);
    if (counts.has(key)) counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const [day, count] of counts) out.push({ day, count });
  return out;
}

class RateLimitError extends Error {
  retryAfterSec: number;
  constructor(step: string, retryAfterSec = DEFAULT_RETRY_AFTER_SEC) {
    super(`Strava rate limit during ${step}`);
    this.name = "RateLimitError";
    this.retryAfterSec = retryAfterSec;
  }
}

async function runStravaChunk(
  admin: Sb,
  userId: string,
  full: boolean,
  deep: boolean,
  before: number | null,
) {
  const { data: conn, error } = await admin
    .from("strava_connections")
    .select("access_token,refresh_token,expires_at,last_sync_at,scope")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!conn) throw new Error("User has no Strava connection.");

  const access = await ensureAccessToken(admin, userId, conn);
  const after = full ? null : syncAfterEpoch(deep ? null : conn.last_sync_at);

  let rateLimited = false;
  let retryAfterSec = DEFAULT_RETRY_AFTER_SEC;
  let summaries: Record<string, unknown>[] = [];
  let listHitCap = false;
  let nextBefore: number | null = null;

  try {
    const listed = await listActivities(access, after, before);
    summaries = listed.activities;
    listHitCap = listed.hitPageCap;
    nextBefore = listed.nextBefore;
    if (listed.rateLimited) {
      rateLimited = true;
      retryAfterSec = listed.retryAfterSec;
    }
  } catch (err) {
    if (!(err instanceof RateLimitError)) throw err;
    rateLimited = true;
    retryAfterSec = err.retryAfterSec;
  }

  const { data: existingRows, error: idxErr } = await admin
    .from("activities")
    .select("activity_type,started_at")
    .eq("user_id", userId);
  if (idxErr) throw new Error(idxErr.message);
  const exact = new Set((existingRows || []).map((r) => `${r.activity_type}|${formatStarted(r.started_at)}`));

  let added = 0;
  let updated = 0;
  let total = 0;
  let detailed = 0;
  let detailBudget = DETAIL_BUDGET;

  for (const summary of summaries) {
    const row = await mapRow(admin, userId, summary, null);
    if (!row) continue;
    total += 1;
    const key = `${row.activity_type}|${row.started_at}`;
    const isNew = !exact.has(key);
    let detail: Record<string, unknown> | null = null;
    if (!rateLimited && isNew && detailBudget > 0) {
      const id = Number(summary.id);
      if (Number.isFinite(id)) {
        try {
          detail = await getActivity(access, id);
          detailBudget -= 1;
          detailed += 1;
        } catch (err) {
          if (err instanceof RateLimitError) {
            rateLimited = true;
            retryAfterSec = err.retryAfterSec;
          }
        }
      }
    }
    const finalRow = (await mapRow(admin, userId, summary, detail)) || row;
    const { error: upErr } = await admin.from("activities").upsert(finalRow, {
      onConflict: "user_id,activity_type,started_at",
    });
    if (upErr) throw new Error(upErr.message);
    exact.add(key);
    if (isNew) added += 1;
    else updated += 1;
  }

  if (listHitCap) nextBefore = nextBefore || oldestEpoch(summaries);
  else if (rateLimited) nextBefore = null;
  const incomplete = rateLimited || listHitCap;

  const now = new Date().toISOString();
  const status = `Admin sync: ${added} added, ${updated} updated (${total} total${detailed ? `, ${detailed} detailed` : ""}).${
    incomplete
      ? (rateLimited ? ` Partial — rate limit ~${retryAfterSec}s.` : " Partial — more history left.")
      : ""
  }`;

  await admin.from("strava_connections").update({
    ...(incomplete ? {} : { last_sync_at: now }),
    last_sync_status: status,
    last_error: rateLimited ? `rate_limited:${retryAfterSec}` : null,
    updated_at: now,
  }).eq("user_id", userId);

  return {
    userId,
    added,
    updated,
    total,
    detailed,
    incomplete,
    rateLimited,
    retryAfterSec: rateLimited ? retryAfterSec : null,
    nextBefore: incomplete ? nextBefore : null,
    lastSyncStatus: status,
  };
}

function syncAfterEpoch(lastSyncAt: string | null): number {
  if (lastSyncAt) {
    const d = new Date(lastSyncAt);
    d.setUTCDate(d.getUTCDate() - 3);
    return Math.floor(d.getTime() / 1000);
  }
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 365);
  return Math.floor(d.getTime() / 1000);
}

async function ensureAccessToken(
  admin: Sb,
  userId: string,
  conn: { access_token: string; refresh_token: string; expires_at: string },
) {
  if (new Date(conn.expires_at).getTime() - Date.now() > 60_000) return conn.access_token;
  const clientId = Deno.env.get("STRAVA_CLIENT_ID") || "";
  const clientSecret = Deno.env.get("STRAVA_CLIENT_SECRET") || "";
  if (!clientId || !clientSecret) throw new Error("Strava credentials missing on server.");
  const res = await fetch(STRAVA_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
      refresh_token: conn.refresh_token,
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Strava refresh failed (${res.status})`);
  const token = JSON.parse(text) as { access_token: string; refresh_token?: string; expires_at: number };
  await admin.from("strava_connections").update({
    access_token: token.access_token,
    refresh_token: token.refresh_token || conn.refresh_token,
    expires_at: new Date(token.expires_at * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("user_id", userId);
  return token.access_token;
}

async function listActivities(accessToken: string, after: number | null, before: number | null) {
  const out: Record<string, unknown>[] = [];
  let page = 1;
  let hitPageCap = false;
  let rateLimited = false;
  let retryAfterSec = DEFAULT_RETRY_AFTER_SEC;
  while (page <= MAX_LIST_PAGES) {
    const url = new URL(`${STRAVA_API}/athlete/activities`);
    url.searchParams.set("page", String(page));
    url.searchParams.set("per_page", String(PAGE_SIZE));
    if (after != null) url.searchParams.set("after", String(after));
    if (before != null) url.searchParams.set("before", String(before));
    let res: Response;
    try {
      res = await stravaFetch(url, accessToken, "activities");
    } catch (err) {
      if (err instanceof RateLimitError) {
        if (!out.length) throw err;
        rateLimited = true;
        retryAfterSec = err.retryAfterSec;
        hitPageCap = true;
        break;
      }
      throw err;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`activities failed (${res.status})`);
    const batch = JSON.parse(text) as Record<string, unknown>[];
    if (!Array.isArray(batch) || !batch.length) break;
    out.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    if (page >= MAX_LIST_PAGES) {
      hitPageCap = true;
      break;
    }
    page += 1;
  }
  return {
    activities: out,
    hitPageCap,
    nextBefore: hitPageCap ? oldestEpoch(out) : null,
    rateLimited,
    retryAfterSec,
  };
}

async function getActivity(accessToken: string, id: number) {
  const res = await stravaFetch(`${STRAVA_API}/activities/${id}`, accessToken, "activity");
  const text = await res.text();
  if (!res.ok) throw new Error(`activity failed (${res.status})`);
  return JSON.parse(text) as Record<string, unknown>;
}

async function stravaFetch(url: string | URL, accessToken: string, step: string) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (res.status === 429) {
    await res.text();
    throw new RateLimitError(step, DEFAULT_RETRY_AFTER_SEC);
  }
  return res;
}

function oldestEpoch(summaries: Record<string, unknown>[]) {
  let oldest: number | null = null;
  for (const s of summaries) {
    const raw = s.start_date || s.start_date_local;
    const ms = Date.parse(String(raw || ""));
    if (!Number.isFinite(ms)) continue;
    const ep = Math.floor(ms / 1000);
    if (oldest == null || ep < oldest) oldest = ep;
  }
  return oldest;
}

function formatStarted(value: unknown) {
  if (!value) return "";
  return String(value).replace("T", " ").replace(/Z$/, "").slice(0, 19);
}

function formatDuration(seconds: unknown) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s < 0) return null;
  const total = Math.round(s);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function formatPace(secPerUnit: number | null) {
  if (secPerUnit == null || !Number.isFinite(secPerUnit) || secPerUnit <= 0 || secPerUnit > 7200) return null;
  const total = Math.round(secPerUnit);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

async function mapRow(
  sb: ReturnType<typeof createClient>,
  userId: string,
  summary: Record<string, unknown>,
  detail: Record<string, unknown> | null,
) {
  const src = detail || summary;
  const typeKey = String(src.sport_type || src.type || summary.sport_type || summary.type || "");
  const resolved = await resolveActivityType(sb, "strava", typeKey);
  const cat = resolved.family;
  const started = formatStarted(src.start_date_local || summary.start_date_local || src.start_date || summary.start_date);
  if (!started) return null;
  const meters = Number(src.distance ?? summary.distance);
  let distance: number | null = null;
  if (Number.isFinite(meters)) distance = cat === "swim" ? meters : meters / 1000;
  const movingSec = Number(src.moving_time ?? summary.moving_time);
  const elapsedSec = Number(src.elapsed_time ?? summary.elapsed_time);
  const duration = formatDuration(Number.isFinite(movingSec) && movingSec > 0 ? movingSec : elapsedSec);
  const avgHr = Number(src.average_heartrate ?? summary.average_heartrate);
  const maxHr = Number(src.max_heartrate ?? summary.max_heartrate);
  const avgSpeed = Number(src.average_speed ?? summary.average_speed);
  let avgPace: string | null = null;
  if (Number.isFinite(avgSpeed) && avgSpeed > 0) {
    if (cat === "run" || cat === "walk") avgPace = formatPace(1000 / avgSpeed);
    else if (cat === "swim") avgPace = formatPace(100 / avgSpeed);
    else if (cat === "bike" || cat === "ebike" || cat === "water" || cat === "ski") {
      avgPace = (avgSpeed * 3.6).toFixed(1);
    }
  }
  const activityType = resolved.slug;
  const title = String(src.name || summary.name || resolved.name);
  const id = Number(src.id ?? summary.id);
  return {
    user_id: userId,
    activity_type: activityType,
    started_at: started,
    title: title && title !== "--" ? title : null,
    distance: distance != null && Number.isFinite(distance) ? distance : null,
    duration: duration || null,
    avg_hr: Number.isFinite(avgHr) ? Math.round(avgHr) : null,
    max_hr: Number.isFinite(maxHr) ? Math.round(maxHr) : null,
    avg_pace: avgPace || null,
    raw: {
      "Activity Type": resolved.name,
      Date: started,
      Title: title,
      Distance: distance == null ? "" : String(cat === "swim" ? Math.round(distance) : Number(distance.toFixed(2))),
      Time: duration || "--",
      "Avg HR": Number.isFinite(avgHr) ? String(Math.round(avgHr)) : "--",
      "Max HR": Number.isFinite(maxHr) ? String(Math.round(maxHr)) : "--",
      "Avg Pace": avgPace || "--",
      Source: "strava-api",
      stravaActivityId: Number.isFinite(id) ? id : null,
      stravaTypeKey: typeKey,
      typeSlug: resolved.slug,
      typeFamily: resolved.family,
    },
  };
}

/** Inlined activity-type resolver (deploy tooling only ships index.ts). */

// deno-lint-ignore no-explicit-any
type ActivityTypeSb = any;

type ActivityFamily =
  | "run"
  | "swim"
  | "bike"
  | "ebike"
  | "walk"
  | "ski"
  | "strength"
  | "water"
  | "other";

type ActivityMetrics = "distance_pace" | "distance_speed" | "swim" | "duration";

type ActivityProvider = "strava" | "garmin" | "manual" | "legacy";

type ActivityTypeRow = {
  slug: string;
  name: string;
  family: ActivityFamily;
  metrics: ActivityMetrics;
  user_id?: string | null;
};

type ResolvedActivityType = ActivityTypeRow & {
  providerKey: string;
  created: boolean;
};

const FAMILIES: ActivityFamily[] = [
  "run", "swim", "bike", "ebike", "walk", "ski", "strength", "water", "other",
];

/** Compact key: lowercase, no spaces/underscores/hyphens (Strava TrailRun → trailrun). */
function compactProviderKey(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1$2")
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

/** Spaced key: lowercase words (TrailRun / trail_running → trail run). */
function spacedProviderKey(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Slug form: trail_run */
function slugifyTypeKey(raw: string): string {
  const spaced = spacedProviderKey(raw);
  const slug = spaced
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return slug || "other";
}

function titleCaseName(raw: string): string {
  const spaced = spacedProviderKey(raw) || "other";
  return spaced.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Heuristic family when no alias exists yet. */
function inferFamily(raw: string): ActivityFamily {
  const t = spacedProviderKey(raw);
  const compact = compactProviderKey(raw);
  if (!t && !compact) return "other";
  if (/e\s*bike|ebike|electric.*bike|ebiking/.test(t) || /ebike/.test(compact)) return "ebike";
  if (/\brun|trail|treadmill|track\b/.test(t) || /run|trail|treadmill|track/.test(compact)) return "run";
  if (/\bswim|lap swimming|open water\b/.test(t) || /swim/.test(compact)) return "swim";
  if (/\bcycl|bike|ride|gravel|virtual ride\b/.test(t) || /cycl|bike|ride|gravel/.test(compact)) return "bike";
  if (/\bski|snowboard|piste\b/.test(t) || /ski|snowboard/.test(compact)) return "ski";
  if (/\bwalk|hik\b/.test(t) || /walk|hik/.test(compact)) return "walk";
  if (/\bstrength|weight|crossfit\b/.test(t) || /strength|weighttraining|crossfit/.test(compact)) {
    return "strength";
  }
  if (/\bkayak|row|canoe|paddle|surf|sail\b/.test(t) || /kayak|row|canoe|paddle|surf|sail/.test(compact)) {
    return "water";
  }
  return "other";
}

function metricsForFamily(family: ActivityFamily): ActivityMetrics {
  if (family === "swim") return "swim";
  if (family === "bike" || family === "ebike" || family === "water") return "distance_speed";
  if (family === "run" || family === "walk" || family === "ski") return "distance_pace";
  return "duration";
}

function defaultSlugForFamily(family: ActivityFamily): string {
  if (family === "bike") return "ride";
  if (family === "swim") return "swim";
  if (family === "run") return "run";
  if (family === "walk") return "walk";
  if (family === "ski") return "alpine_ski";
  if (family === "ebike") return "ebike";
  if (family === "strength") return "strength";
  if (family === "water") return "kayaking";
  return "other";
}

function asTypeRow(data: Record<string, unknown> | null | undefined): ActivityTypeRow | null {
  if (!data) return null;
  const slug = String(data.slug || "");
  const name = String(data.name || "");
  const family = String(data.family || "other") as ActivityFamily;
  const metrics = String(data.metrics || "duration") as ActivityMetrics;
  if (!slug || !name) return null;
  if (!FAMILIES.includes(family)) return null;
  return {
    slug,
    name,
    family,
    metrics,
    user_id: data.user_id == null ? null : String(data.user_id),
  };
}

function candidateKeys(raw: string): string[] {
  const spaced = spacedProviderKey(raw);
  const compact = compactProviderKey(raw);
  const underscored = spaced.replace(/\s+/g, "_");
  const slug = slugifyTypeKey(raw);
  return [...new Set([spaced, compact, underscored, slug, raw.trim().toLowerCase()].filter(Boolean))];
}

async function lookupTypeBySlug(sb: ActivityTypeSb, slug: string): Promise<ActivityTypeRow | null> {
  if (!slug) return null;
  const { data, error } = await sb
    .from("activity_types")
    .select("slug,name,family,metrics,user_id")
    .eq("slug", slug)
    .maybeSingle();
  if (error) return null;
  return asTypeRow(data);
}

async function lookupAlias(
  sb: ActivityTypeSb,
  provider: ActivityProvider,
  keys: string[],
): Promise<ActivityTypeRow | null> {
  for (const key of keys) {
    if (!key) continue;
    const { data, error } = await sb
      .from("activity_type_aliases")
      .select("type_slug")
      .eq("provider", provider)
      .eq("provider_key", key)
      .maybeSingle();
    if (error || !data?.type_slug) continue;
    const type = await lookupTypeBySlug(sb, String(data.type_slug));
    if (type) return type;
  }
  return null;
}

async function ensureAlias(
  sb: ActivityTypeSb,
  provider: ActivityProvider,
  providerKey: string,
  typeSlug: string,
): Promise<void> {
  if (!providerKey || !typeSlug) return;
  await sb.from("activity_type_aliases").upsert(
    { provider, provider_key: providerKey, type_slug: typeSlug },
    { onConflict: "provider,provider_key", ignoreDuplicates: true },
  );
}

async function createType(
  sb: ActivityTypeSb,
  draft: { slug: string; name: string; family: ActivityFamily; metrics: ActivityMetrics },
): Promise<ActivityTypeRow> {
  const existing = await lookupTypeBySlug(sb, draft.slug);
  if (existing) return existing;

  const { error } = await sb.from("activity_types").insert({
    slug: draft.slug,
    name: draft.name,
    family: draft.family,
    metrics: draft.metrics,
    user_id: null,
  });
  if (error) {
    const again = await lookupTypeBySlug(sb, draft.slug);
    if (again) return again;
    const other = await lookupTypeBySlug(sb, "other");
    if (other) return other;
    return { slug: "other", name: "Other", family: "other", metrics: "duration", user_id: null };
  }
  const created = await lookupTypeBySlug(sb, draft.slug);
  if (created) return created;
  const other = await lookupTypeBySlug(sb, "other");
  return other || { slug: "other", name: "Other", family: "other", metrics: "duration", user_id: null };
}

/**
 * Resolve a provider sport key to a canonical activity type.
 * Creates a system type + alias when unknown so sync never drops the activity.
 */
async function resolveActivityType(
  sb: ActivityTypeSb,
  provider: ActivityProvider,
  rawKey: string,
  fallbackName = "",
): Promise<ResolvedActivityType> {
  const raw = String(rawKey || fallbackName || "").trim();
  const keys = candidateKeys(raw);
  if (fallbackName) {
    for (const k of candidateKeys(fallbackName)) {
      if (!keys.includes(k)) keys.push(k);
    }
  }

  let type = await lookupAlias(sb, provider, keys);
  if (!type) type = await lookupAlias(sb, "legacy", keys);
  if (!type) {
    for (const k of keys) {
      type = await lookupTypeBySlug(sb, slugifyTypeKey(k));
      if (type) break;
    }
  }

  let created = false;
  if (!type) {
    const family = inferFamily(raw || fallbackName);
    const slugBase = slugifyTypeKey(raw || fallbackName || family);
    const slug = (!slugBase || slugBase === family || FAMILIES.includes(slugBase as ActivityFamily))
      ? defaultSlugForFamily(family)
      : slugBase;
    const name = titleCaseName(raw || fallbackName || slug);
    type = await createType(sb, {
      slug,
      name,
      family,
      metrics: metricsForFamily(family),
    });
    created = true;
  }

  const primaryKey = provider === "strava"
    ? (compactProviderKey(raw) || spacedProviderKey(raw))
    : provider === "garmin"
    ? (spacedProviderKey(raw).replace(/\s+/g, "_") || slugifyTypeKey(raw))
    : (spacedProviderKey(raw) || compactProviderKey(raw));

  if (primaryKey) await ensureAlias(sb, provider, primaryKey, type.slug);
  for (const k of keys.slice(0, 4)) {
    await ensureAlias(sb, "legacy", k, type.slug);
  }

  return { ...type, providerKey: primaryKey || type.slug, created };
}

/** Family from a stored activity_type slug (sync twin matching). */
async function familyForStoredType(sb: ActivityTypeSb, activityType: string): Promise<ActivityFamily> {
  const type = await lookupTypeBySlug(sb, String(activityType || ""));
  if (type) return type.family;
  return inferFamily(String(activityType || ""));
}

/** Local family inference (no DB). Never returns null. */
function categorizeLocal(type: string): ActivityFamily {
  return inferFamily(type);
}
