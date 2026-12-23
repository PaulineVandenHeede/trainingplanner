// Strava also returns ?code=&state= (or ?error=) on /connections. Stash and strip those
// before Supabase auth can treat them as a login callback.
(function stashStravaOauthCallback() {
  try {
    const base = location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "";
    if (base !== "connections") return;
    const q = new URLSearchParams(location.search);
    const code = q.get("code") || "";
    const state = q.get("state") || "";
    const error = q.get("error") || "";
    if (!code && !error) return;
    if (q.get("type")) return; // Supabase email / recovery links
    const pendingReturn = sessionStorage.getItem("strava-return-to")
      || localStorage.getItem("strava-return-to")
      || sessionStorage.getItem("setup-after-strava");
    // Our Strava state is "<base64url>.<sig>"; auth codes usually aren't.
    const looksLikeStrava = pendingReturn || (state.includes(".") && !q.get("type"));
    if (!looksLikeStrava) return;
    // The iPhone app starts Strava with return target "ios". Bounce the
    // website callback into the app so the existing Strava redirect URI stays valid.
    try {
      if (state.includes(".")) {
        const body = state.split(".", 2)[0];
        const padded = body + "=".repeat((4 - (body.length % 4)) % 4);
        const payload = JSON.parse(atob(padded.replace(/-/g, "+").replace(/_/g, "/")));
        if (payload?.ret === "ios") {
          const bounce = new URLSearchParams();
          if (code) bounce.set("code", code);
          if (state) bounce.set("state", state);
          if (error) bounce.set("error", error);
          const detail = q.get("error_description") || "";
          if (detail) bounce.set("error_description", detail);
          location.replace(`trainingpal://connections?${bounce.toString()}`);
          return;
        }
      }
    } catch { /* website callback continues below */ }
    sessionStorage.setItem("strava-oauth-callback", JSON.stringify({
      code,
      state,
      error,
      error_description: q.get("error_description") || "",
    }));
    ["code", "state", "scope", "error", "error_description"].forEach((key) => q.delete(key));
    // Jump straight to the page we came from so /connections doesn’t flash first.
    let returnTo = sessionStorage.getItem("strava-return-to") || localStorage.getItem("strava-return-to") || "";
    if (!returnTo && state.includes(".")) {
      try {
        const body = state.split(".", 2)[0];
        const padded = body + "=".repeat((4 - (body.length % 4)) % 4);
        const payload = JSON.parse(atob(padded.replace(/-/g, "+").replace(/_/g, "/")));
        if (payload?.ret === "/setup" || payload?.ret === "setup") returnTo = "/setup";
      } catch { /* ignore */ }
    }
    const path = returnTo === "/setup" ? "/setup" : "/connections";
    const next = `${path}${q.toString() ? `?${q}` : ""}${location.hash || ""}`;
    history.replaceState(null, "", next);
  } catch { /* ignore */ }
})();

const sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
window.sb = sb;

const PASSWORD_RULES = [
  { id: "length", test: (password) => password.length >= 12 },
  { id: "lower", test: (password) => /[a-z]/.test(password) },
  { id: "upper", test: (password) => /[A-Z]/.test(password) },
  { id: "digit", test: (password) => /[0-9]/.test(password) },
  { id: "symbol", test: (password) => /[^A-Za-z0-9\s]/.test(password) },
];

function tt(key, vars) {
  return typeof window.t === "function" ? window.t(key, vars) : key;
}

function passwordRuleLabel(ruleId) {
  return tt(`pw.${ruleId}`);
}

function authRedirectTo(path = "/") {
  const configured = String(window.AUTH_SITE_URL || "https://health.paulinevandenheede.com").trim();
  const base = configured.replace(/\/+$/, "");
  const next = String(path || "/").startsWith("/") ? String(path || "/") : `/${path}`;
  return `${base}${next === "/" ? "/" : next}`;
}

function readAuthLink() {
  const hash = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : "");
  const query = new URLSearchParams(location.search);
  const pick = (key) => hash.get(key) || query.get(key) || "";
  // Ignore Strava OAuth errors — those are handled by the Strava callback, not login.
  try {
    if (sessionStorage.getItem("strava-oauth-callback")) return { type: pick("type"), error: "" };
  } catch { /* ignore */ }
  let error = pick("error_description") || pick("error") || "";
  try { error = decodeURIComponent(error.replace(/\+/g, " ")); } catch { /* keep the raw text */ }
  return { type: pick("type"), error };
}

function clearAuthParams() {
  const url = new URL(location.href);
  ["code", "error", "error_code", "error_description", "type"].forEach((key) => url.searchParams.delete(key));
  url.hash = "";
  const next = `${url.pathname}${url.search}`;
  if (next !== `${location.pathname}${location.search}` || location.hash) {
    history.replaceState(null, "", next);
  }
}

function passwordProblems(password, email) {
  const unmet = PASSWORD_RULES.filter((rule) => !rule.test(password)).map((rule) => passwordRuleLabel(rule.id));
  const extras = [];
  if (password.length > 72) extras.push(tt("pw.tooLong"));
  if (password !== password.trim()) extras.push(tt("pw.noEdgeSpace"));
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const local = normalizedEmail.split("@")[0];
  if (normalizedEmail && password.trim().toLowerCase() === normalizedEmail) {
    extras.push(tt("pw.notEmail"));
  } else if (local.length >= 4 && password.toLowerCase().includes(local)) {
    extras.push(tt("pw.notEmailLocal"));
  }
  return { unmet, extras };
}

function passwordError(password, confirm, email) {
  if (!password) return tt("pw.enter");
  if (password.length > 72) return `${tt("pw.tooLong")}.`;
  const { unmet, extras } = passwordProblems(password, email);
  if (unmet.length || extras.length) {
    if (!unmet.length) return `${extras[0]}.`;
    if (extras.length) return `${extras[0]}. ${tt("pw.alsoMeet")}`;
    return tt("pw.meetAll");
  }
  if (password !== confirm) return tt("pw.mismatch");
  return "";
}

function paintPasswordRules(form, checked) {
  const list = form.querySelector(".password-rules");
  if (!list || !form.password) return;
  const password = form.password.value;
  list.classList.toggle("checked", Boolean(checked) || password.length > 0);
  list.querySelectorAll("[data-rule]").forEach((item) => {
    const rule = PASSWORD_RULES.find((entry) => entry.id === item.dataset.rule);
    item.classList.toggle("met", Boolean(rule && rule.test(password)));
  });
}

function authSubmitReady(form) {
  if (!form) return false;
  const mode = form.dataset.mode;
  const email = form.email ? form.email.value.trim() : "";
  const password = form.password ? form.password.value : "";
  if (mode === "forgot") return Boolean(email);
  if (mode === "signin") return Boolean(email && password);
  if (mode === "signup") return Boolean(email && password && form.confirm && form.confirm.value);
  if (mode === "recovery") return Boolean(password && form.confirm && form.confirm.value);
  return true;
}

function syncAuthSubmit(form) {
  const submit = form?.querySelector("button[type=submit]");
  if (!submit || submit.dataset.busy === "1") return;
  submit.disabled = !authSubmitReady(form);
}

function scrollAuthFieldIntoView(input) {
  const main = document.querySelector("main");
  if (!main || !input) return;
  syncAuthViewport();
  window.scrollTo(0, 0);
  const vv = window.visualViewport;
  const visibleTop = vv ? vv.offsetTop : 0;
  const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const rect = input.getBoundingClientRect();
  const pad = 20;
  if (rect.bottom > visibleBottom - pad) {
    main.scrollTop += rect.bottom - (visibleBottom - pad);
  } else if (rect.top < visibleTop + 64) {
    main.scrollTop -= (visibleTop + 64) - rect.top;
  }
}

function scheduleAuthFieldScroll(input) {
  scrollAuthFieldIntoView(input);
  window.setTimeout(() => scrollAuthFieldIntoView(input), 80);
  window.setTimeout(() => scrollAuthFieldIntoView(input), 320);
}

function syncAuthViewport() {
  const vv = window.visualViewport;
  if (!document.body.classList.contains("logged-out") || !vv) {
    document.documentElement.style.removeProperty("--auth-vv-height");
    return;
  }
  document.documentElement.style.setProperty("--auth-vv-height", `${Math.round(vv.height)}px`);
}

function passwordFieldFocused(form) {
  return Boolean(form?.password && document.activeElement === form.password);
}

function syncSignupFields(form) {
  if (!form || !form.password) return;
  const mode = form.dataset.mode;
  const signup = mode === "signup";
  const recovery = mode === "recovery";
  const filled = form.password.value.length > 0;
  const showRules = filled && passwordFieldFocused(form);
  const rules = form.querySelector(".password-rules");
  const confirmRow = form.querySelector(".confirm-row");
  if (recovery) {
    if (rules) rules.hidden = !showRules;
    if (confirmRow) confirmRow.hidden = false;
    if (form.confirm) {
      form.confirm.disabled = false;
      form.confirm.tabIndex = 3;
    }
    return;
  }
  if (rules) rules.hidden = !signup || !showRules;
  const showConfirm = signup && filled;
  if (confirmRow) confirmRow.hidden = !showConfirm;
  if (form.confirm) {
    form.confirm.disabled = !showConfirm;
    form.confirm.tabIndex = showConfirm ? 3 : -1;
    if (!showConfirm) form.confirm.value = "";
  }
}

const authLink = readAuthLink();
let pendingRecovery = authLink.type === "recovery" && !authLink.error;
let suppressAuthNavigation = false;
let confirmResendTimer = null;
const CONFIRM_RESEND_COOLDOWN_SEC = 15;

function clearConfirmResendTimer() {
  if (confirmResendTimer) {
    clearInterval(confirmResendTimer);
    confirmResendTimer = null;
  }
}

function paintConfirmResendButton(btn, secondsLeft) {
  if (!btn) return;
  const waiting = secondsLeft > 0;
  btn.disabled = waiting;
  btn.textContent = waiting
    ? tt("auth.resendConfirmIn", { seconds: secondsLeft })
    : tt("auth.resendConfirm");
}

function startConfirmResendCooldown(form, seconds = CONFIRM_RESEND_COOLDOWN_SEC) {
  if (!form) return;
  const btn = form.querySelector(".resend-confirm-row");
  if (!btn) return;
  btn.hidden = false;
  clearConfirmResendTimer();
  let left = Math.max(0, Math.floor(seconds));
  paintConfirmResendButton(btn, left);
  if (left <= 0) return;
  confirmResendTimer = setInterval(() => {
    left -= 1;
    paintConfirmResendButton(btn, left);
    if (left <= 0) clearConfirmResendTimer();
  }, 1000);
}

async function getAccessToken() {
  const { data: { session } } = await sb.auth.getSession();
  return session?.access_token || "";
}
window.getAccessToken = getAccessToken;

function authHeaders(extra = {}) {
  return getAccessToken().then((token) => ({
    ...extra,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }));
}
window.authHeaders = authHeaders;

function passwordRulesHtml({ hidden = true, id = "password-rules" } = {}) {
  return `<ul class="password-rules"${id ? ` id="${id}"` : ""}${hidden ? " hidden" : ""}>${PASSWORD_RULES.map((rule) =>
    `<li data-rule="${rule.id}">${passwordRuleLabel(rule.id)}</li>`).join("")}</ul>`;
}

function authLanguagePicker() {
  const lang = typeof window.I18N?.normalizeLang === "function"
    ? window.I18N.normalizeLang(window.I18N?.language || "en")
    : "en";
  return `
    <div class="auth-lang-switch" role="group" aria-label="Language">
      <button class="auth-lang-opt${lang === "en" ? " is-on" : ""}" type="button" data-lang="en" aria-pressed="${lang === "en" ? "true" : "false"}">EN</button>
      <span class="auth-lang-sep" aria-hidden="true">|</span>
      <button class="auth-lang-opt${lang === "nl" ? " is-on" : ""}" type="button" data-lang="nl" aria-pressed="${lang === "nl" ? "true" : "false"}">NL</button>
    </div>`;
}
window.passwordError = passwordError;
window.paintPasswordRules = paintPasswordRules;
window.passwordRulesHtml = passwordRulesHtml;

function renderAuthLoading() {
  document.body.classList.add("logged-out");
  document.body.classList.remove("onboarding");
  if (typeof paintEmailConfirmBanner === "function") paintEmailConfirmBanner(null);
  const header = document.getElementById("app-header");
  if (header) header.hidden = true;
  document.getElementById("day-dialog")?.close();
  const app = document.getElementById("app");
  if (app) app.innerHTML = `<p class="muted auth-loading">${tt("common.loading")}</p>`;
  syncAuthViewport();
  if (typeof syncCoachChatUi === "function") syncCoachChatUi();
}

function renderLogin(message = "", options = {}) {
  document.body.classList.add("logged-out");
  paintEmailConfirmBanner(null);
  const header = document.getElementById("app-header");
  if (header) header.hidden = true;
  document.getElementById("day-dialog")?.close();
  document.getElementById("app").innerHTML = `
    ${authLanguagePicker()}
    <section class="auth-card">
      <div class="auth-brand">
        <picture>
          <source srcset="/assets/app-icon-dark.png" media="(prefers-color-scheme: dark)" />
          <img class="brand-mark" src="/assets/app-icon.png" width="36" height="36" alt="" />
        </picture>
        <div>
          <h1>${tt("brand.name")}</h1>
        </div>
      </div>
      <p class="muted auth-lead" hidden></p>
      <div class="home-zone-toggle auth-tabs" role="tablist" data-mode="signin">
        <span class="auth-tab-thumb" aria-hidden="true"></span>
        <button class="home-zone-btn auth-tab active" type="button" role="tab" aria-selected="true" data-auth-mode="signin">${tt("auth.signIn")}</button>
        <button class="home-zone-btn auth-tab" type="button" role="tab" aria-selected="false" data-auth-mode="signup">${tt("auth.signUp")}</button>
      </div>
      <form class="auth-form" data-mode="signin" novalidate>
        <label class="email-row">${tt("auth.email")}<input type="email" name="email" required autocomplete="email" tabindex="1" /></label>
        <label class="password-row">${tt("auth.password")}<input type="password" name="password" required autocomplete="current-password" aria-describedby="password-rules" tabindex="2" /></label>
        ${passwordRulesHtml()}
        <label class="confirm-row" hidden>${tt("auth.confirmPassword")}<input type="password" name="confirm" autocomplete="new-password" tabindex="-1" disabled /></label>
        <p class="form-error" role="alert"></p>
        <p class="form-note" role="status"></p>
        <button class="button" type="submit" disabled>${tt("auth.signIn")}</button>
        <p class="auth-links">
          <button class="text-button forgot-row" type="button" data-auth-mode="forgot">${tt("auth.forgot")}</button>
          <button class="text-button back-row" type="button" data-auth-mode="signin" hidden>${tt("auth.backSignIn")}</button>
          <button class="text-button resend-confirm-row" type="button" data-action="resend-confirm" hidden>${tt("auth.resendConfirm")}</button>
        </p>
      </form>
    </section>`;
  clearConfirmResendTimer();
  setAuthMode(options.mode || "signin");
  const form = document.querySelector(".auth-form");
  if (form && options.email) form.email.value = options.email;
  if (form) {
    syncSignupFields(form);
    if (form.dataset.mode === "signup") paintPasswordRules(form);
    syncAuthSubmit(form);
  }
  if (form && message) {
    const slot = options.tone === "ok" ? ".form-note" : ".form-error";
    form.querySelector(slot).textContent = message;
  }
  if (form && options.awaitConfirm) {
    form.dataset.awaitConfirm = "1";
    startConfirmResendCooldown(form);
  }
  syncAuthViewport();
  if (typeof syncCoachChatUi === "function") syncCoachChatUi();
}

function renderPasswordReset(email = "", message = "") {
  document.body.classList.add("logged-out");
  paintEmailConfirmBanner(null);
  const header = document.getElementById("app-header");
  if (header) header.hidden = true;
  document.getElementById("day-dialog")?.close();
  document.getElementById("app").innerHTML = `
    ${authLanguagePicker()}
    <section class="auth-card">
      <div class="auth-brand">
        <picture>
          <source srcset="/assets/app-icon-dark.png" media="(prefers-color-scheme: dark)" />
          <img class="brand-mark" src="/assets/app-icon.png" width="36" height="36" alt="" />
        </picture>
        <div>
          <h1>${tt("auth.newPasswordTitle")}</h1>
        </div>
      </div>
      <p class="muted auth-lead"></p>
      <form class="auth-form" data-mode="recovery" novalidate>
        <input type="hidden" name="email" value="" />
        <label class="password-row">${tt("auth.newPassword")}<input type="password" name="password" required autocomplete="new-password" aria-describedby="password-rules" /></label>
        ${passwordRulesHtml()}
        <label class="confirm-row">${tt("auth.confirmPassword")}<input type="password" name="confirm" autocomplete="new-password" /></label>
        <p class="form-error" role="alert"></p>
        <p class="form-note" role="status"></p>
        <button class="button" type="submit" disabled>${tt("auth.savePassword")}</button>
        <p class="auth-links">
          <button class="text-button" type="button" data-action="cancel-recovery">${tt("common.cancel")}</button>
        </p>
      </form>
    </section>`;
  const lead = document.querySelector(".auth-lead");
  if (lead) {
    lead.textContent = email
      ? tt("auth.resetLeadFor", { email })
      : tt("auth.resetLead");
  }
  const form = document.querySelector(".auth-form");
  if (form) {
    form.email.value = email || "";
    if (message) form.querySelector(".form-error").textContent = message;
    syncSignupFields(form);
    paintPasswordRules(form);
    syncAuthSubmit(form);
  }
  syncAuthViewport();
  if (typeof syncCoachChatUi === "function") syncCoachChatUi();
}

function setAuthMode(mode) {
  const form = document.querySelector(".auth-form");
  if (!form || form.dataset.mode === "recovery") return;
  form.dataset.mode = mode;
  const signup = mode === "signup";
  const forgot = mode === "forgot";
  form.querySelector(".password-row").hidden = forgot;
  if (form.password) form.password.tabIndex = forgot ? -1 : 2;
  if (form.email) form.email.tabIndex = 1;
  form.querySelector(".forgot-row").hidden = mode !== "signin";
  form.querySelector(".back-row").hidden = !forgot;
  const resendRow = form.querySelector(".resend-confirm-row");
  if (resendRow) {
    resendRow.hidden = true;
    clearConfirmResendTimer();
  }
  delete form.dataset.awaitConfirm;
  const tabs = document.querySelector(".auth-tabs");
  if (tabs) {
    tabs.hidden = forgot;
    tabs.dataset.mode = signup ? "signup" : "signin";
  }
  const lead = document.querySelector(".auth-lead");
  if (lead) {
    if (forgot) {
      lead.hidden = false;
      lead.textContent = tt("auth.leadForgot");
    } else {
      lead.hidden = true;
      lead.textContent = "";
    }
  }
  form.password.required = !forgot;
  form.password.autocomplete = signup ? "new-password" : "current-password";
  form.querySelector("button[type=submit]").textContent = signup
    ? tt("auth.signUp")
    : forgot
      ? tt("auth.sendReset")
      : tt("auth.signIn");
  document.querySelectorAll(".auth-tab").forEach((tab) => {
    const on = tab.dataset.authMode === mode;
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
  });
  form.querySelector(".form-error").textContent = "";
  form.querySelector(".form-note").textContent = "";
  syncSignupFields(form);
  if (signup) paintPasswordRules(form);
  syncAuthSubmit(form);
}
window.renderLogin = renderLogin;
window.renderPasswordReset = renderPasswordReset;
window.setAuthMode = setAuthMode;

window.CURRENT_PROFILE = null;

function profileLabel(user) {
  const username = window.CURRENT_PROFILE?.username;
  if (username) return username;
  return user?.email || "";
}

function avatarLetter(user) {
  const source = window.CURRENT_PROFILE?.username || user?.email || "?";
  return source.slice(0, 1).toUpperCase();
}

function emailNeedsConfirm(user) {
  return Boolean(user) && !user.email_confirmed_at && !user.confirmed_at;
}

function paintEmailConfirmBanner(user) {
  let banner = document.getElementById("email-confirm-banner");
  if (!banner) {
    banner = document.createElement("aside");
    banner.id = "email-confirm-banner";
    banner.className = "email-confirm-banner";
    banner.setAttribute("role", "status");
    banner.hidden = true;
    const header = document.getElementById("app-header");
    if (header?.parentNode) header.parentNode.insertBefore(banner, header.nextSibling);
    else document.body.prepend(banner);
  }
  const needs = emailNeedsConfirm(user);
  banner.hidden = !needs;
  if (!needs) {
    banner.innerHTML = "";
    return;
  }
  banner.innerHTML = `
    <p>${tt("auth.confirmBanner")}</p>
    <button class="text-button" type="button" data-action="resend-confirm-banner">${tt("auth.resendConfirm")}</button>`;
}
window.paintEmailConfirmBanner = paintEmailConfirmBanner;

function showUser(user) {
  window.CURRENT_USER_EMAIL = user?.email || "";
  const el = document.getElementById("user-email");
  if (el) {
    el.textContent = profileLabel(user);
    el.dataset.email = user?.email || "";
  }
  const av = document.getElementById("user-avatar");
  if (av) av.textContent = avatarLetter(user);
  paintEmailConfirmBanner(user);
  // Admin link stays hidden until the server confirms via refreshAdminAccess().
  document.querySelectorAll("[data-admin-only]").forEach((node) => { node.hidden = true; });
  if (user?.id && typeof window.refreshAdminAccess === "function") {
    window.refreshAdminAccess().catch(() => {});
  }
}
window.showUser = showUser;

async function loadProfile(userId) {
  const fallbackUnits = typeof window.guessUnitsFromLocale === "function"
    ? window.guessUnitsFromLocale()
    : "metric";
  const fallbackLang = typeof window.I18N?.normalizeLang === "function"
    ? window.I18N.normalizeLang(window.I18N.language || "en")
    : "en";
  let storedStrength = "";
  try {
    const raw = localStorage.getItem(`strength-mode:${userId || "anon"}`);
    if (raw === "bodyweight" || raw === "gym" || raw === "home") storedStrength = raw;
  } catch { /* ignore */ }
  if (!userId) {
    window.CURRENT_PROFILE = { username: "", units: fallbackUnits, language: fallbackLang, strength_mode: storedStrength };
    return window.CURRENT_PROFILE;
  }
  const { data, error } = await sb.from("profiles").select("username,units,language").eq("user_id", userId).maybeSingle();
  if (error) {
    window.CURRENT_PROFILE = { username: "", units: fallbackUnits, language: fallbackLang, strength_mode: storedStrength };
  } else {
    const units = data?.units === "imperial" || data?.units === "metric"
      ? data.units
      : fallbackUnits;
    const language = typeof window.I18N?.normalizeLang === "function"
      ? window.I18N.normalizeLang(data?.language || fallbackLang)
      : fallbackLang;
    window.CURRENT_PROFILE = { username: data?.username || "", units, language, strength_mode: storedStrength };
    if (typeof window.setLanguage === "function") {
      window.setLanguage(language, { persist: true, silent: true });
      if (typeof window.applyDomI18n === "function") window.applyDomI18n();
    }
  }
  return window.CURRENT_PROFILE;
}
window.loadProfile = loadProfile;

function revealAppChrome() {
  document.body.classList.remove("logged-out");
  syncAuthViewport();
  const header = document.getElementById("app-header");
  if (header) header.hidden = false;
  if (typeof window.applyDomI18n === "function") window.applyDomI18n();
}

let enterAppInFlight = null;
let enterAppUserId = null;
let enterAppGen = 0;

async function enterApp(session) {
  const uid = session?.user?.id;
  if (!uid) return;
  if (enterAppInFlight && enterAppUserId === uid) return enterAppInFlight;
  // Same user already in the app: auth events must not wipe Home back to "Loading…".
  if (
    window.CURRENT_USER_ID === uid
    && typeof window.isAppReady === "function"
    && window.isAppReady()
    && !document.body.classList.contains("logged-out")
    && !document.querySelector(".auth-form")
  ) {
    return;
  }
  const gen = ++enterAppGen;
  enterAppUserId = uid;
  enterAppInFlight = (async () => {
    const stillCurrent = () => gen === enterAppGen && window.CURRENT_USER_ID === uid;
    if (typeof window.restorePlanDayAccessors === "function") window.restorePlanDayAccessors();
    const hasSetupUi = !!document.querySelector(".setup-form, .setup-connect-step, .setup-creating");
    // Keep a centered loading screen instead of leaving the sign-in card
    // uncentered after logged-out layout is cleared.
    if (!hasSetupUi) renderAuthLoading();
    window.CURRENT_USER_ID = uid;
    await loadProfile(uid);
    if (!stillCurrent()) return;
    // Signing in during a pending deletion cancels it (30-day grace period).
    try {
      const { data: cancelData } = await sb.functions.invoke("account-deletion", {
        body: { action: "cancel_if_pending" },
      });
      if (cancelData?.cancelled && typeof window.toast === "function") {
        window.toast(tt("settings.deleteCancelled"));
      }
    } catch {
      // Non-fatal: app still loads if the cancel call fails.
    }
    if (!stillCurrent()) return;
    showUser(session.user);
    try {
      // Finish Strava OAuth before setup routing can rewrite the URL.
      if (typeof window.maybeHandleStravaCallback === "function") {
        const handled = await window.maybeHandleStravaCallback();
        if (handled || !stillCurrent()) return;
      }
      const routeBase = location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "";
      // Always resolve this user's plan first. Leftover /setup from a previous no-plan
      // account must not skip the DB load or reopen onboarding for someone who already has a plan.
      const ready = typeof window.ensurePlan === "function" ? await window.ensurePlan(session.user) : true;
      if (!stillCurrent()) return;
      let liveRoute = location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "";
      // After logout the URL may still be "/" — send no-plan / returning users to /home.
      if (!liveRoute || liveRoute === "index.html") {
        history.replaceState(null, "", "/home" + location.search);
        liveRoute = "home";
      }
      if (liveRoute === "create-plan") {
        // ensurePlan already loaded any active plan; open the create dialog over Home.
        const hasCreateUi = typeof window.hasCreatePlanUi === "function"
          ? window.hasCreatePlanUi()
          : !!document.querySelector(".setup-form[data-create-only='1'], .setup-creating, #create-plan-dialog[open]");
        if (!hasCreateUi && typeof window.renderCreatePlan === "function") window.renderCreatePlan();
        // Still boot so activities/events load under the dialog (bootApp keeps an open dialog).
        if (ready && typeof window.bootApp === "function") {
          try { await window.bootApp(); } catch { /* dialog already open */ }
        }
        return;
      }
      if (document.body.classList.contains("onboarding")
        || document.querySelector(".setup-form, .setup-connect-step, .setup-creating")
        || liveRoute === "setup") {
        // ensurePlan already opened setup for a true first-time user — stay there.
        if (!ready) return;
        // Returning user with a plan/skip: leave leftover setup chrome and boot Home.
      }
      if (typeof window.bootApp === "function") {
        revealAppChrome();
        // Always boot when ensurePlan says ready — and as a failsafe when we're on a
        // normal app route with no setup UI (avoids a permanent "Loading…" screen).
        if (ready || ["home", "activities", "events", "gear", "profile", "connections", "settings", "progress", "plan", ""].includes(liveRoute || routeBase)) {
          await window.bootApp();
        }
      }
    } catch (err) {
      if (!stillCurrent()) return;
      renderLogin(err.message || "Could not load your plan.");
    }
  })();
  try {
    await enterAppInFlight;
  } finally {
    if (enterAppUserId === uid) {
      enterAppInFlight = null;
      enterAppUserId = null;
    }
  }
}

function resetAuthEntry() {
  enterAppGen += 1;
  enterAppInFlight = null;
  enterAppUserId = null;
}
window.resetAuthEntry = resetAuthEntry;

document.addEventListener("click", (e) => {
  const tab = e.target.closest("[data-auth-mode]");
  if (tab) setAuthMode(tab.dataset.authMode);
  const resendBanner = e.target.closest("[data-action=resend-confirm-banner]");
  if (resendBanner) {
    e.preventDefault();
    const email = window.CURRENT_USER_EMAIL || "";
    if (!email) return;
    resendBanner.disabled = true;
    sb.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo: authRedirectTo("/setup") },
    }).then(({ error }) => {
      if (error) {
        if (typeof window.toast === "function") window.toast(error.message || "Could not resend confirmation.", true);
        resendBanner.disabled = false;
        return;
      }
      if (typeof window.toast === "function") window.toast(tt("auth.confirmResent"));
    }).catch((err) => {
      if (typeof window.toast === "function") window.toast(err.message || "Could not resend confirmation.", true);
      resendBanner.disabled = false;
    });
    return;
  }
  const resendBtn = e.target.closest("[data-action=resend-confirm]");
  if (resendBtn) {
    e.preventDefault();
    const form = resendBtn.closest(".auth-form");
    if (!form || resendBtn.disabled) return;
    const errorEl = form.querySelector(".form-error");
    const noteEl = form.querySelector(".form-note");
    const email = form.email ? form.email.value.trim() : "";
    errorEl.textContent = "";
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errorEl.textContent = "Enter a valid email.";
      return;
    }
    resendBtn.disabled = true;
    sb.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo: authRedirectTo("/setup") },
    }).then(({ error }) => {
      if (error) {
        errorEl.textContent = error.message || "Could not resend confirmation.";
        paintConfirmResendButton(resendBtn, 0);
        return;
      }
      noteEl.textContent = tt("auth.confirmResent");
      startConfirmResendCooldown(form);
    }).catch((err) => {
      errorEl.textContent = err.message || "Could not resend confirmation.";
      paintConfirmResendButton(resendBtn, 0);
    });
    return;
  }
  if (e.target.closest("[data-action=cancel-recovery]")) {
    e.preventDefault();
    pendingRecovery = false;
    suppressAuthNavigation = false;
    sb.auth.signOut();
    return;
  }
  if (e.target.closest("[data-action=logout]")) {
    e.preventDefault();
    resetAuthEntry();
    if (typeof window.resetApp === "function") window.resetApp();
    else {
      window.CURRENT_USER_ID = null;
      window.CURRENT_PROFILE = null;
      window.CURRENT_USER_EMAIL = "";
      if (typeof window.clearPlanRow === "function") window.clearPlanRow();
      else window.CURRENT_PLAN = null;
      const pathBase = location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "";
      if (pathBase && pathBase !== "index.html") {
        history.replaceState(null, "", "/" + (location.search || ""));
      }
    }
    window.IS_ADMIN = false;
    window.ADMIN_MFA_REQUIRED = false;
    window.ADMIN_MFA_OK = true;
    document.querySelectorAll("[data-admin-only]").forEach((node) => { node.hidden = true; });
    pendingRecovery = false;
    // Show auth immediately — don't wait for SIGNED_OUT (avoids /profile + sign-in flash).
    renderLogin();
    sb.auth.signOut();
  }
});

if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", () => {
    syncAuthViewport();
    const input = document.activeElement?.closest?.(".auth-form input");
    if (input) scheduleAuthFieldScroll(input);
  });
  window.visualViewport.addEventListener("scroll", () => {
    syncAuthViewport();
    if (document.body.classList.contains("logged-out")) window.scrollTo(0, 0);
  });
}
window.addEventListener("resize", syncAuthViewport);

document.addEventListener("focusin", (e) => {
  if (!document.body.classList.contains("logged-out")) return;
  const form = e.target.closest?.(".auth-form");
  if (form) {
    syncSignupFields(form);
    if (form.dataset.mode === "signup" || form.dataset.mode === "recovery") paintPasswordRules(form);
  }
  const input = e.target.closest?.(".auth-form input");
  if (!input) return;
  requestAnimationFrame(() => scheduleAuthFieldScroll(input));
});

document.addEventListener("focusout", (e) => {
  const form = e.target.closest?.(".auth-form");
  if (!form) return;
  window.setTimeout(() => {
    syncSignupFields(form);
    if (form.dataset.mode === "signup" || form.dataset.mode === "recovery") paintPasswordRules(form);
  }, 0);
});

document.addEventListener("input", (e) => {
  const form = e.target.closest?.(".auth-form");
  if (!form) return;
  if (!["password", "confirm", "email"].includes(e.target.name)) return;
  if (form.dataset.mode === "signup" || form.dataset.mode === "recovery") {
    syncSignupFields(form);
    paintPasswordRules(form);
  }
  syncAuthSubmit(form);
  form.querySelector(".form-error").textContent = "";
});

// Enter in email/password always submits (some browsers skip submit with novalidate + extra buttons).
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const input = e.target.closest?.(".auth-form input");
  if (!input || input.disabled) return;
  const form = input.form || input.closest(".auth-form");
  if (!form || form.dataset.mode === "recovery" && input.name === "confirm") return;
  if (!["email", "password", "confirm"].includes(input.name)) return;
  e.preventDefault();
  if (!authSubmitReady(form)) return;
  if (typeof form.requestSubmit === "function") form.requestSubmit();
  else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
});

document.addEventListener("submit", async (e) => {
  const form = e.target.closest(".auth-form");
  if (!form) return;
  e.preventDefault();
  const errorEl = form.querySelector(".form-error");
  const noteEl = form.querySelector(".form-note");
  const mode = form.dataset.mode;
  let email = form.email ? form.email.value.trim() : "";
  errorEl.textContent = "";
  noteEl.textContent = "";
  if (!authSubmitReady(form) && mode !== "recovery") return;
  if (mode === "recovery" && !email) {
    const { data: { session } } = await sb.auth.getSession();
    email = session?.user?.email || "";
  }
  if (mode === "signup" || mode === "recovery") {
    const message = passwordError(form.password.value, form.confirm.value, email);
    if (message) {
      errorEl.textContent = message;
      const rules = form.querySelector(".password-rules");
      if (rules) rules.hidden = false;
      paintPasswordRules(form, true);
      syncAuthSubmit(form);
      return;
    }
  }
  if (mode !== "recovery") {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errorEl.textContent = "Enter a valid email.";
      return;
    }
  }
  const password = form.password ? form.password.value : "";
  const submit = form.querySelector("button[type=submit]");
  submit.dataset.busy = "1";
  submit.disabled = true;
  try {
    if (mode === "forgot") {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: authRedirectTo() });
      if (error) throw error;
      noteEl.textContent = "If an account exists for that email, a reset link is on its way.";
      return;
    }
    if (mode === "recovery") {
      suppressAuthNavigation = true;
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      pendingRecovery = false;
      clearAuthParams();
      // Recovery must not reopen onboarding (leftover /setup or pending-connect flags).
      try {
        sessionStorage.removeItem("setup-pending-connect");
        const emailKey = email ? `setup-pending-connect-email:${email.toLowerCase()}` : "";
        if (emailKey) localStorage.removeItem(emailKey);
      } catch { /* ignore */ }
      if (typeof window.leaveSetupRouteIfNeeded === "function") {
        window.leaveSetupRouteIfNeeded();
      } else {
        const base = location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "";
        if (base === "setup" || base === "create-plan") {
          document.body.classList.remove("onboarding");
          history.replaceState(null, "", "/home" + location.search);
        }
      }
      const { data: { session } } = await sb.auth.getSession();
      if (session) await enterApp(session);
      return;
    }
    if (mode === "signup") {
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: authRedirectTo("/setup") },
      });
      if (error) throw error;
      try {
        sessionStorage.setItem("setup-pending-connect", "1");
        if (email) localStorage.setItem(`setup-pending-connect-email:${email.toLowerCase()}`, "1");
      } catch { /* ignore */ }
      if (!data.session) {
        const signedIn = await sb.auth.signInWithPassword({ email, password });
        if (!signedIn.error && signedIn.data.session) {
          renderAuthLoading();
          return;
        }
        renderLogin(tt("auth.accountCreated"), {
          mode: "signin",
          tone: "ok",
          email,
          awaitConfirm: true,
        });
        return;
      }
      renderAuthLoading();
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      try {
        const pending = email && localStorage.getItem(`setup-pending-connect-email:${email.toLowerCase()}`) === "1";
        if (pending) sessionStorage.setItem("setup-pending-connect", "1");
        else sessionStorage.removeItem("setup-pending-connect");
      } catch { /* ignore */ }
      renderAuthLoading();
    }
  } catch (err) {
    errorEl.textContent = err.message || "Could not sign in.";
  } finally {
    suppressAuthNavigation = false;
    delete submit.dataset.busy;
    syncAuthSubmit(form);
  }
});

sb.auth.onAuthStateChange((event, session) => {
  if (event === "PASSWORD_RECOVERY") pendingRecovery = true;
  if (suppressAuthNavigation) return;
  if (pendingRecovery) {
    renderPasswordReset(session?.user?.email || "");
    return;
  }
  // Token refresh must not re-run enterApp — that wipes the UI with "Loading…"
  // and can reopen setup after the user cancelled or removed a plan.
  if (event === "TOKEN_REFRESHED") return;
  if (session) {
    enterApp(session);
    return;
  }
  if (event !== "SIGNED_OUT" && event !== "INITIAL_SESSION") return;
  // SIGNED_OUT can arrive after a fast re-login; don't wipe the new session.
  if (event === "SIGNED_OUT") {
    sb.auth.getSession().then(({ data: { session: current } }) => {
      if (current) {
        enterApp(current);
        return;
      }
      resetAuthEntry();
      if (typeof window.resetApp === "function") window.resetApp();
      else if (typeof window.clearPlanRow === "function") window.clearPlanRow();
      renderLogin(authLink.error || "", authLink.error ? { mode: authLink.type === "recovery" ? "forgot" : "signin" } : {});
    });
    return;
  }
  renderLogin(authLink.error || "", authLink.error ? { mode: authLink.type === "recovery" ? "forgot" : "signin" } : {});
});

sb.auth.getSession().then(({ data: { session } }) => {
  if (pendingRecovery) {
    if (session) renderPasswordReset(session.user?.email || "");
    else renderLogin("This reset link is invalid or has expired. Request a new one.", { mode: "forgot" });
    clearAuthParams();
    return;
  }
  // PKCE email links land with ?code=… and no type= yet. Let onAuthStateChange
  // decide (PASSWORD_RECOVERY vs normal sign-in) so we don't boot into /setup first.
  try {
    const q = new URLSearchParams(location.search);
    const hash = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : "");
    if (q.get("code") || hash.get("access_token") || hash.get("type") === "recovery") {
      return;
    }
  } catch { /* ignore */ }
  if (session) {
    enterApp(session).then(() => {
      if (authLink.error) clearAuthParams();
    }).catch(() => {
      if (authLink.error) clearAuthParams();
    });
    return;
  }
  if (authLink.error) {
    renderLogin(authLink.error, { mode: authLink.type === "recovery" ? "forgot" : "signin" });
    clearAuthParams();
    return;
  }
  if (!document.querySelector(".auth-form")) renderLogin();
});
