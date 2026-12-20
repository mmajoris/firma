import { getConfig } from "./config";
import { extractClientInfo, hmacSha256Hex, sha256Hex, timingSafeEqualStr } from "./crypto";

export const ADMIN_SESSION_COOKIE = "firma_admin_session";

export interface AuthResult {
  ok: boolean;
  error?: string;
  status?: number;
  mode?: "production" | "sandbox";
  sandboxScope?: string;
}

function extractPresentedApiKey(request: Request): string {
  const authHeader = request.headers.get("authorization") || "";
  const xApiKey = request.headers.get("x-api-key") || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  if (xApiKey) {
    return xApiKey.trim();
  }
  return "";
}

/**
 * Checks whether the request carries the published public sandbox API key
 * (only active when FIRMA_DEMO_MODE=true). Accepts either the exact key
 * (e.g. `firma_demo_sandbox`) or a caller-scoped suffix (`firma_demo_sandbox_<tag>`).
 */
export function matchSandboxApiKey(request: Request): AuthResult | null {
  const { demoMode, sandboxApiKey } = getConfig();
  if (!demoMode || !sandboxApiKey) return null;

  const presented = extractPresentedApiKey(request);
  if (!presented) return null;

  const isExact = timingSafeEqualStr(presented, sandboxApiKey);
  const prefix = `${sandboxApiKey}_`;
  const isTagged =
    presented.startsWith(prefix) && /^[a-zA-Z0-9_-]{1,48}$/.test(presented.slice(prefix.length));

  if (!isExact && !isTagged) return null;

  const { ip } = extractClientInfo(request);
  const scopeInput = isTagged ? presented : `${sandboxApiKey}:${ip}`;
  return {
    ok: true,
    mode: "sandbox",
    sandboxScope: sha256Hex(scopeInput).slice(0, 24),
  };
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

/**
 * Authenticates MCP requests:
 * - When FIRMA_DEMO_MODE=true and the published sandbox key is presented, returns mode="sandbox".
 * - Otherwise requires the deployment's FIRMA_API_KEY (Bearer-only, never cookies).
 */
export function verifyMcpAuth(request: Request): AuthResult {
  const sandbox = matchSandboxApiKey(request);
  if (sandbox) return sandbox;

  const prod = verifyApiKey(request, { allowSessionCookie: false });
  if (prod.ok) {
    return { ...prod, mode: "production" };
  }

  const { demoMode, sandboxApiKey } = getConfig();
  if (demoMode && sandboxApiKey && prod.status === 401) {
    return {
      ok: false,
      status: 401,
      error: `Unauthorized: valid Bearer token required. To try the public sandbox, pass Authorization: Bearer ${sandboxApiKey}`,
    };
  }

  return prod;
}
