import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import { declineSignature } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  try {
    const body = (await request.json().catch(() => ({}))) as { reason?: string };
    const { ip, userAgent } = extractClientInfo(request);
    const result = await declineSignature(token, body.reason || "", {
      ip,
      userAgent,
      origin: requestOrigin(request),
    });
    return Response.json(result);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to decline document" },
      { status: 400 }
    );
  }
}
