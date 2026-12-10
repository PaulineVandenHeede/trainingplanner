import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
/**
 * Strava push subscription endpoint (no JWT — Strava calls this directly).
 *
 * After deploy, create the subscription once:
 *   curl -X POST https://www.strava.com/api/v3/push_subscriptions \
 *     -F client_id=$STRAVA_CLIENT_ID \
 *     -F client_secret=$STRAVA_CLIENT_SECRET \
 *     -F callback_url=https://YOUR_PROJECT.supabase.co/functions/v1/strava-webhook \
 *     -F verify_token=$STRAVA_WEBHOOK_VERIFY_TOKEN
 */

const STRAVA_API = "https://www.strava.com/api/v3";
const STRAVA_TOKEN = "https://www.strava.com/oauth/token";

type Sb = ReturnType<typeof createClient>;

Deno.serve(async (req) => {
  const url = new URL(req.url);

  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    const expected = Deno.env.get("STRAVA_WEBHOOK_VERIFY_TOKEN") || "temp-strava-webhook-verify";
    if (mode === "subscribe" && expected && token === expected && challenge) {
      return new Response(JSON.stringify({ "hub.challenge": challenge }), {
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Forbidden", { status: 403 });
  }

  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  // Acknowledge quickly; process async best-effort in the same isolate.
  let event: Record<string, unknown> = {};
  try {
    event = await req.json();
  } catch {
    return new Response("ok", { status: 200 });
  }

  try {
    await handleEvent(event);
  } catch (err) {
    console.error("strava-webhook", err instanceof Error ? err.message : err);
  }
  return new Response("ok", { status: 200 });
});

async function handleEvent(event: Record<string, unknown>) {
  const objectType = String(event.object_type || "");
  const aspect = String(event.aspect_type || "");
  const objectId = Number(event.object_id);
  const ownerId = Number(event.owner_id);

  if (objectType === "athlete" && aspect === "update") {
    const updates = (event.updates || {}) as Record<string, unknown>;
    if (updates.authorized === "false" || updates.authorized === false) {
      const admin = adminClient();
      if (Number.isFinite(ownerId)) {
        const { data: conn } = await admin
          .from("strava_connections")
          .select("user_id")
          .eq("athlete_id", ownerId)
          .maybeSingle();
        if (conn?.user_id) await deleteStravaActivities(admin, conn.user_id);
        await admin.from("strava_connections").delete().eq("athlete_id", ownerId);
      }
    }
    return;
  }

  if (objectType !== "activity" || !Number.isFinite(objectId) || !Number.isFinite(ownerId)) return;

  const admin = adminClient();
  const { data: conn } = await admin
    .from("strava_connections")
    .select("user_id,access_token,refresh_token,expires_at")
    .eq("athlete_id", ownerId)
    .maybeSingle();
  if (!conn) return;

  if (aspect === "delete") {
    await deleteByStravaId(admin, conn.user_id, objectId);
    return;
  }

  if (aspect !== "create" && aspect !== "update") return;

  const access = await ensureAccessToken(admin, conn);
  const detail = await getActivity(access, objectId);
  const row = await mapStravaToRow(admin, conn.user_id, detail, detail);
  if (!row) return;

  const twin = await findGarminTwin(admin, conn.user_id, row);
  if (twin) {
    const stravaId = Number(detail.id);
    if (Number.isFinite(stravaId)) {
      const nextRaw: Record<string, unknown> = { ...twin.raw, stravaActivityId: stravaId };
      const twinSplits = twin.raw.splits;
      const hasTwinSplits = Array.isArray(twinSplits) && twinSplits.length >= 3;
      const incoming = Array.isArray(row.raw.splits) ? row.raw.splits : [];
      if (!hasTwinSplits && incoming.length >= 3) nextRaw.splits = incoming;
      await admin.from("activities").update({ raw: nextRaw })
        .eq("user_id", conn.user_id)
        .eq("activity_type", twin.activity_type)
        .eq("started_at", twin.started_at);
    }
    await assignStravaGearIfNeeded(admin, access, conn.user_id, twin.started_at, twin.activity_type, detail);
    return;
  }

  const { error } = await admin.from("activities").upsert(row, {
    onConflict: "user_id,activity_type,started_at",
  });
  if (error) throw new Error(error.message);
  await assignStravaGearIfNeeded(admin, access, conn.user_id, row.started_at, row.activity_type, detail);
}

function adminClient() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  return createClient(supabaseUrl, serviceKey);
}

async function ensureAccessToken(
  admin: Sb,
  conn: { user_id: string; access_token: string; refresh_token: string; expires_at: string },
) {
  const expiresAt = new Date(conn.expires_at).getTime();
  if (expiresAt - Date.now() > 60_000) return conn.access_token;

  const clientId = Deno.env.get("STRAVA_CLIENT_ID") || "";
  const clientSecret = Deno.env.get("STRAVA_CLIENT_SECRET") || "";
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
  if (!res.ok) throw new Error(`refresh failed ${res.status}`);
  const token = await res.json();
  await admin.from("strava_connections").update({
    access_token: token.access_token,
    refresh_token: token.refresh_token || conn.refresh_token,
    expires_at: new Date(token.expires_at * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("user_id", conn.user_id);
  return token.access_token as string;
}

async function getActivity(accessToken: string, id: number) {
  const res = await fetch(`${STRAVA_API}/activities/${id}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`activity ${res.status}`);
  return await res.json() as Record<string, unknown>;
}

async function deleteStravaActivities(admin: Sb, userId: string) {
  const { data, error } = await admin
    .from("activities")
    .select("started_at")
    .eq("user_id", userId)
    .eq("raw->>Source", "strava-api");
  if (error) throw new Error(error.message);
  const started = [...new Set((data || []).map((row) => row.started_at).filter(Boolean))];
  for (const startedAt of started) {
    const { error: gearErr } = await admin.from("activity_gear").delete().eq("user_id", userId).eq("activity", startedAt);
    if (gearErr) throw new Error(gearErr.message);
    const { error: noteErr } = await admin.from("activity_feedback").delete().eq("user_id", userId).eq("started_at", startedAt);
    if (noteErr) throw new Error(noteErr.message);
  }
  const { error: delErr } = await admin
    .from("activities")
    .delete()
    .eq("user_id", userId)
    .eq("raw->>Source", "strava-api");
  if (delErr) throw new Error(delErr.message);
}

async function deleteByStravaId(admin: Sb, userId: string, stravaId: number) {
  const { data } = await admin
    .from("activities")
    .select("activity_type,started_at,raw")
    .eq("user_id", userId);
  for (const row of data || []) {
    const raw = row.raw && typeof row.raw === "object" ? row.raw as Record<string, unknown> : {};
    if (Number(raw.stravaActivityId) === stravaId) {
      await admin.from("activity_gear").delete().eq("user_id", userId).eq("activity", row.started_at);
      await admin.from("activity_feedback").delete().eq("user_id", userId).eq("started_at", row.started_at);
      await admin.from("activities")
        .delete()
        .eq("user_id", userId)
        .eq("activity_type", row.activity_type)
        .eq("started_at", row.started_at);
    }
  }
}

async function findGarminTwin(
  admin: Sb,
  userId: string,
  row: { activity_type: string; started_at: string; distance: number | null },
) {
  const cat = categorizeLocal(row.activity_type);
  const { data, error } = await admin
    .from("activities")
    .select("activity_type,started_at,distance,raw")
    .eq("user_id", userId)
    .eq("raw->>Source", "garmin-api");
  if (error) throw new Error(error.message);
  const want = Date.parse(String(row.started_at).replace(" ", "T"));
  if (!Number.isFinite(want)) return null;
  let best: { activity_type: string; started_at: string; raw: Record<string, unknown> } | null = null;
  let bestDelta = Infinity;
  for (const item of data || []) {
    if (categorizeLocal(String(item.activity_type || "")) !== cat) continue;
    const started = formatStarted(item.started_at);
    const got = Date.parse(started.replace(" ", "T"));
    if (!Number.isFinite(got)) continue;
    const delta = Math.abs(got - want);
    if (delta > 120_000) continue;
    const dist = item.distance == null ? null : Number(item.distance);
    if (row.distance != null && dist != null && Number.isFinite(dist) && dist > 0 && row.distance > 0) {
      const gap = Math.abs(dist - row.distance);
      if (gap > 0.25 && gap / Math.max(dist, row.distance) > 0.05) continue;
    }
    if (delta < bestDelta) {
      bestDelta = delta;
      best = {
        activity_type: String(item.activity_type),
        started_at: started,
        raw: item.raw && typeof item.raw === "object" ? item.raw as Record<string, unknown> : {},
      };
    }
  }
  return best;
}

async function assignStravaGearIfNeeded(
  admin: Sb,
  accessToken: string,
  userId: string,
  startedAt: string,
  activityType: string,
  detail: Record<string, unknown>,
) {
  const gearId = String(detail.gear_id || "").trim();
  if (!gearId || gearId === "none") return;
  const { data: existing } = await admin
    .from("activity_gear")
    .select("activity")
    .eq("user_id", userId)
    .eq("activity", startedAt)
    .maybeSingle();
  if (existing) return;

  const type = gearId.startsWith("b") ? "bike" : "shoes";
  const cat = categorizeLocal(activityType);
  if (type === "shoes" && cat !== "run" && cat !== "walk") return;
  if (type === "bike" && cat !== "bike" && cat !== "ebike") return;

  let name = gearId.startsWith("b") ? "Bike" : "Shoes";
  let retired = false;
  try {
    const res = await fetch(`${STRAVA_API}/gear/${encodeURIComponent(gearId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.ok) {
      const gear = await res.json() as Record<string, unknown>;
      name = String(gear.name || name).slice(0, 80);
      retired = !!gear.retired;
    }
  } catch {
    // Keep fallback name.
  }

  let localId = gearId.slice(0, 40);
  const { data: byUuid } = await admin
    .from("gear")
    .select("id")
    .eq("user_id", userId)
    .eq("strava_uuid", gearId)
    .maybeSingle();
  if (byUuid?.id) localId = String(byUuid.id);
  else {
    const { data: byId } = await admin.from("gear").select("id").eq("user_id", userId).eq("id", localId).maybeSingle();
    if (!byId) {
      await admin.from("gear").insert({
        id: localId,
        user_id: userId,
        type,
        name,
        note: "From Strava",
        retired,
        strava_uuid: gearId,
      });
    }
  }

  await admin.from("activity_gear").upsert({
    user_id: userId,
    activity: startedAt,
    gear_id: localId,
  });
}

async function mapStravaToRow(
  sb: Sb,
  userId: string,
  summary: Record<string, unknown>,
  detail: Record<string, unknown> | null,
) {
  const src = detail || summary;
  const typeKey = String(src.sport_type || src.type || "");
  const resolved = await resolveActivityType(sb, "strava", typeKey);
  const cat = resolved.family;
  const started = formatStarted(src.start_date_local || src.start_date);
  if (!started) return null;

  const meters = Number(src.distance);
  let distance: number | null = null;
  if (Number.isFinite(meters)) distance = cat === "swim" ? meters : meters / 1000;

  const movingSec = Number(src.moving_time);
  const elapsedSec = Number(src.elapsed_time);
  const duration = formatDuration(Number.isFinite(movingSec) && movingSec > 0 ? movingSec : elapsedSec);
  const avgHr = Number(src.average_heartrate);
  const maxHr = Number(src.max_heartrate);
  const avgSpeed = Number(src.average_speed);
  let avgPace: string | null = null;
  if (Number.isFinite(avgSpeed) && avgSpeed > 0) {
    if (cat === "run" || cat === "walk") avgPace = formatPace(1000 / avgSpeed);
    else if (cat === "swim") avgPace = formatPace(100 / avgSpeed);
    else if (cat === "bike" || cat === "ebike" || cat === "water" || cat === "ski") {
      avgPace = (avgSpeed * 3.6).toFixed(1);
    }
  }
  const activityType = resolved.slug;
  const title = String(src.name || resolved.name);
  const id = Number(src.id);
  const workoutType = src.workout_type;
  const commuteRaw = src.commute;
  const trainerRaw = src.trainer;
  const distDisplay = distance == null
    ? ""
    : String(cat === "swim" ? Math.round(distance) : Number(distance.toFixed(2)));

  const raw: Record<string, unknown> = {
    "Activity Type": resolved.name,
    Date: started,
    Title: title,
    Distance: distDisplay,
    Time: duration || "--",
    "Avg HR": Number.isFinite(avgHr) ? String(Math.round(avgHr)) : "--",
    "Max HR": Number.isFinite(maxHr) ? String(Math.round(maxHr)) : "--",
    "Avg Pace": avgPace || "--",
    Source: "strava-api",
    stravaActivityId: Number.isFinite(id) ? id : null,
    stravaTypeKey: typeKey,
    typeSlug: resolved.slug,
    typeFamily: resolved.family,
  };
  if (workoutType != null && workoutType !== "") raw.stravaWorkoutType = workoutType;
  if (typeof commuteRaw === "boolean") {
    raw.commute = commuteRaw;
    raw.stravaCommute = commuteRaw;
  }
  if (typeof trainerRaw === "boolean") {
    raw.trainer = trainerRaw;
    raw.stravaTrainer = trainerRaw;
  }
  const splits = extractStravaSplits(detail || summary, cat);
  if (splits.length) raw.splits = splits;

  return {
    user_id: userId,
    activity_type: activityType,
    started_at: started,
    title: title || null,
    distance: distance != null && Number.isFinite(distance) ? distance : null,
    duration: duration || null,
    avg_hr: Number.isFinite(avgHr) ? Math.round(avgHr) : null,
    max_hr: Number.isFinite(maxHr) ? Math.round(maxHr) : null,
    avg_pace: avgPace || null,
    raw,
  };
}

function wantsPaceSplits(cat: string | null) {
  return cat === "run" || cat === "walk" || cat === "bike" || cat === "ebike";
}

function extractStravaSplits(src: Record<string, unknown> | null, cat: string | null) {
  if (!src || !wantsPaceSplits(cat)) return [] as { m: number; sec: number; hr?: number }[];
  const out: { m: number; sec: number; hr?: number }[] = [];
  const pushRow = (meters: number, sec: number, hr: number) => {
    if (!(meters >= 200) || !(sec >= 30)) return;
    const item: { m: number; sec: number; hr?: number } = {
      m: Math.round(meters),
      sec: Math.round(sec),
    };
    if (hr >= 40 && hr <= 230) item.hr = Math.round(hr);
    out.push(item);
  };

  const metric = src.splits_metric;
  if (Array.isArray(metric)) {
    for (const row of metric) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      pushRow(
        Number(r.distance),
        Number(r.moving_time ?? r.elapsed_time),
        Number(r.average_heartrate),
      );
    }
  }
  if (out.length >= 3) return out.slice(0, 80);

  out.length = 0;
  const laps = src.laps;
  if (Array.isArray(laps)) {
    for (const row of laps) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      pushRow(
        Number(r.distance),
        Number(r.moving_time ?? r.elapsed_time),
        Number(r.average_heartrate),
      );
    }
  }
  return out.length >= 3 ? out.slice(0, 80) : [];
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

function formatPace(secPerUnit: number) {
  if (!Number.isFinite(secPerUnit) || secPerUnit <= 0 || secPerUnit > 7200) return null;
  const total = Math.round(secPerUnit);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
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
