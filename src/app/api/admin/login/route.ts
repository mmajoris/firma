import { ADMIN_SESSION_COOKIE, computeAdminSessionToken } from "@/lib/auth";
import { getConfig } from "@/lib/config";
import { timingSafeEqualStr } from "@/lib/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { apiKey, isVercel } = getConfig();

  if (!apiKey) {
    if (isVercel || process.env.NODE_ENV === "production") {
      return Response.json(
        { error: "FIRMA_API_KEY is not configured on the server." },
        { status: 500 }
      );
    }
    return Response.json({ ok: true, authenticated: true });
  }

  const body = (await request.json().catch(() => ({}))) as { api_key?: string };
  const presented = (body.api_key || "").trim();

  if (!presented || !timingSafeEqualStr(presented, apiKey)) {
    return Response.json({ error: "Invalid API key." }, { status: 401 });
  }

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
