/**
 * Canonical activity type resolver for Strava/Garmin/manual sync.
 * Source of truth — after edits, re-inline into each function index.ts
 * (deploy tooling only ships index.ts; relative imports are not uploaded).
 */

// deno-lint-ignore no-explicit-any
type Sb = any;

export type ActivityFamily =
  | "run"
  | "swim"
  | "bike"
  | "ebike"
  | "walk"
  | "ski"
  | "strength"
  | "water"
  | "other";

export type ActivityMetrics = "distance_pace" | "distance_speed" | "swim" | "duration";

export type ActivityProvider = "strava" | "garmin" | "manual" | "legacy";

export type ActivityTypeRow = {
  slug: string;
  name: string;
  family: ActivityFamily;
  metrics: ActivityMetrics;
  user_id?: string | null;
};

export type ResolvedActivityType = ActivityTypeRow & {
  providerKey: string;
  created: boolean;
};

const FAMILIES: ActivityFamily[] = [
  "run", "swim", "bike", "ebike", "walk", "ski", "strength", "water", "other",
];

/** Compact key: lowercase, no spaces/underscores/hyphens (Strava TrailRun → trailrun). */
export function compactProviderKey(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1$2")
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

/** Spaced key: lowercase words (TrailRun / trail_running → trail run). */
export function spacedProviderKey(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Slug form: trail_run */
export function slugifyTypeKey(raw: string): string {
  const spaced = spacedProviderKey(raw);
  const slug = spaced
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return slug || "other";
}

export function titleCaseName(raw: string): string {
  const spaced = spacedProviderKey(raw) || "other";
  return spaced.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Heuristic family when no alias exists yet. */
export function inferFamily(raw: string): ActivityFamily {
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

export function metricsForFamily(family: ActivityFamily): ActivityMetrics {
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

async function lookupTypeBySlug(sb: Sb, slug: string): Promise<ActivityTypeRow | null> {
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
  sb: Sb,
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
  sb: Sb,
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
  sb: Sb,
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
export async function resolveActivityType(
  sb: Sb,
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
export async function familyForStoredType(sb: Sb, activityType: string): Promise<ActivityFamily> {
  const type = await lookupTypeBySlug(sb, String(activityType || ""));
  if (type) return type.family;
  return inferFamily(String(activityType || ""));
}

/** Local family inference (no DB). Never returns null. */
export function categorizeLocal(type: string): ActivityFamily {
  return inferFamily(type);
}
