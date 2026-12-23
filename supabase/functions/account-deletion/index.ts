import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/**
 * Account soft-delete lifecycle.
 * - request: mark profile for deletion in 30 days, revoke sessions, optional email
 * - cancel_if_pending: clear deletion markers (called on sign-in)
 * - process: cron — send 7-day reminders, permanently delete expired accounts
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

const STRAVA_API = "https://www.strava.com/api/v3";
const GRACE_DAYS = 30;
const REMINDER_DAYS_BEFORE = 7;
const SITE_URL = (Deno.env.get("SITE_URL") || "https://health.paulinevandenheede.com").replace(/\/+$/, "");

type Sb = ReturnType<typeof createClient>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function formatDate(iso: string, lang: string) {
  try {
    return new Intl.DateTimeFormat(lang === "nl" ? "nl-BE" : "en-GB", {
      dateStyle: "long",
      timeZone: "Europe/Brussels",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function emailLayout(opts: {
  preheader: string;
  title: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footnote?: string;
}) {
  const cta = opts.ctaLabel && opts.ctaUrl
    ? `<tr>
         <td style="padding:8px 0 4px;">
           <a href="${opts.ctaUrl}" style="display:inline-block;background:#e4572e;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;line-height:1;padding:14px 22px;border-radius:12px;">
             ${opts.ctaLabel}
           </a>
         </td>
       </tr>
       <tr>
         <td style="padding:14px 0 0;font-size:12px;line-height:1.5;color:#6e6e73;">
           Or copy this link into your browser:<br />
           <a href="${opts.ctaUrl}" style="color:#e4572e;word-break:break-all;">${opts.ctaUrl}</a>
         </td>
       </tr>`
    : "";
  const note = opts.footnote
    ? `<tr><td style="padding:18px 0 0;font-size:13px;line-height:1.5;color:#6e6e73;">${opts.footnote}</td></tr>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light only" />
  <title>${opts.title}</title>
</head>
<body style="margin:0;padding:0;background:#f6f5f1;color:#1d1d1f;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${opts.preheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f6f5f1;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #e6e4de;border-radius:16px;">
          <tr>
            <td style="padding:28px 28px 8px;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="vertical-align:middle;padding-right:12px;">
                    <img src="${SITE_URL}/assets/icon-192.png" width="40" height="40" alt="" style="display:block;border-radius:10px;border:0;" />
                  </td>
                  <td style="vertical-align:middle;">
                    <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#6e6e73;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">Your training</div>
                    <div style="font-size:18px;font-weight:700;letter-spacing:-0.03em;color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">Training Pal</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:12px 28px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="padding:0 0 10px;font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-0.02em;color:#1d1d1f;">${opts.title}</td>
                </tr>
                ${opts.bodyHtml}
                ${cta}
                ${note}
              </table>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;">
          <tr>
            <td style="padding:16px 8px 0;font-size:12px;line-height:1.5;color:#6e6e73;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;text-align:center;">
              Sent by Training Pal. Sign in before the date above to keep your account.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function sendEmail(to: string, subject: string, html: string) {
  const apiKey = Deno.env.get("RESEND_API_KEY") || "";
  const from = Deno.env.get("RESEND_FROM") || "Training Pal <noreply@health.paulinevandenheede.com>";
  if (!apiKey) {
    console.warn("RESEND_API_KEY not set — skipping email:", subject, to);
    return { sent: false, skipped: true };
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [to], subject, html }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error("Resend error", res.status, text);
    return { sent: false, error: text || `HTTP ${res.status}` };
  }
  return { sent: true };
}

function requestedEmailHtml(scheduledFor: string, lang: string) {
  const when = formatDate(scheduledFor, lang);
  const nl = lang === "nl";
  return emailLayout({
    preheader: nl
      ? `Je account wordt permanent verwijderd op ${when}, tenzij je opnieuw inlogt.`
      : `Your account will be permanently deleted on ${when} unless you sign in again.`,
    title: nl ? "Accountverwijdering gepland" : "Account deletion scheduled",
    bodyHtml: `
      <tr><td style="padding:0 0 8px;font-size:15px;line-height:1.55;color:#1d1d1f;">
        ${nl
          ? `We hebben je verzoek ontvangen. Je Training Pal-account en gegevens blijven nog <strong>30 dagen</strong> bewaard en worden permanent verwijderd op <strong>${when}</strong>.`
          : `We received your request. Your Training Pal account and data will stay for <strong>30 days</strong>, then be permanently deleted on <strong>${when}</strong>.`}
      </td></tr>
      <tr><td style="padding:0 0 8px;font-size:15px;line-height:1.55;color:#1d1d1f;">
        ${nl
          ? "Log opnieuw in vóór die datum om de verwijdering te annuleren. Alles blijft dan zoals het was."
          : "Sign in again before that date to cancel the deletion. Everything will stay as it was."}
      </td></tr>`,
    ctaLabel: nl ? "Inloggen om te behouden" : "Sign in to keep my account",
    ctaUrl: SITE_URL,
    footnote: nl
      ? "Een week vóór de permanente verwijdering sturen we nog een herinnering."
      : "We’ll send one more reminder a week before permanent deletion.",
  });
}

function reminderEmailHtml(scheduledFor: string, lang: string) {
  const when = formatDate(scheduledFor, lang);
  const nl = lang === "nl";
  return emailLayout({
    preheader: nl
      ? `Je account wordt over een week permanent verwijderd (${when}).`
      : `Your account will be permanently deleted in one week (${when}).`,
    title: nl ? "Nog één week" : "One week left",
    bodyHtml: `
      <tr><td style="padding:0 0 8px;font-size:15px;line-height:1.55;color:#1d1d1f;">
        ${nl
          ? `Je Training Pal-account wordt permanent verwijderd op <strong>${when}</strong> — over ongeveer een week.`
          : `Your Training Pal account will be permanently deleted on <strong>${when}</strong> — about one week from now.`}
      </td></tr>
      <tr><td style="padding:0 0 8px;font-size:15px;line-height:1.55;color:#1d1d1f;">
        ${nl
          ? "Wil je je account behouden? Log gewoon in. De verwijdering wordt dan geannuleerd."
          : "Want to keep your account? Just sign in. That cancels the deletion."}
      </td></tr>`,
    ctaLabel: nl ? "Inloggen om te behouden" : "Sign in to keep my account",
    ctaUrl: SITE_URL,
  });
}

async function deauthorizeStrava(admin: Sb, userId: string) {
  const { data: conn } = await admin
    .from("strava_connections")
    .select("access_token")
    .eq("user_id", userId)
    .maybeSingle();
  if (!conn?.access_token) return;
  try {
    await fetch(`${STRAVA_API.replace("/api/v3", "")}/oauth/deauthorize`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: conn.access_token }),
    });
  } catch {
    // Continue with local delete even if Strava deauth fails.
  }
}

async function handleRequest(admin: Sb, userId: string, email: string | undefined) {
  const now = new Date();
  const scheduled = new Date(now.getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000);
  const scheduledIso = scheduled.toISOString();
  const requestedIso = now.toISOString();

  const { data: profile } = await admin
    .from("profiles")
    .select("language,deletion_scheduled_for")
    .eq("user_id", userId)
    .maybeSingle();

  // Already pending: keep the original schedule, just refresh request timestamp.
  const keepSchedule = profile?.deletion_scheduled_for || scheduledIso;

  const { error } = await admin.from("profiles").upsert({
    user_id: userId,
    deletion_requested_at: requestedIso,
    deletion_scheduled_for: keepSchedule,
    deletion_reminder_sent_at: null,
    updated_at: requestedIso,
  }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);

  try {
    await admin.auth.admin.signOut(userId, "global");
  } catch (err) {
    console.warn("signOut global failed", err);
  }

  if (email) {
    const lang = profile?.language === "nl" ? "nl" : "en";
    const subject = lang === "nl"
      ? "Je Training Pal-account wordt over 30 dagen verwijderd"
      : "Your Training Pal account will be deleted in 30 days";
    await sendEmail(email, subject, requestedEmailHtml(keepSchedule, lang));
  }

  return {
    ok: true,
    deletion_requested_at: requestedIso,
    deletion_scheduled_for: keepSchedule,
  };
}

async function handleCancelIfPending(admin: Sb, userId: string) {
  const { data: profile, error: readErr } = await admin
    .from("profiles")
    .select("deletion_requested_at,deletion_scheduled_for")
    .eq("user_id", userId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!profile?.deletion_requested_at && !profile?.deletion_scheduled_for) {
    return { ok: true, cancelled: false };
  }

  const { error } = await admin
    .from("profiles")
    .update({
      deletion_requested_at: null,
      deletion_scheduled_for: null,
      deletion_reminder_sent_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return { ok: true, cancelled: true };
}

async function handleProcess(admin: Sb) {
  const now = new Date();
  const nowIso = now.toISOString();
  const reminderHorizon = new Date(now.getTime() + REMINDER_DAYS_BEFORE * 24 * 60 * 60 * 1000).toISOString();

  let reminded = 0;
  let deleted = 0;
  const errors: string[] = [];

  // Reminder: scheduled within the next 7 days, not yet reminded.
  const { data: dueReminders, error: remErr } = await admin
    .from("profiles")
    .select("user_id,language,deletion_scheduled_for")
    .not("deletion_scheduled_for", "is", null)
    .lte("deletion_scheduled_for", reminderHorizon)
    .gt("deletion_scheduled_for", nowIso)
    .is("deletion_reminder_sent_at", null)
    .limit(100);
  if (remErr) throw new Error(remErr.message);

  for (const row of dueReminders || []) {
    try {
      const { data: authUser, error: userErr } = await admin.auth.admin.getUserById(row.user_id);
      if (userErr || !authUser?.user?.email) {
        errors.push(`reminder ${row.user_id}: no email`);
        continue;
      }
      const lang = row.language === "nl" ? "nl" : "en";
      const scheduledFor = row.deletion_scheduled_for as string;
      const subject = lang === "nl"
        ? "Nog één week tot permanente verwijdering"
        : "One week until permanent deletion";
      const result = await sendEmail(
        authUser.user.email,
        subject,
        reminderEmailHtml(scheduledFor, lang),
      );
      if (result.sent || result.skipped) {
        await admin
          .from("profiles")
          .update({
            deletion_reminder_sent_at: nowIso,
            updated_at: nowIso,
          })
          .eq("user_id", row.user_id);
        if (result.sent) reminded += 1;
      } else {
        errors.push(`reminder ${row.user_id}: ${result.error || "send failed"}`);
      }
    } catch (err) {
      errors.push(`reminder ${row.user_id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Hard delete: past scheduled time.
  const { data: dueDeletes, error: delErr } = await admin
    .from("profiles")
    .select("user_id")
    .not("deletion_scheduled_for", "is", null)
    .lte("deletion_scheduled_for", nowIso)
    .limit(50);
  if (delErr) throw new Error(delErr.message);

  for (const row of dueDeletes || []) {
    try {
      await deauthorizeStrava(admin, row.user_id);
      const { error } = await admin.auth.admin.deleteUser(row.user_id);
      if (error) {
        errors.push(`delete ${row.user_id}: ${error.message}`);
        continue;
      }
      deleted += 1;
    } catch (err) {
      errors.push(`delete ${row.user_id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { ok: true, reminded, deleted, errors };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return json({ error: "Server misconfigured" }, 500);

  let body: { action?: string } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const action = body.action || "";

  const admin = createClient(supabaseUrl, serviceKey);

  try {
    if (action === "process") {
      const cronSecret = Deno.env.get("ACCOUNT_DELETION_CRON_SECRET") || "";
      const provided = req.headers.get("x-cron-secret") || "";
      if (!cronSecret || provided !== cronSecret) {
        return json({ error: "Forbidden" }, 403);
      }
      return json(await handleProcess(admin));
    }

    const auth = req.headers.get("Authorization") || "";
    if (!auth.startsWith("Bearer ")) return json({ error: "Sign in required" }, 401);
    const anon = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
    const userClient = createClient(supabaseUrl, anon, {
      global: { headers: { Authorization: auth } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    const user = userData?.user;
    if (userErr || !user) return json({ error: "Sign in required" }, 401);

    if (action === "request") {
      return json(await handleRequest(admin, user.id, user.email));
    }
    if (action === "cancel_if_pending") {
      return json(await handleCancelIfPending(admin, user.id));
    }
    return json({ error: "Unknown action" }, 400);
  } catch (err) {
    console.error(err);
    return json({ error: err instanceof Error ? err.message : "Request failed" }, 500);
  }
});
