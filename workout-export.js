// Structured workout export (Garmin FIT first; Apple later).
// Builds interval/rep workouts from the same quality labels sessionProfile understands.
// Training API push can plug in later once a Garmin Connect Developer Program app exists.

(function () {
  const SPORT_RUNNING = 1;
  const FILE_WORKOUT = 5;
  const MANUFACTURER_DEVELOPMENT = 255;

  const DURATION = { time: 0, distance: 1, open: 5, repeatUntilStepsCmplt: 6 };
  const TARGET = { speed: 0, open: 2 };
  const INTENSITY = { active: 0, rest: 1, warmup: 2, cooldown: 3, recovery: 4, interval: 5 };

  function zoneBand(zone) {
    const key = zone === "cruise" ? "steady" : zone === "stride" ? "interval" : zone;
    if (key === "easy") return typeof planPace === "function" ? planPace(/easy|long|aerobic/i, { lo: 410, hi: 450, mid: 430 }, "easy") : null;
    if (key === "steady" || key === "cruise") return typeof steadyPace === "function" ? steadyPace() : null;
    if (key === "mp") return typeof mpPace === "function" ? mpPace() : null;
    if (key === "interval" || key === "stride") return typeof intervalPace === "function" ? intervalPace() : null;
    if (key === "settle" && typeof easyZone === "function" && typeof mpPace === "function") {
      const easy = planPace(/easy|long|aerobic/i, { lo: 410, hi: 450, mid: 430 }, "easy");
      const mp = mpPace();
      const mid = Math.round((easy.mid + mp.mid) / 2);
      return { lo: mid - 8, hi: mid + 8, mid };
    }
    return null;
  }

  function paceSecToSpeedRaw(secPerKm) {
    if (!(secPerKm > 0)) return 0;
    // FIT custom speed targets: m/s × 1000
    return Math.round((1000 / secPerKm) * 1000);
  }

  function stepTarget(zone) {
    const band = zoneBand(zone);
    if (!band) return { targetType: TARGET.open, targetValue: 0 };
    // Faster pace = higher speed; lo sec/km is the fast end.
    const low = paceSecToSpeedRaw(band.hi);
    const high = paceSecToSpeedRaw(band.lo);
    return {
      targetType: TARGET.speed,
      targetValue: 0,
      customLow: Math.min(low, high),
      customHigh: Math.max(low, high),
    };
  }

  function intensityFor(zone, role) {
    if (role === "warmup") return INTENSITY.warmup;
    if (role === "cooldown") return INTENSITY.cooldown;
    if (role === "recovery" || zone === "easy") return INTENSITY.recovery;
    if (zone === "interval" || zone === "stride") return INTENSITY.interval;
    return INTENSITY.active;
  }

  function paceLabel(zone) {
    const band = zoneBand(zone);
    if (!band || typeof fmtPace !== "function") return "";
    return `${fmtPace(band.lo)}-${fmtPace(band.hi)}`;
  }

  function namedWithPace(name, zone) {
    const pace = paceLabel(zone);
    if (!pace) return name;
    // Keep FIT/watch names short; pace helps when reviewing the workout.
    const base = String(name || "").slice(0, 14).trim();
    return `${base} ${pace}`.slice(0, 24);
  }

  function distStep(name, meters, zone, role) {
    const target = stepTarget(zone);
    return {
      name: role === "work" || role === "recovery" ? namedWithPace(name, zone) : name,
      zone,
      durationType: DURATION.distance,
      durationValue: Math.max(1, Math.round(meters * 100)), // cm
      intensity: intensityFor(zone, role),
      ...target,
    };
  }

  function timeStep(name, seconds, zone, role) {
    const target = stepTarget(zone);
    return {
      name: role === "work" || role === "recovery" ? namedWithPace(name, zone) : name,
      zone,
      durationType: DURATION.time,
      durationValue: Math.max(1, Math.round(seconds * 1000)), // ms
      intensity: intensityFor(zone, role),
      ...target,
    };
  }

  function coolDownMeters(totalKm, usedKm) {
    const left = Math.round(((Number(totalKm) || 0) - usedKm) * 1000);
    if (left >= 300) return left;
    return 1500;
  }

  /**
   * Structured workout with real repeat blocks (not expanded segments).
   * Returns null when the session is not a good FIT workout candidate.
   */
  function buildStructuredWorkout(kind, label, km) {
    const l = String(label || "").toLowerCase();
    const total = Number(km) || 0;
    const exportable =
      kind === "quality"
      || /cruise/.test(l)
      || /(\d+)\s*[×x]\s*(?:\d+\s*'|\d+\s*m|\d+\s*km)/i.test(l)
      || /interval|vo\s*?2|vo₂|400m|800m|1000m/i.test(l);
    if (!exportable) return null;

    const name = String(label || "Quality session").replace(/^run\s*~?\s*[\d.]+\s*·\s*/i, "").trim() || "Quality session";
    const warmup = distStep("Warm-up", 2200, "easy", "warmup");
    let block = null;
    let usedKm = 2.2;

    if (/(\d+)\s*[×x]\s*10(?!\d)/.test(l) || (kind === "quality" && /steady/.test(l))) {
      const n = Number((l.match(/(\d+)\s*[×x]\s*10(?!\d)/) || [])[1] || 2);
      block = {
        iterations: n,
        steps: [
          timeStep(`${n} × 10' steady`, 10 * 60, "steady", "work"),
          timeStep("Easy jog", 3 * 60, "easy", "recovery"),
        ],
      };
      usedKm += n * (10 / 6.5 + 3 / 7); // rough for cooldown sizing
    } else if (/cruise/.test(l)) {
      const n = Number((l.match(/(\d+)\s*[×x]\s*6/) || [])[1] || 5);
      block = {
        iterations: n,
        steps: [
          timeStep(`${n} × 6' cruise`, 6 * 60, "cruise", "work"),
          timeStep("Jog", 90, "easy", "recovery"),
        ],
      };
      usedKm += n * (6 / 6.3 + 1.5 / 7);
    } else {
      const timeRep = l.match(/(\d+)\s*[×x]\s*(\d+)\s*'/);
      const distM = l.match(/(\d+)\s*[×x]\s*(\d+)\s*m\b/);
      const distKm = l.match(/(\d+)\s*[×x]\s*([\d.]+)\s*km/);
      if (distM) {
        const n = Number(distM[1]) || 5;
        const meters = Number(distM[2]) || 400;
        const jogMin = meters <= 400 ? 1.5 : meters <= 800 ? 2 : 2.5;
        block = {
          iterations: n,
          steps: [
            distStep(`${n} × ${meters}m @ interval`, meters, "interval", "work"),
            timeStep("Jog", jogMin * 60, "easy", "recovery"),
          ],
        };
        usedKm += n * (meters / 1000 + jogMin / 7);
      } else if (distKm || (kind === "quality" && /@\s*mp|\bmp\b/.test(l) && !/interval|cruise|steady/.test(l))) {
        const n = Number(distKm?.[1] || 3);
        const repKm = Number(distKm?.[2] || 2);
        block = {
          iterations: n,
          steps: [
            distStep(`${n} × ${repKm} km @ MP`, Math.round(repKm * 1000), "mp", "work"),
            timeStep("Jog", 2 * 60, "easy", "recovery"),
          ],
        };
        usedKm += n * (repKm + 2 / 7);
      } else if (timeRep || /interval|vo\s*?2|vo₂/i.test(l)) {
        const n = Number(timeRep?.[1] || 5);
        const mins = Number(timeRep?.[2] || 3);
        const jogMin = Math.max(1.5, mins * 0.5);
        block = {
          iterations: n,
          steps: [
            timeStep(`${n} × ${mins}' @ interval`, mins * 60, "interval", "work"),
            timeStep("Jog", jogMin * 60, "easy", "recovery"),
          ],
        };
        usedKm += n * (mins / 5.8 + jogMin / 7);
      }
    }

    if (!block) return null;

    const cooldownM = coolDownMeters(total || usedKm + 1.5, usedKm);
    return {
      sport: "running",
      name: name.slice(0, 90),
      kind,
      label,
      km: total || null,
      warmup,
      block,
      cooldown: distStep("Cool-down", cooldownM, "easy", "cooldown"),
    };
  }

  function flattenToFitSteps(workout) {
    const steps = [];
    const push = (step) => {
      steps.push({ ...step, messageIndex: steps.length });
    };
    push(workout.warmup);
    const repeatFrom = steps.length;
    workout.block.steps.forEach((s) => push(s));
    push({
      name: `Repeat × ${workout.block.iterations}`,
      durationType: DURATION.repeatUntilStepsCmplt,
      durationValue: repeatFrom,
      targetType: TARGET.open,
      targetValue: workout.block.iterations,
      intensity: INTENSITY.active,
    });
    push(workout.cooldown);
    return steps;
  }

  // --- Minimal FIT workout encoder (workout files only) ---

  // Garmin FIT CRC (nibble table) — matches @garmin/fitsdk CrcCalculator
  const CRC_NIBBLE = [
    0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
    0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
  ];

  function fitCrc(bytes, start = 0, end = bytes.length) {
    let crc = 0;
    for (let i = start; i < end; i++) {
      const value = bytes[i];
      let tmp = CRC_NIBBLE[crc & 0xf];
      crc = ((crc >> 4) & 0x0fff) ^ tmp ^ CRC_NIBBLE[value & 0xf];
      tmp = CRC_NIBBLE[crc & 0xf];
      crc = ((crc >> 4) & 0x0fff) ^ tmp ^ CRC_NIBBLE[(value >> 4) & 0xf];
    }
    return crc & 0xffff;
  }

  function u16(n) { return [(n) & 0xff, (n >> 8) & 0xff]; }
  function u32(n) {
    n = n >>> 0;
    return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff];
  }

  function fitTimestamp(date = new Date()) {
    // FIT epoch: 1989-12-31 00:00:00 UTC
    return Math.floor(date.getTime() / 1000) - 631065600;
  }

  function encodeString(str, size) {
    const out = new Uint8Array(size);
    const text = String(str || "")
      .replace(/[×÷]/g, "x")
      .replace(/[^\x20-\x7E]/g, " ")
      .slice(0, size - 1);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
    return out;
  }

  function defLocal(localNum, mesgNum, fields) {
    // fields: [{num, size, baseType}]
    // Definition header: reserved + architecture(0=LE) + global mesg num + field count
    const bytes = [0x40 | (localNum & 0x0f), 0, 0, ...u16(mesgNum), fields.length];
    fields.forEach((f) => bytes.push(f.num, f.size, f.baseType));
    return Uint8Array.from(bytes);
  }

  function dataLocal(localNum, payload) {
    return Uint8Array.from([localNum & 0x0f, ...payload]);
  }

  function encodeGarminWorkoutFit(workout) {
    const steps = flattenToFitSteps(workout);
    const created = fitTimestamp();
    const parts = [];

    // file_id definition + data (local 0)
    parts.push(defLocal(0, 0, [
      { num: 0, size: 1, baseType: 0 },   // type enum
      { num: 1, size: 2, baseType: 132 }, // manufacturer uint16
      { num: 2, size: 2, baseType: 132 }, // product uint16
      { num: 3, size: 4, baseType: 140 }, // serial_number uint32z
      { num: 4, size: 4, baseType: 134 }, // time_created uint32
    ]));
    parts.push(dataLocal(0, [
      FILE_WORKOUT,
      ...u16(MANUFACTURER_DEVELOPMENT),
      ...u16(1),
      ...u32(created),
      ...u32(created),
    ]));

    // workout definition + data (local 1)
    const nameBytes = encodeString(workout.name, 48);
    parts.push(defLocal(1, 26, [
      { num: 4, size: 1, baseType: 0 },   // sport
      { num: 6, size: 2, baseType: 132 }, // num_valid_steps
      { num: 8, size: 48, baseType: 7 },  // wkt_name string
    ]));
    parts.push(dataLocal(1, [
      SPORT_RUNNING,
      ...u16(steps.length),
      ...nameBytes,
    ]));

    // workout_step definition (local 2) — field nums match FIT Profile mesg 27
    parts.push(defLocal(2, 27, [
      { num: 254, size: 2, baseType: 132 }, // message_index
      { num: 0, size: 24, baseType: 7 },    // wkt_step_name
      { num: 7, size: 1, baseType: 0 },     // intensity
      { num: 1, size: 1, baseType: 0 },     // duration_type
      { num: 2, size: 4, baseType: 134 },   // duration_value
      { num: 3, size: 1, baseType: 0 },     // target_type
      { num: 4, size: 4, baseType: 134 },   // target_value
      { num: 5, size: 4, baseType: 134 },   // custom_target_value_low
      { num: 6, size: 4, baseType: 134 },   // custom_target_value_high
    ]));

    steps.forEach((step) => {
      const stepName = encodeString(String(step.name || "").replace(/[×÷]/g, "x"), 24);
      parts.push(dataLocal(2, [
        ...u16(step.messageIndex),
        ...stepName,
        step.intensity ?? INTENSITY.active,
        step.durationType,
        ...u32(step.durationValue >>> 0),
        step.targetType ?? TARGET.open,
        ...u32((step.targetValue || 0) >>> 0),
        ...u32((step.customLow || 0) >>> 0),
        ...u32((step.customHigh || 0) >>> 0),
      ]));
    });

    const data = concatBytes(parts);
    const header = new Uint8Array(14);
    header[0] = 14;
    header[1] = 0x10; // protocol 1.0
    header[2] = 0x5d; // profile version low-ish
    header[3] = 0x08;
    header[4] = data.length & 0xff;
    header[5] = (data.length >> 8) & 0xff;
    header[6] = (data.length >> 16) & 0xff;
    header[7] = (data.length >> 24) & 0xff;
    header[8] = 0x2e; // .
    header[9] = 0x46; // F
    header[10] = 0x49; // I
    header[11] = 0x54; // T
    const headerCrc = fitCrc(header, 0, 12);
    header[12] = headerCrc & 0xff;
    header[13] = (headerCrc >> 8) & 0xff;

    const fileCrc = fitCrc(concatBytes([header, data]));
    return concatBytes([header, data, Uint8Array.from(u16(fileCrc))]);
  }

  function concatBytes(chunks) {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    chunks.forEach((c) => {
      out.set(c, o);
      o += c.length;
    });
    return out;
  }

  function slugName(name) {
    return String(name || "workout")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "workout";
  }

  function downloadGarminWorkout(plan) {
    if (!plan) return { ok: false, reason: "no-plan" };
    const workout = buildStructuredWorkout(plan.kind, plan.label, plan.km);
    if (!workout) return { ok: false, reason: "unsupported" };
    const bytes = encodeGarminWorkoutFit(workout);
    const blob = new Blob([bytes], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slugName(workout.name)}.fit`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true, workout, bytes };
  }

  function canExportGarminWorkout(plan) {
    if (!plan) return false;
    return !!buildStructuredWorkout(plan.kind, plan.label, plan.km);
  }

  // Placeholder for official Training API once enrolled:
  // POST https://apis.garmin.com/training-api/workout with OAuth user consent.
  async function pushGarminWorkoutViaTrainingApi(/* workout, tokens */) {
    throw new Error("Garmin Training API not configured yet — use FIT download until developer access is ready.");
  }

  window.buildStructuredWorkout = buildStructuredWorkout;
  window.encodeGarminWorkoutFit = encodeGarminWorkoutFit;
  window.downloadGarminWorkout = downloadGarminWorkout;
  window.canExportGarminWorkout = canExportGarminWorkout;
  window.pushGarminWorkoutViaTrainingApi = pushGarminWorkoutViaTrainingApi;
})();
