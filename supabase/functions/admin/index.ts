import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { resolveActivityType } from "./activity-types.ts";

/**
 * Admin dashboard API.
 * Security:
 * - JWT required (gateway verify_jwt + getUser)
 * - Hard allowlist of admin user ids (env ADMIN_USER_IDS + hardcoded)
 * - Service role only after allowlist passes
 * - Never returns OAuth tokens / API keys
 * - Mutating actions written to admin_audit_log
 *
 * Actions include overview/sync_health/users/audit, Strava/Garmin sync triggers,
 * and delete_user (Strava deauth + auth.admin.deleteUser; app rows cascade).
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Hardcoded owners — env can add more, never remove these. */
const HARD_ADMIN_IDS = new Set([
  "d2ca7333-0d4f-4afe-92af-41d40e6158ac",
]);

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

function adminIds(): Set<string> {
  const out = new Set(HARD_ADMIN_IDS);
  const extra = Deno.env.get("ADMIN_USER_IDS") || "";
  for (const part of extra.split(",")) {
    const id = part.trim().toLowerCase();
    if (/^[0-9a-f-]{36}$/.test(id)) out.add(id);
  }
  return out;
}

function isAdmin(userId: string) {
  return adminIds().has(String(userId || "").toLowerCase());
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
  } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const action = body.action || "overview";

  // Any signed-in user may ask "am I admin?" — returns a boolean only (no allowlist leak).
  if (action === "session") {
    return json({ ok: true, admin: isAdmin(user.id) });
  }

  if (!isAdmin(user.id)) return json({ error: "Forbidden" }, 403);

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
  if (isAdmin(targetUserId)) {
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
