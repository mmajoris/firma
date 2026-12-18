import { getConfig } from "./config";
import { hmacSha256Hex, timingSafeEqualStr } from "./crypto";

export const ADMIN_SESSION_COOKIE = "firma_admin_session";

export interface AuthResult {
  ok: boolean;
  error?: string;
  status?: number;
}

export function computeAdminSessionToken(apiKey: string): string {
  return hmacSha256Hex(apiKey, "firma-admin-session-v1");
}

function getCookieValue(request: Request, name: string): string {
  const header = request.headers.get("cookie") || "";
  if (!header) return "";
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return "";
}

export function hasValidAdminSession(request: Request): boolean {
  const { apiKey, isVercel } = getConfig();
  if (!apiKey) {
    return !isVercel && process.env.NODE_ENV !== "production";
  }
  const cookieToken = getCookieValue(request, ADMIN_SESSION_COOKIE);
  if (!cookieToken) return false;
  const expected = computeAdminSessionToken(apiKey);
  return timingSafeEqualStr(cookieToken, expected);
}

/**
 * Verifies Bearer API key (or X-API-Key header, or HttpOnly admin session cookie).
 * In local development with no FIRMA_API_KEY configured, allows unauthenticated access;
 * on Vercel/production, FIRMA_API_KEY is strictly required.
 */
export function verifyApiKey(
  request: Request,
  options: { allowSessionCookie?: boolean } = { allowSessionCookie: true }
): AuthResult {
  const { apiKey, isVercel } = getConfig();

  if (!apiKey) {
    if (isVercel || process.env.NODE_ENV === "production") {
      return {
        ok: false,
        status: 500,
        error: "Server misconfigured: FIRMA_API_KEY environment variable is not set.",
      };
    }
    return { ok: true };
  }

  const authHeader = request.headers.get("authorization") || "";
  const xApiKey = request.headers.get("x-api-key") || "";

  let presented = "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    presented = authHeader.slice(7).trim();
  } else if (xApiKey) {
    presented = xApiKey.trim();
  }

  if (presented && timingSafeEqualStr(presented, apiKey)) {
    return { ok: true };
  }

  if (options.allowSessionCookie !== false && hasValidAdminSession(request)) {
    return { ok: true };
  }

  return {
    ok: false,
    status: 401,
    error: "Unauthorized: valid Bearer token in Authorization header is required.",
  };
}
