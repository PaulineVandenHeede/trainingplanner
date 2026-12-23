// Canonical activity types + sport families (client registry).
(function (global) {
  const FAMILIES = ["run", "swim", "bike", "ebike", "walk", "ski", "strength", "water", "other"];
  const CORE_FAMILIES = ["run", "swim", "bike", "ebike", "walk", "ski"];

  const SEED_TYPES = [
    { slug: "run", name: "Running", family: "run", metrics: "distance_pace" },
    { slug: "trail_run", name: "Trail Run", family: "run", metrics: "distance_pace" },
    { slug: "treadmill_run", name: "Treadmill Run", family: "run", metrics: "distance_pace" },
    { slug: "track_run", name: "Track Run", family: "run", metrics: "distance_pace" },
    { slug: "ride", name: "Ride", family: "bike", metrics: "distance_speed" },
    { slug: "gravel_ride", name: "Gravel Ride", family: "bike", metrics: "distance_speed" },
    { slug: "mountain_bike", name: "Mountain Bike", family: "bike", metrics: "distance_speed" },
    { slug: "virtual_ride", name: "Virtual Ride", family: "bike", metrics: "distance_speed" },
    { slug: "road_ride", name: "Road Ride", family: "bike", metrics: "distance_speed" },
    { slug: "ebike", name: "E-Bike", family: "ebike", metrics: "distance_speed" },
    { slug: "pool_swim", name: "Pool Swim", family: "swim", metrics: "swim" },
    { slug: "open_water_swim", name: "Open Water Swim", family: "swim", metrics: "swim" },
    { slug: "swim", name: "Swim", family: "swim", metrics: "swim" },
    { slug: "walk", name: "Walk", family: "walk", metrics: "distance_pace" },
    { slug: "hike", name: "Hike", family: "walk", metrics: "distance_pace" },
    { slug: "alpine_ski", name: "Alpine Ski", family: "ski", metrics: "distance_speed" },
    { slug: "snowboard", name: "Snowboard", family: "ski", metrics: "distance_speed" },
    { slug: "cross_country_ski", name: "Cross Country Ski", family: "ski", metrics: "distance_pace" },
    { slug: "strength", name: "Strength", family: "strength", metrics: "duration" },
    { slug: "yoga", name: "Yoga", family: "other", metrics: "duration" },
    { slug: "workout", name: "Workout", family: "other", metrics: "duration" },
    { slug: "breathwork", name: "Breathwork", family: "other", metrics: "duration" },
    { slug: "kayaking", name: "Kayaking", family: "water", metrics: "distance_speed" },
    { slug: "rowing", name: "Rowing", family: "water", metrics: "distance_speed" },
    { slug: "elliptical", name: "Elliptical", family: "other", metrics: "duration" },
    { slug: "multisport", name: "Multisport", family: "other", metrics: "duration" },
    { slug: "other", name: "Other", family: "other", metrics: "duration" },
  ];

  /** Default type slug when logging by family. */
  const FAMILY_DEFAULT_SLUG = {
    run: "run",
    bike: "ride",
    ebike: "ebike",
    swim: "pool_swim",
    walk: "walk",
    ski: "alpine_ski",
    strength: "strength",
    water: "kayaking",
    other: "other",
  };

  let TYPES = SEED_TYPES.map((t) => ({ ...t, user_id: null }));
  const bySlug = new Map(TYPES.map((t) => [t.slug, t]));

  function spacedKey(raw) {
    return String(raw || "")
      .trim()
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function compactKey(raw) {
    return spacedKey(raw).replace(/\s+/g, "");
  }

  function slugify(raw) {
    return spacedKey(raw).replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "") || "other";
  }

  function inferFamily(raw) {
    const t = spacedKey(raw);
    const compact = compactKey(raw);
    if (!t && !compact) return "other";
    if (/e\s*bike|ebike|electric.*bike|ebiking/.test(t) || /ebike/.test(compact)) return "ebike";
    if (/\brun|trail|treadmill|track\b/.test(t) || /run|trail|treadmill|track/.test(compact)) return "run";
    if (/\bswim|lap swimming|open water\b/.test(t) || /swim/.test(compact)) return "swim";
    if (/\bcycl|bike|ride|gravel|virtual ride\b/.test(t) || /cycl|bike|ride|gravel/.test(compact)) return "bike";
    if (/\bski|snowboard|piste\b/.test(t) || /ski|snowboard/.test(compact)) return "ski";
    if (/\bwalk|hik\b/.test(t) || /walk|hik/.test(compact)) return "walk";
    if (/\bstrength|weight|crossfit\b/.test(t) || /strength|weighttraining|crossfit/.test(compact)) return "strength";
    if (/\bkayak|row|canoe|paddle|surf|sail\b/.test(t) || /kayak|row|canoe|paddle|surf|sail/.test(compact)) return "water";
    return "other";
  }

  function metricsForFamily(family) {
    if (family === "swim") return "swim";
    if (family === "bike" || family === "ebike" || family === "water") return "distance_speed";
    if (family === "run" || family === "walk" || family === "ski") return "distance_pace";
    return "duration";
  }

  function setTypes(rows) {
    const next = Array.isArray(rows) && rows.length
      ? rows.map((r) => ({
        slug: String(r.slug),
        name: String(r.name),
        family: FAMILIES.includes(r.family) ? r.family : inferFamily(r.slug),
        metrics: r.metrics || metricsForFamily(r.family || "other"),
        user_id: r.user_id || null,
      }))
      : SEED_TYPES.map((t) => ({ ...t, user_id: null }));
    TYPES = next;
    bySlug.clear();
    TYPES.forEach((t) => bySlug.set(t.slug, t));
  }

  function allTypes() {
    return TYPES.slice();
  }

  function getType(slugOrLabel) {
    const raw = String(slugOrLabel || "").trim();
    if (!raw) return bySlug.get("other");
    if (bySlug.has(raw)) return bySlug.get(raw);
    const slug = slugify(raw);
    if (bySlug.has(slug)) return bySlug.get(slug);
    const lower = spacedKey(raw);
    const byName = TYPES.find((t) => spacedKey(t.name) === lower || spacedKey(t.slug) === lower);
    if (byName) return byName;
    const family = inferFamily(raw);
    const fallbackSlug = FAMILY_DEFAULT_SLUG[family] || "other";
    return bySlug.get(fallbackSlug) || {
      slug: fallbackSlug,
      name: raw,
      family,
      metrics: metricsForFamily(family),
      user_id: null,
    };
  }

  /** Family for charts / plan matching (`a.cat`). Never null. */
  function familyOf(slugOrLabel) {
    return getType(slugOrLabel).family;
  }

  /** Backward-compatible categorize — always returns a family string. */
  function categorize(type) {
    return familyOf(type);
  }

  function familyLabel(family) {
    const key = `sport.${family}`;
    if (typeof global.tt === "function") {
      const value = global.tt(key);
      if (value !== key) return value;
    }
    const fallback = {
      run: "Run",
      swim: "Swim",
      bike: "Bike",
      ebike: "E-bike",
      walk: "Walk",
      ski: "Ski",
      strength: "Strength",
      water: "Water",
      other: "Other",
    };
    return fallback[family] || String(family || "");
  }

  function typeLabel(slugOrLabel) {
    return getType(slugOrLabel).name;
  }

  /**
   * Families to show in filters/charts.
   * Always includes core endurance sports; adds strength/water/other when present in acts or registry.
   */
  function yearSports(acts) {
    const seen = new Set(CORE_FAMILIES);
    (acts || []).forEach((a) => {
      if (a?.cat && FAMILIES.includes(a.cat)) seen.add(a.cat);
    });
    TYPES.forEach((t) => {
      if (t.family === "strength" || t.family === "water" || t.family === "other") {
        // Only surface extra families when the user has activities in them (unless forced via acts).
      }
    });
    (acts || []).forEach((a) => {
      if (a?.cat) seen.add(a.cat);
    });
    return FAMILIES.filter((f) => seen.has(f));
  }

  function logOptions() {
    // One option per family for the manual log select, plus any user custom types.
    const byFamily = new Map();
    CORE_FAMILIES.forEach((f) => {
      const slug = FAMILY_DEFAULT_SLUG[f];
      const t = bySlug.get(slug);
      if (t) byFamily.set(f, t);
    });
    // Extra families that exist as types
    ["strength", "water", "other"].forEach((f) => {
      const slug = FAMILY_DEFAULT_SLUG[f];
      const t = bySlug.get(slug);
      if (t) byFamily.set(f, t);
    });
    const custom = TYPES.filter((t) => t.user_id);
    const opts = [...byFamily.values()].map((t) => ({
      value: t.slug,
      label: familyLabel(t.family),
      family: t.family,
      metrics: t.metrics,
      unitKey: t.metrics === "swim" ? "m" : t.metrics === "duration" ? "none" : "dist",
    }));
    custom.forEach((t) => {
      if (!opts.some((o) => o.value === t.slug)) {
        opts.push({
          value: t.slug,
          label: t.name,
          family: t.family,
          metrics: t.metrics,
          unitKey: t.metrics === "swim" ? "m" : t.metrics === "duration" ? "none" : "dist",
        });
      }
    });
    return opts;
  }

  function logSpec(slugOrFamily) {
    const raw = String(slugOrFamily || "run");
    // Accept family keys from older forms
    if (FAMILY_DEFAULT_SLUG[raw] && !bySlug.has(raw)) {
      return logSpec(FAMILY_DEFAULT_SLUG[raw]);
    }
    const t = getType(raw);
    return {
      slug: t.slug,
      type: t.name,
      title: t.name,
      family: t.family,
      metrics: t.metrics,
      unitKey: t.metrics === "swim" ? "m" : t.metrics === "duration" ? "none" : "dist",
    };
  }

  async function loadActivityTypes(sb) {
    if (!sb) {
      setTypes(SEED_TYPES);
      return TYPES;
    }
    try {
      const { data, error } = await sb
        .from("activity_types")
        .select("slug,name,family,metrics,user_id")
        .order("name");
      if (!error && data?.length) {
        setTypes(data);
        return TYPES;
      }
    } catch {
      /* keep seed */
    }
    setTypes(SEED_TYPES);
    return TYPES;
  }

  function rememberType(row) {
    if (!row?.slug) return;
    const next = {
      slug: String(row.slug),
      name: String(row.name || row.slug),
      family: FAMILIES.includes(row.family) ? row.family : "other",
      metrics: row.metrics || metricsForFamily(row.family || "other"),
      user_id: row.user_id || null,
    };
    const idx = TYPES.findIndex((t) => t.slug === next.slug);
    if (idx >= 0) TYPES[idx] = next;
    else TYPES.push(next);
    bySlug.set(next.slug, next);
  }

  global.ACTIVITY_FAMILIES = FAMILIES;
  global.CORE_ACTIVITY_FAMILIES = CORE_FAMILIES;
  global.FAMILY_DEFAULT_SLUG = FAMILY_DEFAULT_SLUG;
  global.loadActivityTypes = loadActivityTypes;
  global.getActivityType = getType;
  global.activityFamilyOf = familyOf;
  global.activityTypeLabel = typeLabel;
  global.activityFamilyLabel = familyLabel;
  global.activityYearSports = yearSports;
  global.activityLogOptions = logOptions;
  global.activityLogSpec = logSpec;
  global.rememberActivityType = rememberType;
  global.categorize = categorize;
  global.inferActivityFamily = inferFamily;
  global.metricsForFamily = metricsForFamily;
})(typeof window !== "undefined" ? window : globalThis);
