/**
 * Admin authorization helpers for edge functions.
 * Source of truth — after edits, re-inline into admin/coach/garmin-sync index.ts
 * (deploy tooling only ships index.ts; relative imports are not uploaded).
 *
 * Admins are granted by either:
 * - auth.users.app_metadata.role === "admin" (or app_metadata.admin === true), set
 *   only via service role / Auth Admin API — never user_metadata
 * - UID listed in the ADMIN_USER_IDS secret (comma-separated UUIDs)
 *
 * No hardcoded admin UIDs in git.
 *
 * Optional: ADMIN_REQUIRE_MFA=true requires JWT aal2 for privileged admin actions
 * (session probe stays aal1 so the UI can prompt to enroll MFA).
 */

export type AdminAuthUser = {
  id: string;
  app_metadata?: Record<string, unknown> | null;
} | null | undefined;

export function envAdminIds(): Set<string> {
  const out = new Set<string>();
  const extra = Deno.env.get("ADMIN_USER_IDS") || "";
  for (const part of extra.split(",")) {
    const id = part.trim().toLowerCase();
    if (/^[0-9a-f-]{36}$/.test(id)) out.add(id);
  }
  return out;
}

export function hasAdminMetadata(user: AdminAuthUser): boolean {
  const meta = user?.app_metadata || {};
  if (meta.admin === true || meta.admin === "true" || meta.admin === 1) return true;
  const role = String(meta.role || "").trim().toLowerCase();
  return role === "admin";
}

/** Caller check from the verified Auth user object (JWT → getUser). */
export function isAdminUser(user: AdminAuthUser): boolean {
  if (!user?.id) return false;
  if (hasAdminMetadata(user)) return true;
  return envAdminIds().has(String(user.id).toLowerCase());
}

/** Decode aal from the access token (aal1 password / aal2 MFA). */
export function jwtAal(authHeader: string): string {
  try {
    const token = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
    const part = token.split(".")[1];
    if (!part) return "aal1";
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const json = atob(b64 + pad);
    const payload = JSON.parse(json) as { aal?: string };
    return String(payload.aal || "aal1").toLowerCase();
  } catch {
    return "aal1";
  }
}

export function adminMfaRequired(): boolean {
  const raw = String(Deno.env.get("ADMIN_REQUIRE_MFA") || "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/** Privileged admin actions (not the session boolean probe). */
export function assertAdminMfa(authHeader: string): { ok: true } | { ok: false; error: string } {
  if (!adminMfaRequired()) return { ok: true };
  if (jwtAal(authHeader) === "aal2") return { ok: true };
  return {
    ok: false,
    error: "Admin MFA required. Enable multi-factor authentication, then sign in again.",
  };
}
