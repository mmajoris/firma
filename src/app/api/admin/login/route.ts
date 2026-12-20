import { ADMIN_SESSION_COOKIE, computeAdminSessionToken } from "@/lib/auth";
import { getConfig } from "@/lib/config";
import { extractClientInfo, timingSafeEqualStr } from "@/lib/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FAILED_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;

const globalForLoginLimit = globalThis as typeof globalThis & {
  __firmaAdminLoginFailures?: Map<string, number[]>;
};

function getFailuresMap(): Map<string, number[]> {
  if (!globalForLoginLimit.__firmaAdminLoginFailures) {
    globalForLoginLimit.__firmaAdminLoginFailures = new Map();
  }
  return globalForLoginLimit.__firmaAdminLoginFailures;
}

export async function POST(request: Request) {
  const { apiKey, isVercel, isStatelessDemo } = getConfig();

  if (isStatelessDemo) {
    return Response.json(
      { error: "Admin console is disabled on the stateless public demo." },
      { status: 404 }
    );
  }

  if (!apiKey) {
    if (isVercel || process.env.NODE_ENV === "production") {
      return Response.json(
        { error: "FIRMA_API_KEY is not configured on the server." },
        { status: 500 }
      );
    }
    return Response.json({ ok: true, authenticated: true });
  }

  const { ip } = extractClientInfo(request);
  const now = Date.now();
  const failuresMap = getFailuresMap();
  const recentFailures = (failuresMap.get(ip) || []).filter((ts) => ts > now - WINDOW_MS);
  if (recentFailures.length >= MAX_FAILED_ATTEMPTS) {
    failuresMap.set(ip, recentFailures);
    return Response.json(
      { error: "Too many failed login attempts. Try again in 15 minutes." },
      { status: 429 }
    );
  }

  const body = (await request.json().catch(() => ({}))) as { api_key?: string };
  const presented = (body.api_key || "").trim();

  if (!presented || !timingSafeEqualStr(presented, apiKey)) {
    recentFailures.push(now);
    failuresMap.set(ip, recentFailures);
    return Response.json({ error: "Invalid API key." }, { status: 401 });
  }

  failuresMap.delete(ip);
  const token = computeAdminSessionToken(apiKey);
  const secure = isVercel || process.env.NODE_ENV === "production" ? "; Secure" : "";
  const maxAge = 60 * 60 * 24 * 30; // 30 days

  return new Response(JSON.stringify({ ok: true, authenticated: true }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`,
    },
  });
}
