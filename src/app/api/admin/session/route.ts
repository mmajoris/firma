import { hasValidAdminSession } from "@/lib/auth";
import { getConfig } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { apiKey, isVercel } = getConfig();
  return Response.json({
    authenticated: hasValidAdminSession(request),
    auth_required: Boolean(apiKey) || isVercel || process.env.NODE_ENV === "production",
  });
}
